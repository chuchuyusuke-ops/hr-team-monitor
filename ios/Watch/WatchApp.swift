import SwiftUI
import WatchConnectivity
import WatchKit

@main
struct PikoheartWatchApp: App {
    @StateObject private var phone = PhoneLink()
    @StateObject private var rally = Rally()
    @Environment(\.scenePhase) private var phase

    var body: some Scene {
        WindowGroup {
            TeamView(phone: phone, rally: rally)
                .onChange(of: phase) {
                    // 手首を下げて画面が暗くなっている間（.inactive）も、動ける間は聞き続ける
                    phone.active = $0 != .background
                    if $0 == .active { phone.keepUntil = max(phone.keepUntil, Date().addingTimeInterval(3)) }
                }
        }
    }
}

/// ラリーの数を数える。アプリを閉じても数は残る（iPhone には送らない・記録には関わらない）
final class Rally: ObservableObject {
    @Published private(set) var count: Int { didSet { UserDefaults.standard.set(count, forKey: "rally") } }
    @Published private(set) var last: Int { didSet { UserDefaults.standard.set(last, forKey: "rallyLast") } }   // 前回の数

    init() {
        count = UserDefaults.standard.integer(forKey: "rally")
        last = UserDefaults.standard.integer(forKey: "rallyLast")
        #if DEBUG
        if CommandLine.arguments.contains(where: { $0.hasPrefix("rally") }) {   // 画面の確認用：18回 → 0に → 24回 → 1つもどす
            count = 0; last = 0
            for _ in 0..<18 { add() }
            clear(); restore(); clear()
            for _ in 0..<24 { add() }
            minus()
        }
        #endif
    }

    func add() { count = min(count + 1, 9999); buzz(.directionUp) }
    func minus() { if count > 0 { count -= 1; buzz(.click) } }
    /// 0にもどす。その前の数は「前回」に残す
    func clear() { if count > 0 { last = count; count = 0; buzz(.click) } }
    /// まちがえて0にしたとき、前回の数から続ける
    func restore() { if count == 0, last > 0 { count = last; last = 0; buzz(.click) } }
    private func buzz(_ kind: WKHapticType) { WKInterfaceDevice.current().play(kind) }
}

struct Person: Equatable {
    var name: String
    var bpm: Int
    var max: Double
    var state: String
    var contact: Bool?
    var measuredAt: Date?   // ウォッチの時計で、いつ測った心拍か

    /// 5秒より前に測った心拍か
    func old(_ now: Date) -> Bool { measuredAt.map { now.timeIntervalSince($0) > 5 } ?? true }

    /// いま出してよい心拍（5秒より前のもの・切れているときは出さない。iPhone の画面と同じ決まり）
    /// keep：手首を下げている間は、5秒を過ぎても最後の数字を残す（古い数字はうすく出す）
    func live(_ now: Date, _ keep: Bool) -> Int? {
        guard state == "connected", bpm > 0, measuredAt != nil, keep || !old(now) else { return nil }
        return bpm
    }
    func note(_ now: Date, _ keep: Bool) -> String {
        if state == "reconnecting" { return "つなぎ直し中" }
        if state != "connected" { return "接続中…" }
        if contact == false { return "ズレてる？" }
        return live(now, keep) == nil ? "信号待ち" : ""
    }
}

/// iPhone に1秒ごとに今の心拍を聞く（アプリを開いている間だけ）
final class PhoneLink: NSObject, ObservableObject, WCSessionDelegate {
    @Published var people: [Person] = []
    @Published var lastReply: Date?
    @Published var reachable = false
    var active = false { didSet { if active { ask() } } }
    var keepUntil = Date.distantPast   // 手首を上げた直後：新しい心拍が届くまでの間も、最後の数字を残す
    private var askedAt: Date?
    private var timer: Timer?

    override init() {
        super.init()
        #if DEBUG
        if let i = CommandLine.arguments.firstIndex(of: "-demo"), i + 1 < CommandLine.arguments.count { demo(CommandLine.arguments[i + 1]); return }
        #endif
        WCSession.default.delegate = self
        WCSession.default.activate()
        timer = Timer.scheduledTimer(withTimeInterval: 1, repeats: true) { [weak self] _ in self?.ask() }
    }

