import UIKit
import WatchConnectivity

/// Apple Watch に、選んだ8人までの心拍を出す。
/// ウォッチ側が開いている間、1秒ごとに「今の心拍は？」と聞いてくるので、そのたびに最新の値を返す
/// （iPhone の画面が消えていても、Bluetooth の受信と同じく裏で返事ができる）。記録には関わらない。
final class WatchLink: NSObject, WCSessionDelegate {
    /// 画面（JavaScript）に、ウォッチがあるかどうかを知らせる
    var onEvent: (([String: Any]) -> Void)?
    private var board = WatchBoard()
    private let key = "hr.watchPeople", countKey = "hr.watchCount"

    func start() {
        // 裏で起こされたとき（画面の用意がまだのとき）も答えられるよう、前に選んだ人を覚えておく
        board.load(UserDefaults.standard.array(forKey: key) as? [[String: Any]] ?? [], count: UserDefaults.standard.integer(forKey: countKey))
        guard WCSession.isSupported() else { return }   // iPad にはない
        WCSession.default.delegate = self
        WCSession.default.activate()
    }

    // MARK: - 画面・心拍計から

    /// ウォッチに出す人（画面で選んだ順）
    func configure(_ body: [String: Any]) {
        let list = body["athletes"] as? [[String: Any]] ?? []
        // 裏で起こされた直後は、画面側にまだ心拍計が並んでいない。空で上書きしない
        if list.isEmpty && UIApplication.shared.applicationState == .background { return }
        board.configure(list, count: (body["count"] as? NSNumber)?.intValue ?? 0)
        UserDefaults.standard.set(board.saved, forKey: key)
        UserDefaults.standard.set(board.count, forKey: countKey)
    }

    func heartRate(id: String, bpm: Int, contact: Bool?) { board.heartRate(id: id, bpm: bpm, contact: contact, at: Date()) }
    func connection(id: String, state: String) { board.connection(id: id, state: state) }

    /// ウォッチがあるか・アプリが入っているかを画面に知らせる
    func report() {
        var ev: [String: Any] = ["type": "watch", "paired": false, "installed": false]
        if WCSession.isSupported(), WCSession.default.activationState == .activated {
            ev["paired"] = WCSession.default.isPaired
            ev["installed"] = WCSession.default.isWatchAppInstalled
        }
        onEvent?(ev)
    }

    // MARK: - WCSessionDelegate（別のスレッドで呼ばれるので、メインに移してから触る）

    func session(_ session: WCSession, didReceiveMessage message: [String: Any], replyHandler: @escaping ([String: Any]) -> Void) {
        DispatchQueue.main.async { [weak self] in replyHandler(self?.board.snapshot(Date()) ?? [:]) }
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
