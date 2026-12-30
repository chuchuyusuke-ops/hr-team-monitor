import Foundation

/// 停止した記録の控え（画面側が受け取り終えるまで残すファイル）の読み書きと、iCloud へ書く前の確認。
/// 画面・Bluetooth・iCloud に頼らない部分だけを分けてある（ios/StoreTests で試験する）
enum RecordFiles {
    /// 心拍の行：<番号>.json（形はこれまでと同じ [[時刻, 心拍計ID, 心拍数, 接続番号], …]。前の版のアプリも読める）
    /// 切断の時刻：<番号>.cuts.json（{心拍計ID: [[接続番号, 切れた時刻], …]}。前の版の控えにはない）
    private static func rowsURL(_ id: Double, _ dir: URL) -> URL { dir.appendingPathComponent("\(Int64(id)).json") }
    private static func cutsURL(_ id: Double, _ dir: URL) -> URL { dir.appendingPathComponent("\(Int64(id)).cuts.json") }

    static func usable(_ id: Double) -> Bool { id > 0 && id < 1e15 }

    /// 切断の時刻を先に書く：心拍の行があるのに切断の時刻だけがない、という途中の状態を作らない
    static func save(_ id: Double, rows: [[Any]], cuts: [String: [[Double]]], in dir: URL) {
        guard usable(id), let data = try? JSONSerialization.data(withJSONObject: rows) else { return }
        try? FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        if let c = try? JSONSerialization.data(withJSONObject: cuts) { try? c.write(to: cutsURL(id, dir), options: .atomic) }
        try? data.write(to: rowsURL(id, dir), options: .atomic)
    }

    enum Stored {
        /// cuts：それぞれの接続が切れた時刻（前の版の控え・読めないときは nil ＝ 分からない）
        case rows([[Any]], cuts: [String: [[Double]]]?)
        case none         // 残っていない
        case unreadable   // ファイルはあるのに今は読めない（消さずに、次に聞かれたときまた読む）
    }

    static func load(_ id: Double, in dir: URL) -> Stored {
        guard usable(id), FileManager.default.fileExists(atPath: rowsURL(id, dir).path) else { return .none }
        guard let data = try? Data(contentsOf: rowsURL(id, dir)),
              let rows = (try? JSONSerialization.jsonObject(with: data)) as? [[Any]] else { return .unreadable }
        var cuts: [String: [[Double]]]?
        if let c = try? Data(contentsOf: cutsURL(id, dir)),
           let all = (try? JSONSerialization.jsonObject(with: c)) as? [String: [[Any]]] {
            cuts = all.mapValues { $0.map { $0.compactMap { ($0 as? NSNumber)?.doubleValue } }.filter { $0.count == 2 } }
        }
        return .rows(rows, cuts: cuts)
    }

    static func remove(_ id: Double, in dir: URL) {
        guard usable(id) else { return }
        try? FileManager.default.removeItem(at: rowsURL(id, dir))
        try? FileManager.default.removeItem(at: cutsURL(id, dir))
    }

    /// iCloud の同じ名前の場所に、いま何があるか
    enum Existing { case nothing, same, different }

    /// 中身を確かめられないもの（まだこの端末に届いていないファイルなど）は「ちがう」とみなし、置きかえない
    static func existing(at url: URL, comparedWith data: Data) -> Existing {
        let fm = FileManager.default
        // まだ届いていないファイルは、「.名前.icloud」という目印だけが置かれることがある
        let mark = url.deletingLastPathComponent().appendingPathComponent(".\(url.lastPathComponent).icloud")
        if fm.fileExists(atPath: mark.path) { return .different }
        guard fm.fileExists(atPath: url.path) else { return .nothing }
        #if canImport(Darwin)
        if let v = try? url.resourceValues(forKeys: [.ubiquitousItemDownloadingStatusKey]),
           v.ubiquitousItemDownloadingStatus == .notDownloaded { return .different }
        #endif
        guard let old = try? Data(contentsOf: url) else { return .different }
        return old == data ? .same : .different
    }

    enum Written { case ok, failed, taken }   // taken：同じ名前で中身の違うファイルがあったので、書かなかった

    static func write(_ data: Data, to url: URL) -> Written {
        switch existing(at: url, comparedWith: data) {
        case .same: return .ok
        case .different: return .taken
        case .nothing: return (try? data.write(to: url, options: .atomic)) != nil ? .ok : .failed
        }
    }
}
