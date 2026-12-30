import Foundation
import CoreBluetooth

/// 画面（JavaScript）へイベントを送る相手
protocol HeartRateEvents: AnyObject {
    func emit(_ event: [String: Any])
}

/// Bluetooth の標準心拍プロファイル（0x180D / 0x2A37）で心拍計とつなぐ。
/// Info.plist の UIBackgroundModes = bluetooth-central により、画面を消しても受信が続く。
/// 記録中は受け取った心拍をここにためておき、画面に戻ったときに JavaScript がまとめて受け取る。
final class HeartRateManager: NSObject, CBCentralManagerDelegate, CBPeripheralDelegate {
    static let hrService = CBUUID(string: "180D")
    static let hrMeasurement = CBUUID(string: "2A37")
    static let batteryService = CBUUID(string: "180F")
    static let batteryLevel = CBUUID(string: "2A19")

    private let wantedKey = "hr.wantedPeripherals"
    private let namesKey = "hr.peripheralNames"

    weak var events: HeartRateEvents?
    /// 心拍が届くたび・接続状態が変わるたびに呼ぶ（小窓用。裏にいても呼ばれる）
    var onHeartRate: ((String, Int, Bool?) -> Void)?
    var onState: ((String, String) -> Void)?
    private var central: CBCentralManager!
    private var peripherals: [UUID: CBPeripheral] = [:]   // つないでいる（つなごうとしている）心拍計
    private var discovered: [UUID: CBPeripheral] = [:]    // 探して見つかった心拍計
    private var wanted = Set<UUID>()                       // 使う心拍計（切れたら自動でつなぎ直す）
    private var names: [String: String] = [:]
    private var scanning = false
    /// 接続番号：切れるたびに増やす。画面を離れている間に「切断 → 再接続」が終わっていても、
    /// 画面側が番号の違いで気づき、前の接続の心拍を使わないようにする
    private var links: [UUID: Int] = [:]
    /// それぞれの接続が切れた時刻 [接続番号, 時刻(ミリ秒)]（新しい10回分）。切れたあとに画面側が前の心拍を使い回していないか、確かめるのに使う
    private var ends: [UUID: [[Double]]] = [:]

    private func cutLink(_ id: UUID) {
        let link = links[id] ?? 0
        ends[id, default: []].append([Double(link), (Date().timeIntervalSince1970 * 1000).rounded(.down)])
        if let n = ends[id]?.count, n > 10 { ends[id]?.removeFirst(n - 10) }
        links[id] = link + 1
    }

    /// 画面が最後に「今の状態を教えて」と聞いた番号。画面側が、離れる前に作られた古い知らせを見分けるのに使う
    private var syncSeq = 0

    /// 記録ごとの心拍。番号は記録の開始時刻（ミリ秒）。停止しても、画面側が「保存した」と言うまで消さない
    private struct Buffer {
        var end: Double?          // 停止した時刻（記録中は nil）
        var samples: [[Any]] = [] // [時刻(ミリ秒), 心拍計ID, 心拍数, 接続番号]
        var cuts: [String: [[Double]]] = [:]   // 停止した時点で分かっていた、それぞれの接続が切れた時刻
    }
    private var buffers: [Double: Buffer] = [:]
    private var current: Double?
    /// 停止したのに画面側が受け取り終えていない分は、アプリが閉じられても残るようにファイルにも置く
    private let fileQueue = DispatchQueue(label: "hr.recordings")
    private var misses: [Double: Int] = [:]   // 控えを続けて読めなかった回数

    override init() {
        super.init()
        let defaults = UserDefaults.standard
        wanted = Set((defaults.stringArray(forKey: wantedKey) ?? []).compactMap(UUID.init(uuidString:)))
        names = defaults.dictionary(forKey: namesKey) as? [String: String] ?? [:]
        central = CBCentralManager(delegate: self, queue: nil)
    }

