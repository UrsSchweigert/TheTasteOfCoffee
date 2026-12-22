import Foundation

// The person's answers of the lawyer preview on the stored profile (ADR 0112, 0113, 0114): the three sharing answers with
// the version of the text they answered, the offers answer, and the AI-terms answer with the version of the terms. Each is
// set only by the person's own choice; a choice is a plain profile write queued like any other, and a choice equal to
// what is stored (answers and version) writes and queues nothing. A "no" is stored as false, not left absent, so a stored
// version and a false answer together say the person answered. The dates are the server's and are never set here.
//
// A text version is an integer from 1 to 1000 (the contract's range for `agreements_version` and `ai_terms_version`); a
// setter refuses any other number before it changes anything (`AgreementTextVersion.check`), so the profile write never
// carries one the server would answer with 400, which would park the write and every later answer with it.

/// The text versions of the lawyer preview's texts (ADR 0112, 0113, 0114).
enum AgreementTextVersion {
    /// The numbers the contract accepts for `agreements_version` and `ai_terms_version`.
    static let validRange: ClosedRange<Int> = 1...1000

    /// The version a setter is given was not a contract number. Nothing was stored.
    struct OutOfRange: Error, Equatable {
        let version: Int
    }

    /// Throws `OutOfRange` for a number outside `validRange`.
    static func check(_ version: Int) throws {
        guard validRange.contains(version) else {
            throw OutOfRange(version: version)
        }
    }

    /// `version` when it is a contract number, nil otherwise: a stored number is sent only when the server takes it.
    static func sendable(_ version: Int?) -> Int? {
        version.flatMap { value in validRange.contains(value) ? value : nil }
    }
}

extension AccountStore {
    /// Stores the three sharing answers and the version of the text they were given to. Returns false when the store has
    /// no profile, true otherwise (also when nothing had to change).
    @discardableResult
    func setSharingAnswers(_ answers: SharingAnswers, version: Int) throws -> Bool {
        try AgreementTextVersion.check(version)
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
        try AgreementTextVersion.check(version)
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
    /// session-review consent is not touched. Returns false when the store has no profile, true otherwise. A withdrawal
    /// (false) stores the version of the terms it withdraws from, and the profile write sends it with the false (ADR
    /// 0025 addendum 2026-12-22).
    @discardableResult
    func setAITermsAnswer(_ value: Bool, version: Int) throws -> Bool {
        try AgreementTextVersion.check(version)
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

extension StoredProfile {
    /// Puts the consent screen's choice on this profile: the three sharing answers, the offers answer and the version of
    /// the text, each as a plain yes or no (a "no" is stored, not left absent). The AI-terms answer is not touched.
    func take(_ choice: ConsentChoice) {
        contributeToAggregates = choice.answers.communityNumbers
        contributeShelfStatistics = choice.answers.shelfStatistics
        contributeRoasterTalks = choice.answers.roasterTalks
        offers = choice.offers
        agreementsVersion = choice.version
    }
}

extension AccountStore {
    /// Creates the profile with the consent screen's choice already on it, or, when the store has one, puts the choice on
    /// it: one save and one queued profile write, so the first write carries the answers and no upload can come before
    /// them (ADR 0112 point 3, `OutboxGate`). `values` gives the locale. Throws `AgreementTextVersion.OutOfRange` for a
    /// version the contract does not take, before anything changes.
    @discardableResult
    func setProfile(_ values: API.Profile, answering choice: ConsentChoice) throws -> StoredProfile {
        try AgreementTextVersion.check(choice.version)
        return try setProfile(values, adjusting: { stored in stored.take(choice) })
    }

    /// Puts the consent screen's choice on the existing profile in one save. Returns false when the store has no profile,
    /// true otherwise (also when nothing had to change).
    @discardableResult
    func setConsentChoice(_ choice: ConsentChoice) throws -> Bool {
        try AgreementTextVersion.check(choice.version)
        guard let profile = try profile() else {
            return false
        }
        let unchanged = profile.contributeToAggregates == choice.answers.communityNumbers
            && profile.isContributingShelfStatistics == choice.answers.shelfStatistics
            && profile.isContributingRoasterTalks == choice.answers.roasterTalks
            && profile.isReceivingOffers == choice.offers
            && profile.agreementsVersion == choice.version
        if !unchanged {
            try update(profile) { stored in stored.take(choice) }
        }
        return true
    }
}
