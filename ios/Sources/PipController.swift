import UIKit
import AVKit
import AVFoundation
import CoreMedia

/// 小窓（ピクチャ・イン・ピクチャ）：ほかのアプリを使っている間も、心拍とタイマーを画面のすみに小さく出す。
/// 設定でオンにしたときだけ動く。ホームに戻ると自動で小窓になる。
/// 心拍は HeartRateManager から直接受け取り、絵は iPhone 側で描く（裏では画面の JavaScript が止まるため）。
final class PipController: NSObject, AVPictureInPictureControllerDelegate, AVPictureInPictureSampleBufferPlaybackDelegate {
    struct Athlete { let id: String; let name: String; let max: Double }
    struct TimerState {
        let mode: String; let acc: Double; let startAt: Double; let running: Bool
        let total: Double; let work: Double; let rest: Double; let sets: Int; let people: Int
    }

    private(set) var enabled = false
    private var athletes: [Athlete] = []
    private var timer: TimerState?
    private var latest: [String: (bpm: Int, at: Date)] = [:]

    private let host = UIView()
    private let layer = AVSampleBufferDisplayLayer()
    private var pip: AVPictureInPictureController?
    private var tick: Timer?
    private let size = CGSize(width: 640, height: 360)

    static var supported: Bool { AVPictureInPictureController.isPictureInPictureSupported() }

    /// 画面に置く（小窓の元になる見えない小さな板）
    func attach(to view: UIView) {
        host.frame = CGRect(x: 0, y: 0, width: 2, height: 2)
        host.isUserInteractionEnabled = false
        host.alpha = 0.02
        layer.frame = host.bounds
        layer.videoGravity = .resizeAspect
        host.layer.addSublayer(layer)
        view.addSubview(host)
    }

    // MARK: - 画面（JavaScript）から

    func configure(_ body: [String: Any]) {
        let on = (body["on"] as? Bool) ?? false
        athletes = ((body["athletes"] as? [[String: Any]]) ?? []).prefix(30).compactMap { d in
            guard let id = d["id"] as? String, !id.isEmpty else { return nil }
            let name = String((d["name"] as? String ?? "名無し").prefix(20))
            let max = (d["max"] as? NSNumber)?.doubleValue ?? 190
            return Athlete(id: id, name: name, max: (60...300).contains(max) ? max : 190)
        }
        if let t = body["timer"] as? [String: Any], let mode = t["mode"] as? String {
            let n = { (k: String) in (t[k] as? NSNumber)?.doubleValue ?? 0 }
            timer = TimerState(mode: mode, acc: n("acc"), startAt: n("startAt"), running: (t["running"] as? Bool) ?? false,
                               total: n("total"), work: n("work"), rest: n("rest"),
                               sets: max(1, Int(n("sets"))), people: max(1, Int(n("people"))))
        } else {
            timer = nil
        }
        if on != enabled { on ? start() : stop() } else if enabled { render() }
    }

    /// 心拍計から届いた心拍（裏にいても届く）
    func heartRate(id: String, bpm: Int) {
        latest[id] = (bpm, Date())
    }

    // MARK: - オン・オフ

    private func start() {
        guard Self.supported else { return }
        enabled = true
        // 小窓には「再生中」の音声セッションが要る。ほかのアプリの音楽は止めない
        try? AVAudioSession.sharedInstance().setCategory(.playback, mode: .default, options: [.mixWithOthers])
        try? AVAudioSession.sharedInstance().setActive(true)
        if pip == nil {
            let source = AVPictureInPictureController.ContentSource(sampleBufferDisplayLayer: layer, playbackDelegate: self)
            let c = AVPictureInPictureController(contentSource: source)
            c.delegate = self
            c.canStartPictureInPictureAutomaticallyFromInline = true   // ホームに戻ると自動で小窓に
            c.requiresLinearPlayback = true                             // 早送りボタンを出さない
            pip = c
        }
        render()
        tick?.invalidate()
        tick = Timer.scheduledTimer(withTimeInterval: 0.5, repeats: true) { [weak self] _ in self?.render() }
        RunLoop.main.add(tick!, forMode: .common)
    }

    private func stop() {
        enabled = false
        tick?.invalidate(); tick = nil
        if pip?.isPictureInPictureActive == true { pip?.stopPictureInPicture() }
        pip = nil
        layer.flushAndRemoveImage()
        try? AVAudioSession.sharedInstance().setActive(false, options: [.notifyOthersOnDeactivation])
    }

    /// アプリに戻ってきたら小窓は閉じる
    func appBecameActive() {
        if pip?.isPictureInPictureActive == true { pip?.stopPictureInPicture() }
    }

    // MARK: - 描く

    private func render() {
        guard enabled else { return }
        if layer.status == .failed { layer.flush() }
        guard let sample = makeFrame() else { return }
        layer.enqueue(sample)
    }

