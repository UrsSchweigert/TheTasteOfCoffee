import Foundation

/// Where a feature gets the user's entitlement (ADR 0046, ADR 0044). Features ask the two rules
/// of the answer (`Entitlement.canAddOrEditPaidContent()`, `canReadOrDeleteExistingContent()`),
/// never the state.
protocol EntitlementProvider: Sendable {
    /// The last known entitlement as of now, without a request.
    func current() async -> Entitlement
    /// Asks the server (`GET /profile`) and answers its entitlement; when the server cannot be
    /// asked, the same as `current()`.
    func refresh() async -> Entitlement
}

/// A fixed entitlement, for unit tests and UI-test launches. It never sends a request.
struct FixedEntitlementProvider: EntitlementProvider {
    let entitlement: Entitlement

    init(_ entitlement: Entitlement) {
        self.entitlement = entitlement
    }

    func current() async -> Entitlement {
        entitlement
    }

    func refresh() async -> Entitlement {
        entitlement
    }
}

/// The entitlement the server computed (ADR 0046), read with the existing profile read
/// (`GET /profile`) and nothing else, and kept with its fetch time in the app's defaults
/// (privacy manifest reason `CA92.1`), so it is known offline.
///
/// - Server time decides: the state comes from the server's clock, so a changed device clock
///   cannot extend a trial. The device clock is used only offline, to let a cached state lapse
///   on its own date (`Entitlement.asOf`), and never earlier than the day of the fetch, so
///   setting the clock back does not bring a lapsed state back either.
/// - The cached value belongs to one account; another account's value, or none, is `free`.
/// - Nothing else is stored, and nothing goes into the store or the outbox.
final class ServerEntitlementProvider: EntitlementProvider, @unchecked Sendable {
    // `UserDefaults` is thread-safe, and every other property is a constant.

    /// The defaults key of the cached answer.
    static let cacheKey = "entitlementCache"

    /// Posted (on any thread) whenever the cached answer is written or forgotten, so a screen that shows what
    /// the entitlement allows, such as a private note row, reads it again (M4-T20).
    static let didChangeNotification = Notification.Name("app.cupmark.ServerEntitlementProvider.didChange")

    /// What is kept: the account, the answer, when it was fetched and when its request started.
    struct Cached: Codable, Equatable, Sendable {
        var account: String
        var entitlement: Entitlement
        var fetchedAt: Date
        /// When the request of this answer started (M4-T21); nil in a cache written before. An answer whose
        /// request started earlier is older than this one and is not kept.
        var requestedAt: Date?
    }

    private let account: AccountID
    private let fetchProfile: @Sendable () async throws -> API.Profile
    private let defaults: UserDefaults
    private let now: @Sendable () -> Date

    /// - Parameters:
    ///   - fetchProfile: the profile read, normally `APIClient.getProfile`.
    ///   - now: the device clock; injected in tests.
    init(
        account: AccountID,
        defaults: UserDefaults = .standard,
        now: @escaping @Sendable () -> Date = { Date() },
        fetchProfile: @escaping @Sendable () async throws -> API.Profile
    ) {
        self.account = account
        self.defaults = defaults
        self.now = now
        self.fetchProfile = fetchProfile
    }

    /// The provider of `account` that reads the profile with `client`.
    convenience init(account: AccountID, client: APIClient, defaults: UserDefaults = .standard) {
        self.init(account: account, defaults: defaults, fetchProfile: { try await client.getProfile() })
    }

    func current() async -> Entitlement {
        cachedNow()
    }

    func refresh() async -> Entitlement {
        let requestedAt = now()
        let profile: API.Profile
        do {
            profile = try await fetchProfile()
        } catch APIError.notFound {
            // No profile yet (onboarding): no trial clock, so free (ADR 0046, point 1).
            if Task.isCancelled {
                return cachedNow()
            }
            store(.free, requestedAt: requestedAt)
            return cachedNow()
        } catch {
            // Offline, signed out, throttled, cancelled or a broken answer: the cache decides.
            return cachedNow()
        }
        // A sign-out or an account deletion cancels the task and forgets the cache; a late answer must not write
        // it back (M4-T20).
        if Task.isCancelled {
            return cachedNow()
        }
        record(profile, requestedAt: requestedAt)
        return cachedNow()
    }

