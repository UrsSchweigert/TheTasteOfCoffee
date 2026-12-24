import SwiftData
import XCTest
@testable import Cupmark

/// The two coach consents in the local store (ADR 0078 point 10 and its addendum of 2026-12-09 section 7):
/// `StoredProfile.aiCoach` and `StoredProfile.coachReview`.
///
/// Both are nil on every profile of an older store and on every new profile, and read as false: never pre-set. Each is a
/// separate consent: neither changes the other, the shelf-statistics consent or the aggregates consent. A choice equal to
/// the stored value queues nothing; a withdrawal, and a first "no", is a plain queued profile write. The profile write
/// sends a flag only once it is set. How they travel in the profile write
/// and the pull is in `CoachConsentSyncTests`.
@MainActor
final class CoachConsentStoreTests: XCTestCase {
    private let account = AccountID(subject: AuthFixtures.subject)
    private var folders: [URL] = []

    override func tearDown() async throws {
        for folder in folders {
            try? FileManager.default.removeItem(at: folder)
        }
        folders = []
        // No super call: XCTest's own async tearDown only reports success, and calling it from the main actor would
        // send `self` off it, which Swift 6.1 rejects.
    }

    private func newFolder() throws -> URL {
        let folder = FileManager.default.temporaryDirectory
            .appending(path: "CoachConsentStoreTests-\(UUID().uuidString)", directoryHint: .isDirectory)
        folders.append(folder)
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        return folder
    }

    private func container(_ schema: Schema, in folder: URL) throws -> ModelContainer {
        let configuration = ModelConfiguration(
            try StoreLocation.fileStem(for: account),
            schema: schema,
            url: try StoreLocation.fileURL(for: account, in: folder),
            allowsSave: true,
            cloudKitDatabase: .none
        )
        return try ModelContainer(for: schema, configurations: configuration)
    }

    private func profileValues(aggregates: Bool) -> API.Profile {
        API.Profile(locale: .de, consent: API.Consent(contributeToAggregates: aggregates))
    }

    // MARK: - The migration

    /// What a store of the previous version holds: a synced profile with every earlier consent set, and a synced bean
    /// with one finished bag.
    private struct Version16Store {
        let profile: UUID
        let bean: UUID
        let bag: UUID
    }

    /// Writes a store with version 16's schema (no plan), as a build of version 16 leaves it.
    private func writeVersion16Store(in folder: URL) throws -> Version16Store {
        let context = ModelContext(try container(Schema(versionedSchema: CupmarkSchemaV16.self), in: folder))
        let profile = CupmarkSchemaV16.StoredProfile(localeID: VocabularyLanguage.de.rawValue, contributeToAggregates: true)
        profile.syncStateRaw = SyncState.synced.rawValue
        profile.sharingOptOut = true
        profile.contributeShelfStatistics = true
        context.insert(profile)
        let bean = CupmarkSchemaV15.StoredBean(serverID: StoreFixtures.beanID)
        bean.syncStateRaw = SyncState.synced.rawValue
        context.insert(bean)
        let bag = CupmarkSchemaV15.StoredShelfEntry(serverID: StoreFixtures.shelfEntryID, purchaseDate: try StoreFixtures.day("2026-11-20"))
        bag.syncStateRaw = SyncState.synced.rawValue
        bag.roastDateRaw = "2026-11-18"
        bag.finished = true
        bag.finishedDateRaw = "2026-12-10"
        context.insert(bag)
        bag.bean = bean
        try context.save()
        return Version16Store(profile: profile.localID, bean: bean.localID, bag: bag.localID)
    }

