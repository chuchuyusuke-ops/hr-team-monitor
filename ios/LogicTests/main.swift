import Foundation

// 画面・通信に頼らない判断の試験（配布するアプリには入らない）。架空の名前だけを使う
var bad = 0
func ok(_ c: Bool, _ name: String) { if !c { bad += 1 }; print((c ? "OK  " : "NG  ") + name) }
let t0 = Date(timeIntervalSince1970: 1_800_000_000)
func at(_ s: Double) -> Date { t0.addingTimeInterval(s) }

// B-1：同じ心拍計を別の人に渡す
func who(_ id: String, _ name: String, _ turn: String = "0", max: Double = 190) -> [String: Any] { ["id": id, "name": name, "turn": turn, "max": max, "no": 1] }
func value(_ b: WatchBoard, _ i: Int, _ s: Double) -> String {
    let p = (b.snapshot(at(s))["people"] as! [[String: Any]])[i]
    return "\(p["name"]!) \(p["bpm"]!) \(p["state"]!) \(p["age"] == nil ? "時刻なし" : "時刻あり")"
}
var b = WatchBoard()
b.configure([who("s1", "さくら"), who("s2", "ひなた")], count: 3)
b.connection(id: "s1", state: "connected"); b.connection(id: "s2", state: "connected")
b.heartRate(id: "s1", bpm: 168, contact: true, at: at(0)); b.heartRate(id: "s2", bpm: 124, contact: true, at: at(0))
b.configure([who("s1", "あおい", "1"), who("s2", "ひなた")], count: 3)
ok(value(b, 0, 1) == "あおい 0 connected 時刻なし", "渡した直後：前の人の168を出さない → \(value(b, 0, 1))")
ok(value(b, 1, 1) == "ひなた 124 connected 時刻あり", "ほかの人の心拍はそのまま")
b.heartRate(id: "s1", bpm: 95, contact: true, at: at(2))
ok(value(b, 0, 2) == "あおい 95 connected 時刻あり", "次の実測が届いたら出す")
b.configure([who("s1", "あおい", "2"), who("s2", "ひなた")], count: 3)
ok(value(b, 0, 3) == "あおい 0 connected 時刻なし", "同じ名前の別の人に渡しても出さない")
b.heartRate(id: "s1", bpm: 96, contact: true, at: at(4))
b.configure([who("s1", "あおい", "2", max: 200), who("s2", "ひなた")], count: 3)
ok(value(b, 0, 4) == "あおい 96 connected 時刻あり", "最大心拍だけの変更では消さない")
b.connection(id: "s1", state: "reconnecting")
ok(value(b, 0, 5) == "あおい 0 reconnecting 時刻なし", "切れたら出さない")
b.configure([], count: 2)
ok(b.snapshot(at(5))["count"] as? Int == 2 && b.people.isEmpty, "全員オフ：つないでいる数は伝わる")

// B-2：前回の値を残すのは、暗い間と、明るくなって3秒だけ
var h = Hold()
h.dimmed(false, at(0)); ok(!h.keeps(at(0)), "はじめて開いたときは残さない")
h.dimmed(true, at(10)); ok(h.keeps(at(600)), "暗い間は残す")
h.dimmed(false, at(700)); ok(h.keeps(at(702.9)) && !h.keeps(at(703)), "明るくなって3秒だけ残す")
h.leave(); ok(!h.keeps(at(701)), "アプリを離れたら、すぐに残さなくなる")
h.dimmed(false, at(800)); ok(!h.keeps(at(800)), "ほかのアプリから戻ったときは残さない")
h.dimmed(true, at(900)); h.leave(); h.dimmed(false, at(1000)); ok(!h.keeps(at(1000)), "暗い間に離れて、あとで開き直したときも残さない")
let p = Person(name: "さくら", no: 1, bpm: 168, max: 190, state: "connected", contact: true, measuredAt: at(0))
ok(p.live(at(5), false) == 168 && p.live(at(5.01), false) == nil, "ふだんは5秒まで")
ok(p.live(at(60), true) == 168 && p.stale(at(60), true) && !p.stale(at(3), true), "残すときは前回の値と分かる")
ok(p.spoken(at(1), false) == "さくら、心拍 168" && p.spoken(at(60), true) == "さくら、前回の心拍 168" && p.spoken(at(60), false) == "さくら、信号待ち", "読み上げ")
ok(p.note(at(60), true) == "前回の値", "1〜2人の表示の説明")
// L1：装着不良と前回の値が重なったとき
var slip = p; slip.contact = false
ok(slip.note(at(1), false) == "ズレてる？" && !slip.slipped(at(1), false) && slip.spoken(at(1), false) == "さくら、心拍 168", "装着不良だけ：これまでどおり「ズレてる？」")
ok(slip.note(at(5), true) == "ズレてる？" && slip.note(at(5.01), true) == "前回の値" && slip.slipped(at(60), true), "装着不良＋前回の値：5秒を過ぎたら「前回の値」と注意の印")
ok(slip.spoken(at(60), true) == "さくら、前回の心拍 168、ズレてる？", "装着不良＋前回の値：読み上げ")
ok(slip.note(at(60), false) == "ズレてる？" && slip.live(at(60), false) == nil && !slip.slipped(at(60), false), "残さなくなったら、数字は出さず「ズレてる？」")
ok(!p.slipped(at(60), true), "装着できていれば印は出さない")
var cut = p; cut.state = "reconnecting"; ok(cut.live(at(1), true) == nil, "切れたと分かっている人は、残さない")

// B-3・B-4：ラリー
var r = Tally(count: 18, last: 0)
_ = r.clear(); _ = r.add(); _ = r.minus()
ok(!r.minus() && r == Tally(count: 0, last: 18), "18→0→1→−1→−1：0のまま、前回18も残る")
ok(r.restore() && r == Tally(count: 18, last: 0), "前回の数にもどす")
var m = Tally(count: 9998, last: 0)
ok(m.add() && !m.add() && m.count == 9999, "上限では増えず、増えたことにもしない（ふるえない）")
var many = Tally(count: 0, last: 0); for _ in 0..<30 { _ = many.add() }
ok(many.count == 30, "続けて30回：1つも抜けない")

// B-6：振動
var z = Buzz()
ok((0..<10).filter { z.ok(at(Double($0) * 0.5)) }.count == 10, "ふつうの間隔（0.5秒）：毎回ふるえる")
var y = Buzz()
let n = (0..<10).filter { y.ok(at(100 + Double($0) * 0.08)) }.count
ok(n >= 3 && n < 10, "速い連打（0.08秒おき10回）：重ねず \(n)回")

print(bad == 0 ? "ALL PASSED" : "\(bad) FAILED"); exit(bad == 0 ? 0 : 1)