    /// Keeps the entitlement of a profile read elsewhere (the same `GET /profile`), so that a
    /// read already made needs no second request. `requestedAt` is when that request started
    /// (nil: now); an answer to a request that started before the kept one's is ignored (M4-T21).
    func record(_ profile: API.Profile, requestedAt: Date? = nil) {
        store(Entitlement(profile.entitlement), requestedAt: requestedAt ?? now())
    }

    /// Keeps an entitlement read elsewhere, as the pull's `GET /profile` gives it (M4-T20) or the
    /// answer to a posted subscription transaction (M4-T21), so no second request is needed.
    /// `requestedAt` as in `record(_:requestedAt:)` above.
    func record(_ entitlement: Entitlement, requestedAt: Date? = nil) {
        store(entitlement, requestedAt: requestedAt ?? now())
    }

    /// Forgets the cached answer (sign-out of this account, account deletion).
    func forget() {
        ServerEntitlementProvider.forgetCachedEntitlement(in: defaults)
        NotificationCenter.default.post(name: ServerEntitlementProvider.didChangeNotification, object: nil)
    }

    /// Forgets the cached answer of whichever account it belongs to, without a provider: called
    /// by every sign-out (`AuthModel.signOut`) and by account deletion's cleanup
    /// (`AccountLocalData.removeCaches`), where no provider of the account is at hand. Safe to
    /// repeat; the next `refresh()` reads the server again.
    static func forgetCachedEntitlement(in defaults: UserDefaults = .standard) {
        defaults.removeObject(forKey: ServerEntitlementProvider.cacheKey)
        // The "Stay free" choice of the trial banner (M4-T22) belongs to the same account.
        defaults.removeObject(forKey: TrialChoice.defaultsKey)
        // So is the hidden banner (M4-T44, M4-T57).
        defaults.removeObject(forKey: TrialChoice.hiddenKey)
        TrialChoice.hideForThisLaunch(endsOn: nil)
    }

    /// The cached answer, if it is this account's.
    var cached: Cached? {
        guard let data = defaults.data(forKey: ServerEntitlementProvider.cacheKey),
              let value = try? JSONDecoder().decode(Cached.self, from: data),
              value.account == account.rawValue else {
            return nil
        }
        return value
    }

    // MARK: - Private

    private func store(_ entitlement: Entitlement, requestedAt: Date) {
        if let kept = cached?.requestedAt, requestedAt < kept, kept <= now() {
            // An answer to an older request than the kept one's: the kept one is newer. Not when the kept time is
            // ahead of the device clock (a clock set back), so a changed clock cannot freeze the cache.
            return
        }
        let value = Cached(account: account.rawValue, entitlement: entitlement, fetchedAt: now(), requestedAt: requestedAt)
        guard let data = try? JSONEncoder().encode(value) else {
            return
        }
        defaults.set(data, forKey: ServerEntitlementProvider.cacheKey)
        NotificationCenter.default.post(name: ServerEntitlementProvider.didChangeNotification, object: nil)
    }

    /// The cached answer on today's UTC date, or `free` without one. "Today" is never before
    /// the day of the fetch, so a clock set back cannot revive a lapsed trial.
    private func cachedNow() -> Entitlement {
        guard let cached = self.cached else {
            return .free
        }
        let instant = max(now(), cached.fetchedAt)
        guard let utc = TimeZone(identifier: "UTC"),
              let today = API.CalendarDate(date: instant, timeZone: utc) else {
            return .free
        }
        return cached.entitlement.asOf(today)
    }
}
