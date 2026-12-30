import Foundation

/// iCloud Drive の「このアプリ専用のフォルダ」を使って、練習の記録を同じ Apple ID の端末どうしでそろえる。
///
/// - 1件の記録 = 1ファイル「<記録の番号>__<更新時刻>.json」（中身は記録そのもの）
/// - 消した記録 = 「<記録の番号>__<消した時刻>.del」（中身なし。ほかの端末にも消したことを伝える印）
/// - ファイル名に更新時刻を入れるので、ファイルを開かなくてもどれが新しいかわかる。
///   新しい・古いの判断と、画面の保存（IndexedDB）は画面（index.html）側で行う。
/// - ファイルは利用者自身の iCloud に置かれ、開発者のサーバーには送らない。
final class CloudStore: NSObject {
    /// 画面へ知らせる（WebViewController.emit）
    var onEvent: (([String: Any]) -> Void)?

    private let io = DispatchQueue(label: "jp.hrteammonitor.cloud")
    private var folder: URL?
    private var query: NSMetadataQuery?
    private var starting = false

    /// 「番号__時刻.json / .del」以外の名前は扱わない（フォルダの外を指す名前などを防ぐ）
    private static let namePattern = try! NSRegularExpression(pattern: "^([0-9]{1,16})__([0-9]{1,16})\\.(json|del)$")

    static func parse(_ name: String) -> (id: String, t: String, del: Bool)? {
        let range = NSRange(name.startIndex..., in: name)
        guard let m = namePattern.firstMatch(in: name, range: range),
              let id = Range(m.range(at: 1), in: name), let t = Range(m.range(at: 2), in: name),
              let ext = Range(m.range(at: 3), in: name) else { return nil }
        return (String(name[id]), String(name[t]), name[ext] == "del")
    }

    private static func isDigits(_ s: String) -> Bool {
        !s.isEmpty && s.count <= 16 && s.allSatisfy { $0 >= "0" && $0 <= "9" }
    }

    // MARK: - はじめる・やめる（メインスレッドから呼ぶ）

    func start() {
        if query != nil { sendIndex(); return }   // すでに動いているときは、いまの一覧を送り直す
        if starting { return }
        starting = true
        onEvent?(["type": "cloud", "state": "checking"])
        io.async { [weak self] in
            // iCloud にサインインしていない・iCloud Drive がオフのときは使えない
            let root = FileManager.default.ubiquityIdentityToken == nil ? nil
                : FileManager.default.url(forUbiquityContainerIdentifier: nil)
            var dir: URL?
            if let root = root {
                let d = root.appendingPathComponent("Documents", isDirectory: true)
                    .appendingPathComponent("sessions", isDirectory: true)
                do { try FileManager.default.createDirectory(at: d, withIntermediateDirectories: true); dir = d } catch {}
            }
            DispatchQueue.main.async {
                guard let self = self else { return }
                self.starting = false
                guard let dir = dir else { self.onEvent?(["type": "cloud", "state": "unavailable"]); return }
                self.folder = dir
                self.startQuery()
            }
        }
    }

    func stop() {
        if let q = query {
            q.stop()
            NotificationCenter.default.removeObserver(self, name: .NSMetadataQueryDidFinishGathering, object: q)
            NotificationCenter.default.removeObserver(self, name: .NSMetadataQueryDidUpdate, object: q)
        }
        query = nil
    }

    private func startQuery() {
        let q = NSMetadataQuery()
        q.searchScopes = [NSMetadataQueryUbiquitousDocumentsScope]
        q.predicate = NSPredicate(format: "%K LIKE %@", NSMetadataItemFSNameKey, "*__*")
        NotificationCenter.default.addObserver(self, selector: #selector(queryChanged(_:)),
                                               name: .NSMetadataQueryDidFinishGathering, object: q)
        NotificationCenter.default.addObserver(self, selector: #selector(queryChanged(_:)),
                                               name: .NSMetadataQueryDidUpdate, object: q)
        query = q
        if !q.start() { stop(); onEvent?(["type": "cloud", "state": "unavailable"]) }
    }

    @objc private func queryChanged(_ note: Notification) { sendIndex() }