    func testAVersion16StoreMigratesWithBothConsentsOffAndEveryOtherValueKept() throws {
        let folder = try newFolder()
        let written = try writeVersion16Store(in: folder)
        let file = try StoreLocation.fileURL(for: account, in: folder)
        XCTAssertFalse(StoreOpening.isOfAnotherSchema(file), "version 16 is a known schema, never reset")

        let store = try AccountStore.open(for: account, in: folder)

        XCTAssertEqual(store.openOutcome, .opened, "taken to the current version by the plan, not reset")
        let profile = try XCTUnwrap(try store.profile())
        XCTAssertNil(profile.aiCoach, "never pre-set")
        XCTAssertNil(profile.coachReview, "never pre-set")
        XCTAssertFalse(profile.isUsingAICoach)
        XCTAssertFalse(profile.isAllowingCoachReview)
        XCTAssertEqual(profile.contributeShelfStatistics, true, "not taken from the shelf-statistics consent, which is kept")
        XCTAssertTrue(profile.contributeToAggregates)
        XCTAssertEqual(profile.sharingOptOut, true)
        XCTAssertEqual(profile.localID, written.profile)
        XCTAssertEqual(profile.localeID, VocabularyLanguage.de.rawValue)
        XCTAssertEqual(profile.syncState, .synced)
        XCTAssertNil(profile.syncIssueRaw)
        let bag = try XCTUnwrap(try store.shelfEntry(localID: written.bag))
        XCTAssertTrue(bag.finished)
        XCTAssertEqual(bag.finishedDateRaw, "2026-12-10")
        XCTAssertEqual(bag.purchaseDateRaw, "2026-11-20")
        XCTAssertEqual(bag.roastDateRaw, "2026-11-18")
        XCTAssertEqual(bag.serverID, StoreFixtures.shelfEntryID)
        XCTAssertEqual(bag.bean?.localID, written.bean)
        XCTAssertTrue(try store.outboxOperations().isEmpty, "the migration queues nothing")
        XCTAssertEqual(try store.context.fetchCount(FetchDescriptor<StoredProfile>()), 1)
        XCTAssertEqual(try store.context.fetchCount(FetchDescriptor<StoredBean>()), 1)
        XCTAssertEqual(try store.context.fetchCount(FetchDescriptor<StoredShelfEntry>()), 1)
    }

    func testAVersion15StoreStillOpensWithBothConsentsOff() throws {
        let folder = try newFolder()
        let context = ModelContext(try container(Schema(versionedSchema: CupmarkSchemaV15.self), in: folder))
        let written = CupmarkSchemaV14.StoredProfile(localeID: VocabularyLanguage.en.rawValue, contributeToAggregates: true)
        written.syncStateRaw = SyncState.synced.rawValue
        context.insert(written)
        try context.save()
        XCTAssertFalse(StoreOpening.isOfAnotherSchema(try StoreLocation.fileURL(for: account, in: folder)))

        let store = try AccountStore.open(for: account, in: folder)

        XCTAssertEqual(store.openOutcome, .opened)
        let profile = try XCTUnwrap(try store.profile())
        XCTAssertEqual(profile.localID, written.localID)
        XCTAssertNil(profile.aiCoach)
        XCTAssertNil(profile.coachReview)
        XCTAssertNil(profile.contributeShelfStatistics)
        XCTAssertTrue(profile.contributeToAggregates)
        XCTAssertTrue(try store.outboxOperations().isEmpty)
    }

    func testBothConsentsSetAfterTheMigrationAreThereAfterAReopen() throws {
        let folder = try newFolder()
        _ = try writeVersion16Store(in: folder)
        do {
            let store = try AccountStore.open(for: account, in: folder)
            XCTAssertTrue(try store.setAICoachConsent(true))
        }

        do {
            let reopened = try AccountStore.open(for: account, in: folder)
            XCTAssertEqual(reopened.openOutcome, .opened)
            let profile = try XCTUnwrap(try reopened.profile())
            XCTAssertEqual(profile.aiCoach, true)
            XCTAssertNil(profile.coachReview, "the session review is gone: nothing sets it")
            XCTAssertEqual(profile.contributeShelfStatistics, true, "unchanged by the coach consent")
            XCTAssertEqual(profile.sharingOptOut, true)
            XCTAssertTrue(profile.contributeToAggregates)
            try reopened.setAICoachConsent(false)
        }
        let again = try AccountStore.open(for: account, in: folder)
        XCTAssertEqual(try again.profile()?.aiCoach, false, "withdrawn stays withdrawn")
    }

    // MARK: - Never pre-set

    func testANewProfileHasBothConsentsOffEvenWhenEveryOtherConsentIsGiven() throws {
        let store = try AccountStore.inMemory()

        let profile = try store.setProfile(OnboardingRules.profile(agreed: true, preferredLanguages: ["de-CH"]))
        try store.update(profile) { $0.isContributingShelfStatistics = true }

        let current = try XCTUnwrap(try store.profile())
        XCTAssertNil(current.aiCoach)
        XCTAssertNil(current.coachReview)
        XCTAssertFalse(current.isUsingAICoach)
        XCTAssertFalse(current.isAllowingCoachReview)
        let plain = StoredProfile(localeID: VocabularyLanguage.en.rawValue, contributeToAggregates: true)
        XCTAssertNil(plain.aiCoach)
        XCTAssertNil(plain.coachReview)
    }

