import Foundation

/// What the current account's pulls said about `GET /profile` (M2-T29), read from `SyncHost`.
enum ServerProfileAnswer: Equatable, Sendable {
    /// No pull has answered yet for this account.
    case notYet
    /// The server has a profile (200). The pull stored it, unless this build could not read it.
    case found
    /// The server has no profile (404).
    case missing
    /// The last pull failed (offline, a server error) and none had answered before.
    case unreachable
}

/// What the signed-in root shows (M2-T29).
enum OnboardingDecision: Equatable, Sendable {
    /// Waiting a moment for the first pull to say whether the server has a profile.
    case checking
    /// No profile here and none known on the server: the intro and the consent.
    case onboarding
    /// A profile exists (or the store cannot tell): the shelf.
    case done
}

/// The pages of onboarding, in order: one intro page (M14-T21; it was two), then the consent (D1, ADR 0017).
enum OnboardingPage: Int, CaseIterable, Sendable {
    case intro
    case consent

    var next: OnboardingPage? { OnboardingPage(rawValue: rawValue + 1) }
    var isLast: Bool { next == nil }
}

/// The rules of onboarding (M2-T29), as pure functions so the tests need no view.
enum OnboardingRules {
    /// How long the root waits for the first pull before onboarding shows anyway, so a slow
    /// or stuck sync (offline with queued writes ahead of the pull) never blocks the user.
    static let serverWait = Duration.seconds(5)

    /// Whether onboarding shows.
    /// - A local profile, also a pending one, ends it for good: it is never shown again.
    /// - Without one: a server 404 or a failed pull shows it at once; a found profile (which
    ///   the pull stored, or could not read) never does; before any answer the root waits
    ///   `serverWait`, then shows it.
    /// A profile made here while the server's state was unknown is checked against the server
    /// before it is sent and merged with the server's (`SyncEngine.resolvedProfile`, ADR 0025
    /// Addendum M2-T29), so showing onboarding offline never overwrites a profile made on
    /// another device, and never turns a "no" into "yes".
    static func decision(hasLocalProfile: Bool, server: ServerProfileAnswer, waitedLongEnough: Bool) -> OnboardingDecision {
        if hasLocalProfile {
            return .done
        }
        switch server {
        case .found:
            return .done
        case .missing, .unreachable:
            return .onboarding
        case .notYet:
            return waitedLongEnough ? .onboarding : .checking
        }
    }

    /// The profile's `locale`, exactly `de` or `en`: the first preferred language that is German
    /// or English (`Locale.preferredLanguages`; `de-CH` gives German, `fr` then `de` gives
    /// German, `fr` alone gives English). The rule is `VocabularyLanguage.resolving`, shared
    /// with the vocabulary labels (M2-T32).
    static func profileLocale(preferredLanguages: [String]) -> VocabularyLanguage {
        VocabularyLanguage.resolving(preferredLanguages: preferredLanguages)
    }

    /// The profile onboarding sends. Not agreeing is the default (D1): `agreed` is true only
    /// after the user turned the agree control on and finished.
    /// `shelfStatistics` is the separate shelf statistics switch (ADR 0086 point 4), nil when it was not shown;
    /// it is never taken from `agreed`.
    /// `coachReview` is the coach review switch (ADR 0078 addendum, section 7): only a yes is sent; off leaves the value out,
    /// which reads as off and never overwrites what the server holds. It is never taken from another choice.
    static func profile(agreed: Bool, shelfStatistics: Bool? = nil, coachReview: Bool = false, preferredLanguages: [String]) -> API.Profile {
        API.Profile(
            locale: profileLocale(preferredLanguages: preferredLanguages),
            consent: API.Consent(
                contributeToAggregates: agreed,
                coachReview: coachReview ? true : nil,
                contributeShelfStatistics: shelfStatistics
            )
        )
    }
}
