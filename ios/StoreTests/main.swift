import Foundation

// 記録の控えと iCloud へ書く前の確認の試験（配布するアプリには入らない）。架空のデータだけを使う
var bad = 0
func ok(_ c: Bool, _ name: String) { if !c { bad += 1 }; print((c ? "OK  " : "NG  ") + name) }
let fm = FileManager.default
let dir = fm.temporaryDirectory.appendingPathComponent("store-\(UUID().uuidString)", isDirectory: true)
defer { try? fm.removeItem(at: dir) }
try! fm.createDirectory(at: dir, withIntermediateDirectories: true)
func text(_ name: String) -> String? { (try? Data(contentsOf: dir.appendingPathComponent(name))).flatMap { String(data: $0, encoding: .utf8) } }
func names() -> [String] { ((try? fm.contentsOfDirectory(atPath: dir.path)) ?? []).sorted() }
func num(_ v: Any) -> Double { (v as? NSNumber)?.doubleValue ?? (v as? Double) ?? Double(v as? Int ?? -1) }

// R4：切断の時刻を、記録の控えといっしょに残す
let id = 1_798_102_800_000.0
let rows: [[Any]] = [[id, "A", 167, 0], [id + 900, "B", 128, 0]]
RecordFiles.save(id, rows: rows, cuts: ["A": [[0, id + 9000]]], in: dir)
ok(names() == ["1798102800000.cuts.json", "1798102800000.json"], "控えは、心拍の行と切断の時刻の2つ → \(names())")
if case .rows(let r, let c) = RecordFiles.load(id, in: dir) {
    ok(r.count == 2 && num(r[0][2]) == 167 && r[1][1] as? String == "B", "開き直しても心拍の行が読める")
    ok(c?["A"] == [[0, id + 9000]] && c?["B"] == nil, "開き直しても、切れた選手の切断の時刻だけが読める")
} else { ok(false, "開き直しても心拍の行が読める"); ok(false, "開き直しても、切れた選手の切断の時刻だけが読める") }
let plain = (try? JSONSerialization.jsonObject(with: Data(text("1798102800000.json")!.utf8))) as? [[Any]]
ok(plain?.count == 2 && plain?[0].count == 4, "心拍の行の形はこれまでと同じ（前の版のアプリも読める）")
RecordFiles.save(id + 1, rows: rows, cuts: [:], in: dir)
if case .rows(_, let c) = RecordFiles.load(id + 1, in: dir) { ok(c != nil && c!.isEmpty, "切断がなければ「切断なし」と分かる") } else { ok(false, "切断がなければ「切断なし」と分かる") }
try! Data("[[1,\"A\",90,0]]".utf8).write(to: dir.appendingPathComponent("1798102800005.json"))
if case .rows(let r, let c) = RecordFiles.load(id + 5, in: dir) { ok(r.count == 1 && c == nil, "前の版の控え（切断の時刻なし）も読め、「分からない」になる") } else { ok(false, "前の版の控え（切断の時刻なし）も読め、「分からない」になる") }
try! Data("{こわれた".utf8).write(to: dir.appendingPathComponent("1798102800000.cuts.json"))
if case .rows(let r, let c) = RecordFiles.load(id, in: dir) { ok(r.count == 2 && c == nil, "切断の時刻が壊れていても、心拍の行は読める") } else { ok(false, "切断の時刻が壊れていても、心拍の行は読める") }
try! Data("[[1,".utf8).write(to: dir.appendingPathComponent("1798102800006.json"))
if case .unreadable = RecordFiles.load(id + 6, in: dir) { ok(true, "心拍の行が読めないときは「残っていない」としない") } else { ok(false, "心拍の行が読めないときは「残っていない」としない") }
if case .none = RecordFiles.load(id + 7, in: dir) { ok(true, "控えがなければ「残っていない」") } else { ok(false, "控えがなければ「残っていない」") }
RecordFiles.remove(id, in: dir)
ok(!names().contains { $0.hasPrefix("1798102800000.") } && names().contains("1798102800001.json"), "片づけると、その記録の2つだけが消える")
RecordFiles.save(-1, rows: rows, cuts: [:], in: dir); RecordFiles.save(1e16, rows: rows, cuts: [:], in: dir)
ok(!names().contains { $0.hasPrefix("-") || $0.hasPrefix("1000") }, "おかしな番号では書かない")

// R1：iCloud の同じ名前のファイルを、中身を確かめずに置きかえない
let u = dir.appendingPathComponent("1798102800000__1798102868001.json"), new = Data("[171,168,155]".utf8), best = Data("[171,168,155,130]".utf8)
ok(RecordFiles.write(new, to: u) == .ok && text(u.lastPathComponent) == "[171,168,155]", "ない名前には書く")
ok(RecordFiles.write(new, to: u) == .ok, "同じ中身がもうあるなら、書けたことにする")
try! best.write(to: u)
ok(RecordFiles.write(new, to: u) == .taken && text(u.lastPathComponent) == "[171,168,155,130]", "中身が違えば書かず、4行目の130が残る")
let v = dir.appendingPathComponent("1798102800000__1798102868002.json")
try! Data().write(to: dir.appendingPathComponent(".1798102800000__1798102868002.json.icloud"))
ok(RecordFiles.write(new, to: v) == .taken && text(v.lastPathComponent) == nil, "まだ届いていないファイルの場所にも書かない")
let d = dir.appendingPathComponent("1798102800000__1798102869000.del")
ok(RecordFiles.write(Data(), to: d) == .ok && RecordFiles.write(Data(), to: d) == .ok, "消した印は、何度書いても同じ")
ok(RecordFiles.write(new, to: dir.appendingPathComponent("ない/a__1.json")) == .failed, "書けなかったことが分かる")

print(bad == 0 ? "ALL PASSED" : "\(bad) FAILED")
exit(bad == 0 ? 0 : 1)