    private func save() {
        UserDefaults.standard.set(wanted.map { $0.uuidString }, forKey: wantedKey)
        UserDefaults.standard.set(names, forKey: namesKey)
    }

    private func displayName(_ p: CBPeripheral?, _ id: UUID) -> String {
        if let n = p?.name, !n.isEmpty { return n }
        return names[id.uuidString] ?? "心拍計"
    }

    private func emitState(_ id: UUID, _ state: String) {
        onState?(id.uuidString, state)
        events?.emit(["type": "state", "id": id.uuidString,
                      "name": displayName(peripherals[id], id), "state": state, "link": links[id] ?? 0,
                      "ends": ends[id] ?? [], "seq": syncSeq])
    }

    private static func stateName(_ s: CBManagerState) -> String {
        switch s {
        case .poweredOn: return "poweredOn"
        case .poweredOff: return "poweredOff"
        case .unauthorized: return "unauthorized"
        case .unsupported: return "unsupported"
        case .resetting: return "resetting"
        default: return "unknown"
        }
    }

    // MARK: - 画面からの命令

    /// 画面を開いた・戻ったときに、今の状態をまとめて送る
    func sync(seq: Int?) {
        if let seq = seq { syncSeq = seq }
        events?.emit(["type": "bt", "state": Self.stateName(central.state)])
        for id in wanted {
            let connected = peripherals[id]?.state == .connected
            emitState(id, connected ? "connected" : "connecting")
        }
    }

    func startScan() {
        scanning = true
        // 探す画面に、Bluetooth が使えない理由を出せるように、今の状態を先に知らせる（使えるようになったら自動で探し直す）
        events?.emit(["type": "bt", "state": Self.stateName(central.state)])
        guard central.state == .poweredOn else { return }
        central.scanForPeripherals(withServices: [Self.hrService], options: nil)
        // ほかのアプリなどで既につながっている心拍計も候補に出す
        for p in central.retrieveConnectedPeripherals(withServices: [Self.hrService]) {
            discovered[p.identifier] = p
            events?.emit(["type": "found", "id": p.identifier.uuidString, "name": displayName(p, p.identifier)])
        }
    }

    func stopScan() {
        scanning = false
        if central.state == .poweredOn { central.stopScan() }
    }

    func connect(_ idString: String) {
        guard let id = UUID(uuidString: idString) else { return }
        wanted.insert(id)
        save()
        connect(id)
    }

    private func connect(_ id: UUID) {
        guard central.state == .poweredOn else { return }
        guard let p = peripherals[id] ?? discovered[id]
                ?? central.retrievePeripherals(withIdentifiers: [id]).first else { return }
        peripherals[id] = p
        p.delegate = self
        if let n = p.name, !n.isEmpty { names[id.uuidString] = n; save() }
        if p.state == .connected {
            emitState(id, "connected")
            p.discoverServices([Self.hrService, Self.batteryService])
            return
        }
        emitState(id, "connecting")
        // connect は時間切れにならないので、圏外でも戻ってきたら自動でつながる
        central.connect(p, options: nil)
    }

    func forget(_ idString: String) {
        guard let id = UUID(uuidString: idString) else { return }
        wanted.remove(id)
        names.removeValue(forKey: idString)
        save()
        if let p = peripherals.removeValue(forKey: id) { central.cancelPeripheralConnection(p) }
        onState?(idString, "forgotten")
        events?.emit(["type": "state", "id": idString, "state": "forgotten"])
    }

    /// 記録を始める。前の記録のうち、停止して受け取りを待っているものは残す
    func startRecording(id: Double) {
        if let old = current { buffers[old] = nil }   // 停止されないまま残っていた分（画面が読み直されたときなど）
        current = id
        buffers[id] = Buffer()
    }