    func testAProfileFromTheServerTakesItsFlagsAndNoneWhenItHasNone() throws {
        let store = try AccountStore.inMemory()
        try store.addSyncedProfile(profileValues(aggregates: true))
        XCTAssertNil(try store.profile()?.aiCoach)
        XCTAssertNil(try store.profile()?.coachReview)

        let fromServer = StoredProfile(API.Profile(
            locale: .en,
            consent: API.Consent(contributeToAggregates: false, aiCoach: true, coachReview: false)
        ))
        XCTAssertEqual(fromServer.aiCoach, true)
        XCTAssertNil(fromServer.coachReview, "the server's review value is not read (ADR 0117)")
        XCTAssertNil(fromServer.contributeShelfStatistics)
    }

    // MARK: - Separate consents

    func testTheCoachConsentsChangeNoOtherConsentAndNoOtherConsentChangesThem() throws {
        for aggregates in [false, true] {
            let store = try AccountStore.inMemory()
            try store.setProfile(profileValues(aggregates: aggregates))

            try store.setAICoachConsent(true)
            var profile = try XCTUnwrap(try store.profile())
            XCTAssertNil(profile.coachReview, "the review is a separate consent")
            XCTAssertNil(profile.contributeShelfStatistics)
            XCTAssertEqual(profile.contributeToAggregates, aggregates)

            try store.update(profile) { $0.coachReview = true }
            try store.setAICoachConsent(false)
            profile = try XCTUnwrap(try store.profile())
            XCTAssertEqual(profile.coachReview, true, "withdrawing the coach leaves an older build's stored review alone")
            XCTAssertEqual(profile.aiCoach, false)

            try store.setProfile(profileValues(aggregates: !aggregates))
            try store.update(try XCTUnwrap(try store.profile())) { $0.isContributingShelfStatistics = true }
            profile = try XCTUnwrap(try store.profile())
            XCTAssertEqual(profile.aiCoach, false, "a write of the other values keeps it")
            XCTAssertEqual(profile.coachReview, true)
        }
    }

    func testApplyingProfileValuesKeepsTheLocalConsents() throws {
        let store = try AccountStore.inMemory()
        try store.setProfile(profileValues(aggregates: false))
        try store.setAICoachConsent(true)
        let current = try XCTUnwrap(try store.profile())

        current.apply(API.Profile(
            locale: .en,
            consent: API.Consent(contributeToAggregates: true, aiCoach: false, coachReview: true)
        ))

        XCTAssertEqual(current.aiCoach, true, "only adoptCoachConsent(from:) takes the server's word")
        XCTAssertNil(current.coachReview)
        XCTAssertTrue(current.contributeToAggregates)
    }

    func testAdoptingTakesEachFlagTheServerStatesAndKeepsWhatItLeavesOut() throws {
        let profile = StoredProfile(localeID: VocabularyLanguage.en.rawValue, contributeToAggregates: false)

        XCTAssertFalse(profile.adoptCoachConsent(from: API.Consent(contributeToAggregates: false)))
        XCTAssertFalse(profile.adoptCoachConsent(from: API.Consent(contributeToAggregates: false, aiCoach: false, coachReview: false)))
        XCTAssertNil(profile.aiCoach, "a confirmed false over nil reads the same and stays nil")
        XCTAssertNil(profile.coachReview)

        XCTAssertTrue(profile.adoptCoachConsent(from: API.Consent(contributeToAggregates: false, aiCoach: true)))
        XCTAssertEqual(profile.aiCoach, true)
        XCTAssertNil(profile.coachReview)

        XCTAssertFalse(profile.adoptCoachConsent(from: API.Consent(contributeToAggregates: false, coachReview: true)))
        XCTAssertEqual(profile.aiCoach, true, "left out, kept")
        XCTAssertNil(profile.coachReview, "the server's review value is ignored (ADR 0117)")

        profile.coachReview = true
        XCTAssertTrue(profile.adoptCoachConsent(from: API.Consent(contributeToAggregates: false, aiCoach: false, coachReview: false)))
        XCTAssertEqual(profile.aiCoach, false)
        XCTAssertEqual(profile.coachReview, true, "a stored review value is not changed either")
        XCTAssertNil(profile.contributeShelfStatistics)
    }

    // MARK: - Writes

