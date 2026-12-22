import Observation
import SwiftUI

/// The one read of the community route (`GET /beans/{bean_id}/community`), as a seam so tests and
/// UI-test launches give a fixed answer. `APIClient` is the real one.
protocol CommunityReading: Sendable {
    func getBeanCommunity(_ beanID: ResourceID) async throws -> API.Community
}

extension APIClient: CommunityReading {}

/// Reads the community numbers of a bean and keeps each successful answer for the session (M4-T23).
///
/// - The cache is in memory only: nothing community goes into SwiftData, the outbox, the defaults
///   or a file, and it is gone when the app ends. `RootView` makes one per signed-in account, so
///   another account never sees it.
/// - Only a 200 answer is kept. A failed or offline read, and a 403, are asked again the next time.
/// - The key holds whether the device may read paid content, so a subscription bought during the
///   session reads again instead of showing the free user's overall.
/// - It never sends text: the bean id is the server's, a ULID (`ResourceID`).
@MainActor
final class CommunityLoader {
    private struct Key: Hashable {
        let bean: String
        let paid: Bool
    }

    private let reader: any CommunityReading
    private let mode: @MainActor () -> SharingMode
    private var cache: [Key: CommunityState] = [:]

    /// `mode` is the account's sharing mode now (`AccountStore.sharingMode()`); in local-only mode no request is made
    /// (ADR 0112 point 3).
    init(reader: any CommunityReading, mode: @escaping @MainActor () -> SharingMode = { .community }) {
        self.reader = reader
        self.mode = mode
    }

    /// The state for the bean with server id `beanServerID`; `.hidden` for no id, an id that is not
    /// a ULID, and any failed read except the locked 403.
    func state(forBean beanServerID: String?, entitlement: Entitlement?) async -> CommunityState {
        guard !mode().isLocalOnly else {
            return .localOnly
        }
        guard let beanServerID, let id = ResourceID(beanServerID) else {
            return .hidden
        }
        let key = Key(bean: id.rawValue, paid: entitlement?.canAddOrEditPaidContent() == true)
        if let kept = cache[key] {
            return kept
        }
        do {
            let state = CommunityState.state(from: try await reader.getBeanCommunity(id), entitlement: entitlement)
            cache[key] = state
            return state
        } catch {
            return CommunityState.state(from: error)
        }
    }
}

private struct CommunityLoaderKey: EnvironmentKey {
    static var defaultValue: CommunityLoader? { nil }
}

extension EnvironmentValues {
    /// The account's community loader, set by `RootView` above the navigation stack (the lesson of
    /// the entitlement provider, 2026-12-02: never inside the stack). Nil: no community numbers.
    var communityLoader: CommunityLoader? {
        get { self[CommunityLoaderKey.self] }
        set { self[CommunityLoaderKey.self] = newValue }
    }
}

/// Keeps one `CommunityLoader` for the signed-in account, so the session cache survives screens and
/// ends with the account (`RootView` holds it).
@MainActor
final class CommunityLoaderCache {
    private var account: AccountID?
    private var loader: CommunityLoader?

    /// Drops the loader and its session cache (sign-out), so the session is the sign-in session.
    func reset() {
        account = nil
        loader = nil
    }

    var hasLoader: Bool { loader != nil }

    func loader(for account: AccountID, client: APIClient, mode: @escaping @MainActor () -> SharingMode = { .community }) -> CommunityLoader {
        if let loader, self.account == account {
            return loader
        }
        let made = CommunityLoader(reader: client, mode: mode)
        self.account = account
        loader = made
        return made
    }
}

/// What one screen shows of a bean's community numbers: set by `load`, `.hidden` until then.
@MainActor
@Observable
final class CommunityModel {
    private(set) var state: CommunityState = .hidden

    /// Reads the numbers of `beanServerID` with the entitlement the device knows. A read that fails
    /// leaves the screen as it was (hidden), and a cancelled one changes nothing.
    func load(bean beanServerID: String?, loader: CommunityLoader?, provider: (any EntitlementProvider)?) async {
        guard let loader else {
            state = .hidden
            return
        }
        let entitlement = await provider?.current()
        let read = await loader.state(forBean: beanServerID, entitlement: entitlement)
        if !Task.isCancelled {
            state = read
        }
    }

    /// The confirm screen of a coffee the catalogue does not have yet (M4-T24): no request, the state follows from
    /// the entitlement the device knows (`CommunityState.withoutCatalogueBean`).
    func loadWithoutCatalogueBean(provider: (any EntitlementProvider)?, mode: SharingMode = .community) async {
        guard !mode.isLocalOnly else {
            state = .localOnly
            return
        }
        let entitlement = await provider?.current()
        if !Task.isCancelled {
            state = CommunityState.withoutCatalogueBean(entitlement: entitlement)
        }
    }
}
