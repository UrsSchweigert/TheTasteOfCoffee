import Foundation
import Observation

/// The version of the sharing and offers text of `docs/design/lawyer-preview-texts.md` (ADR 0112 point 7, ADR 0113): one
/// whole number, raised when the lawyer changes the text. It is stored with every answer and sent in the profile write.
enum ConsentTextVersion {
    static let current = 1
}

/// What a person chose on the consent screen (ADR 0112, 0113): the three sharing answers, the offers answer and the
/// version of the text they saw. Nothing here is typed; each answer is a yes or a no.
struct ConsentChoice: Equatable, Sendable {
    var answers: SharingAnswers
    var offers: Bool
    var version: Int

    init(answers: SharingAnswers, offers: Bool, version: Int = ConsentTextVersion.current) {
        self.answers = answers
        self.offers = offers
        self.version = version
    }
}

/// The three boxes of the consent screen, each its own answer and its own sentence.
enum ConsentBox: CaseIterable, Sendable {
    /// My coffees and ratings go into the community numbers.
    case community
    /// My shelf goes into the exact statistics only the Mokiva Team sees.
    case shelf
    /// Combined numbers may be used in talks with roasters.
    case roasters
}

/// The state of the consent screen (ADR 0112 point 1): three unticked boxes and an unticked offers switch. Ticking one box
/// never ticks another, there is no "agree to all", and "Continue" is always possible: it hands over what the person
/// chose, nothing more.
@MainActor
@Observable
final class ConsentScreenModel {
    private(set) var communityNumbers = false
    private(set) var shelfStatistics = false
    private(set) var roasterTalks = false
    /// The offers switch (ADR 0113). Not one of the three answers; it never changes them and they never change it.
    var offers = false

    /// The version of the text on the screen.
    let version: Int

    init(version: Int = ConsentTextVersion.current) {
        self.version = version
    }

    func isTicked(_ box: ConsentBox) -> Bool {
        switch box {
        case .community: communityNumbers
        case .shelf: shelfStatistics
        case .roasters: roasterTalks
        }
    }

    /// Flips one box and no other.
    func toggle(_ box: ConsentBox) {
        switch box {
        case .community: communityNumbers.toggle()
        case .shelf: shelfStatistics.toggle()
        case .roasters: roasterTalks.toggle()
        }
    }

    /// Continue is never disabled: a person who ticks nothing continues in local-only mode.
    var canContinue: Bool { true }

    /// The three answers as they stand.
    var answers: SharingAnswers {
        SharingAnswers(communityNumbers: communityNumbers, shelfStatistics: shelfStatistics, roasterTalks: roasterTalks)
    }

    /// Fewer than three boxes ticked: the app works on the phone only.
    var isLocalOnly: Bool { !answers.areAllGiven }

    /// What "Continue" hands over.
    var choice: ConsentChoice {
        ConsentChoice(answers: answers, offers: offers, version: version)
    }
}

/// The choice made on the consent screen before sign-in, kept on this phone until the account's profile exists and
/// carries it (ADR 0112 point 1; docs/04, Onboarding). Two phone-only facts in the app's defaults (privacy manifest reason
/// `CA92.1`), never in the store, the outbox or an export: that the screen was left, and the choice itself. The choice is
/// removed once the profile has it. Forgotten with every other local marker (`SharingNoticeMarker.forget`).
struct PendingConsentStore: @unchecked Sendable {
    // `UserDefaults` is thread-safe; the keys are constants.
    static let seenKey = "consentScreenSeen"
    static let communityKey = "consentPendingCommunity"
    static let shelfKey = "consentPendingShelf"
    static let roastersKey = "consentPendingRoasters"
    static let offersKey = "consentPendingOffers"
    static let versionKey = "consentPendingVersion"

    static let standard = PendingConsentStore(defaults: .standard)

    private let defaults: UserDefaults

    init(defaults: UserDefaults) {
        self.defaults = defaults
    }

    /// Whether the person left the consent screen on this phone.
    var hasLeftScreen: Bool { defaults.bool(forKey: Self.seenKey) }

    /// The choice waiting for a profile, nil when none.
    var pending: ConsentChoice? {
        let version = defaults.integer(forKey: Self.versionKey)
        guard version > 0 else {
            return nil
        }
        return ConsentChoice(
            answers: SharingAnswers(
                communityNumbers: defaults.bool(forKey: Self.communityKey),
                shelfStatistics: defaults.bool(forKey: Self.shelfKey),
                roasterTalks: defaults.bool(forKey: Self.roastersKey)
            ),
            offers: defaults.bool(forKey: Self.offersKey),
            version: version
        )
    }

    /// The screen was left with `choice`: both facts are kept.
    func leave(with choice: ConsentChoice) {
        defaults.set(choice.answers.communityNumbers, forKey: Self.communityKey)
        defaults.set(choice.answers.shelfStatistics, forKey: Self.shelfKey)
        defaults.set(choice.answers.roasterTalks, forKey: Self.roastersKey)
        defaults.set(choice.offers, forKey: Self.offersKey)
        defaults.set(choice.version, forKey: Self.versionKey)
        defaults.set(true, forKey: Self.seenKey)
    }

    /// The screen was left in the account's own flow: the pre-sign-in screen is not shown again on this phone.
    func markLeft() {
        defaults.set(true, forKey: Self.seenKey)
    }

    /// The profile carries the choice: it is no longer waiting. That the screen was left stays.
    func clearPending() {
        for key in [Self.communityKey, Self.shelfKey, Self.roastersKey, Self.offersKey, Self.versionKey] {
            defaults.removeObject(forKey: key)
        }
    }

    /// Forgets both facts, so the screen shows again.
    func forget() {
        clearPending()
        defaults.removeObject(forKey: Self.seenKey)
    }
}
