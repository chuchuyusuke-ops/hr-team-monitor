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
                    if $0 == .background { phone.hold.leave() }
                }
        }
    }
}

/// ラリーの数を数える。アプリを閉じても数は残る（iPhone には送らない・記録には関わらない）
final class Rally: ObservableObject {
    @Published private(set) var tally: Tally { didSet {
        UserDefaults.standard.set(tally.count, forKey: "rally"); UserDefaults.standard.set(tally.last, forKey: "rallyLast")
    } }
    private var gate = Buzz()

    init() {
        tally = Tally(count: UserDefaults.standard.integer(forKey: "rally"), last: UserDefaults.standard.integer(forKey: "rallyLast"))
        #if DEBUG
        let args = CommandLine.arguments
        if args.contains(where: { $0.hasPrefix("rally") }) {   // 画面の確認用
            tally = args.contains("rallymax") ? Tally(count: Tally.top, last: Tally.top)
                : args.contains("rallyzero") ? Tally(count: 0, last: Tally.top) : Tally(count: 23, last: 18)
        }
        #endif
    }

    func add() { if tally.add() { buzz(.directionUp) } }   // 増えたときだけ、ふるえる
    func minus() { if tally.minus() { buzz(.click) } }
    func clear() { if tally.clear() { buzz(.click) } }
    func restore() { if tally.restore() { buzz(.click) } }
    private func buzz(_ kind: WKHapticType) { if gate.ok(Date()) { WKInterfaceDevice.current().play(kind) } }
}

