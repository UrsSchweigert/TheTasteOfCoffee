import Foundation

/// What the sync knows about the lawyer preview of ADR 0112, 0113 and 0114 for one account, in memory only: the build
/// switch (`LawyerPreviewConsent`) and what the server said about its own switch (`/cupmark/<stage>/sharing-enabled`).
/// Nothing here is saved, sent or exported; the person's answers are on the stored profile.
///
/// The server's switch is learned from its profile answers: an answer that carries `agreements` says it is on (the
/// server sends that object only then); a `GET /profile` answer without it says it is off. The answer of a `PUT` without
/// it says nothing, because the server leaves it out of that answer when its read before the write failed. Until the
/// first answer, and after every restart, the switch is `unknown`.
///
/// The rules (ADR 0112 point 8 as narrowed by ADR 0126; ADR 0025 addendum 2026-12-22):
/// - Build switch off (only a UI-test launch can have it): everything as before. The profile write carries no new
///   field, the pull takes none, the outbox sends as it always did.
/// - Build switch on, as in every build: the person's own three answers decide, whatever the server says about its
///   switch. The server's "off" opens nothing, also for a person who never answered: the server answers without
///   `agreements` also when its own read of the switch failed, an upload cannot be taken back, and the public privacy
///   page says nothing leaves the phone before the three answers (ADR 0126). What the server's switch is still learned
///   for: the consent screen waits for the first pull of a profile on the phone (`ConsentFlowRules.step`), so an answer
///   given on another phone arrives before the screen asks again.
/// - The server refused an upload or a community read with 403 `consent_required` (ADR 0120), whatever the build switch:
///   the mode is local-only and the outbox sends only the profile write and deletes (`OutboxGate.profileAndDeletes`),
///   until a profile answer of the server has all three sharing answers true. The refusal is kept in memory only, like
///   the server's switch: after a restart the first upload may be refused once more, and nothing is lost by that.
final class AgreementsSyncState: @unchecked Sendable {
    /// What the server said about its sharing switch.
    enum ServerSwitch: Equatable, Sendable {
        /// No answer yet since the store was opened.
        case unknown
        case on
        case off
    }

    /// Posted (on any thread, the state as the object) when the server's switch as known here changed. A screen that
    /// shows community features reads `SharingMode` again on it.
    static let didChangeNotification = Notification.Name("app.cupmark.AgreementsSyncState.didChange")

    /// The build switch of this store. Every store the app opens for an account takes `LawyerPreviewConsent.live`
    /// (`SyncHost.live`); a store made for tests has it off unless the test says otherwise.
    let previewSwitch: LawyerPreviewConsent

    // Read and written with `lock` held.
    private let lock = NSLock()
    private var server: ServerSwitch = .unknown
    private var refused = false
    private var refusalPullDue = false

    init(previewSwitch: LawyerPreviewConsent) {
        self.previewSwitch = previewSwitch
    }

    /// What the server last said about its switch.
    var serverSwitch: ServerSwitch {
        lock.withLock { server }
    }

    /// True after a 403 `consent_required` until a profile answer of the server has all three sharing answers true.
    var isRefusedByServer: Bool {
        lock.withLock { refused }
    }

    /// True while a pull is due because of a refusal: the profile is read again, so the phone learns the answers the
    /// server has (another phone may have turned one off). `SyncHost` pulls in the engine's idle slot.
    var wantsRefusalPull: Bool {
        lock.withLock { refusalPullDue }
    }

    /// The server answered 403 `consent_required`: uploads are held and a pull is due. Repeating it changes nothing.
    func noteConsentRefusal() {
        let changed = lock.withLock { () -> Bool in
            refusalPullDue = true
            guard !refused else {
                return false
            }
            refused = true
            return true
        }
        if changed {
            NotificationCenter.default.post(name: AgreementsSyncState.didChangeNotification, object: self)
        }
    }

    /// The pull for a refusal has started.
    func refusalPullStarted() {
        lock.withLock { refusalPullDue = false }
    }

    /// True when the profile write carries the answers, the offers answer and the versions, and the pull and the
    /// write's answer take them: whenever the build switch is on.
    var carriesAnswers: Bool { previewSwitch.isOn }

