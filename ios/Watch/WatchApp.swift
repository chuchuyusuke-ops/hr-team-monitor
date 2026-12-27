import SwiftUI
import WatchConnectivity

@main
struct PikoheartWatchApp: App {
    @StateObject private var phone = PhoneLink()
    @Environment(\.scenePhase) private var phase

    var body: some Scene {
        WindowGroup {
            TeamView(phone: phone)
                .onChange(of: phase) { phone.active = $0 == .active }
        }
    }
}

struct Person: Equatable {
    var name: String
    var bpm: Int
    var max: Double
    var state: String
    var contact: Bool?
    var measuredAt: Date?   // ウォッチの時計で、いつ測った心拍か

    /// いま出してよい心拍（5秒より前のもの・切れているときは出さない。iPhone の画面と同じ決まり）
    func live(_ now: Date) -> Int? {
        guard state == "connected", bpm > 0, let at = measuredAt, now.timeIntervalSince(at) <= 5 else { return nil }
        return bpm
    }
    func note(_ now: Date) -> String {
        if state == "reconnecting" { return "つなぎ直し中" }
        if state != "connected" { return "接続中…" }
        if contact == false { return "ズレてる？" }
        return live(now) == nil ? "信号待ち" : ""
    }
}

/// iPhone に1秒ごとに今の心拍を聞く（アプリを開いている間だけ）
final class PhoneLink: NSObject, ObservableObject, WCSessionDelegate {
    @Published var people: [Person] = []
    @Published var lastReply: Date?
    @Published var reachable = false
    var active = false { didSet { if active { ask() } } }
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
        people = ((reply["people"] as? [[String: Any]]) ?? []).prefix(2).map { d in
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
    private func demo(_ kind: String) {
        let far = Date().addingTimeInterval(3600)
        let a = Person(name: "さくら", bpm: 168, max: 190, state: "connected", contact: true, measuredAt: far)
        let b = Person(name: "ひなた", bpm: 124, max: 190, state: "connected", contact: true, measuredAt: far)
        let c = Person(name: "ながいなまえのせんしゅ", bpm: 0, max: 190, state: "reconnecting", contact: nil, measuredAt: nil)
        switch kind {
        case "one": people = [a]
        case "lost": people = [a, c]
        case "none": people = []
        case "nophone": return
        default: people = [a, b]
        }
        lastReply = far; reachable = true
    }
    #endif
}

struct TeamView: View {
    @ObservedObject var phone: PhoneLink
    @Environment(\.isLuminanceReduced) private var dimmed

    var body: some View {
        TimelineView(.periodic(from: .now, by: 1)) { context in
            let fresh = phone.lastReply.map { context.date.timeIntervalSince($0) <= 8 } ?? false
            if dimmed {
                // 手首を下げている間は更新が止まるので、古い数字を見せない
                message("heart.fill", "手首を上げると\n心拍が出ます")
            } else if !fresh {
                message("iphone", phone.reachable ? "iPhoneに\n聞いています…" : "iPhoneの\nぴこは～とを\n開いてください")
            } else if phone.people.isEmpty {
                message("heart.fill", "iPhoneで\n心拍計を\nつないでください")
            } else {
                VStack(spacing: 4) {
                    ForEach(Array(phone.people.enumerated()), id: \.offset) { _, p in
                        PersonCard(person: p, now: context.date, big: phone.people.count == 1)
                    }
                }
                .padding(.horizontal, 2)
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

struct PersonCard: View {
    let person: Person
    let now: Date
    let big: Bool

    // ゾーンの色は iPhone の画面・小窓と同じ
    private static let colors: [UInt32] = [0xffffff, 0x74bdf5, 0x6ad6a3, 0xffd84a, 0xffa766, 0xff7ba3]
    private static func color(_ hex: UInt32) -> Color {
        Color(red: Double(hex >> 16 & 0xff) / 255, green: Double(hex >> 8 & 0xff) / 255, blue: Double(hex & 0xff) / 255)
    }
    private static func zone(_ share: Double) -> Int {
        share >= 0.9 ? 5 : share >= 0.8 ? 4 : share >= 0.7 ? 3 : share >= 0.6 ? 2 : share >= 0.5 ? 1 : 0
    }

    var body: some View {
        let bpm = person.live(now)
        let share = bpm.map { Double($0) / person.max }
        let note = person.note(now)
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
                Text("bpm").font(.system(size: 13, weight: .bold))
            }
            .frame(maxWidth: .infinity, maxHeight: .infinity)
        }
        .foregroundColor(Self.color(0x351927))
        .padding(.horizontal, 10).padding(.vertical, 5)
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .background(RoundedRectangle(cornerRadius: 14).fill(Self.color(bpm == nil ? 0xe6dfe3 : Self.colors[Self.zone(share ?? 0)])))
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(bpm.map { "\(person.name)、心拍 \($0)" } ?? "\(person.name)、\(note)")
    }
}
