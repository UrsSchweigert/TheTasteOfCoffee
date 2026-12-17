import Foundation

/// Which version of the sharing notice (ADR 0102 point 4) the person has seen on this phone. One whole number in the
/// app's defaults (privacy manifest reason `CA92.1`), 0 when none. It is not in the store, the outbox, the sync or an
/// export, and nothing is sent. It is device-wide, not per account: "Remove local data" resets it for all accounts. "Remove local data" and the deletion of the account forget it (`forget()`).
struct SharingNoticeMarker: @unchecked Sendable {
    // `UserDefaults` is thread-safe; the value is one number.
    static let key = "sharingNoticeSeenVersion"

    /// The device's marker.
    static let standard = SharingNoticeMarker(defaults: .standard)

    private let defaults: UserDefaults

    init(defaults: UserDefaults) {
        self.defaults = defaults
    }

    /// The newest notice version seen, 0 when none.
    var seenVersion: Int {
        defaults.integer(forKey: SharingNoticeMarker.key)
    }

    /// Whether the person has seen the notice of `version` or a later one.
    func hasSeen(_ version: Int) -> Bool {
        seenVersion >= version
    }

    /// Records that the notice of `version` was seen. An older version never lowers the marker.
    func markSeen(_ version: Int) {
        guard version > seenVersion else { return }
        defaults.set(version, forKey: SharingNoticeMarker.key)
    }

    /// Forgets the marker, so the notice shows again, and every account's lapse flag.
    func forget() {
        defaults.removeObject(forKey: SharingNoticeMarker.key)
        SharingLapseFlag.forgetAll(in: defaults)
    }

    /// Forgets the device's marker (the deletion paths, where no instance is at hand).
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
