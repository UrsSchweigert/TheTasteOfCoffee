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

    /// Forgets the marker, so the notice shows again.
    func forget() {
        defaults.removeObject(forKey: SharingNoticeMarker.key)
    }

    /// Forgets the device's marker (the deletion paths, where no instance is at hand).
    static func forget() {
        standard.forget()
    }
}
