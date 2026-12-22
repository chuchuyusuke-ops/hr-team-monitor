import StoreKit

/// 有料機能（500円の買い切り）。StoreKit 2 で、買ったかどうか・値段を画面に知らせる
/// 画面へは {type:"pro", owned, price?, result?} を送る
@MainActor
final class ProStore {
    static let productID = "jp.hrteammonitor.app.pro"

    var onEvent: (([String: Any]) -> Void)?
    private var product: Product?
    private var owned = false
    private var updates: Task<Void, Never>?

    func start() {
        // ほかの端末で買った・保護者が承認した・返金された などの知らせ
        updates = Task { [weak self] in
            for await result in Transaction.updates {
                if case .verified(let t) = result { await t.finish() }
                await self?.refresh()
            }
        }
        Task { await refresh(); await loadProduct() }
    }

    /// 画面が開いたとき・購入画面を出したとき
    func load() { Task { await refresh(); if product == nil { await loadProduct() } else { emit() } } }

    func buy() {
        Task {
            if product == nil { await loadProduct() }
            guard let p = product else { emit(["result": "unavailable"]); return }
            do {
                switch try await p.purchase() {
                case .success(let verification):
                    if case .verified(let t) = verification {
                        await t.finish()
                        owned = true
                        emit(["result": "bought"])
                    } else {
                        emit(["result": "failed"])
                    }
                case .pending: emit(["result": "pending"])      // 保護者の承認待ちなど
                case .userCancelled: emit(["result": "cancelled"])
                @unknown default: emit(["result": "cancelled"])
                }
            } catch {
                emit(["result": "failed"])
            }
        }
    }

    func restore() {
        Task {
            do { try await AppStore.sync() } catch { emit(["result": "restoreFailed"]); return }
            await refresh(send: false)
            emit(["result": owned ? "restored" : "notFound"])
        }
    }

    private func refresh(send: Bool = true) async {
        var has = false
        for await result in Transaction.currentEntitlements {
            if case .verified(let t) = result, t.productID == Self.productID, t.revocationDate == nil { has = true }
        }
        owned = has
        if send { emit() }
    }

    private func loadProduct() async {
        product = try? await Product.products(for: [Self.productID]).first
        emit()
    }

    private func emit(_ extra: [String: Any] = [:]) {
        var event: [String: Any] = ["type": "pro", "owned": owned]
        if let p = product { event["price"] = p.displayPrice }
        event.merge(extra) { $1 }
        onEvent?(event)
    }
}
