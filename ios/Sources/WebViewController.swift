import UIKit
import WebKit

/// アプリに同梱した www/index.html を hrapp://localhost/ として配る。
/// （file:// で開くと保存機能が不安定なため、独自のアドレスで開く）
final class LocalSchemeHandler: NSObject, WKURLSchemeHandler {
    func webView(_ webView: WKWebView, start task: WKURLSchemeTask) {
        guard let url = task.request.url, url.host == WebViewController.appHost,
              let root = Bundle.main.resourceURL?.appendingPathComponent("www").standardizedFileURL else {
            task.didFailWithError(NSError(domain: "HRTeam", code: 400)); return
        }
        var path = url.path
        if path.isEmpty || path == "/" { path = "/index.html" }
        // www フォルダの外（../ など）は読ませない
        let file = root.appendingPathComponent(String(path.dropFirst())).standardizedFileURL
        guard file.path.hasPrefix(root.path + "/"), let data = try? Data(contentsOf: file) else {
            task.didFailWithError(NSError(domain: "HRTeam", code: 404)); return
        }
        let types = ["html": "text/html; charset=utf-8", "js": "text/javascript; charset=utf-8",
                     "css": "text/css; charset=utf-8", "png": "image/png", "svg": "image/svg+xml", "json": "application/json"]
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
final class WebViewController: UIViewController, WKScriptMessageHandler, WKUIDelegate, WKNavigationDelegate, HeartRateEvents {
    static let appScheme = "hrapp"
    static let appHost = "localhost"
    private var webView: WKWebView!
    private let heartRate = HeartRateManager()
    private let cloud = CloudStore()   // iCloud で記録を同期（設定でオンにしたときだけ動く）
    private let pip = PipController()  // 小窓（設定でオンにしたときだけ動く）
    private let store = ProStore()     // 有料機能（買い切り）
    private let watch = WatchLink()    // Apple Watch に8人まで表示
    private var awayAt: Double = 0     // 最後に裏へ回った時刻（ミリ秒）

    override var preferredStatusBarStyle: UIStatusBarStyle { .darkContent }

    override func loadView() {
        let config = WKWebViewConfiguration()
        config.setURLSchemeHandler(LocalSchemeHandler(), forURLScheme: "hrapp")
        config.userContentController.add(self, name: "hr")
        config.allowsInlineMediaPlayback = true

        webView = WKWebView(frame: .zero, configuration: config)
        webView.uiDelegate = self
        webView.navigationDelegate = self
        webView.isOpaque = false
        webView.backgroundColor = UIColor(red: 1.0, green: 0.965, blue: 0.945, alpha: 1)
        webView.scrollView.bounces = false
        webView.scrollView.contentInsetAdjustmentBehavior = .never   // 余白はページ側（safe-area）で調整
        #if DEBUG
        // Safari の「Web インスペクタ」で中を見られるのは開発用ビルドだけ（配布版では無効）
        if #available(iOS 16.4, *) { webView.isInspectable = true }
        #endif
        view = webView
        heartRate.events = self
        heartRate.onHeartRate = { [weak self] id, bpm, contact in
            self?.pip.heartRate(id: id, bpm: bpm, contact: contact)
            self?.watch.heartRate(id: id, bpm: bpm, contact: contact)
        }
        heartRate.onState = { [weak self] id, state in
            self?.pip.connection(id: id, state: state)
            self?.watch.connection(id: id, state: state)
        }
        pip.onEvent = { [weak self] event in self?.emit(event) }
        pip.attach(to: webView)
        cloud.onEvent = { [weak self] event in self?.emit(event) }
        store.onEvent = { [weak self] event in self?.emit(event) }
        store.start()
        watch.onEvent = { [weak self] event in self?.emit(event) }
        watch.start()
    }

    override func viewDidLoad() {
        super.viewDidLoad()
        webView.load(URLRequest(url: URL(string: "hrapp://localhost/index.html")!))
        // 画面側に「離れた」の知らせが届かないことがあるので、裏へ回った時刻をこちらでも覚えて、戻ったときに渡す
        NotificationCenter.default.addObserver(forName: UIApplication.didEnterBackgroundNotification,
                                               object: nil, queue: .main) { [weak self] _ in
            self?.awayAt = (Date().timeIntervalSince1970 * 1000).rounded(.down)
        }
        // アプリに戻ってきたら、画面側に「裏でためた記録を取りに来て」と知らせる
        NotificationCenter.default.addObserver(forName: UIApplication.didBecomeActiveNotification,
                                               object: nil, queue: .main) { [weak self] _ in
            guard let self = self else { return }
            self.webView.evaluateJavaScript("window.__appResumed && window.__appResumed(\(Int64(self.awayAt)))", completionHandler: nil)
        }
    }

    // MARK: - 画面 → iPhone

    /// アプリに同梱した画面（hrapp://localhost のいちばん外側のページ）から来たものか
    private func isTrusted(_ frame: WKFrameInfo) -> Bool {
        let origin = frame.securityOrigin
        return frame.isMainFrame && origin.protocol == Self.appScheme && origin.host == Self.appHost
            && webView.url?.scheme == Self.appScheme && webView.url?.host == Self.appHost
    }

    func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage) {
        guard isTrusted(message.frameInfo) else { return }
        guard let body = message.body as? [String: Any], let cmd = body["cmd"] as? String else { return }
        switch cmd {
        case "sync": heartRate.sync(seq: (body["seq"] as? NSNumber)?.intValue)
        case "scan": heartRate.startScan()
        case "stopScan": heartRate.stopScan()
        case "connect": if let id = body["id"] as? String { heartRate.connect(id) }
        case "forget": if let id = body["id"] as? String { heartRate.forget(id) }
        case "recStart": if let id = (body["id"] as? NSNumber)?.doubleValue { heartRate.startRecording(id: id) }
        case "recStop":
            if let id = (body["id"] as? NSNumber)?.doubleValue, let end = (body["end"] as? NSNumber)?.doubleValue {
                heartRate.stopRecording(id: id, end: end, keep: body["keep"] as? Bool ?? true)
            }
        case "recDone": if let id = (body["id"] as? NSNumber)?.doubleValue { heartRate.recordingDone(id: id) }
        case "getSamples":
            let since = (body["since"] as? NSNumber)?.doubleValue ?? 0
            // いま読めないだけなら、返事をしない（画面側は「取り込み待ち」のまま、また聞いてくる）
            guard let a = heartRate.samples(of: since) else { return }
            // since と seq は、画面側がどの記録・何回目の問い合わせへの返事かを見分けるために、そのまま返す。
            // known：その記録の心拍がこちらに残っているか。cuts：その記録の間に接続が切れた時刻（分からなければ付けない）。
            // end：停止した時刻。cutsLost：切断の時刻だけがなくなった（画面側は、確かめられない行を確定させない）
            var reply: [String: Any] = ["type": "samples", "since": since, "seq": (body["seq"] as? NSNumber)?.intValue ?? 0,
                                        "known": a.known, "samples": a.rows]
            if let cuts = a.cuts { reply["cuts"] = cuts }
            if let end = a.end { reply["end"] = end }
            if a.cutsLost { reply["cutsLost"] = true }
            emit(reply)
        case "pip": pip.configure(body)
        case "pipSupported": emit(["type": "pip", "supported": PipController.supported])
        case "pipStart": pip.startNow()
        case "watch": watch.configure(body)
        case "watchState": watch.report()
        case "proLoad": store.load()
        case "proBuy": store.buy()
        case "proRestore": store.restore()
        case "cloudStart": cloud.start()
        case "cloudStop": cloud.stop()
        case "cloudGet": if let name = body["name"] as? String { cloud.get(name, req: (body["req"] as? NSNumber)?.intValue) }   // req：何回目の要求か。そのまま返す
        case "cloudPut":
            if let id = body["id"] as? String, let t = body["t"] as? String, let json = body["json"] as? String {
                cloud.put(id: id, t: t, json: json)
            }
        case "cloudDel":
            if let id = body["id"] as? String, let t = body["t"] as? String { cloud.markDeleted(id: id, t: t) }
        case "cloudRemove": if let name = body["name"] as? String { cloud.remove(name) }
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
            // 同梱の画面を表示しているときだけ渡す
            guard let url = self.webView.url, self.isAppURL(url) else { return }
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

    // MARK: - ページの移動は同梱の画面だけ。外のサイト（https）は Safari で開く

    private func isAppURL(_ url: URL) -> Bool { url.scheme == Self.appScheme && url.host == Self.appHost }

    private func openOutside(_ url: URL) {
        guard let scheme = url.scheme?.lowercased(), scheme == "https" || scheme == "http" || scheme == "mailto" else { return }
        UIApplication.shared.open(url)
    }

    func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction,
                 decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        guard let url = action.request.url else { decisionHandler(.cancel); return }
        if isAppURL(url) || url.absoluteString == "about:blank" || url.absoluteString == "about:srcdoc" {
            decisionHandler(.allow); return
        }
        // リンクを押したときだけ外に出す（勝手な移動はしない）
        if action.navigationType == .linkActivated { openOutside(url) }
        decisionHandler(.cancel)
    }

    // target="_blank" のリンク（サポートページの GitHub など）
    func webView(_ webView: WKWebView, createWebViewWith configuration: WKWebViewConfiguration,
                 for action: WKNavigationAction, windowFeatures: WKWindowFeatures) -> WKWebView? {
        if let url = action.request.url, !isAppURL(url) { openOutside(url) }
        return nil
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