    private func ask() {
        let session = WCSession.default
        let ok = session.activationState == .activated && session.isReachable
        if reachable != ok { reachable = ok }
        guard active, ok else { return }
        // 返事を待っている間は重ねて聞かない（5秒たっても来なければ聞き直す）
        if let t = askedAt, Date().timeIntervalSince(t) < 5 { return }
        let sent = Date()
        askedAt = sent
        session.sendMessage(["cmd": "now"], replyHandler: { [weak self] reply in
            DispatchQueue.main.async {
                guard let self = self, self.askedAt == sent else { return }   // 聞き直したあとに届いた古い返事は使わない
                self.askedAt = nil
                self.take(reply, sent: sent)
            }
        }, errorHandler: { [weak self] _ in
            DispatchQueue.main.async { if self?.askedAt == sent { self?.askedAt = nil } }
        })
    }

    private func take(_ reply: [String: Any], sent: Date) {
        people = ((reply["people"] as? [[String: Any]]) ?? []).prefix(8).map { d in
            // 送った時刻から数える：返事が遅れても、古い心拍を新しく見せない
            let age = (d["age"] as? NSNumber)?.doubleValue
            return Person(name: d["name"] as? String ?? "名無し", bpm: (d["bpm"] as? NSNumber)?.intValue ?? 0,
                          max: (d["max"] as? NSNumber)?.doubleValue ?? 190, state: d["state"] as? String ?? "connecting",
                          contact: d["contact"] as? Bool, measuredAt: age.map { sent.addingTimeInterval(-$0) })
        }
        lastReply = Date()
    }

    func session(_ session: WCSession, activationDidCompleteWith activationState: WCSessionActivationState, error: Error?) {
        DispatchQueue.main.async { [weak self] in self?.ask() }
    }

    #if DEBUG
    /// 画面の確認用（配布版には入らない）
    private func team(_ a: Person, _ b: Person, _ c: Person) -> [Person] {
        let more = [("あおい", 183), ("ゆい", 151), ("りん", 98), ("めい", 72), ("はるか", 140)].map { n, v in
            Person(name: n, bpm: v, max: 190, state: "connected", contact: true, measuredAt: a.measuredAt)
        }
        return [a, b, c] + more
    }

    private func demo(_ name: String) {
        let kind = name.replacingOccurrences(of: "rally", with: "")
        UserDefaults.standard.set(kind == name ? 0 : 1, forKey: "page")
        let far = Date().addingTimeInterval(3600)
        let a = Person(name: "さくら", bpm: 168, max: 190, state: "connected", contact: true, measuredAt: far)
        let b = Person(name: "ひなた", bpm: 124, max: 190, state: "connected", contact: true, measuredAt: far)
        let c = Person(name: "ながいなまえのせんしゅ", bpm: 0, max: 190, state: "reconnecting", contact: nil, measuredAt: nil)
        switch kind {
        case "one": people = [a]
        case "lost": people = [a, c]
        case "none": people = []
        case "four": people = Array(team(a, b, c).prefix(4))
        case "five": people = Array(team(a, b, c).prefix(5))
        case "eight": people = team(a, b, c)
        case "old":   // 手首を下げている間の見え方
            people = team(a, b, c).map { var p = $0; if p.bpm > 0 { p.measuredAt = Date().addingTimeInterval(-60) }; return p }
            keepUntil = far
        case "nophone": return
        default: people = [a, b]
        }
        lastReply = far; reachable = true
    }
    #endif
}

struct TeamView: View {
    @ObservedObject var phone: PhoneLink
    @ObservedObject var rally: Rally
    @Environment(\.isLuminanceReduced) private var dimmed
    @AppStorage("page") private var page = 0   // 最後に見ていた画面をおぼえる

    /// 横にめくる：1枚め＝心拍、2枚め＝心拍とラリーのカウンター
    var body: some View {
        TabView(selection: $page) {
            hearts.tag(0)
            VStack(spacing: 4) {
                strip
                RallyView(rally: rally)
            }
            .padding(.horizontal, 2)
            .tag(1)
        }
        .tabViewStyle(.page)
    }