    func testTheProfileBodyCarriesEachConsentOnlyOnceItIsSet() throws {
        let store = try AccountStore.inMemory()
        try store.setProfile(profileValues(aggregates: true))
        var body = try XCTUnwrap(try store.profile()).apiProfile()
        XCTAssertNil(body.consent.aiCoach, "never set: left out, so the server keeps what it holds")
        XCTAssertNil(body.consent.coachReview)
        XCTAssertEqual(body.consent.contributeShelfStatistics, false, "the shelf-statistics consent always goes")

        try store.setAICoachConsent(true)
        body = try XCTUnwrap(try store.profile()).apiProfile()
        XCTAssertEqual(body.consent.aiCoach, true)
        XCTAssertNil(body.consent.coachReview)

        XCTAssertTrue(body.consent.contributeToAggregates)
        XCTAssertNil(body.consent.sharingOptOut, "the opt-out is the engine's to add")

        try store.setAICoachConsent(false)
        body = try XCTUnwrap(try store.profile()).apiProfile()
        XCTAssertEqual(body.consent.aiCoach, false, "a withdrawal is sent as false")
    }

    func testTheProfileBodyNeverCarriesTheReviewWhateverAnOlderBuildStored() throws {
        // ADR 0117 "The old review" point 3: an older build stored true or false; neither goes out, also not with
        // the lawyer preview's answers.
        for stored in [true, false] {
            let store = try AccountStore.inMemory()
            let profile = try store.setProfile(profileValues(aggregates: true))
            try store.update(profile) {
                $0.coachReview = stored
                $0.isUsingAICoach = true
            }
            for carrying in [false, true] {
                let body = try XCTUnwrap(try store.profile()).apiProfile(carryingAnswers: carrying)
                XCTAssertNil(body.consent.coachReview, "stored \(stored), carrying \(carrying)")
                XCTAssertEqual(body.consent.aiCoach, true, "the coach consent still goes")
                let json = String(decoding: try JSONEncoder().encode(body.input), as: UTF8.self)
                XCTAssertFalse(json.contains("coach_review"), json)
            }
        }
    }

    func testAChoiceEqualToTheStoredValueQueuesNothing() throws {
        let store = try AccountStore.inMemory()
        try store.addSyncedProfile(profileValues(aggregates: false))

        try store.setAICoachConsent(true)
        XCTAssertEqual(try store.outboxOperations().count, 1)
        try settle(store)
        try store.setAICoachConsent(true)
        XCTAssertTrue(try store.outboxOperations().isEmpty, "the same yes again writes nothing")
        XCTAssertEqual(try store.profile()?.syncState, .synced)

        try store.setAICoachConsent(false)
        XCTAssertEqual(try store.outboxOperations().count, 1)
        try settle(store)
        try store.setAICoachConsent(false)
        XCTAssertTrue(try store.outboxOperations().isEmpty, "the same no again writes nothing")

        let fresh = try AccountStore.inMemory()
        try fresh.addSyncedProfile(profileValues(aggregates: false))
        try fresh.setAICoachConsent(false)
        XCTAssertEqual(try fresh.profile()?.aiCoach, false, "a first no is the person's answer and is recorded")
        XCTAssertEqual(try fresh.outboxOperations().count, 1)
    }

    /// The profile as the server confirmed it: no operation, synced.
    private func settle(_ store: AccountStore) throws {
        try store.writeAndSave {
            let profile = try XCTUnwrap(try store.profile())
            try store.removeOutboxOperations(for: profile.localID)
            profile.syncState = .synced
        }
    }

    func testAWithdrawalIsAPlainQueuedProfileWrite() throws {
        let store = try AccountStore.inMemory()
        try store.addSyncedProfile(API.Profile(
            locale: .de,
            consent: API.Consent(contributeToAggregates: false, aiCoach: true, coachReview: true)
        ))

        try store.setAICoachConsent(false)

        let profile = try XCTUnwrap(try store.profile())
        XCTAssertEqual(profile.aiCoach, false)
        XCTAssertEqual(profile.syncState, .pendingUpdate)
        let operations = try store.outboxOperations()
        XCTAssertEqual(operations.map(\.resourceRaw), [OutboxResource.profile.rawValue])
        XCTAssertEqual(operations.first?.localID, profile.localID)
    }

    func testWithoutAProfileNothingIsWritten() throws {
        let store = try AccountStore.inMemory()

        XCTAssertFalse(try store.setAICoachConsent(true))

        XCTAssertNil(try store.profile())
        XCTAssertTrue(try store.outboxOperations().isEmpty)
    }
}
