import UIKit
import WebKit

/// アプリに同梱した www/index.html を hrapp://localhost/ として配る。
/// （file:// で開くと保存機能が不安定なため、独自のアドレスで開く）
final class LocalSchemeHandler: NSObject, WKURLSchemeHandler {
    func webView(_ webView: WKWebView, start task: WKURLSchemeTask) {
        guard let url = task.request.url, let root = Bundle.main.resourceURL?.appendingPathComponent("www") else {
            task.didFailWithError(NSError(domain: "HRTeam", code: 400)); return
        }
        var path = url.path
        if path.isEmpty || path == "/" { path = "/index.html" }
        let file = root.appendingPathComponent(String(path.dropFirst()))
        guard file.path.hasPrefix(root.path), let data = try? Data(contentsOf: file) else {
            task.didFailWithError(NSError(domain: "HRTeam", code: 404)); return
        }
        let types = ["html": "text/html; charset=utf-8", "js": "text/javascript; charset=utf-8",
                     "css": "text/css; charset=utf-8", "png": "image/png", "svg": "image/svg+xml"]
        let mime = types[file.pathExtension.lowercased()] ?? "application/octet-stream"
        let response = HTTPURLResponse(url: url, statusCode: 200, httpVersion: "HTTP/1.1",
                                       headerFields: ["Content-Type": mime, "Content-Length": "\(data.count)"])!
        task.didReceive(response)
        task.didReceive(data)
        task.didFinish()
    }

    func webView(_ webView: WKWebView, stop task: WKURLSchemeTask) {}
}

/// 画面（HTML）と iPhone 側（Bluetooth・記録・共有）をつなぐ
final class WebViewController: UIViewController, WKScriptMessageHandler, WKUIDelegate, HeartRateEvents {
    private var webView: WKWebView!
    private let heartRate = HeartRateManager()

    override var preferredStatusBarStyle: UIStatusBarStyle { .darkContent }

    override func loadView() {
        let config = WKWebViewConfiguration()
        config.setURLSchemeHandler(LocalSchemeHandler(), forURLScheme: "hrapp")
        config.userContentController.add(self, name: "hr")
        config.allowsInlineMediaPlayback = true

        webView = WKWebView(frame: .zero, configuration: config)
        webView.uiDelegate = self
        webView.isOpaque = false
        webView.backgroundColor = UIColor(red: 1.0, green: 0.965, blue: 0.945, alpha: 1)
        webView.scrollView.bounces = false
        webView.scrollView.contentInsetAdjustmentBehavior = .never   // 余白はページ側（safe-area）で調整
        if #available(iOS 16.4, *) { webView.isInspectable = true }
        view = webView
        heartRate.events = self
    }

    override func viewDidLoad() {
        super.viewDidLoad()
        webView.load(URLRequest(url: URL(string: "hrapp://localhost/index.html")!))
        // アプリに戻ってきたら、画面側に「裏でためた記録を取りに来て」と知らせる
        NotificationCenter.default.addObserver(forName: UIApplication.didBecomeActiveNotification,
                                               object: nil, queue: .main) { [weak self] _ in
            self?.webView.evaluateJavaScript("window.__appResumed && window.__appResumed()", completionHandler: nil)
        }
    }

    // MARK: - 画面 → iPhone

    func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage) {
        guard let body = message.body as? [String: Any], let cmd = body["cmd"] as? String else { return }
        switch cmd {
        case "sync": heartRate.sync()
        case "scan": heartRate.startScan()
        case "stopScan": heartRate.stopScan()
        case "connect": if let id = body["id"] as? String { heartRate.connect(id) }
        case "forget": if let id = body["id"] as? String { heartRate.forget(id) }
        case "recStart": heartRate.startRecording()
        case "recStop": heartRate.stopRecording()
        case "getSamples":
            let since = (body["since"] as? NSNumber)?.doubleValue ?? 0
            emit(["type": "samples", "samples": heartRate.samples(since: since)])
        case "share":
            if let text = body["text"] as? String {
                share(text: text, filename: body["filename"] as? String ?? "heartrate.csv")
            }
        default: break
        }
    }

    // MARK: - iPhone → 画面

    func emit(_ event: [String: Any]) {
        let send = { [weak self] in
            guard let self = self else { return }
            // 画面を消している間は送らない（記録は HeartRateManager がためている）
            if UIApplication.shared.applicationState == .background { return }
            guard JSONSerialization.isValidJSONObject(event),
                  let data = try? JSONSerialization.data(withJSONObject: event),
                  let json = String(data: data, encoding: .utf8) else { return }
            self.webView.evaluateJavaScript("window.__nativeHR && window.__nativeHR(\(json))", completionHandler: nil)
        }
        if Thread.isMainThread { send() } else { DispatchQueue.main.async(execute: send) }
    }

    // MARK: - CSV を共有（ファイルに保存・AirDrop・LINE など）

    private func share(text: String, filename: String) {
        let safeName = filename.replacingOccurrences(of: "/", with: "_")
        let url = FileManager.default.temporaryDirectory.appendingPathComponent(safeName)
        do { try text.data(using: .utf8)?.write(to: url) } catch { return }
        let sheet = UIActivityViewController(activityItems: [url], applicationActivities: nil)
        if let pop = sheet.popoverPresentationController {   // iPad
            pop.sourceView = view
            pop.sourceRect = CGRect(x: view.bounds.midX, y: view.bounds.midY, width: 1, height: 1)
            pop.permittedArrowDirections = []
        }
        present(sheet, animated: true)
    }

    // MARK: - alert() / confirm() を iPhone のダイアログで出す

    func webView(_ webView: WKWebView, runJavaScriptAlertPanelWithMessage message: String,
                 initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping () -> Void) {
        let alert = UIAlertController(title: nil, message: message, preferredStyle: .alert)
        alert.addAction(UIAlertAction(title: "OK", style: .default) { _ in completionHandler() })
        present(alert, animated: true)
    }

    func webView(_ webView: WKWebView, runJavaScriptConfirmPanelWithMessage message: String,
                 initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping (Bool) -> Void) {
        let alert = UIAlertController(title: nil, message: message, preferredStyle: .alert)
        alert.addAction(UIAlertAction(title: "キャンセル", style: .cancel) { _ in completionHandler(false) })
        alert.addAction(UIAlertAction(title: "OK", style: .default) { _ in completionHandler(true) })
        present(alert, animated: true)
    }
}
