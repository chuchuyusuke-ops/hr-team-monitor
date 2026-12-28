import Foundation

/// ウォッチに出す人と、その人の最新の心拍（通信に頼らない部分。ios/LogicTests の試験で確かめる）
struct WatchBoard {
    struct Person: Equatable {
        let id: String; let name: String; let max: Double
        let no: Int        // iPhone の設定の一覧と同じ番号
        let turn: String   // 心拍計を渡した人が変わるたびに変わる印
    }
    struct Live { var bpm = 0; var at: Date?; var contact: Bool?; var state = "connecting" }

    private(set) var people: [Person] = []
    private(set) var count = 0   // つないでいる心拍計の数（出さない人も含む）
    private var live: [String: Live] = [:]

    private static func read(_ list: [[String: Any]]) -> [Person] {
        list.prefix(8).compactMap { d in
            guard let id = d["id"] as? String, !id.isEmpty else { return nil }
            let mx = (d["max"] as? NSNumber)?.doubleValue ?? 190
            return Person(id: id, name: String((d["name"] as? String ?? "名無し").prefix(20)), max: (60...300).contains(mx) ? mx : 190,
                          no: (d["no"] as? NSNumber)?.intValue ?? 0, turn: d["turn"] as? String ?? "0")
        }
    }

    /// 前に選んだ人（アプリが起動したとき）
    mutating func load(_ list: [[String: Any]], count n: Int) {
        people = Self.read(list)
        count = Swift.max(people.count, n)
    }

    mutating func configure(_ body: [[String: Any]], count n: Int) {
        let list = Self.read(body)
        // 同じ心拍計を別の人に渡した：前の人の心拍を捨てる。次に測った値が届くまで、新しい名前では「--」のまま
        // （ほかの人の値と、接続の状態・記録はそのまま）
        for p in list {
            if let old = people.first(where: { $0.id == p.id }), old.turn == p.turn, old.name == p.name { continue }
            drop(p.id)
        }
        people = list
        count = Swift.max(list.count, n)
    }

    /// 次に起動したときのために覚えておく形
    var saved: [[String: Any]] { people.map { ["id": $0.id, "name": $0.name, "max": $0.max, "no": $0.no, "turn": $0.turn] } }

    private mutating func drop(_ id: String) { live[id]?.bpm = 0; live[id]?.at = nil; live[id]?.contact = nil }

    mutating func heartRate(id: String, bpm: Int, contact: Bool?, at: Date) {
        live[id] = Live(bpm: bpm, at: at, contact: contact, state: "connected")
    }

    mutating func connection(id: String, state: String) {
        if state == "forgotten" { live[id] = nil; return }
        if live[id] == nil { live[id] = Live() }
        live[id]?.state = state
        // 切れたら前の心拍を使わない。つなぎ直しても、新しい心拍が届くまでは数字を出さない
        if state != "connected" { drop(id) }
    }

    /// ウォッチへの返事
    func snapshot(_ now: Date) -> [String: Any] {
        ["count": count, "people": people.map { p -> [String: Any] in
            let l = live[p.id] ?? Live()
            var d: [String: Any] = ["name": p.name, "no": p.no, "max": p.max, "state": l.state, "bpm": l.bpm]
            if let at = l.at { d["age"] = Swift.max(0, now.timeIntervalSince(at)) }   // 測ってからの秒数
            if let c = l.contact { d["contact"] = c }
            return d
        }]
    }
}
