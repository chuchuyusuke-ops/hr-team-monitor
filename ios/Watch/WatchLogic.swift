import Foundation

// ウォッチの判断のうち、画面・通信・振動に頼らない部分（ios/LogicTests の試験で確かめる）

/// 前回の心拍をいつまで残すか：手首を下げて暗くなっている間と、そこから明るくなった直後の3秒だけ。
/// アプリを離れて戻ったとき・開き直したときは残さない
struct Hold {
    private(set) var dim = false
    var until = Date.distantPast
    mutating func dimmed(_ on: Bool, _ now: Date) {
        if dim && !on { until = now.addingTimeInterval(3) }
        dim = on
    }
    mutating func leave() { dim = false; until = .distantPast }
    func keeps(_ now: Date) -> Bool { dim || now < until }
}

/// 振動を出してよいか。ふるえている間に重ねると前の振動が切れてしまうので、続けて押したときは間をあける（数は間引かない）
struct Buzz {
    static let gap = 0.2
    private var last = Date.distantPast
    mutating func ok(_ now: Date) -> Bool {
        let d = now.timeIntervalSince(last)
        guard d >= Self.gap || d < 0 else { return false }
        last = now; return true
    }
}

/// ラリーの数。それぞれ、変わったときだけ true
struct Tally: Equatable {
    static let top = 9999
    private(set) var count: Int
    private(set) var last: Int   // 前回の数

    mutating func add() -> Bool { guard count < Self.top else { return false }; count += 1; return true }
    mutating func minus() -> Bool { guard count > 0 else { return false }; count -= 1; return true }
    /// 0にもどす。その前の数は「前回」に残す
    mutating func clear() -> Bool { guard count > 0 else { return false }; last = count; count = 0; return true }
    /// まちがえて0にしたとき、前回の数から続ける
    mutating func restore() -> Bool { guard count == 0, last > 0 else { return false }; count = last; last = 0; return true }
}

struct Person: Equatable {
    var name: String
    var no = 0              // iPhone の設定の一覧と同じ番号
    var bpm: Int
    var max: Double
    var state: String
    var contact: Bool?
    var measuredAt: Date?   // ウォッチの時計で、いつ測った心拍か

    /// 5秒より前に測った心拍か
    func old(_ now: Date) -> Bool { measuredAt.map { now.timeIntervalSince($0) > 5 } ?? true }

    /// 出している数字が前回の値か
    func stale(_ now: Date, _ keep: Bool) -> Bool { live(now, keep) != nil && old(now) }

    /// いま出してよい心拍（5秒より前のもの・切れているときは出さない。iPhone の画面と同じ決まり）
    /// keep：手首を下げている間は、5秒を過ぎても最後の数字を残す（古い数字はうすく出す）
    func live(_ now: Date, _ keep: Bool) -> Int? {
        guard state == "connected", bpm > 0, measuredAt != nil, keep || !old(now) else { return nil }
        return bpm
    }
    /// 読み上げ：古い値は「いまの心拍」と言わない
    func spoken(_ now: Date, _ keep: Bool) -> String {
        guard let v = live(now, keep) else { return "\(name)、\(note(now, keep))" }
        return old(now) ? "\(name)、前回の心拍 \(v)\(slipped(now, keep) ? "、ズレてる？" : "")" : "\(name)、心拍 \(v)"
    }
    func note(_ now: Date, _ keep: Bool) -> String {
        if state == "reconnecting" { return "つなぎ直し中" }
        if state != "connected" { return "接続中…" }
        if stale(now, keep) { return "前回の値" }   // 古い数字だと分かることを先にする（装着の注意は slipped で印を添える）
        if contact == false { return "ズレてる？" }
        return live(now, keep) == nil ? "信号待ち" : ""
    }
    /// 前回の値を出していて、そのとき心拍計がずれていた：「前回の値」に注意の印を添える
    func slipped(_ now: Date, _ keep: Bool) -> Bool { contact == false && stale(now, keep) }
}
