import Foundation

/// The three separate sharing answers of ADR 0112 point 2, as the stored profile holds them: (1) my coffees and ratings go
/// into the community numbers (`contributeToAggregates`), (2) my shelf goes into the exact statistics only the Mokiva Team
/// sees (`contributeShelfStatistics`), (3) combined numbers may be used in talks with roasters (`contributeRoasterTalks`).
/// An absent answer is false. Each is its own answer: none is ever derived from another.
struct SharingAnswers: Equatable, Sendable {
    var communityNumbers: Bool
    var shelfStatistics: Bool
    var roasterTalks: Bool

    /// No answer given, as before the person answered and when there is no profile.
    static let none = SharingAnswers(communityNumbers: false, shelfStatistics: false, roasterTalks: false)

    init(communityNumbers: Bool, shelfStatistics: Bool, roasterTalks: Bool) {
        self.communityNumbers = communityNumbers
        self.shelfStatistics = shelfStatistics
        self.roasterTalks = roasterTalks
    }

    /// The answers of `profile`; none when there is no profile.
    init(_ profile: StoredProfile?) {
        guard let profile else {
            self = .none
            return
        }
        self.init(
            communityNumbers: profile.contributeToAggregates,
            shelfStatistics: profile.isContributingShelfStatistics,
            roasterTalks: profile.isContributingRoasterTalks
        )
    }

    /// How many of the three are true, 0 to 3.
    var givenCount: Int {
        [communityNumbers, shelfStatistics, roasterTalks].filter { $0 }.count
    }

    /// True only when all three are true.
    var areAllGiven: Bool {
        communityNumbers && shelfStatistics && roasterTalks
    }
}

/// Whether the app works with the community or on the phone only (ADR 0112 point 3), the one rule every community place
/// reads. With the build switch (`LawyerPreviewConsent`) off it is always `community`: the app is as it was. The same
/// holds when the server said its sharing switch is off (ADR 0112 point 8, "with either switch off nothing changes";
/// `AgreementsSyncState`). Otherwise, also while the server's switch is not known yet, it is `community` only when all
/// three sharing answers are true and `localOnly` with 0, 1 or 2. The store's own value, with the switches the sync
/// learned, is `AccountStore.sharingMode()`.
enum SharingMode: Equatable, Sendable {
    /// No upload of coffees, ratings or shelf, no community numbers, no rankings, no community on your bags. Logging,
    /// rating, own statistics, Dial-in help and export work as before.
    case localOnly
    /// The community features, as the app has them without the switch.
    case community

    /// `hasAnswered`: the person has given an answer in this store (`StoredProfile.hasGivenSharingAnswer`). Then the
    /// server's "off" no longer counts: a failed read of the server's switch looks the same, and must never open what
    /// the person keeps on the phone (ADR 0112 addendum 2026-12-22).
    init(
        answers: SharingAnswers,
        previewSwitch: LawyerPreviewConsent,
        serverSwitch: AgreementsSyncState.ServerSwitch = .unknown,
        hasAnswered: Bool = false
    ) {
        guard previewSwitch.isOn, !(serverSwitch == .off && !hasAnswered) else {
            self = .community
            return
        }
        self = answers.areAllGiven ? .community : .localOnly
    }

    /// The mode of `profile` (none: no answer given) under `previewSwitch` and `serverSwitch`.
    init(_ profile: StoredProfile?, previewSwitch: LawyerPreviewConsent = .live, serverSwitch: AgreementsSyncState.ServerSwitch = .unknown) {
        self.init(
            answers: SharingAnswers(profile),
            previewSwitch: previewSwitch,
            serverSwitch: serverSwitch,
            hasAnswered: profile?.hasGivenSharingAnswer ?? false
        )
    }

    var isLocalOnly: Bool { self == .localOnly }
}

/// The offers answer of ADR 0113, read through the build switch. It is not one of the sharing answers and does not depend
/// on them or on `SharingMode`.
enum OffersState: Equatable, Sendable {
    /// The build switch is off: offers follow the rules from before the preview, and the offers answer is not read.
    case asBefore
    /// The switch is on and the person has not said yes (absent reads as no): no offer or placement card is shown.
    case off
    /// The switch is on and the person said yes.
    case on

    init(offers: Bool, previewSwitch: LawyerPreviewConsent) {
        guard previewSwitch.isOn else {
            self = .asBefore
            return
        }
        self = offers ? .on : .off
    }

    /// The state of `profile` (none: no answer given) under `previewSwitch`.
    init(_ profile: StoredProfile?, previewSwitch: LawyerPreviewConsent = .live) {
        self.init(offers: profile?.isReceivingOffers ?? false, previewSwitch: previewSwitch)
    }

    /// False only when the switch is on and the person has not said yes; with the switch off nothing changes.
    var allowsOffers: Bool { self != .off }
}
