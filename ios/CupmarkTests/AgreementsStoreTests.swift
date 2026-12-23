import SwiftData
import XCTest
@testable import Cupmark

/// The lawyer preview's answers in the local store (ADR 0112, 0113, 0114): the schema step from version 17 to 18, which
/// adds `contributeRoasterTalks`, `offers`, `agreementsVersion`, `aiTermsVersion`, `answeredAt` and `aiTermsAt` to the
/// profile, the store's writes of the answers, and their removal with the local data.
///
/// Every new field is nil on every profile of an older store and reads as false; every value a store of version 17 holds
/// is carried over as it is, whatever it was (true, false or absent). The mode and the offers state derived from the
/// answers are in `SharingModeTests`.
@MainActor
final class AgreementsStoreTests: XCTestCase {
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
            .appending(path: "AgreementsStoreTests-\(UUID().uuidString)", directoryHint: .isDirectory)
        folders.append(folder)
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        return folder
    }

    private func container(_ schema: Schema, in folder: URL, for owner: AccountID? = nil) throws -> ModelContainer {
        let owner = owner ?? account
        let configuration = ModelConfiguration(
            try StoreLocation.fileStem(for: owner),
            schema: schema,
            url: try StoreLocation.fileURL(for: owner, in: folder),
            allowsSave: true,
            cloudKitDatabase: .none
        )
        return try ModelContainer(for: schema, configurations: configuration)
    }

    // MARK: - The migration

    /// The values a profile of version 17 can hold. Each optional flag is tried absent, true and false across the cases.
    private struct Version17Profile {
        var aggregates: Bool
        var optOut: Bool?
        var shelfStatistics: Bool?
        var aiCoach: Bool?
        var coachReview: Bool?
        var locale: VocabularyLanguage
        var syncState: SyncState
        var syncIssueRaw: String?
    }

    private let version17Cases: [Version17Profile] = [
        Version17Profile(aggregates: false, locale: .en, syncState: .pendingCreate),
        Version17Profile(
            aggregates: true, optOut: true, shelfStatistics: true, aiCoach: true, coachReview: true, locale: .de,
            syncState: .synced
        ),
        Version17Profile(
            aggregates: false, optOut: false, shelfStatistics: false, aiCoach: false, coachReview: false, locale: .en,
            syncState: .pendingUpdate
        ),
        Version17Profile(
            aggregates: true, optOut: nil, shelfStatistics: false, aiCoach: true, coachReview: nil, locale: .de,
            syncState: .pendingUpdate, syncIssueRaw: SyncIssue.rejected.rawValue
        ),
        Version17Profile(
            aggregates: false, optOut: true, shelfStatistics: nil, aiCoach: false, coachReview: true, locale: .en,
            syncState: .synced
        ),
    ]

    private struct WrittenStore {
        let profile: UUID
        let bean: UUID
        let bag: UUID
        let operation: UUID
    }

    /// Writes a store with version 17's schema (no plan), as a build of version 17 leaves it: the profile, a synced bean
    /// with one finished bag and one queued profile write.
    private func writeVersion17Store(_ values: Version17Profile, in folder: URL, for owner: AccountID? = nil) throws -> WrittenStore {
        let context = ModelContext(try container(Schema(versionedSchema: CupmarkSchemaV17.self), in: folder, for: owner))
        let profile = CupmarkSchemaV17.StoredProfile(localeID: values.locale.rawValue, contributeToAggregates: values.aggregates)
        profile.syncStateRaw = values.syncState.rawValue
        profile.syncIssueRaw = values.syncIssueRaw
        profile.sharingOptOut = values.optOut
        profile.contributeShelfStatistics = values.shelfStatistics
        profile.aiCoach = values.aiCoach
        profile.coachReview = values.coachReview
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
        let operation = CupmarkSchemaV13.OutboxOperation(
            sequence: 7,
            resourceRaw: OutboxResource.profile.rawValue,
            actionRaw: OutboxAction.update.rawValue,
            localID: profile.localID
        )
        context.insert(operation)
        try context.save()
        return WrittenStore(profile: profile.localID, bean: bean.localID, bag: bag.localID, operation: operation.localID)
    }

    private func assertNewFieldsAbsent(_ profile: StoredProfile, _ label: String, line: UInt = #line) {
        XCTAssertNil(profile.contributeRoasterTalks, "\(label): never pre-set", line: line)
        XCTAssertNil(profile.offers, "\(label): never pre-set", line: line)
        XCTAssertNil(profile.agreementsVersion, label, line: line)
        XCTAssertNil(profile.aiTermsVersion, label, line: line)
        XCTAssertNil(profile.answeredAt, label, line: line)
        XCTAssertNil(profile.aiTermsAt, label, line: line)
        XCTAssertFalse(profile.isContributingRoasterTalks, "\(label): absent reads as false", line: line)
        XCTAssertFalse(profile.isReceivingOffers, "\(label): absent reads as false", line: line)
    }

    func testEveryVersion17ProfileMigratesWithTheNewFieldsAbsentAndEveryStoredValueUnchanged() throws {
        for (index, values) in version17Cases.enumerated() {
            let label = "case \(index)"
            let folder = try newFolder()
            let written = try writeVersion17Store(values, in: folder)
            XCTAssertFalse(StoreOpening.isOfAnotherSchema(try StoreLocation.fileURL(for: account, in: folder)), "\(label): known, never reset")

            let store = try AccountStore.open(for: account, in: folder)

            XCTAssertEqual(store.openOutcome, .opened, "\(label): taken to the current version by the plan, not reset")
            let profile = try XCTUnwrap(try store.profile(), label)
            assertNewFieldsAbsent(profile, label)
            XCTAssertEqual(profile.localID, written.profile, label)
            XCTAssertEqual(profile.contributeToAggregates, values.aggregates, "\(label): answer 1 is not rewritten")
            XCTAssertEqual(profile.sharingOptOut, values.optOut, label)
            XCTAssertEqual(profile.contributeShelfStatistics, values.shelfStatistics, "\(label): answer 2 is not rewritten")
            XCTAssertEqual(profile.aiCoach, values.aiCoach, "\(label): the AI-terms answer is not rewritten")
            XCTAssertEqual(profile.coachReview, values.coachReview, label)
            XCTAssertEqual(profile.localeID, values.locale.rawValue, label)
            XCTAssertEqual(profile.syncState, values.syncState, label)
            XCTAssertEqual(profile.syncIssueRaw, values.syncIssueRaw, label)
            XCTAssertEqual(profile.vocabularyVersion, Vocabulary.version, label)

            let bag = try XCTUnwrap(try store.shelfEntry(localID: written.bag), label)
            XCTAssertTrue(bag.finished, label)
            XCTAssertEqual(bag.finishedDateRaw, "2026-12-10", label)
            XCTAssertEqual(bag.purchaseDateRaw, "2026-11-20", label)
            XCTAssertEqual(bag.roastDateRaw, "2026-11-18", label)
            XCTAssertEqual(bag.serverID, StoreFixtures.shelfEntryID, label)
            XCTAssertEqual(bag.bean?.localID, written.bean, label)
            let operations = try store.outboxOperations()
            XCTAssertEqual(operations.map(\.sequence), [7], "\(label): the migration queues nothing and drops nothing")
            XCTAssertEqual(operations.first?.localID, written.operation, label)
            XCTAssertEqual(try store.context.fetchCount(FetchDescriptor<StoredProfile>()), 1, label)
            XCTAssertEqual(try store.context.fetchCount(FetchDescriptor<StoredBean>()), 1, label)
            XCTAssertEqual(try store.context.fetchCount(FetchDescriptor<StoredShelfEntry>()), 1, label)
        }
    }

    func testAMigratedStoreIsTheSameAfterASecondOpen() throws {
        let folder = try newFolder()
        _ = try writeVersion17Store(version17Cases[3], in: folder)
        let first = try StoreSnapshot.take(try AccountStore.open(for: account, in: folder).context)

        let again = try AccountStore.open(for: account, in: folder)

        XCTAssertEqual(again.openOutcome, .opened)
        StoreSnapshot.assertEqual(try StoreSnapshot.take(again.context), first, "a reopen changes nothing")
    }

    func testAVersion16StoreTakesBothStagesWithTheNewFieldsAbsent() throws {
        let folder = try newFolder()
        let context = ModelContext(try container(Schema(versionedSchema: CupmarkSchemaV16.self), in: folder))
        let written = CupmarkSchemaV16.StoredProfile(localeID: VocabularyLanguage.de.rawValue, contributeToAggregates: true)
        written.syncStateRaw = SyncState.synced.rawValue
        written.sharingOptOut = false
        written.contributeShelfStatistics = true
        context.insert(written)
        try context.save()

        let store = try AccountStore.open(for: account, in: folder)

        XCTAssertEqual(store.openOutcome, .opened)
        let profile = try XCTUnwrap(try store.profile())
        assertNewFieldsAbsent(profile, "version 16")
        XCTAssertEqual(profile.localID, written.localID)
        XCTAssertTrue(profile.contributeToAggregates)
        XCTAssertEqual(profile.sharingOptOut, false)
        XCTAssertEqual(profile.contributeShelfStatistics, true)
        XCTAssertNil(profile.aiCoach)
        XCTAssertNil(profile.coachReview)
        XCTAssertTrue(try store.outboxOperations().isEmpty)
    }

    func testTheNewFieldsSetAfterTheMigrationAreThereAfterAReopenAndFalseStaysFalse() throws {
        let folder = try newFolder()
        _ = try writeVersion17Store(version17Cases[1], in: folder)
        let answeredAt = Date(timeIntervalSince1970: 1_800_000_000.123)
        let termsAt = Date(timeIntervalSince1970: 1_800_000_100)
        do {
            let store = try AccountStore.open(for: account, in: folder)
            try store.writeAndSave {
                let profile = try XCTUnwrap(try store.profile())
                profile.contributeRoasterTalks = false
                profile.offers = false
                profile.agreementsVersion = 2
                profile.aiTermsVersion = 3
                profile.answeredAt = answeredAt
                profile.aiTermsAt = termsAt
            }
        }

        let reopened = try AccountStore.open(for: account, in: folder)

        XCTAssertEqual(reopened.openOutcome, .opened)
        let profile = try XCTUnwrap(try reopened.profile())
        XCTAssertEqual(profile.contributeRoasterTalks, false, "a false answer is kept as false, not as absent")
        XCTAssertEqual(profile.offers, false)
        XCTAssertEqual(profile.agreementsVersion, 2)
        XCTAssertEqual(profile.aiTermsVersion, 3)
        XCTAssertEqual(profile.answeredAt, answeredAt)
        XCTAssertEqual(profile.aiTermsAt, termsAt)
        XCTAssertTrue(profile.contributeToAggregates, "the older values stay as they were")
        XCTAssertEqual(profile.sharingOptOut, true)
        XCTAssertEqual(profile.contributeShelfStatistics, true)
        XCTAssertEqual(profile.aiCoach, true)
        XCTAssertEqual(profile.coachReview, true)
    }

    // MARK: - Never pre-set

    func testANewProfileHasEveryNewFieldAbsent() throws {
        let plain = StoredProfile(localeID: VocabularyLanguage.en.rawValue, contributeToAggregates: true)
        assertNewFieldsAbsent(plain, "init")

        let store = try AccountStore.inMemory()
        try store.setProfile(OnboardingRules.profile(agreed: true, preferredLanguages: ["de-CH"]))
        assertNewFieldsAbsent(try XCTUnwrap(try store.profile()), "onboarding")
    }

    func testTheExistingConsentWritesLeaveTheNewFieldsAlone() throws {
        let store = try AccountStore.inMemory()
        try store.setProfile(API.Profile(locale: .en, consent: API.Consent(contributeToAggregates: false)))
        try store.setOffersAnswer(true, version: 1)
        try store.setSharingAnswers(SharingAnswers(communityNumbers: true, shelfStatistics: true, roasterTalks: true), version: 1)

        try store.setAICoachConsent(true)
        try store.setCoachReviewConsent(true)
        try store.setProfile(API.Profile(locale: .de, consent: API.Consent(contributeToAggregates: false)))

        let profile = try XCTUnwrap(try store.profile())
        XCTAssertEqual(profile.contributeRoasterTalks, true)
        XCTAssertEqual(profile.offers, true)
        XCTAssertEqual(profile.agreementsVersion, 1)
        XCTAssertNil(profile.aiTermsVersion, "the old coach consent write sets no terms version")
        XCTAssertFalse(profile.contributeToAggregates, "the old profile write still sets answer 1")
    }

    // MARK: - The writes

    func testTheSharingAnswersAreStoredEachOnItsOwnWithTheVersion() throws {
        let store = try AccountStore.inMemory()
        try store.addSyncedProfile(API.Profile(locale: .en, consent: API.Consent(contributeToAggregates: false)))

        XCTAssertTrue(try store.setSharingAnswers(SharingAnswers(communityNumbers: false, shelfStatistics: true, roasterTalks: false), version: 1))

        let profile = try XCTUnwrap(try store.profile())
        XCTAssertFalse(profile.contributeToAggregates)
        XCTAssertEqual(profile.contributeShelfStatistics, true)
        XCTAssertEqual(profile.contributeRoasterTalks, false, "a no is stored as false")
        XCTAssertEqual(profile.agreementsVersion, 1)
        XCTAssertNil(profile.offers, "the offers answer is separate")
        XCTAssertNil(profile.aiCoach, "the AI-terms answer is separate")
        XCTAssertNil(profile.answeredAt, "the date is the server's")
        XCTAssertEqual(profile.syncState, .pendingUpdate)
        XCTAssertEqual(try store.outboxOperations().map(\.resourceRaw), [OutboxResource.profile.rawValue])
    }

    func testTheSameAnswersAgainQueueNothingAndANewVersionIsAWrite() throws {
        let store = try AccountStore.inMemory()
        try store.addSyncedProfile(API.Profile(locale: .en, consent: API.Consent(contributeToAggregates: false)))
        let all = SharingAnswers(communityNumbers: true, shelfStatistics: true, roasterTalks: true)

        try store.setSharingAnswers(all, version: 1)
        try settle(store)
        try store.setSharingAnswers(all, version: 1)
        XCTAssertTrue(try store.outboxOperations().isEmpty, "the same answers again write nothing")

        try store.setSharingAnswers(all, version: 2)
        XCTAssertEqual(try store.outboxOperations().count, 1, "the same answers to a newer text are recorded")
        XCTAssertEqual(try store.profile()?.agreementsVersion, 2)
    }

    func testTheOffersAnswerIsSeparateFromTheSharingAnswers() throws {
        let store = try AccountStore.inMemory()
        try store.addSyncedProfile(API.Profile(locale: .en, consent: API.Consent(contributeToAggregates: true)))

        try store.setOffersAnswer(true, version: 1)

        var profile = try XCTUnwrap(try store.profile())
        XCTAssertEqual(profile.offers, true)
        XCTAssertEqual(profile.agreementsVersion, 1)
        XCTAssertNil(profile.contributeRoasterTalks)
        XCTAssertNil(profile.contributeShelfStatistics)
        XCTAssertTrue(profile.contributeToAggregates)
        try settle(store)
        try store.setOffersAnswer(true, version: 1)
        XCTAssertTrue(try store.outboxOperations().isEmpty)

        try store.setOffersAnswer(false, version: 1)
        profile = try XCTUnwrap(try store.profile())
        XCTAssertEqual(profile.offers, false, "switched off is stored as false")
        XCTAssertEqual(try store.outboxOperations().count, 1)
    }

    func testTheAITermsAnswerSetsTheCoachConsentAndTheTermsVersionOnly() throws {
        let store = try AccountStore.inMemory()
        try store.addSyncedProfile(API.Profile(
            locale: .en,
            consent: API.Consent(contributeToAggregates: false, coachReview: true)
        ))

        try store.setAITermsAnswer(true, version: 1)

        var profile = try XCTUnwrap(try store.profile())
        XCTAssertEqual(profile.aiCoach, true)
        XCTAssertEqual(profile.aiTermsVersion, 1)
        XCTAssertEqual(profile.coachReview, true, "the session review is a separate consent")
        XCTAssertNil(profile.agreementsVersion)
        XCTAssertNil(profile.aiTermsAt, "the date is the server's")
        try settle(store)

        try store.setAITermsAnswer(false, version: 1)
        profile = try XCTUnwrap(try store.profile())
        XCTAssertEqual(profile.aiCoach, false, "a withdrawal is stored as false")
        XCTAssertEqual(profile.aiTermsVersion, 1)
        XCTAssertEqual(try store.outboxOperations().count, 1)
    }

    func testWithoutAProfileNothingIsWritten() throws {
        let store = try AccountStore.inMemory()

        XCTAssertFalse(try store.setSharingAnswers(SharingAnswers(communityNumbers: true, shelfStatistics: true, roasterTalks: true), version: 1))
        XCTAssertFalse(try store.setOffersAnswer(true, version: 1))
        XCTAssertFalse(try store.setAITermsAnswer(true, version: 1))

        XCTAssertNil(try store.profile())
        XCTAssertTrue(try store.outboxOperations().isEmpty)
    }

    /// The profile as the server confirmed it: no operation, synced.
    private func settle(_ store: AccountStore) throws {
        try store.writeAndSave {
            let profile = try XCTUnwrap(try store.profile())
            try store.removeOutboxOperations(for: profile.localID)
            profile.syncState = .synced
        }
    }

    // MARK: - Removal

    /// Gives `owner`'s store a profile with every new field set.
    private func storeWithEveryAnswer(for owner: AccountID, in folder: URL) throws {
        let store = try AccountStore.open(
            for: owner,
            in: folder,
            brewPhotos: BrewPhotoFolders(root: folder.appending(path: "B", directoryHint: .isDirectory)),
            labelPhotos: LabelPhotoFolders(root: folder.appending(path: "L", directoryHint: .isDirectory))
        )
        try store.addSyncedProfile(API.Profile(locale: .en, consent: API.Consent(contributeToAggregates: true)))
        try store.setSharingAnswers(SharingAnswers(communityNumbers: true, shelfStatistics: true, roasterTalks: true), version: 1)
        try store.setOffersAnswer(true, version: 1)
        try store.setAITermsAnswer(true, version: 1)
        try store.writeAndSave {
            let profile = try XCTUnwrap(try store.profile())
            profile.answeredAt = Date(timeIntervalSince1970: 1_800_000_000)
            profile.aiTermsAt = Date(timeIntervalSince1970: 1_800_000_000)
        }
    }

    private func reopenedProfile(of owner: AccountID, in folder: URL) throws -> StoredProfile? {
        try AccountStore.open(
            for: owner,
            in: folder,
            brewPhotos: BrewPhotoFolders(root: folder.appending(path: "B", directoryHint: .isDirectory)),
            labelPhotos: LabelPhotoFolders(root: folder.appending(path: "L", directoryHint: .isDirectory))
        ).profile()
    }

    func testRemovingLocalDataClearsTheOtherAccountsAnswersAndKeepsTheOwn() throws {
        let folder = try newFolder()
        let other = AccountID(subject: AuthFixtures.otherSubject)
        try storeWithEveryAnswer(for: account, in: folder)
        try storeWithEveryAnswer(for: other, in: folder)
        let remover = LocalDataRemover(
            storesDirectory: folder,
            labelPhotos: LabelPhotoFolders(root: folder.appending(path: "L", directoryHint: .isDirectory)),
            brewPhotos: BrewPhotoFolders(root: folder.appending(path: "B", directoryHint: .isDirectory)),
            forgetPlacementEvents: {},
            forgetSharingNotice: {},
            cancelFreshnessReminders: {}
        )

        XCTAssertEqual(try remover.removeOtherAccounts(keeping: account), 1)

        XCTAssertNil(try reopenedProfile(of: other, in: folder), "the answers, versions and dates went with the store")
        let own = try XCTUnwrap(try reopenedProfile(of: account, in: folder))
        XCTAssertEqual(own.offers, true)
        XCTAssertEqual(own.contributeRoasterTalks, true)
    }

    func testDeletingTheAccountClearsItsAnswers() throws {
        let folder = try newFolder()
        let suite = "AgreementsStoreTests-\(UUID().uuidString)"
        let defaults = try XCTUnwrap(UserDefaults(suiteName: suite))
        addTeardownBlock { defaults.removePersistentDomain(forName: suite) }
        try storeWithEveryAnswer(for: account, in: folder)
        let local = AccountLocalData(
            storesDirectory: folder,
            labelPhotos: LabelPhotoFolders(root: folder.appending(path: "L", directoryHint: .isDirectory)),
            brewPhotos: BrewPhotoFolders(root: folder.appending(path: "B", directoryHint: .isDirectory)),
            catalogueImages: nil,
            catalogueBagLooks: nil,
            forgetEntitlement: {},
            welcome: WelcomeSetting(defaults: defaults),
            forgetPlacementEvents: {},
            forgetSharingNotice: {},
            forgetFreshnessReminders: {}
        )

        try local.remove(account)

        XCTAssertNil(try reopenedProfile(of: account, in: folder), "the answers, versions and dates went with the store")
    }
}