    /// カウンターの上に出す、小さな心拍（1〜4人は2列、5〜8人は4列）
    private var strip: some View {
        TimelineView(.periodic(from: .now, by: 1)) { context in
            let keep = dimmed || context.date < phone.keepUntil
            let fresh = phone.lastReply.map { keep || context.date.timeIntervalSince($0) <= 8 } ?? false
            let list = fresh ? phone.people : []
            if list.isEmpty {
                Text("心拍はまだ届いていません").font(.system(size: 12, weight: .bold)).foregroundColor(.secondary).frame(height: 30)
            } else {
                let columns = list.count > 4 ? 4 : min(2, list.count)
                VStack(spacing: 2) {
                    ForEach(Array(stride(from: 0, to: list.count, by: columns)), id: \.self) { i in
                        HStack(spacing: 2) {
                            ForEach(i..<(i + columns), id: \.self) { n in
                                if n < list.count { SmallCard(person: list[n], now: context.date, keep: keep, wide: columns == 1, small: true) }
                                else { Color.clear.frame(maxWidth: .infinity, maxHeight: .infinity) }
                            }
                        }
                        .frame(height: 31)
                    }
                }
            }
        }
    }

    private var hearts: some View {
        TimelineView(.periodic(from: .now, by: 1)) { context in
            let keep = dimmed || context.date < phone.keepUntil
            let fresh = phone.lastReply.map { keep || context.date.timeIntervalSince($0) <= 8 } ?? false
            if !fresh {
                message("iphone", phone.reachable ? "iPhoneに\n聞いています…" : "iPhoneの\nぴこは～とを\n開いてください")
            } else if phone.people.isEmpty {
                message("heart.fill", "iPhoneで\n心拍計を\nつないでください")
            } else {
                team(phone.people, context.date, keep).padding(.horizontal, 2)
            }
        }
    }

    /// 1〜2人：大きなカード。3〜4人：1人1行。5〜8人：2列（3人以上は名前と心拍数だけ）
    @ViewBuilder private func team(_ list: [Person], _ now: Date, _ keep: Bool) -> some View {
        if list.count <= 2 {
            VStack(spacing: 4) {
                ForEach(Array(list.enumerated()), id: \.offset) { _, p in PersonCard(person: p, now: now, keep: keep, big: list.count == 1) }
            }
        } else {
            let columns = list.count <= 4 ? 1 : 2
            VStack(spacing: 3) {
                ForEach(Array(stride(from: 0, to: list.count, by: columns)), id: \.self) { i in
                    HStack(spacing: 3) {
                        ForEach(i..<(i + columns), id: \.self) { n in
                            if n < list.count { SmallCard(person: list[n], now: now, keep: keep, wide: columns == 1) }
                            else { Color.clear.frame(maxWidth: .infinity, maxHeight: .infinity) }   // 奇数のときの空き
                        }
                    }
                }
            }
        }
    }

    private func message(_ icon: String, _ text: String) -> some View {
        VStack(spacing: 8) {
            Image(systemName: icon).font(.title2).foregroundColor(.pink)
            Text(text).font(.headline).multilineTextAlignment(.center)
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
    }
}

/// 名前と心拍数だけの小さなカード（背景はゾーンの色）
struct SmallCard: View {
    let person: Person
    let now: Date
    let keep: Bool
    let wide: Bool   // true：名前と数字を横にならべる
    var small = false   // カウンターの上に出すとき

    var body: some View {
        let bpm = person.live(now, keep)
        let name = Text(person.name).font(.system(size: wide ? 16 : small ? 10 : 12, weight: .bold)).lineLimit(1)
        let number = Text(bpm.map(String.init) ?? "--")
            .font(.system(size: wide ? (small ? 22 : 28) : small ? 18 : 22, weight: .heavy, design: .rounded)).monospacedDigit().lineLimit(1).fixedSize()
            .opacity(bpm != nil && person.old(now) ? 0.55 : 1)
        Group {
            if wide { HStack { name; Spacer(minLength: 4); number } }
            else { VStack(spacing: -3) { name; number } }
        }
        .foregroundColor(PersonCard.color(0x351927))
        .padding(.horizontal, wide ? 10 : small ? 2 : 4)
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .background(RoundedRectangle(cornerRadius: 10).fill(PersonCard.fill(bpm, person.max)))
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(bpm.map { "\(person.name)、心拍 \($0)" } ?? "\(person.name)、\(person.note(now, keep))")
    }
}

/// ラリーのカウンター：大きなピンクの面をタップするたびに1つ増えて、ふるえる
struct RallyView: View {
    @ObservedObject var rally: Rally