    /// 記録を止める。keep：画面側がまだ全部を受け取っていない（recordingDone まで残す）
    func stopRecording(id: Double, end: Double, keep: Bool) {
        if current == id { current = nil }
        guard keep, var buffer = buffers[id] else { buffers[id] = nil; return }
        buffer.end = end
        buffer.samples.removeAll { ($0.first as? Double ?? 0) > end }
        buffer.cuts = cutTimes()
        buffers[id] = buffer
        store(id, wait: 5)
    }

    /// 停止した記録の控えを、ファイルに残す。心拍の行と切断の時刻の両方を書けたと確かめるまで、間をあけてやり直す。
    /// 切断の時刻は、ファイルとは別の所（UserDefaults）にも写しを置く：片方がなくなっても、切れる前の心拍の使い回しを見分けられるように
    private func store(_ id: Double, wait: Double) {
        guard RecordFiles.usable(id), let buffer = buffers[id], let end = buffer.end else { return }   // 受け取り終えた
        if let copy = RecordFiles.pack(cuts: buffer.cuts, end: end) { UserDefaults.standard.set(copy, forKey: Self.copyKey(id)) }
        let rows = buffer.samples, cuts = buffer.cuts
        fileQueue.async { [weak self] in
            if let dir = Self.folder, RecordFiles.save(id, rows: rows, cuts: cuts, end: end, in: dir) { return }
            DispatchQueue.main.asyncAfter(deadline: .now() + wait) { self?.store(id, wait: min(60, wait * 2)) }
        }
    }

    private static func copyKey(_ id: Double) -> String { "hr.cuts.\(Int64(id))" }

    /// 接続番号はアプリを開き直すと 0 に戻るので、切断の時刻は記録といっしょに残す
    private func cutTimes() -> [String: [[Double]]] {
        Dictionary(uniqueKeysWithValues: ends.map { ($0.key.uuidString, $0.value) })
    }

    /// 画面側が保存し終えた（または記録を消した）
    func recordingDone(id: Double) {
        guard current != id else { return }
        buffers[id] = nil
        if RecordFiles.usable(id) { UserDefaults.standard.removeObject(forKey: Self.copyKey(id)) }
        fileQueue.async { if let dir = Self.folder { RecordFiles.remove(id, in: dir) } }
    }

    /// その記録の心拍と、切断の時刻。ファイルがいま読めないだけなら nil
    func samples(of id: Double) -> RecordFiles.Answer? {
        if let buffer = buffers[id] {
            return RecordFiles.Answer(known: true, rows: buffer.samples, cuts: buffer.end == nil ? cutTimes() : buffer.cuts, end: buffer.end)
        }
        guard RecordFiles.usable(id) else { return RecordFiles.Answer(known: false) }
        let copy = UserDefaults.standard.data(forKey: Self.copyKey(id))
        let tries = misses[id] ?? 0
        let found = fileQueue.sync { Self.folder.map { RecordFiles.answer(id, copy: copy, giveUp: tries >= 10, in: $0) } ?? RecordFiles.Answer(known: false) }
        misses[id] = found == nil ? tries + 1 : nil
        return found
    }

