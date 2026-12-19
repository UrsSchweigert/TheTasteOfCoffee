import Foundation

// The person's two coach consents on the stored profile (ADR 0078 point 10 and its addendum of 2026-12-09 section 7):
// `consent.ai_coach` and `consent.coach_review`. Each is set only by the person's own choice; giving or withdrawing one is
// a plain profile write queued like any other, and a choice equal to the stored value writes and queues nothing. A "no"
// to a flag never set is recorded as false and queued: the profile write sends a flag only once it is set, so the
// person's own answer is what reaches the server. Neither ever changes the other or any other consent.
extension AccountStore {
    /// Gives (`true`) or withdraws (`false`) the consent to send a dial-in's ids and numbers to the AI coach. Returns
    /// false when the store has no profile, true otherwise (also when nothing had to change).
    @discardableResult
    func setAICoachConsent(_ value: Bool) throws -> Bool {
        guard let profile = try profile() else {
            return false
        }
        if profile.aiCoach != value {
            try update(profile) { $0.isUsingAICoach = value }
        }
        return true
    }

    /// Gives (`true`) or withdraws (`false`) the consent to let the operator review the person's coaching sessions.
    /// Returns false when the store has no profile, true otherwise (also when nothing had to change).
    @discardableResult
    func setCoachReviewConsent(_ value: Bool) throws -> Bool {
        guard let profile = try profile() else {
            return false
        }
        if profile.coachReview != value {
            try update(profile) { $0.isAllowingCoachReview = value }
        }
        return true
    }
}