    /// Takes what a profile answer says about the server's switch. `isRead` is true for a `GET /profile` answer, the
    /// only one whose missing `agreements` means the switch is off.
    /// A profile answer with all three sharing answers true ends a refusal (`noteConsentRefusal()`), whatever it says
    /// about the switch.
    func learn(from profile: API.Profile, isRead: Bool) {
        let learned: ServerSwitch? = profile.agreements != nil ? .on : (isRead ? .off : nil)
        let consent = profile.consent
        let allThree = consent.contributeToAggregates && consent.contributeShelfStatistics == true
            && consent.contributeRoasterTalks == true
        let changed = lock.withLock { () -> Bool in
            var changed = false
            if refused, allThree {
                refused = false
                refusalPullDue = false
                changed = true
            }
            guard let learned, learned != server else {
                return changed
            }
            server = learned
            return true
        }
        if changed {
            NotificationCenter.default.post(name: AgreementsSyncState.didChangeNotification, object: self)
        }
    }

    /// The mode of `profile` (nil: no profile, no answer given) under both switches.
    func sharingMode(of profile: StoredProfile?) -> SharingMode {
        guard !isRefusedByServer else {
            return .localOnly
        }
        return SharingMode(answers: SharingAnswers(profile), previewSwitch: previewSwitch)
    }

    /// What the outbox may send for `profile` now.
    func outboxGate(for profile: StoredProfile?) -> OutboxGate {
        OutboxGate(answers: SharingAnswers(profile), previewSwitch: previewSwitch, refusedByServer: isRefusedByServer)
    }
}

/// What the outbox sends now (ADR 0112 point 3, ADR 0025 addendum 2026-12-22). The engine asks again before every
/// operation, so a change of an answer holds or frees the next one at once; an operation already on its way finishes.
enum OutboxGate: Equatable, Sendable {
    /// The build switch is off (a UI-test launch only): every operation in its order, as before the preview.
    case asBefore
    /// Community mode: a waiting profile write goes before everything else, and while it waits (a retry
    /// after a failure) nothing else goes, so no upload ever overtakes the answers the person just gave. Then every
    /// other operation in its order.
    case profileFirst
    /// Local-only mode: a waiting profile write goes first, then deletes (taking data back is never held, ADR 0126), with
    /// the same safeguards as `profileAndDeletes`. Every other operation (creates, edits and moves of coffees, bags,
    /// brews and ratings, recipes, the look-up of a scanned coffee) stays in the outbox, in its order, and goes once the
    /// mode is community again; the label photo queue waits too.
    case profileOnly
    /// The server refused an upload for missing sharing answers (ADR 0120) and no profile answer with all three true came
    /// since: a waiting profile write goes first, then deletes (taking data back is never refused), in their order. Every
    /// other operation and the label photo queue wait, in their order. A delete that would remove a bag while an earlier
    /// operation waits stays queued too (`AccountStore.nextOutboxOperation`).
    case profileAndDeletes

    /// The server's sharing switch has no say, as in `SharingMode` (ADR 0126). `refusedByServer`
    /// (`AgreementsSyncState.isRefusedByServer`) holds uploads whatever the build switch says; it never opens what
    /// local-only mode holds.
    init(answers: SharingAnswers, previewSwitch: LawyerPreviewConsent, refusedByServer: Bool = false) {
        let base: OutboxGate
        if previewSwitch.isOn {
            base = answers.areAllGiven ? .profileFirst : .profileOnly
        } else {
            base = .asBefore
        }
        self = refusedByServer && base != .profileOnly ? .profileAndDeletes : base
    }

    /// True while no upload but the profile write and deletes may go; the label photo queue waits.
    var holdsUploads: Bool { self == .profileOnly || self == .profileAndDeletes }
}

extension StoredProfile {
    /// Whether the person has answered the consent screen: the version of its text is stored. Only for deciding what to
    /// ask; it never opens or closes the outbox (the three answers do, `OutboxGate`).
    var hasAnsweredConsentScreen: Bool { agreementsVersion != nil }
}

extension AccountStore {
    /// The mode of this store's profile under the store's switches (`AgreementsSyncState`). A profile that cannot be read
    /// counts as no answer given.
    func sharingMode() -> SharingMode {
        shared.agreements.sharingMode(of: try? profile())
    }

    /// What the outbox may send now for this store's profile. A profile that cannot be read counts as no answer given,
    /// so with the build switch on nothing but a profile write goes.
    func outboxGate() -> OutboxGate {
        shared.agreements.outboxGate(for: try? profile())
    }

    /// The server answered 403 `consent_required` to a request of this account (ADR 0120): its uploads are held, the
    /// mode is local-only and the profile is read again at the next idle slot (`AgreementsSyncState`).
    func noteConsentRefusal() {
        shared.agreements.noteConsentRefusal()
    }
}