    var body: some View {
        VStack(spacing: 4) {
            Button { rally.add() } label: {
                Text("\(rally.count)")
                    .font(.system(size: 60, weight: .heavy, design: .rounded)).monospacedDigit()
                    .lineLimit(1).minimumScaleFactor(0.4)
                    .frame(maxWidth: .infinity, maxHeight: .infinity)
                    .background(RoundedRectangle(cornerRadius: 14).fill(PersonCard.color(0xf52268)))
                    .foregroundColor(.white)
                    .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .accessibilityLabel("ラリー \(rally.count)回。タップで1つ増やす")
            HStack(spacing: 4) {
                if rally.count == 0 && rally.last > 0 { small("\(rally.last)にもどす") { rally.restore() } }
                else { small("−1") { rally.minus() } }
                if rally.last > 0 && rally.count > 0 {
                    Text("前回 \(rally.last)").font(.system(size: 12, weight: .bold)).foregroundColor(.secondary).lineLimit(1).fixedSize()
                }
                small("0にする") { rally.clear() }
            }
            .frame(height: 26)
        }
    }

    private func small(_ title: String, _ run: @escaping () -> Void) -> some View {
        Button(action: run) {
            Text(title).font(.system(size: 13, weight: .bold)).lineLimit(1).minimumScaleFactor(0.7)
                .frame(maxWidth: .infinity, maxHeight: .infinity)
                .background(RoundedRectangle(cornerRadius: 9).fill(Color(white: 0.22)))
                .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
    }
}

struct PersonCard: View {
    let person: Person
    let now: Date
    let keep: Bool
    let big: Bool

    // ゾーンの色は iPhone の画面・小窓と同じ
    private static let colors: [UInt32] = [0xffffff, 0x74bdf5, 0x6ad6a3, 0xffd84a, 0xffa766, 0xff7ba3]
    static func color(_ hex: UInt32) -> Color {
        Color(red: Double(hex >> 16 & 0xff) / 255, green: Double(hex >> 8 & 0xff) / 255, blue: Double(hex & 0xff) / 255)
    }
    private static func zone(_ share: Double) -> Int {
        share >= 0.9 ? 5 : share >= 0.8 ? 4 : share >= 0.7 ? 3 : share >= 0.6 ? 2 : share >= 0.5 ? 1 : 0
    }

    /// 背景：ゾーンの色。心拍が出せないときは灰色
    static func fill(_ bpm: Int?, _ max: Double) -> Color {
        color(bpm.map { colors[zone(Double($0) / max)] } ?? 0xe6dfe3)
    }

    var body: some View {
        let bpm = person.live(now, keep)
        let share = bpm.map { Double($0) / person.max }
        let note = person.note(now, keep)
        VStack(alignment: .leading, spacing: 0) {
            HStack {
                Text(person.name).font(.system(size: 15, weight: .bold)).lineLimit(1)
                Spacer(minLength: 4)
                Text(note.isEmpty ? share.map { "\(Int(($0 * 100).rounded()))%" } ?? "" : note)
                    .font(.system(size: 13, weight: .bold)).lineLimit(1).fixedSize()
            }
            HStack(alignment: .firstTextBaseline, spacing: 4) {
                Image(systemName: "heart.fill").font(.system(size: 16)).foregroundColor(Self.color(0xf52268))
                Text(bpm.map(String.init) ?? "--")
                    .font(.system(size: big ? 76 : 48, weight: .heavy, design: .rounded)).monospacedDigit()
                    .lineLimit(1).minimumScaleFactor(0.5)
                    .opacity(bpm != nil && person.old(now) ? 0.55 : 1)
                Text("bpm").font(.system(size: 13, weight: .bold))
            }
            .frame(maxWidth: .infinity, maxHeight: .infinity)
        }
        .foregroundColor(Self.color(0x351927))
        .padding(.horizontal, 10).padding(.vertical, 5)
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .background(RoundedRectangle(cornerRadius: 14).fill(Self.fill(bpm, person.max)))
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(bpm.map { "\(person.name)、心拍 \($0)" } ?? "\(person.name)、\(note)")
    }
}
