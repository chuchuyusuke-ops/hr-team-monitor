import UIKit
import WatchConnectivity

/// Apple Watch に、選んだ2人までの心拍を出す。
/// ウォッチ側が開いている間、1秒ごとに「今の心拍は？」と聞いてくるので、そのたびに最新の値を返す
/// （iPhone の画面が消えていても、Bluetooth の受信と同じく裏で返事ができる）。記録には関わらない。
final class WatchLink: NSObject, WCSessionDelegate {
    private struct Person { let id: String; let name: String; let max: Double }
    private struct Live { var bpm = 0; var at: Date?; var contact: Bool?; var state = "connecting" }

    /// 画面（JavaScript）に、ウォッチがあるかどうかを知らせる
    var onEvent: (([String: Any]) -> Void)?
    private var people: [Person] = []
    private var live: [String: Live] = [:]
    private let key = "hr.watchPeople"

    func start() {
        // 裏で起こされたとき（画面の用意がまだのとき）も答えられるよう、前に選んだ人を覚えておく
        people = Self.read(UserDefaults.standard.array(forKey: key) as? [[String: Any]] ?? [])
        guard WCSession.isSupported() else { return }   // iPad にはない
        WCSession.default.delegate = self
        WCSession.default.activate()
    }

    private static func read(_ list: [[String: Any]]) -> [Person] {
        list.prefix(2).compactMap { d in
            guard let id = d["id"] as? String, !id.isEmpty else { return nil }
            let mx = (d["max"] as? NSNumber)?.doubleValue ?? 190
            return Person(id: id, name: String((d["name"] as? String ?? "名無し").prefix(20)), max: (60...300).contains(mx) ? mx : 190)
        }
    }

    // MARK: - 画面・心拍計から

    /// ウォッチに出す人（画面で選んだ順）
    func configure(_ body: [String: Any]) {
        let list = Self.read(body["athletes"] as? [[String: Any]] ?? [])
        // 裏で起こされた直後は、画面側にまだ心拍計が並んでいない。空で上書きしない
        if list.isEmpty && UIApplication.shared.applicationState == .background { return }
        people = list
        UserDefaults.standard.set(list.map { ["id": $0.id, "name": $0.name, "max": $0.max] as [String: Any] }, forKey: key)
    }

    func heartRate(id: String, bpm: Int, contact: Bool?) {
        live[id] = Live(bpm: bpm, at: Date(), contact: contact, state: "connected")
    }

    func connection(id: String, state: String) {
        if state == "forgotten" { live[id] = nil; return }
        var l = live[id] ?? Live()
        l.state = state
        // 切れたら前の心拍を使わない。つなぎ直しても、新しい心拍が届くまでは数字を出さない
        if state != "connected" { l.bpm = 0; l.at = nil; l.contact = nil }
        live[id] = l
    }

    /// ウォッチがあるか・アプリが入っているかを画面に知らせる
    func report() {
        var ev: [String: Any] = ["type": "watch", "paired": false, "installed": false]
        if WCSession.isSupported(), WCSession.default.activationState == .activated {
            ev["paired"] = WCSession.default.isPaired
            ev["installed"] = WCSession.default.isWatchAppInstalled
        }
        onEvent?(ev)
    }

    private func snapshot() -> [String: Any] {
        let now = Date()
        return ["people": people.map { p -> [String: Any] in
            let l = live[p.id] ?? Live()
            var d: [String: Any] = ["name": p.name, "max": p.max, "state": l.state, "bpm": l.bpm]
            if let at = l.at { d["age"] = Swift.max(0, now.timeIntervalSince(at)) }   // 測ってからの秒数
            if let c = l.contact { d["contact"] = c }
            return d
        }]
    }

    // MARK: - WCSessionDelegate（別のスレッドで呼ばれるので、メインに移してから触る）

    func session(_ session: WCSession, didReceiveMessage message: [String: Any], replyHandler: @escaping ([String: Any]) -> Void) {
        DispatchQueue.main.async { [weak self] in replyHandler(self?.snapshot() ?? [:]) }
    }

    func session(_ session: WCSession, activationDidCompleteWith activationState: WCSessionActivationState, error: Error?) {
        DispatchQueue.main.async { [weak self] in self?.report() }
    }

    func sessionWatchStateDidChange(_ session: WCSession) {
        DispatchQueue.main.async { [weak self] in self?.report() }
    }

    func sessionDidBecomeInactive(_ session: WCSession) {}
    func sessionDidDeactivate(_ session: WCSession) { WCSession.default.activate() }   // 別のウォッチに切り替えたとき
}