    private static func color(_ hex: UInt32) -> UIColor {
        UIColor(red: CGFloat(hex >> 16 & 0xff) / 255, green: CGFloat(hex >> 8 & 0xff) / 255, blue: CGFloat(hex & 0xff) / 255, alpha: 1)
    }
    private static let textColor = color(0x351927)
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
    private func timerText() -> (label: String, time: String, bg: UIColor)? {
        guard let t = timer else { return nil }
        let e = t.acc + (t.running ? Date().timeIntervalSince1970 * 1000 - t.startAt : 0)
        let work = Self.color(0xffa766), rest = Self.color(0x74bdf5), plain = Self.color(0xf6dbe3)
        let done = ("🏁 おわり", "00:00", Self.color(0xddd5f0))
        let paused = t.running ? "" : "（とめています）"
        switch t.mode {
        case "sw":
            return ("⏱ けいか" + paused, Self.fmt(Int(e / 1000)), plain)
        case "cd":
            let left = Int(ceil((t.total - e) / 1000))
            return left <= 0 ? done : ("⏳ のこり" + paused, Self.fmt(left), plain)
        default:
            guard t.work > 0 else { return nil }
            if t.people > 1 {
                let total = Double(t.sets * t.people) * t.work
                if e >= total { return done }
                let idx = Int(e / t.work), round = idx / t.people, person = idx % t.people
                let left = Int(ceil((Double(idx + 1) * t.work - e) / 1000))
                return ("🔥 \(person + 1)人め・\(round + 1)/\(t.sets)周" + paused, Self.fmt(left), work)
            }
            let cycle = t.work + t.rest, total = Double(t.sets) * t.work + Double(t.sets - 1) * t.rest
            if e >= total { return done }
            let set = Int(e / cycle), within = e - Double(set) * cycle, working = within < t.work
            let left = Int(ceil(((working ? t.work : cycle) - within) / 1000))
            return ((working ? "🔥 練習 " : "💤 休憩 ") + "\(set + 1)/\(t.sets)" + paused, Self.fmt(left), working ? work : rest)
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

    private func text(_ s: String, _ font: UIFont, _ color: UIColor, in r: CGRect, align: NSTextAlignment = .left) {
        let p = NSMutableParagraphStyle(); p.alignment = align; p.lineBreakMode = .byTruncatingTail
        let attrs: [NSAttributedString.Key: Any] = [.font: font, .foregroundColor: color, .paragraphStyle: p]
        let hgt = (s as NSString).size(withAttributes: attrs).height
        (s as NSString).draw(in: CGRect(x: r.minX, y: r.midY - hgt / 2, width: r.width, height: hgt + 2), withAttributes: attrs)
    }

    private func draw(in rect: CGRect) {
        Self.color(0xfff9f6).setFill(); UIRectFill(rect)
        var area = rect.insetBy(dx: 10, dy: 10)
        if let t = timerText() {
            let bar = CGRect(x: area.minX, y: area.minY, width: area.width, height: 96)
            t.bg.setFill(); UIBezierPath(roundedRect: bar, cornerRadius: 18).fill()
            text(t.label, .systemFont(ofSize: 30, weight: .heavy), Self.textColor, in: bar.insetBy(dx: 18, dy: 0).divided(atDistance: bar.width * 0.55, from: .minXEdge).slice)
            text(t.time, .monospacedDigitSystemFont(ofSize: 76, weight: .heavy), Self.textColor,
                 in: bar.insetBy(dx: 18, dy: 0).divided(atDistance: bar.width * 0.45, from: .maxXEdge).slice, align: .right)
            area = CGRect(x: area.minX, y: bar.maxY + 10, width: area.width, height: area.maxY - bar.maxY - 10)
        }
        let list = athletes
        guard !list.isEmpty else {
            text("心拍計がつながっていません", .systemFont(ofSize: 30, weight: .bold), Self.color(0x8a6f7b), in: area, align: .center)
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
            var bpm = 0
            if let l = latest[a.id], now.timeIntervalSince(l.at) <= 5 { bpm = l.bpm }
            let z = Self.zone(bpm, a.max)
            let bg = bpm == 0 ? Self.color(0xddd5f0) : Self.color(Self.zoneColors[z])
            bg.setFill(); UIBezierPath(roundedRect: cell, cornerRadius: min(18, cell.height / 5)).fill()
            let nameH = max(14, min(30, cell.height * 0.24))
            text(a.name, .systemFont(ofSize: nameH, weight: .bold), Self.textColor,
                 in: CGRect(x: cell.minX + 10, y: cell.minY + 4, width: cell.width - 20, height: nameH * 1.3), align: .center)
            let bpmRect = CGRect(x: cell.minX + 6, y: cell.minY + nameH * 1.3, width: cell.width - 12, height: cell.height - nameH * 1.3 - 4)
            let size = max(18, min(bpmRect.height * 0.8, bpmRect.width / 2.4))
            text(bpm > 0 ? "\(bpm)" : "--", .monospacedDigitSystemFont(ofSize: size, weight: .heavy), Self.textColor, in: bpmRect, align: .center)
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

    // MARK: - AVPictureInPictureControllerDelegate

    func pictureInPictureController(_ c: AVPictureInPictureController,
                                    restoreUserInterfaceForPictureInPictureStopWithCompletionHandler completionHandler: @escaping (Bool) -> Void) {
        completionHandler(true)
    }
}
