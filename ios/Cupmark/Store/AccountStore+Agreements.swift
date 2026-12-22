import Foundation

// The person's answers of the lawyer preview on the stored profile (ADR 0112, 0113, 0114): the three sharing answers with
// the version of the text they answered, the offers answer, and the AI-terms answer with the version of the terms. Each is
// set only by the person's own choice; a choice is a plain profile write queued like any other, and a choice equal to
// what is stored (answers and version) writes and queues nothing. A "no" is stored as false, not left absent, so a stored
// version and a false answer together say the person answered. The dates are the server's and are never set here.
extension AccountStore {
    /// Stores the three sharing answers and the version of the text they were given to. Returns false when the store has
    /// no profile, true otherwise (also when nothing had to change).
    @discardableResult
    func setSharingAnswers(_ answers: SharingAnswers, version: Int) throws -> Bool {
        guard let profile = try profile() else {
            return false
        }
        let unchanged = profile.contributeToAggregates == answers.communityNumbers
            && profile.contributeShelfStatistics == answers.shelfStatistics
            && profile.contributeRoasterTalks == answers.roasterTalks
            && profile.agreementsVersion == version
        if !unchanged {
            try update(profile) { stored in
                stored.contributeToAggregates = answers.communityNumbers
                stored.contributeShelfStatistics = answers.shelfStatistics
                stored.contributeRoasterTalks = answers.roasterTalks
                stored.agreementsVersion = version
            }
        }
        return true
    }

    /// Stores the offers answer and the version of the text it was given to (the sharing and offers text share one
    /// version, ADR 0113 point 4). Returns false when the store has no profile, true otherwise.
    @discardableResult
    func setOffersAnswer(_ value: Bool, version: Int) throws -> Bool {
        guard let profile = try profile() else {
            return false
        }
        if profile.offers != value || profile.agreementsVersion != version {
            try update(profile) { stored in
                stored.offers = value
                stored.agreementsVersion = version
            }
        }
        return true
    }

    /// Stores the AI-terms answer (`aiCoach`, ADR 0114 point 5) and the version of the terms it was given to. The
    /// session-review consent is not touched. Returns false when the store has no profile, true otherwise.
    @discardableResult
    func setAITermsAnswer(_ value: Bool, version: Int) throws -> Bool {
        guard let profile = try profile() else {
            return false
        }
        if profile.aiCoach != value || profile.aiTermsVersion != version {
            try update(profile) { stored in
                stored.aiCoach = value
                stored.aiTermsVersion = version
            }
        }
        return true
    }
}
