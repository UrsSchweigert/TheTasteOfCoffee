import Foundation

// The person's coach consent on the stored profile (ADR 0078 point 10): `consent.ai_coach`. It is set only by the
// person's own choice; giving or withdrawing it is a plain profile write queued like any other, and a choice equal to
// the stored value writes and queues nothing. A "no" to a flag never set is recorded as false and queued: the profile
// write sends the flag only once it is set, so the person's own answer is what reaches the server. It never changes any
// other consent. The session-review consent (`coachReview`) is gone (ADR 0117 "The old review" point 3): nothing sets
// it, the profile write never sends it and a pull never reads it; the stored property stays in the schema, unused.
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
}
