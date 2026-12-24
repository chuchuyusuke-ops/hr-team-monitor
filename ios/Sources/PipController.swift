import UIKit
import AVKit
import AVFoundation
import CoreMedia

/// 小窓（ピクチャ・イン・ピクチャ）：ほかのアプリを使っている間も、心拍とタイマーを画面のすみに小さく出す。
/// 設定でオンにしたときだけ動く。心拍計かタイマーがあるときだけ、ホームに戻ると自動で小窓になる。
/// 心拍と接続状態は HeartRateManager から直接受け取り、絵は iPhone 側で描く（裏では画面の JavaScript が止まるため）。
/// 小窓の中では音は鳴らさない（タイマーの声・音は画面側の担当。裏では鳴らないことがある）。
///
/// 審査などで小窓を外したいときは、ビルド時に NO_PIP を付ける（ios/disable-pip.sh）。
/// そのときは supported が false になり、設定に小窓の項目も出ない。
final class PipController: NSObject, AVPictureInPictureControllerDelegate, AVPictureInPictureSampleBufferPlaybackDelegate {
    struct Athlete { let id: String; let name: String; let max: Double }
    struct TimerState {
        let mode: String; let acc: Double; let startAt: Double; let running: Bool
        let total: Double; let work: Double; let rest: Double; let swap: Double; let sets: Int; let people: Int
        let prog: Program?
    }
    /// プログラムタイマーの設定（時間はミリ秒）
    struct Program {
        let people: Int; let reps: Int; let ex: Int; let sets: Int
        let work: Double; let swap: Double; let restEx: Double; let restSet: Double; let names: [String]

        init?(_ d: [String: Any]?) {
            guard let d = d else { return nil }
            let n = { (k: String) in (d[k] as? NSNumber)?.doubleValue ?? 0 }
            let count = { (k: String, hi: Double) in Int(min(hi, max(1, n(k)))) }
            people = count("people", 8); reps = count("reps", 99); ex = count("ex", 20); sets = count("sets", 99)
            work = n("work"); swap = max(0, n("swap")); restEx = max(0, n("restEx")); restSet = max(0, n("restSet"))
            names = ((d["names"] as? [Any]) ?? []).map { String((($0 as? String) ?? "").prefix(30)) }
            if work <= 0 { return nil }
        }
        enum Phase { case work, swap, exercise, set }
        /// 画面（index.html の progAt）と同じ計算。終わっていれば nil
        func progress(_ elapsed: Double) -> (phase: Phase, set: Int, ex: Int, turn: Int, rem: Double)? {
            let turns = people * reps
            let exLen = Double(turns) * work + Double(turns - 1) * swap
            let setLen = Double(ex) * exLen + Double(ex - 1) * restEx
            let e = max(0, elapsed)
            if e >= Double(sets) * setLen + Double(sets - 1) * restSet { return nil }
            let s = Int(e / (setLen + restSet)), a = e - Double(s) * (setLen + restSet)
            if a >= setLen { return (.set, s, ex - 1, turns - 1, setLen + restSet - a) }
            let x = min(ex - 1, Int(a / (exLen + restEx))), b = a - Double(x) * (exLen + restEx)
            if b >= exLen { return (.exercise, s, x, turns - 1, exLen + restEx - b) }
            let k = Int(b / (work + swap)), c = b - Double(k) * (work + swap)
            return c >= work ? (.swap, s, x, k, work + swap - c) : (.work, s, x, k, work - c)
        }
        func title(_ i: Int) -> String {
            let name = i < names.count ? names[i] : ""
            return "第\(i + 1)種目" + (name.isEmpty ? "" : "　" + name)
        }
    }
    /// 心拍計ごとの最新の状態
    private struct Live { var bpm = 0; var at: Date?; var contact: Bool?; var state = "connecting" }

    /// 画面（JavaScript）に状態を知らせる
    var onEvent: (([String: Any]) -> Void)?

    private var enabled = false            // 設定のオン・オフ
    private var athletes: [Athlete] = []
    private var timer: TimerState?
    private var live: [String: Live] = [:]