/// iPhone に1秒ごとに今の心拍を聞く（アプリを開いている間だけ）
final class PhoneLink: NSObject, ObservableObject, WCSessionDelegate {
    @Published var people: [Person] = []
    @Published var lastReply: Date?
    @Published var reachable = false
    var active = false { didSet { if active { ask() } } }
    var hold = Hold()
    @Published var count = 0   // iPhone につないでいる心拍計の数（出さない人も含む）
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
            return Person(name: d["name"] as? String ?? "名無し", no: (d["no"] as? NSNumber)?.intValue ?? 0, bpm: (d["bpm"] as? NSNumber)?.intValue ?? 0,
                          max: (d["max"] as? NSNumber)?.doubleValue ?? 190, state: d["state"] as? String ?? "connecting",
                          contact: d["contact"] as? Bool, measuredAt: age.map { sent.addingTimeInterval(-$0) })
        }
        count = (reply["count"] as? NSNumber)?.intValue ?? people.count
        lastReply = Date()
    }

    func session(_ session: WCSession, activationDidCompleteWith activationState: WCSessionActivationState, error: Error?) {
        DispatchQueue.main.async { [weak self] in self?.ask() }
    }

    #if DEBUG
    /// 画面の確認用（配布版には入らない）
    private func team(_ a: Person, _ b: Person, _ c: Person) -> [Person] {
        let more = [("あおい", 183), ("ゆい", 151), ("りん", 98), ("めい", 72), ("ながいなまえのせんしゅ2", 140)].map { n, v in
            Person(name: n, bpm: v, max: 190, state: "connected", contact: true, measuredAt: a.measuredAt)
        }
        return ([a, b, c] + more).enumerated().map { i, p in var q = p; q.no = i + 1; return q }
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
        case "off": people = []; count = 3   // 全員オフ
        case "oldtwo": people = [a, b].map { var p = $0; p.measuredAt = Date().addingTimeInterval(-60); return p }; hold.until = far
        case "slip":   // 装着不良と前回の値が重なったとき
            people = [a, b].map { var p = $0; p.contact = false; return p }; people[0].measuredAt = Date().addingTimeInterval(-60); hold.until = far
        case "four": people = Array(team(a, b, c).prefix(4))
        case "five": people = Array(team(a, b, c).prefix(5))
        case "eight": people = team(a, b, c)
        case "old":   // 手首を下げている間の見え方
            people = team(a, b, c).map { var p = $0; if p.bpm > 0 { p.measuredAt = Date().addingTimeInterval(-60) }; return p }
            hold.until = far
        case "nophone": return
        case "swapped": people = [a, b]; people[0].name = "あおい"; people[0].bpm = 0; people[0].measuredAt = nil   // 渡した直後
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
        .onAppear { phone.hold.dimmed(dimmed, Date()) }
        .onChange(of: dimmed) { phone.hold.dimmed($0, Date()) }
    }

    /// カウンターの上に出す、小さな心拍（1〜4人は2列、5〜8人は4列）
    private var strip: some View {
        TimelineView(.periodic(from: .now, by: 1)) { context in
            let keep = phone.hold.keeps(context.date)
            let fresh = phone.lastReply.map { keep || context.date.timeIntervalSince($0) <= 8 } ?? false
            let list = fresh ? phone.people : []
            if list.isEmpty {
                Text(fresh && phone.count > 0 ? "表示する人が選ばれていません" : "心拍はまだ届いていません").minimumScaleFactor(0.8).lineLimit(1).font(.system(size: 12, weight: .bold)).foregroundColor(.secondary).frame(height: 30)
            } else {
                let columns = list.count > 4 ? 4 : min(2, list.count)
                VStack(spacing: 2) {
                    if list.contains(where: { $0.stale(context.date, keep) }) { OldLabel() }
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
            let keep = phone.hold.keeps(context.date)
            let fresh = phone.lastReply.map { keep || context.date.timeIntervalSince($0) <= 8 } ?? false
            if !fresh {
                message("iphone", phone.reachable ? "iPhoneに\n聞いています…" : "iPhoneの\nぴこは～とを\n開いてください")
            } else if phone.people.isEmpty {
                if phone.count > 0 { message("person.crop.circle.badge.questionmark", "iPhoneの設定で\n表示する人を\n選んでください") }
                else { message("heart.fill", "iPhoneで\n心拍計を\nつないでください") }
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
            let label = list.contains(where: { $0.stale(now, keep) })
            VStack(spacing: label ? 2 : 3) {
                if label { OldLabel() }
                ForEach(Array(stride(from: 0, to: list.count, by: columns)), id: \.self) { i in
                    HStack(spacing: 3) {
                        ForEach(i..<(i + columns), id: \.self) { n in
                            if n < list.count { SmallCard(person: list[n], now: now, keep: keep, wide: columns == 1, tight: label) }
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

/// 手首を下げている間など、古い数字が混ざっているときの説明
struct OldLabel: View {
    var body: some View {
        Text("灰色の数字は前回の値").font(.system(size: 10, weight: .bold)).foregroundColor(.secondary).lineLimit(1).accessibilityHidden(true)
            .frame(maxWidth: .infinity, alignment: .leading)   // 小さい機種でも右上の時計に重ならないように、左に寄せる
    }
}

/// 番号と名前と心拍数だけの小さなカード（背景はゾーンの色。前回の値のときは灰色）
struct SmallCard: View {
    let person: Person
    let now: Date
    let keep: Bool
    let wide: Bool   // true：名前と数字を横にならべる
    var small = false   // カウンターの上に出すとき
    var tight = false   // 説明の1行を入れるので、少し低くする

    var body: some View {
        let bpm = person.live(now, keep)
        let old = person.stale(now, keep)
        let size: CGFloat = wide ? 16 : small ? 10 : 12
        // 番号は省略しない。長い名前は、まん中を省略して最後の文字も見せる
        let name = HStack(spacing: small ? 1 : 2) {
            if person.no > 0 { Text("\(person.no)").font(.system(size: size, weight: .heavy, design: .rounded)).foregroundColor(PersonCard.color(0xb3124a)).fixedSize() }
            Text(person.name).font(.system(size: size, weight: .bold)).lineLimit(1).truncationMode(.middle).minimumScaleFactor(0.75)
        }
        let number = Text(bpm.map(String.init) ?? "--")
            .font(.system(size: wide ? (small ? 22 : 28) : small ? 18 : tight ? 19 : 22, weight: .heavy, design: .rounded)).monospacedDigit().lineLimit(1).fixedSize()
            .opacity(old ? 0.55 : 1)
        Group {
            if wide { HStack { name; Spacer(minLength: 4); number } }
            else { VStack(spacing: -3) { name; number } }
        }
        .foregroundColor(PersonCard.color(0x351927))
        .padding(.horizontal, wide ? 10 : small ? 1 : 4)
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .background(RoundedRectangle(cornerRadius: 10).fill(PersonCard.fill(old ? nil : bpm, person.max)))
        .accessibilityElement(children: .ignore)
        .accessibilityLabel((person.no > 0 ? "\(person.no)番 " : "") + person.spoken(now, keep))
    }
}

/// ラリーのカウンター：大きなピンクの面をタップするたびに1つ増えて、ふるえる
struct RallyView: View {
    @ObservedObject var rally: Rally
    @State private var pop = false

    private var full: Bool { rally.tally.count >= Tally.top }

    var body: some View {
        VStack(spacing: 4) {
            Button { rally.add() } label: {
                VStack(spacing: 0) {
                    Text("\(rally.tally.count)")
                        .font(.system(size: 60, weight: .heavy, design: .rounded)).monospacedDigit()
                        .lineLimit(1).minimumScaleFactor(0.4)
                        .scaleEffect(pop ? 1.12 : 1)
                    if full { Text("ここまでです").font(.system(size: 12, weight: .bold)) }
                }
                .frame(maxWidth: .infinity, maxHeight: .infinity)
                .background(RoundedRectangle(cornerRadius: 14).fill(PersonCard.color(full ? 0x8d5a6c : 0xf52268)))
                .foregroundColor(.white)
                .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .disabled(full)
            .onChange(of: rally.tally.count) { _ in   // 増減が目でも分かるように、数字を一瞬大きくする
                pop = true
                DispatchQueue.main.asyncAfter(deadline: .now() + 0.06) { withAnimation(.easeOut(duration: 0.12)) { pop = false } }
            }
            .accessibilityLabel(full ? "ラリー \(rally.tally.count)回。上限です" : "ラリー \(rally.tally.count)回。タップで1つ増やす")
            // 3つの場所と役目は変えない（続けて押しても、ちがう操作にならないように）：左＝−1、中＝前回、右＝0にする
            HStack(spacing: 4) {
                small("−1") { rally.minus() }.disabled(rally.tally.count == 0).accessibilityLabel("1つ減らす")
                Group {
                    if rally.tally.last > 0 && rally.tally.count == 0 {
                        small("前回\(rally.tally.last)\nにもどす") { rally.restore() }.accessibilityLabel("前回の\(rally.tally.last)回にもどす")
                    } else if rally.tally.last > 0 {
                        Text("前回\n\(rally.tally.last)").font(.system(size: 10, weight: .bold)).foregroundColor(.secondary).multilineTextAlignment(.center)
                    } else { Color.clear }
                }
                .frame(maxWidth: .infinity)
                small("0にする") { rally.clear() }.disabled(rally.tally.count == 0)
            }
            .frame(height: 28)
        }
    }

    private func small(_ title: String, _ run: @escaping () -> Void) -> some View {
        Button(action: run) {
            Text(title).font(.system(size: title.contains("\n") ? 10 : 13, weight: .bold))
                .multilineTextAlignment(.center).lineLimit(2).minimumScaleFactor(0.7)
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
        let old = person.stale(now, keep)
        VStack(alignment: .leading, spacing: 0) {
            HStack {
                Text(person.name).font(.system(size: 15, weight: .bold)).lineLimit(1)
                Spacer(minLength: 4)
                if person.slipped(now, keep) { Image(systemName: "exclamationmark.triangle.fill").font(.system(size: 12)) }
                Text(note.isEmpty ? share.map { "\(Int(($0 * 100).rounded()))%" } ?? "" : note)
                    .font(.system(size: 13, weight: .bold)).lineLimit(1).fixedSize()
            }
            HStack(alignment: .firstTextBaseline, spacing: 4) {
                Image(systemName: "heart.fill").font(.system(size: 16)).foregroundColor(Self.color(old ? 0x9a8c93 : 0xf52268))
                Text(bpm.map(String.init) ?? "--")
                    .font(.system(size: big ? 76 : 48, weight: .heavy, design: .rounded)).monospacedDigit()
                    .lineLimit(1).minimumScaleFactor(0.5)
                    .opacity(old ? 0.55 : 1)
                Text("bpm").font(.system(size: 13, weight: .bold))
            }
            .frame(maxWidth: .infinity, maxHeight: .infinity)
        }
        .foregroundColor(Self.color(0x351927))
        .padding(.horizontal, 10).padding(.vertical, 5)
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .background(RoundedRectangle(cornerRadius: 14).fill(Self.fill(old ? nil : bpm, person.max)))
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(person.spoken(now, keep))
    }
}
