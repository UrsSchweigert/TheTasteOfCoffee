import Observation
import SwiftUI

/// M2-T175, REMOVED BY M2-T176: the local preview of the paid or the free view. It lives in memory only, so a cold
/// start is always "off" (the real tier). It changes what the app SHOWS, through `PreviewEntitlementProvider`; it
/// sends nothing, stores nothing and gives no token or entitlement the server would honour.
@MainActor
@Observable
final class OfferPreviewModel {
    enum Mode: Equatable, Sendable {
        case paid
        case free
    }

    /// Whether the build allows the preview at all (`OfferPreviewGate`). When false, `toggle` does nothing.
    let isAvailable: Bool
    /// The view shown instead of the real tier; nil while off.
    private(set) var mode: Mode?

    init(gate: OfferPreviewGate) {
        isAvailable = gate.isOpen
    }

    /// The triple tap: switches to the view the person is not seeing now. `realIsPaid` is the real tier, used while
    /// the preview is off. Returns whether anything changed (false when the gate is closed).
    @discardableResult
    func toggle(realIsPaid: Bool) -> Bool {
        guard isAvailable else {
            return false
        }
        let showsPaid = mode.map { $0 == .paid } ?? realIsPaid
        mode = showsPaid ? .free : .paid
        // The screens that show what the entitlement allows read it again on this notice.
        NotificationCenter.default.post(name: ServerEntitlementProvider.didChangeNotification, object: nil)
        return true
    }

    /// The provider the screens get: the real one wrapped so the preview can override it. Nil stays nil while off.
    func provider(over base: (any EntitlementProvider)?) -> (any EntitlementProvider)? {
        guard isAvailable, base != nil || mode != nil else {
            return base
        }
        return PreviewEntitlementProvider(base: base, mode: mode)
    }
}

/// Answers the entitlement the preview shows, locally, and never asks the server for it while the preview is on.
/// With no mode it passes everything to the real provider. `realEntitlement()` always answers the real tier.
struct PreviewEntitlementProvider: EntitlementProvider {
    let base: (any EntitlementProvider)?
    let mode: OfferPreviewModel.Mode?

    func current() async -> Entitlement {
        switch mode {
        case .paid: return Entitlement(state: .subscribed)
        case .free: return .free
        case nil: return await base?.current() ?? .free
        }
    }

    func refresh() async -> Entitlement {
        switch mode {
        case .paid, .free: return await current()
        case nil: return await base?.refresh() ?? .free
        }
    }

    func realEntitlement() async -> Entitlement {
        await base?.current() ?? .free
    }
}

extension Optional where Wrapped == any EntitlementProvider {
    /// The provider under a preview wrapper, so the code that feeds the server's answers into the real one still
    /// finds it.
    var underlyingProvider: (any EntitlementProvider)? {
        if let wrapper = self as? PreviewEntitlementProvider {
            return wrapper.base
        }
        return self
    }
}

private struct OfferPreviewKey: EnvironmentKey {
    static var defaultValue: OfferPreviewModel? { nil }
}

extension EnvironmentValues {
    var offerPreview: OfferPreviewModel? {
        get { self[OfferPreviewKey.self] }
        set { self[OfferPreviewKey.self] = newValue }
    }
}