    private static var folder: URL? {
        FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask).first?
            .appendingPathComponent("recordings", isDirectory: true)
    }

    // MARK: - CBCentralManagerDelegate

    func centralManagerDidUpdateState(_ c: CBCentralManager) {
        events?.emit(["type": "bt", "state": Self.stateName(c.state)])
        guard c.state == .poweredOn else {
            // Bluetooth 全体が止まると、心拍計ごとの切断の知らせが来ないことがある。小窓にも前の心拍を残さない
            for id in wanted {
                cutLink(id)
                onState?(id.uuidString, "reconnecting")
            }
            return
        }
        for id in wanted where peripherals[id]?.state != .connected { connect(id) }
        if scanning { startScan() }
    }

    func centralManager(_ c: CBCentralManager, didDiscover p: CBPeripheral,
                        advertisementData: [String: Any], rssi RSSI: NSNumber) {
        discovered[p.identifier] = p
        let adName = advertisementData[CBAdvertisementDataLocalNameKey] as? String
        let name = p.name ?? adName ?? "心拍計"
        events?.emit(["type": "found", "id": p.identifier.uuidString, "name": name, "rssi": RSSI.intValue])
    }

    func centralManager(_ c: CBCentralManager, didConnect p: CBPeripheral) {
        emitState(p.identifier, "connected")
        p.delegate = self
        p.discoverServices([Self.hrService, Self.batteryService])
    }

    func centralManager(_ c: CBCentralManager, didFailToConnect p: CBPeripheral, error: Error?) {
        guard wanted.contains(p.identifier) else { return }
        emitState(p.identifier, "reconnecting")
        DispatchQueue.main.asyncAfter(deadline: .now() + 2) { [weak self] in self?.connect(p.identifier) }
    }

    func centralManager(_ c: CBCentralManager, didDisconnectPeripheral p: CBPeripheral, error: Error?) {
        cutLink(p.identifier)
        guard wanted.contains(p.identifier) else { return }
        emitState(p.identifier, "reconnecting")
        c.connect(p, options: nil)
    }

    // MARK: - CBPeripheralDelegate

    func peripheral(_ p: CBPeripheral, didDiscoverServices error: Error?) {
        for s in p.services ?? [] {
            if s.uuid == Self.hrService { p.discoverCharacteristics([Self.hrMeasurement], for: s) }
            if s.uuid == Self.batteryService { p.discoverCharacteristics([Self.batteryLevel], for: s) }
        }
    }

    func peripheral(_ p: CBPeripheral, didDiscoverCharacteristicsFor s: CBService, error: Error?) {
        for ch in s.characteristics ?? [] {
            if ch.uuid == Self.hrMeasurement { p.setNotifyValue(true, for: ch) }
            if ch.uuid == Self.batteryLevel {
                p.readValue(for: ch)
                if ch.properties.contains(.notify) { p.setNotifyValue(true, for: ch) }
            }
        }
    }

    func peripheral(_ p: CBPeripheral, didUpdateValueFor ch: CBCharacteristic, error: Error?) {
        guard let data = ch.value else { return }
        let id = p.identifier.uuidString
        if ch.uuid == Self.batteryLevel, let level = data.first {
            events?.emit(["type": "battery", "id": id, "level": Int(level)])
            return
        }
        guard ch.uuid == Self.hrMeasurement, let m = Self.parse(data) else { return }
        onHeartRate?(id, m.bpm, m.contact)
        let now = (Date().timeIntervalSince1970 * 1000).rounded(.down)
        let link = links[p.identifier] ?? 0
        if let current = current {
            buffers[current]?.samples.append([now, id, m.bpm, link])
        }
        events?.emit(["type": "hr", "id": id, "bpm": m.bpm, "link": link, "seq": syncSeq, "t": now,
                      "contact": m.contact.map { $0 as Any } ?? NSNull(), "rr": m.rr])
    }

    /// Heart Rate Measurement（0x2A37）の中身を読む
    static func parse(_ data: Data) -> (bpm: Int, contact: Bool?, rr: [Double])? {
        let b = [UInt8](data)
        guard b.count >= 2 else { return nil }
        let flags = b[0]
        let is16 = flags & 0x01 != 0
        var i = 1
        let bpm: Int
        if is16 {
            guard b.count >= 3 else { return nil }
            bpm = Int(b[1]) | Int(b[2]) << 8
            i = 3
        } else {
            bpm = Int(b[1])
            i = 2
        }
        let contact: Bool? = flags & 0x04 != 0 ? (flags & 0x02 != 0) : nil
        if flags & 0x08 != 0 { i += 2 }   // 消費エネルギー（使わない）
        var rr: [Double] = []
        if flags & 0x10 != 0 {
            while i + 1 < b.count {
                rr.append(Double(Int(b[i]) | Int(b[i + 1]) << 8) / 1024 * 1000)
                i += 2
            }
        }
        return (bpm, contact, rr)
    }
}
