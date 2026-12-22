import Foundation

/// What the account's gate does about the consent screen once someone is signed in (ADR 0112 point 1).
enum ConsentStep: Equatable, Sendable {
    /// The server's switch is not known yet and the profile has no answer: a moment's wait, as onboarding waits.
    case checking
    /// Show the consent screen. `createsProfile`: the account has no profile yet, so "Continue" makes it.
    case ask(createsProfile: Bool)
    /// The person answered before sign-in on this phone and the account has no profile: make it with the answers.
    case createProfile(ConsentChoice)
    /// The person answered before sign-in on this phone and the profile has no answer: put the answers on it.
    case apply(ConsentChoice)
}

/// The rules of where the consent screen shows, as pure functions so the tests need no view (docs/04, Onboarding). Every
/// rule starts with the build switch: with it off nothing here applies and the flow is as it was.
enum ConsentFlowRules {
    /// Whether the consent screen comes before Sign in with Apple: the build switch is on, the person has not left the
    /// screen on this phone, and no account deletion waits for a sign-in (that sign-in only finishes the deletion).
    static func showsBeforeSignIn(previewSwitch: LawyerPreviewConsent, hasLeftScreen: Bool, awaitsDeletion: Bool) -> Bool {
        previewSwitch.isOn && !hasLeftScreen && !awaitsDeletion
    }

    /// The step after sign-in, nil when the consent screen has nothing to do and the usual flow goes on.
    ///
    /// - With the profile on the phone and an answer on it: nothing.
    /// - The server's switch known off and the person never answered: nothing ("with either switch off nothing changes").
    /// - A choice made before sign-in and waiting: it goes onto the profile (or makes it) without asking again.
    /// - Otherwise the screen is asked once, "Continue" always possible. A profile that is on the phone waits a moment
    ///   for the first pull to say whether the server's switch is on (`OnboardingRules.serverWait`).
    static func step(
        previewSwitch: LawyerPreviewConsent,
        hasLocalProfile: Bool,
        hasAnswered: Bool,
        pending: ConsentChoice?,
        server: ServerProfileAnswer,
        serverSwitch: AgreementsSyncState.ServerSwitch,
        waitedLongEnough: Bool
    ) -> ConsentStep? {
        guard previewSwitch.isOn else {
            return nil
        }
        if hasLocalProfile {
            if hasAnswered || serverSwitch == .off {
                return nil
            }
            if let pending {
                return .apply(pending)
            }
            return serverSwitch == .unknown && !waitedLongEnough ? .checking : .ask(createsProfile: false)
        }
        // No profile here: onboarding's own decision says whether the account is new.
        guard OnboardingRules.decision(hasLocalProfile: false, server: server, waitedLongEnough: waitedLongEnough) == .onboarding else {
            return nil
        }
        if let pending {
            return .createProfile(pending)
        }
        return .ask(createsProfile: true)
    }
}