    private let host = UIView()
    private let layer = AVSampleBufferDisplayLayer()
    private var pip: AVPictureInPictureController?
    private var possibleObs: NSKeyValueObservation?
    private var tick: Timer?
    private var tickInterval: TimeInterval = 0
    private var audioActive = false
    private var savedAudio: (AVAudioSession.Category, AVAudioSession.Mode, AVAudioSession.CategoryOptions)?
    private var lastError: String?
    private let size = CGSize(width: 640, height: 360)

    static var supported: Bool {
        #if NO_PIP
        return false
        #else
        return AVPictureInPictureController.isPictureInPictureSupported()
        #endif
    }

    /// 心拍計もタイマーもないときは小窓を出さない
    private var hasContent: Bool { !athletes.isEmpty || timer != nil }
    private var prepared: Bool { enabled && hasContent }
    private var isActive: Bool { pip?.isPictureInPictureActive == true }

    /// 画面に置く（小窓の元になる見えない小さな板）
    func attach(to view: UIView) {
        host.frame = CGRect(x: 0, y: 0, width: 2, height: 2)
        host.isUserInteractionEnabled = false
        host.alpha = 0.02
        layer.frame = host.bounds
        layer.videoGravity = .resizeAspect
        host.layer.addSublayer(layer)
        view.addSubview(host)
        let nc = NotificationCenter.default
        nc.addObserver(self, selector: #selector(appWillResign), name: UIApplication.willResignActiveNotification, object: nil)
        nc.addObserver(self, selector: #selector(appDidEnterBackground), name: UIApplication.didEnterBackgroundNotification, object: nil)
        nc.addObserver(self, selector: #selector(appDidBecomeActive), name: UIApplication.didBecomeActiveNotification, object: nil)
        nc.addObserver(self, selector: #selector(audioInterrupted(_:)), name: AVAudioSession.interruptionNotification, object: nil)
        nc.addObserver(self, selector: #selector(mediaReset), name: AVAudioSession.mediaServicesWereResetNotification, object: nil)
    }

    // MARK: - 画面（JavaScript）から

    func configure(_ body: [String: Any]) {
        let on = ((body["on"] as? Bool) ?? false) && Self.supported
        athletes = ((body["athletes"] as? [[String: Any]]) ?? []).prefix(30).compactMap { d in
            guard let id = d["id"] as? String, !id.isEmpty else { return nil }
            let name = String((d["name"] as? String ?? "名無し").prefix(20))
            let mx = (d["max"] as? NSNumber)?.doubleValue ?? 190
            return Athlete(id: id, name: name, max: (60...300).contains(mx) ? mx : 190)
        }
        // 使わなくなった心拍計の記録は捨てる
        let ids = Set(athletes.map { $0.id })
        live = live.filter { ids.contains($0.key) }
        if let t = body["timer"] as? [String: Any], let mode = t["mode"] as? String {
            let n = { (k: String) in (t[k] as? NSNumber)?.doubleValue ?? 0 }
            timer = TimerState(mode: mode, acc: n("acc"), startAt: n("startAt"), running: (t["running"] as? Bool) ?? false,
                               total: n("total"), work: n("work"), rest: n("rest"), swap: n("swap"),
                               sets: max(1, Int(n("sets"))), people: max(1, Int(n("people"))),
                               prog: Program(t["prog"] as? [String: Any]))
        } else {
            timer = nil
        }
        enabled = on
        update()
    }

    /// 手動で小窓を出す（設定の「いま小窓を出す」）
    func startNow() {
        guard prepared, let c = pip else { lastError = "心拍計かタイマーがあるときに出せます"; report(); return }
        guard c.isPictureInPicturePossible else { lastError = "いまは小窓を出せません。少し待ってからもう一度お試しください"; report(); return }
        render()
        c.startPictureInPicture()
    }

    /// 心拍計から届いた心拍（裏にいても届く）
    func heartRate(id: String, bpm: Int, contact: Bool?) {
        var l = live[id] ?? Live()
        l.bpm = bpm; l.at = Date(); l.contact = contact; l.state = "connected"
        live[id] = l
    }

    /// 心拍計の接続状態（connecting / connected / reconnecting / forgotten）
    func connection(id: String, state: String) {
        if state == "forgotten" { live.removeValue(forKey: id); return }
        var l = live[id] ?? Live()
        l.state = state
        // 切れたら前の心拍を使わない。つなぎ直しても、新しい心拍が届くまでは数字を出さない
        if state != "connected" { l.bpm = 0; l.at = nil; l.contact = nil }
        live[id] = l
    }

    // MARK: - 準備・片付け

    /// 設定と中身に合わせて、音声セッション・小窓・描く間隔をそろえる
    private func update() {
        if prepared {
            if !audioActive { activateAudio() }
            if pip == nil { makeController() }
            pip?.canStartPictureInPictureAutomaticallyFromInline = audioActive
        } else {
            pip?.canStartPictureInPictureAutomaticallyFromInline = false
            if isActive { pip?.stopPictureInPicture() }
            if !enabled { teardown() } else { deactivateAudio() }
        }
        retime()
        report()
    }

    private func makeController() {
        let source = AVPictureInPictureController.ContentSource(sampleBufferDisplayLayer: layer, playbackDelegate: self)
        let c = AVPictureInPictureController(contentSource: source)
        c.delegate = self
        c.requiresLinearPlayback = true   // 早送りボタンを出さない
        possibleObs = c.observe(\.isPictureInPicturePossible, options: [.new]) { [weak self] _, _ in
            DispatchQueue.main.async { self?.report() }
        }
        pip = c
        render()
    }

    private func teardown() {
        possibleObs = nil
        if isActive { pip?.stopPictureInPicture() }
        pip = nil
        layer.flushAndRemoveImage()
        live.removeAll()
        deactivateAudio()
    }

    /// 描く間隔：小窓を出しているとき 0.5 秒、アプリを開いていて準備中は 2 秒（自動で出すための絵を用意）、それ以外は描かない
    private func retime() {
        let app = UIApplication.shared.applicationState
        let want: TimeInterval = !prepared ? 0 : isActive ? 0.5 : app == .active ? 2 : 0
        guard want != tickInterval else { return }
        tick?.invalidate(); tick = nil
        tickInterval = want
        guard want > 0 else { return }
        let t = Timer(timeInterval: want, repeats: true) { [weak self] _ in self?.render() }
        RunLoop.main.add(t, forMode: .common)
        tick = t
    }

    private func report() {
        var ev: [String: Any] = ["type": "pipState", "supported": Self.supported, "on": enabled, "content": hasContent,
                                 "possible": pip?.isPictureInPicturePossible ?? false, "active": isActive, "audio": audioActive]
        if let e = lastError { ev["error"] = e }
        onEvent?(ev)
    }

    // MARK: - 音声セッション（小窓には「再生中」の音声セッションが要る）

    private func activateAudio() {
        let s = AVAudioSession.sharedInstance()
        if savedAudio == nil { savedAudio = (s.category, s.mode, s.categoryOptions) }
        do {
            try s.setCategory(.playback, mode: .default, options: [.mixWithOthers])   // ほかのアプリの音楽は止めない
            try s.setActive(true)
            audioActive = true
            lastError = nil
        } catch {
            audioActive = false
            lastError = "小窓の準備ができませんでした（音声の設定）"
            NSLog("PiP audio session error: \(error)")
        }
    }

    /// 元の音声の設定に戻す（マナーモードの扱いも元どおりになる）
    private func deactivateAudio() {
        let s = AVAudioSession.sharedInstance()
        if audioActive {
            do { try s.setActive(false, options: [.notifyOthersOnDeactivation]) } catch { NSLog("PiP audio deactivate error: \(error)") }
            audioActive = false
        }
        if let o = savedAudio {
            do { try s.setCategory(o.0, mode: o.1, options: o.2) } catch { NSLog("PiP audio restore error: \(error)") }
            savedAudio = nil
        }
    }

    @objc private func audioInterrupted(_ n: Notification) {
        guard let raw = n.userInfo?[AVAudioSessionInterruptionTypeKey] as? UInt,
              let type = AVAudioSession.InterruptionType(rawValue: raw) else { return }
        if type == .began { audioActive = false }
        else if prepared {   // 電話などが終わったら準備し直す
            activateAudio()
            pip?.canStartPictureInPictureAutomaticallyFromInline = audioActive
            report()
        }
    }

    @objc private func mediaReset() {
        audioActive = false; savedAudio = nil
        possibleObs = nil; pip = nil
        update()
    }

    // MARK: - アプリの出入り

    @objc private func appWillResign() { if prepared { render() } }   // 自動で小窓になる直前に新しい絵を用意
    @objc private func appDidEnterBackground() { retime() }
    @objc private func appDidBecomeActive() {
        if isActive { pip?.stopPictureInPicture() }   // アプリに戻ったら小窓は閉じる
        retime(); report()
    }

    // MARK: - 描く

    private func render() {
        guard prepared else { return }
        if layer.status == .failed { layer.flush() }
        guard let sample = makeFrame() else { return }
        layer.enqueue(sample)
    }

    private static func color(_ hex: UInt32) -> UIColor {
        UIColor(red: CGFloat(hex >> 16 & 0xff) / 255, green: CGFloat(hex >> 8 & 0xff) / 255, blue: CGFloat(hex & 0xff) / 255, alpha: 1)
    }
    private static let textColor = color(0x351927)
    private static let mutedColor = color(0x8a6f7b)
    private static let zoneColors: [UInt32] = [0xffffff, 0x74bdf5, 0x6ad6a3, 0xffd84a, 0xffa766, 0xff7ba3]

    private static func zone(_ bpm: Int, _ max: Double) -> Int {
        guard bpm > 0 else { return 0 }
        let p = Double(bpm) / max
        return p >= 0.9 ? 5 : p >= 0.8 ? 4 : p >= 0.7 ? 3 : p >= 0.6 ? 2 : p >= 0.5 ? 1 : 0
    }

    private static func fmt(_ sec: Int) -> String {
        let s = Swift.max(0, sec), h = s / 3600, m = s / 60 % 60, r = s % 60
        return h > 0 ? String(format: "%d:%02d:%02d", h, m, r) : String(format: "%02d:%02d", m, r)
    }

    /// 画面のタイマー（timerView）と同じ計算。時刻から出すので裏にいてもずれない
    private func timerText() -> (label: String, sub: String, time: String, bg: UIColor)? {
        guard let t = timer else { return nil }
        let e = t.acc + (t.running ? Date().timeIntervalSince1970 * 1000 - t.startAt : 0)
        let work = Self.color(0xffa766), rest = Self.color(0x74bdf5), plain = Self.color(0xf6dbe3)
        let done = ("🏁 おわり", "", "00:00", Self.color(0xddd5f0))
        let paused = t.running ? "" : "（とめています）"
        switch t.mode {
        case "sw":
            return ("⏱ けいか" + paused, "", Self.fmt(Int(e / 1000)), plain)
        case "cd":
            let left = Int(ceil((t.total - e) / 1000))
            return left <= 0 ? done : ("⏳ のこり" + paused, "", Self.fmt(left), plain)
        default:
            if let g = t.prog {
                guard let q = g.progress(e) else { return done }
                let next = q.turn + 1, many = g.people > 1
                let label: String
                switch q.phase {
                case .set: label = "💤 セット間の休憩"
                case .exercise: label = "💤 種目間の休憩"
                case .swap: label = many ? "🔄 交代 → \(next % g.people + 1)人目" : "💤 休憩 → \(next / g.people + 1)回目"
                case .work: label = "🔥 " + (many ? "\(q.turn % g.people + 1)人目" : "練習") + " \(q.turn / g.people + 1)/\(g.reps)回"
                }
                return (label + paused, "\(q.set + 1)/\(g.sets)セット " + g.title(q.ex), Self.fmt(Int(ceil(q.rem / 1000))), q.phase == .work ? work : rest)
            }
            guard t.work > 0 else { return nil }
            if t.people > 1 {
                // 画面（index.html の timerView）と同じ計算：1人 work 秒＋交代 swap 秒（0なら交代なし）
                let cyc = t.work + t.swap, turns = t.sets * t.people
                let total = Double(turns) * t.work + Double(turns - 1) * t.swap
                if e >= total { return done }
                let idx = Int(e / cyc), within = e - Double(idx) * cyc, round = idx / t.people, person = idx % t.people
                if within >= t.work {
                    let left = Int(ceil((cyc - within) / 1000))
                    return ("🔄 交代 → \((person + 1) % t.people + 1)人め" + paused, "", Self.fmt(left), rest)
                }
                let left = Int(ceil((t.work - within) / 1000))
                return ("🔥 \(person + 1)人め・\(round + 1)/\(t.sets)周" + paused, "", Self.fmt(left), work)
            }
            let cycle = t.work + t.rest, total = Double(t.sets) * t.work + Double(t.sets - 1) * t.rest
            if e >= total { return done }
            let set = Int(e / cycle), within = e - Double(set) * cycle, working = within < t.work
            let left = Int(ceil(((working ? t.work : cycle) - within) / 1000))
            return ((working ? "🔥 練習 " : "💤 休憩 ") + "\(set + 1)/\(t.sets)" + paused, "", Self.fmt(left), working ? work : rest)
        }
    }

    private func makeFrame() -> CMSampleBuffer? {
        let w = Int(size.width), h = Int(size.height)
        var pb: CVPixelBuffer?
        let attrs: [CFString: Any] = [kCVPixelBufferCGImageCompatibilityKey: true,
                                      kCVPixelBufferCGBitmapContextCompatibilityKey: true,
                                      kCVPixelBufferIOSurfacePropertiesKey: [:] as [String: Any]]
        guard CVPixelBufferCreate(kCFAllocatorDefault, w, h, kCVPixelFormatType_32BGRA, attrs as CFDictionary, &pb) == kCVReturnSuccess,
              let buf = pb else { return nil }
        CVPixelBufferLockBaseAddress(buf, [])
        guard let ctx = CGContext(data: CVPixelBufferGetBaseAddress(buf), width: w, height: h, bitsPerComponent: 8,
                                  bytesPerRow: CVPixelBufferGetBytesPerRow(buf), space: CGColorSpaceCreateDeviceRGB(),
                                  bitmapInfo: CGImageAlphaInfo.premultipliedFirst.rawValue | CGBitmapInfo.byteOrder32Little.rawValue) else {
            CVPixelBufferUnlockBaseAddress(buf, []); return nil
        }
        ctx.translateBy(x: 0, y: CGFloat(h)); ctx.scaleBy(x: 1, y: -1)   // UIKit と同じ上から下の向きにする
        UIGraphicsPushContext(ctx)
        draw(in: CGRect(origin: .zero, size: size))
        UIGraphicsPopContext()
        CVPixelBufferUnlockBaseAddress(buf, [])

        var fmtDesc: CMVideoFormatDescription?
        CMVideoFormatDescriptionCreateForImageBuffer(allocator: kCFAllocatorDefault, imageBuffer: buf, formatDescriptionOut: &fmtDesc)
        guard let f = fmtDesc else { return nil }
        var timing = CMSampleTimingInfo(duration: CMTime(value: 1, timescale: 2),
                                        presentationTimeStamp: CMClockGetTime(CMClockGetHostTimeClock()), decodeTimeStamp: .invalid)
        var sb: CMSampleBuffer?
        CMSampleBufferCreateReadyWithImageBuffer(allocator: kCFAllocatorDefault, imageBuffer: buf, formatDescription: f,
                                                 sampleTiming: &timing, sampleBufferOut: &sb)
        if let s = sb, let arr = CMSampleBufferGetSampleAttachmentsArray(s, createIfNecessary: true), CFArrayGetCount(arr) > 0 {
            let dict = unsafeBitCast(CFArrayGetValueAtIndex(arr, 0), to: CFMutableDictionary.self)
            CFDictionarySetValue(dict, Unmanaged.passUnretained(kCMSampleAttachmentKey_DisplayImmediately).toOpaque(),
                                 Unmanaged.passUnretained(kCFBooleanTrue).toOpaque())
        }
        return sb
    }

    /// 枠に収まるように文字を小さくして書く（1時間以上のタイマーや「（とめています）」でも切れない）
    private func text(_ s: String, size: CGFloat, weight: UIFont.Weight, mono: Bool = false, _ color: UIColor,
                      in r: CGRect, align: NSTextAlignment = .left, minSize: CGFloat = 10) {
        let p = NSMutableParagraphStyle(); p.alignment = align; p.lineBreakMode = .byTruncatingTail
        var fs = size
        var attrs: [NSAttributedString.Key: Any] = [:]
        while true {
            let font = mono ? UIFont.monospacedDigitSystemFont(ofSize: fs, weight: weight) : UIFont.systemFont(ofSize: fs, weight: weight)
            attrs = [.font: font, .foregroundColor: color, .paragraphStyle: p]
            let sz = (s as NSString).size(withAttributes: attrs)
            if (sz.width <= r.width && sz.height <= r.height) || fs <= minSize { break }
            fs = max(minSize, fs * 0.92)
        }
        let hgt = (s as NSString).size(withAttributes: attrs).height
        (s as NSString).draw(in: CGRect(x: r.minX, y: r.midY - hgt / 2, width: r.width, height: hgt + 2), withAttributes: attrs)
    }

    private func draw(in rect: CGRect) {
        Self.color(0xfff9f6).setFill(); UIRectFill(rect)
        var area = rect.insetBy(dx: 10, dy: 10)
        if let t = timerText() {
            let bar = CGRect(x: area.minX, y: area.minY, width: area.width, height: 96)
            t.bg.setFill(); UIBezierPath(roundedRect: bar, cornerRadius: 18).fill()
            let inner = bar.insetBy(dx: 16, dy: 6)
            let split = inner.divided(atDistance: inner.width * 0.5, from: .minXEdge)
            if t.sub.isEmpty {
                text(t.label, size: 30, weight: .heavy, Self.textColor, in: split.slice.insetBy(dx: 0, dy: 4))
            } else {   // プログラム：上に人・回数、下にセット・種目（長い名前は「…」で切り、時間は隠さない）
                let rows = split.slice.insetBy(dx: 0, dy: 2).divided(atDistance: 46, from: .minYEdge)
                text(t.label, size: 32, weight: .heavy, Self.textColor, in: rows.slice)
                text(t.sub, size: 22, weight: .bold, Self.textColor, in: rows.remainder, minSize: 17)
            }
            text(t.time, size: 76, weight: .heavy, mono: true, Self.textColor, in: split.remainder, align: .right)
            area = CGRect(x: area.minX, y: bar.maxY + 10, width: area.width, height: area.maxY - bar.maxY - 10)
        }
        let list = athletes
        guard !list.isEmpty else {
            if timer == nil { text("心拍計がつながっていません", size: 30, weight: .bold, Self.mutedColor, in: area, align: .center) }
            return
        }
        // 選手の数に合わせて、なるべく大きなマスに並べる
        let n = list.count
        var cols = 1
        var best: CGFloat = 0
        for c in 1...n {
            let rows = Int(ceil(Double(n) / Double(c)))
            let cw = area.width / CGFloat(c), ch = area.height / CGFloat(rows)
            let s = min(cw, ch * 1.6)
            if s > best { best = s; cols = c }
        }
        let rows = Int(ceil(Double(n) / Double(cols)))
        let cw = area.width / CGFloat(cols), ch = area.height / CGFloat(rows)
        let now = Date()
        for (i, a) in list.enumerated() {
            let cell = CGRect(x: area.minX + CGFloat(i % cols) * cw, y: area.minY + CGFloat(i / cols) * ch, width: cw, height: ch).insetBy(dx: 4, dy: 4)
            let l = live[a.id] ?? Live()
            // 画面のタイルと同じ判定：つながっていない・5秒以上届かない → 「--」と状態の文字
            let connected = l.state == "connected"
            let fresh = l.at.map { now.timeIntervalSince($0) <= 5 } ?? false
            let bpm = connected && fresh ? l.bpm : 0
            var note = ""
            if !connected { note = l.state == "reconnecting" ? "再接続中" : "接続中" }
            else if l.at == nil { note = "信号待ち" }
            else if !fresh { note = "信号なし" }
            else if l.contact == false { note = "ズレてる？" }
            let z = Self.zone(bpm, a.max)
            let bg = bpm == 0 ? Self.color(0xddd5f0) : Self.color(Self.zoneColors[z])
            bg.setFill(); UIBezierPath(roundedRect: cell, cornerRadius: min(18, cell.height / 5)).fill()
            let nameH = max(12, min(30, cell.height * 0.22))
            text(a.name, size: nameH, weight: .bold, Self.textColor,
                 in: CGRect(x: cell.minX + 8, y: cell.minY + 4, width: cell.width - 16, height: nameH * 1.3), align: .center)
            let noteH = note.isEmpty ? 0 : max(10, min(22, cell.height * 0.16))
            let bpmRect = CGRect(x: cell.minX + 6, y: cell.minY + nameH * 1.3 + 2, width: cell.width - 12,
                                 height: cell.height - nameH * 1.3 - noteH * 1.3 - 6)
            text(bpm > 0 ? "\(bpm)" : "--", size: max(16, bpmRect.height * 0.85), weight: .heavy, mono: true,
                 bpm > 0 ? Self.textColor : Self.mutedColor, in: bpmRect, align: .center)
            if !note.isEmpty {
                text(note, size: noteH, weight: .bold, Self.textColor,
                     in: CGRect(x: cell.minX + 6, y: cell.maxY - noteH * 1.3 - 4, width: cell.width - 12, height: noteH * 1.3), align: .center)
            }
        }
    }

    // MARK: - AVPictureInPictureSampleBufferPlaybackDelegate（ずっと「再生中」の生放送として扱う）

    func pictureInPictureController(_ c: AVPictureInPictureController, setPlaying playing: Bool) {}
    func pictureInPictureControllerTimeRangeForPlayback(_ c: AVPictureInPictureController) -> CMTimeRange {
        CMTimeRange(start: .negativeInfinity, duration: .positiveInfinity)
    }
    func pictureInPictureControllerIsPlaybackPaused(_ c: AVPictureInPictureController) -> Bool { false }
    func pictureInPictureController(_ c: AVPictureInPictureController, didTransitionToRenderSize newRenderSize: CMVideoDimensions) {}
    func pictureInPictureController(_ c: AVPictureInPictureController, skipByInterval skipInterval: CMTime,
                                    completion completionHandler: @escaping () -> Void) { completionHandler() }

    // MARK: - AVPictureInPictureControllerDelegate（開始・失敗・停止）

    func pictureInPictureControllerDidStartPictureInPicture(_ c: AVPictureInPictureController) {
        lastError = nil; retime(); report()
    }
    func pictureInPictureController(_ c: AVPictureInPictureController, failedToStartPictureInPictureWithError error: Error) {
        NSLog("PiP failed to start: \(error)")
        lastError = "小窓を出せませんでした"
        retime(); report()
    }
    func pictureInPictureControllerDidStopPictureInPicture(_ c: AVPictureInPictureController) {
        retime(); report()   // 小窓を閉じたら、裏では描かない
    }
    func pictureInPictureController(_ c: AVPictureInPictureController,
                                    restoreUserInterfaceForPictureInPictureStopWithCompletionHandler completionHandler: @escaping (Bool) -> Void) {
        completionHandler(true)
    }
}
