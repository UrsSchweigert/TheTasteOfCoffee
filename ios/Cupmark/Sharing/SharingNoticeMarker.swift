import Foundation

/// Which version of the sharing notice (ADR 0102 point 4) the person has seen on this phone, kept per account: one whole
/// number per account in the app's defaults (privacy manifest reason `CA92.1`), 0 when none, so a second person on the
/// same phone still gets their notice. It is not in the store, the outbox, the sync or an export, and nothing is sent.
/// "Remove local data" and the deletion of an account forget every account's marker (`forget()`).
struct SharingNoticeMarker: @unchecked Sendable {
    // `UserDefaults` is thread-safe; the keys are constants.
    static let keyPrefix = "sharingNoticeSeenVersion."
    /// The key of a store without an account (tests, previews).
    private static let noAccount = "none"

    /// The device's marker.
    static let standard = SharingNoticeMarker(defaults: .standard)

    private let defaults: UserDefaults

    init(defaults: UserDefaults) {
        self.defaults = defaults
    }

    static func key(for account: AccountID?) -> String {
        keyPrefix + (account?.rawValue ?? noAccount)
    }

    /// The newest notice version `account` has seen, 0 when none.
    func seenVersion(for account: AccountID?) -> Int {
        defaults.integer(forKey: SharingNoticeMarker.key(for: account))
    }

    /// Whether `account` has seen the notice of `version` or a later one.
    func hasSeen(_ version: Int, account: AccountID?) -> Bool {
        seenVersion(for: account) >= version
    }

    /// Records that `account` saw the notice of `version`. An older version never lowers the marker.
    func markSeen(_ version: Int, account: AccountID?) {
        guard version > seenVersion(for: account) else { return }
        defaults.set(version, forKey: SharingNoticeMarker.key(for: account))
    }

    /// Forgets every account's marker, so the notice shows again, and every account's lapse flag.
    func forget() {
        for name in defaults.dictionaryRepresentation().keys where name.hasPrefix(SharingNoticeMarker.keyPrefix) {
            defaults.removeObject(forKey: name)
        }
        SharingLapseFlag.forgetAll(in: defaults)
        ShelfStatisticsChoiceMarker(defaults: defaults).forget()
        PendingConsentStore(defaults: defaults).forget()
    }

    /// Forgets the device's markers (the deletion paths, where no instance is at hand).
    static func forget() {
        standard.forget()
    }
}

/// Whether the "your subscription ended" notice is due for one account (ADR 0102 point 4): one flag in the app's
/// defaults (privacy manifest reason `CA92.1`), so it survives a restart and an account switch. Phone only: not in the
/// store, the outbox, the sync or an export, and nothing is sent. It is written before the store save that clears the
/// opt-out, and removed when the notice is taken or the local data is removed.
struct SharingLapseFlag: @unchecked Sendable {
    // `UserDefaults` is thread-safe; the key is a constant.
    static let keyPrefix = "sharingLapseNoticeDue."

    private let defaults: UserDefaults
    private let key: String

    init(defaults: UserDefaults = .standard, account: AccountID) {
        self.defaults = defaults
        self.key = SharingLapseFlag.keyPrefix + account.rawValue
    }

    var isSet: Bool { defaults.bool(forKey: key) }

    func set() { defaults.set(true, forKey: key) }

    func clear() { defaults.removeObject(forKey: key) }

    /// Removes the flag of every account.
    static func forgetAll(in defaults: UserDefaults) {
        for name in defaults.dictionaryRepresentation().keys where name.hasPrefix(keyPrefix) {
            defaults.removeObject(forKey: name)
        }
    }
}
