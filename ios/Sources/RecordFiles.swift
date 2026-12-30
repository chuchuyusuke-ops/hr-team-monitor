import Foundation

/// 停止した記録の控え（画面側が受け取り終えるまで残すファイル）の読み書きと、iCloud へ書く前の確認。
/// 画面・Bluetooth・iCloud に頼らない部分だけを分けてある（ios/StoreTests で試験する）
enum RecordFiles {
    /// 心拍の行：<番号>.json（形はこれまでと同じ [[時刻, 心拍計ID, 心拍数, 接続番号], …]。前の版のアプリも読める）。
    /// 最後に改行を付ける：切断の時刻もいっしょに残す版で書いた、という印（前の版の控えには付いていない。読む側には影響しない）
    /// 切断の時刻：<番号>.cuts.json（{心拍計ID: [[接続番号, 切れた時刻], …]}。前の版の控えにはない）。停止した時刻も "#end" に入れる
    private static func rowsURL(_ id: Double, _ dir: URL) -> URL { dir.appendingPathComponent("\(Int64(id)).json") }
    private static func cutsURL(_ id: Double, _ dir: URL) -> URL { dir.appendingPathComponent("\(Int64(id)).cuts.json") }
    private static let mark = Data("\n".utf8), endKey = "#end"

    static func usable(_ id: Double) -> Bool { id > 0 && id < 1e15 }

    /// 切断の時刻と停止した時刻を、1つのデータにする・読む（ファイルと、その写しで同じ形を使う）
    static func pack(cuts: [String: [[Double]]], end: Double?) -> Data? {
        var all = cuts
        if let end = end { all[endKey] = [[0, end]] }
        return try? JSONSerialization.data(withJSONObject: all)
    }
    static func unpack(_ data: Data?) -> (cuts: [String: [[Double]]], end: Double?)? {
        guard let data = data, let all = (try? JSONSerialization.jsonObject(with: data)) as? [String: [[Any]]] else { return nil }
        var cuts = all.mapValues { $0.map { $0.compactMap { ($0 as? NSNumber)?.doubleValue } }.filter { $0.count == 2 } }
        let end = cuts.removeValue(forKey: endKey)?.first?[1]
        return (cuts, end)
    }

    /// 切断の時刻を先に書く：心拍の行があるのに切断の時刻だけがない、という途中の状態を作らない。
    /// 2つとも書けて、読み直して同じだと確かめられたときだけ true（false なら、呼び出し側が持ち続けて、あとでやり直す）
    @discardableResult
    static func save(_ id: Double, rows: [[Any]], cuts: [String: [[Double]]], end: Double? = nil, in dir: URL) -> Bool {
        guard usable(id), var data = try? JSONSerialization.data(withJSONObject: rows), let c = pack(cuts: cuts, end: end) else { return false }
        data.append(mark)
        try? FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        func put(_ d: Data, _ url: URL) -> Bool {
            if (try? Data(contentsOf: url)) == d { return true }   // やり直しのとき、書けているほうは書き直さない
            return (try? d.write(to: url, options: .atomic)) != nil && (try? Data(contentsOf: url)) == d
        }
        let cutsOK = put(c, cutsURL(id, dir)), rowsOK = put(data, rowsURL(id, dir))
        return cutsOK && rowsOK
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
        return .rows(rows, cuts: unpack(try? Data(contentsOf: cutsURL(id, dir)))?.cuts)
    }

    /// 画面側への返事に入れるもの。copy：切断の時刻の写し（ファイルとは別の所に置いてある）
    struct Answer {
        var known: Bool                          // 心拍の行が残っているか
        var rows: [[Any]] = []
        var cuts: [String: [[Double]]]?          // 切断の時刻（分からなければ nil）
        var end: Double?                         // 停止した時刻（分からなければ nil）
        var cutsLost = false                     // 切断の時刻もいっしょに残したはずなのに、なくなった・壊れている（前の版の控えとは区別する）
    }
    /// 控えを、2つのファイルがそろっているかも確かめて読む。いま読めないだけのファイルがあれば nil（返事をせず、あとでまた読む）。
    /// giveUp：何度読んでも切断の時刻だけが読めないとき、なくなったものとして返事をする（いつまでも「取り込み待ち」のままにしない）
    static func answer(_ id: Double, copy: Data?, giveUp: Bool = false, in dir: URL) -> Answer? {
        let fm = FileManager.default, url = cutsURL(id, dir), file = usable(id) ? try? Data(contentsOf: url) : nil
        if usable(id), !giveUp, file == nil, fm.fileExists(atPath: url.path), unpack(copy) == nil { return nil }   // あるのに今は読めない
        let info = unpack(file) ?? unpack(copy)
        switch load(id, in: dir) {
        case .unreadable: return nil
        // 心拍の行がない。切断の時刻のファイルか写しがあるのに中身を読めなければ、「停止はしたが、切断の時刻はなくなった」と伝える（何も残っていないのとは区別する）
        case .none: return Answer(known: false, cuts: info?.cuts, end: info?.end, cutsLost: info == nil && usable(id) && (copy != nil || fm.fileExists(atPath: url.path)))
        case .rows(let rows, _):
            let new = (try? Data(contentsOf: rowsURL(id, dir)))?.last == mark.last
            return Answer(known: true, rows: rows, cuts: info?.cuts, end: info?.end, cutsLost: new && info == nil)
        }
    }

    static func remove(_ id: Double, in dir: URL) {
        guard usable(id) else { return }
        try? FileManager.default.removeItem(at: rowsURL(id, dir))
        try? FileManager.default.removeItem(at: cutsURL(id, dir))
    }

    /// ファイルの中身が変わったかを見分ける印：変更の時刻（100万分の1秒）と大きさ。同じ秒のうちに、同じ大きさの別の中身に変わっても分かるように、秒で切り捨てない。
    /// 時刻が分からないときは 0（画面側は、秒までしか分からない印と同じように扱い、間をおいてもう一度中身を確かめる）。conflict：iCloud が、同じ名前の別の中身を見つけている
    static func mod(date: Date?, size: Int64, conflict: Bool = false) -> String {
        "\(Int64(((date?.timeIntervalSince1970 ?? 0) * 1_000_000).rounded()))-\(size)" + (conflict ? "-c" : "")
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
