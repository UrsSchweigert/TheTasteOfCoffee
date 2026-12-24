import Foundation

/// The version of the AI usage terms of `docs/design/lawyer-preview-texts.md` (ADR 0114): one whole number, raised when the
/// terms change (2: a follow-up sends the step's earlier
/// questions and answers again, ADR 0116). It is stored with the person's answer (`ai_terms_version`) and a newer number asks again.
enum AITermsVersion {
    static let current = 2
}

/// Whether the coach may be used, as one rule for every place that asks (ADR 0114 points 3 and 4). With the build switch
/// off it is the old coach consent, a plain yes (`consent.ai_coach`). With the switch on it is a yes to the AI usage terms
/// of the current version: a yes with no version, or with an older one, counts as not answered, so the terms are asked
/// once more. The server stays the enforcer and checks `ai_coach` alone; this only keeps the app from asking it.
enum AITermsRule {
    static func isGiven(_ profile: StoredProfile?, previewSwitch: LawyerPreviewConsent) -> Bool {
        guard let profile, profile.isUsingAICoach else {
            return false
        }
        guard previewSwitch.isOn else {
            return true
        }
        return (profile.aiTermsVersion ?? 0) >= AITermsVersion.current
    }
}

extension AccountStore {
    /// The lawyer preview's build switch of this store (`AgreementsSyncState`): the app opens every store with
    /// `LawyerPreviewConsent.live`; a test store is off unless it asks.
    var previewSwitch: LawyerPreviewConsent { shared.agreements.previewSwitch }

    /// Whether the person has agreed to use the AI coach, by `AITermsRule`. False when the store has no profile or cannot
    /// be read.
    func isAICoachAgreed() -> Bool {
        AITermsRule.isGiven((try? profile()) ?? nil, previewSwitch: previewSwitch)
    }

    /// The person's yes to the AI coach: with the build switch on the yes to the current terms (answer, version; the
    /// server sets the date), else the old consent. Queued like any profile write. Returns false when the store has no
    /// profile, true otherwise.
    @discardableResult
    func giveAICoachAnswer() throws -> Bool {
        if previewSwitch.isOn {
            return try setAITermsAnswer(true, version: AITermsVersion.current)
        }
        return try setAICoachConsent(true)
    }

    /// The person's withdrawal, applied at once. With the build switch on it keeps the version of the terms it withdraws
    /// from. Returns false when the store has no profile, true otherwise.
    @discardableResult
    func withdrawAICoachAnswer() throws -> Bool {
        if previewSwitch.isOn {
            let version = try profile()?.aiTermsVersion ?? AITermsVersion.current
            return try setAITermsAnswer(false, version: AgreementTextVersion.validRange.contains(version) ? version : AITermsVersion.current)
        }
        return try setAICoachConsent(false)
    }
}