    /// iCloud にあるファイルの一覧（名前だけ）を画面へ送る
    private func sendIndex() {
        guard let q = query, !q.isGathering else { return }
        q.disableUpdates()
        var items: [[String: Any]] = []
        for case let item as NSMetadataItem in q.results {
            guard let name = item.value(forAttribute: NSMetadataItemFSNameKey) as? String,
                  let url = item.value(forAttribute: NSMetadataItemURLKey) as? URL,
                  url.deletingLastPathComponent().lastPathComponent == "sessions",
                  let p = Self.parse(name) else { continue }
            // up：iCloud に送り終わったか（画面側は、送り終わるまで同じ記録の古いファイルを片づけない）
            let up = item.value(forAttribute: NSMetadataUbiquitousItemIsUploadedKey) as? Bool ?? false
            // mod：中身の変更の印。同じ名前のまま中身が入れかわったとき、画面側が読み直すのに使う（変わらない間は、一度確かめたファイルを読み直さない）
            let mod = RecordFiles.mod(date: item.value(forAttribute: NSMetadataItemFSContentChangeDateKey) as? Date,
                                      size: (item.value(forAttribute: NSMetadataItemFSSizeKey) as? NSNumber)?.int64Value ?? 0,
                                      conflict: item.value(forAttribute: NSMetadataUbiquitousItemHasUnresolvedConflictsKey) as? Bool ?? false)
            items.append(["id": p.id, "t": p.t, "del": p.del, "name": name, "up": up, "mod": mod])
        }
        q.enableUpdates()
        onEvent?(["type": "cloud", "state": "ready", "items": items])
    }

    private func url(for name: String) -> URL? {
        guard let folder = folder, Self.parse(name) != nil else { return nil }
        return folder.appendingPathComponent(name, isDirectory: false)
    }

    // MARK: - 読む・書く・消す（ファイルの読み書きは裏のスレッドで、iCloud と取り合わない手順で行う）

    /// 1件読む（まだこの端末に届いていないファイルは、ダウンロードを待ってから読む）。req：画面側が付けた要求の番号。返事にそのまま付ける
    func get(_ name: String, req: Int? = nil) {
        guard let url = url(for: name), name.hasSuffix(".json") else { return }
        io.async { [weak self] in
            try? FileManager.default.startDownloadingUbiquitousItem(at: url)
            var text: String?
            var coordError: NSError?
            NSFileCoordinator(filePresenter: nil).coordinate(readingItemAt: url, options: [], error: &coordError) { u in
                if let data = try? Data(contentsOf: u) { text = String(data: data, encoding: .utf8) }
            }
            DispatchQueue.main.async {
                var reply: [String: Any] = ["type": text == nil ? "cloudItemFailed" : "cloudItem", "name": name]
                if let text = text { reply["json"] = text }
                if let req = req { reply["req"] = req }
                self?.onEvent?(reply)
            }
        }
    }

    /// 1件書く（新しい名前で書いて、同じ記録の古いファイルは画面側の判断で cloudRemove する）
    func put(id: String, t: String, json: String) {
        guard Self.isDigits(id), Self.isDigits(t), let url = url(for: "\(id)__\(t).json"),
              let data = json.data(using: .utf8) else { return }
        write(data, to: url)
    }

    /// 消した印を書く
    func markDeleted(id: String, t: String) {
        guard Self.isDigits(id), Self.isDigits(t), let url = url(for: "\(id)__\(t).del") else { return }
        write(Data(), to: url)
    }

    /// 同じ名前で中身の違うファイルがもうあるときは、置きかえずに画面側へ知らせる（exists）。
    /// 画面側がその中身を読んで、両方をまとめてから、別の名前で書き直す
    private func write(_ data: Data, to url: URL) {
        io.async { [weak self] in
            var coordError: NSError?
            var done = RecordFiles.Written.failed
            NSFileCoordinator(filePresenter: nil).coordinate(writingItemAt: url, options: .forMerging, error: &coordError) { u in
                done = RecordFiles.write(data, to: u)
            }
            if done == .ok { return }
            DispatchQueue.main.async {
                self?.onEvent?(["type": "cloudWriteFailed", "name": url.lastPathComponent, "exists": done == .taken])
            }
        }
    }

    /// 古くなったファイルを片づける
    func remove(_ name: String) {
        guard let url = url(for: name) else { return }
        io.async {
            var coordError: NSError?
            NSFileCoordinator(filePresenter: nil).coordinate(writingItemAt: url, options: .forDeleting, error: &coordError) { u in
                try? FileManager.default.removeItem(at: u)
            }
        }
    }
}
