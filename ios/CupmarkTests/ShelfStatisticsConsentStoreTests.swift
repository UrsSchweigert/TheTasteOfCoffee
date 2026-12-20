import SwiftData
import XCTest
@testable import Cupmark

/// The shelf-statistics consent in the local store (ADR 0086 point 4): `StoredProfile.contributeShelfStatistics`.
///
/// It is nil on every profile of an older store and on every new profile, and reads as false: never pre-set. It is a
/// separate consent: a write of the aggregates consent never changes it, and setting it never changes the aggregates
/// consent. How it travels in the profile write and the pull is in `ShelfStatisticsConsentSyncTests`.
@MainActor
final class ShelfStatisticsConsentStoreTests: XCTestCase {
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
            .appending(path: "ShelfStatisticsConsentStoreTests-\(UUID().uuidString)", directoryHint: .isDirectory)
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

    /// What a store of the previous version holds: a synced profile that agreed to the aggregates and opted out of
    /// sharing, and a synced bean with one finished bag that has its day.
    private struct Version15Store {
        let profile: UUID
        let bean: UUID
        let bag: UUID
    }

    /// Writes a store with version 15's schema (no plan), as a build of version 15 leaves it.
    private func writeVersion15Store(in folder: URL) throws -> Version15Store {
        let context = ModelContext(try container(Schema(versionedSchema: CupmarkSchemaV15.self), in: folder))
        let profile = CupmarkSchemaV14.StoredProfile(localeID: VocabularyLanguage.de.rawValue, contributeToAggregates: true)
        profile.syncStateRaw = SyncState.synced.rawValue
        profile.sharingOptOut = true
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
        return Version15Store(profile: profile.localID, bean: bean.localID, bag: bag.localID)
    }

    func testAVersion15StoreMigratesWithTheConsentOffAndEveryOtherValueKept() throws {
        let folder = try newFolder()
        let written = try writeVersion15Store(in: folder)
        let file = try StoreLocation.fileURL(for: account, in: folder)
        XCTAssertFalse(StoreOpening.isOfAnotherSchema(file), "version 15 is a known schema, never reset")

        let store = try AccountStore.open(for: account, in: folder)

        XCTAssertEqual(store.openOutcome, .opened, "taken to the current version by the plan, not reset")
        let profile = try XCTUnwrap(try store.profile())
        XCTAssertNil(profile.contributeShelfStatistics, "never pre-set")
        XCTAssertFalse(profile.isContributingShelfStatistics)
        XCTAssertTrue(profile.contributeToAggregates, "not taken from the aggregates consent, and that one is kept")
        XCTAssertEqual(profile.localID, written.profile)
        XCTAssertEqual(profile.localeID, VocabularyLanguage.de.rawValue)
        XCTAssertEqual(profile.sharingOptOut, true)
        XCTAssertEqual(profile.syncState, .synced)
        XCTAssertNil(profile.syncIssueRaw)
        let bag = try XCTUnwrap(try store.shelfEntry(localID: written.bag))
        XCTAssertTrue(bag.finished)
        XCTAssertEqual(bag.finishedDateRaw, "2026-12-10")
        XCTAssertEqual(bag.purchaseDateRaw, "2026-11-20")
        XCTAssertEqual(bag.roastDateRaw, "2026-11-18")
        XCTAssertEqual(bag.serverID, StoreFixtures.shelfEntryID)
        XCTAssertEqual(bag.syncState, .synced)
        XCTAssertEqual(bag.bean?.localID, written.bean)
        XCTAssertEqual(bag.bean?.serverID, StoreFixtures.beanID)
        XCTAssertTrue(try store.outboxOperations().isEmpty, "the migration queues nothing")
        XCTAssertEqual(try store.context.fetchCount(FetchDescriptor<StoredProfile>()), 1)
        XCTAssertEqual(try store.context.fetchCount(FetchDescriptor<StoredBean>()), 1)
        XCTAssertEqual(try store.context.fetchCount(FetchDescriptor<StoredShelfEntry>()), 1)
        XCTAssertEqual(try store.context.fetchCount(FetchDescriptor<StoredBrew>()), 0)
    }

    /// Writes a store with version 14's schema (no plan) holding one synced profile that agreed to the aggregates.
    private func writeVersion14Profile(in folder: URL) throws -> UUID {
        let context = ModelContext(try container(Schema(versionedSchema: CupmarkSchemaV14.self), in: folder))
        let profile = CupmarkSchemaV14.StoredProfile(localeID: VocabularyLanguage.en.rawValue, contributeToAggregates: true)
        profile.syncStateRaw = SyncState.synced.rawValue
        context.insert(profile)
        try context.save()
        return profile.localID
    }

    func testAVersion14StoreStillOpensWithTheConsentOff() throws {
        let folder = try newFolder()
        let written = try writeVersion14Profile(in: folder)
        let file = try StoreLocation.fileURL(for: account, in: folder)
        XCTAssertFalse(StoreOpening.isOfAnotherSchema(file), "version 14 is a known schema, never reset")

        let store = try AccountStore.open(for: account, in: folder)

        XCTAssertEqual(store.openOutcome, .opened)
        let profile = try XCTUnwrap(try store.profile())
        XCTAssertEqual(profile.localID, written)
        XCTAssertNil(profile.contributeShelfStatistics)
        XCTAssertTrue(profile.contributeToAggregates)
        XCTAssertNil(profile.sharingOptOut)
        XCTAssertEqual(profile.syncState, .synced)
        XCTAssertTrue(try store.outboxOperations().isEmpty)
    }

    func testTheConsentSetAfterTheMigrationIsThereAfterAReopen() throws {
        let folder = try newFolder()
        _ = try writeVersion15Store(in: folder)
        do {
            let store = try AccountStore.open(for: account, in: folder)
            let profile = try XCTUnwrap(try store.profile())
            try store.update(profile) { $0.isContributingShelfStatistics = true }
        }

        do {
            let reopened = try AccountStore.open(for: account, in: folder)

            XCTAssertEqual(reopened.openOutcome, .opened)
            let profile = try XCTUnwrap(try reopened.profile())
            XCTAssertEqual(profile.contributeShelfStatistics, true)
            XCTAssertTrue(profile.contributeToAggregates, "unchanged by the shelf-statistics consent")
            XCTAssertEqual(profile.sharingOptOut, true)

            try reopened.update(profile) { $0.isContributingShelfStatistics = false }
        }
        let again = try AccountStore.open(for: account, in: folder)
        XCTAssertEqual(try again.profile()?.contributeShelfStatistics, false, "withdrawn stays withdrawn")
        XCTAssertEqual(try again.profile()?.contributeToAggregates, true)
    }

    // MARK: - Never pre-set

    func testANewProfileHasTheConsentOffEvenWhenTheAggregatesAreAgreedTo() throws {
        let store = try AccountStore.inMemory()

        let profile = try store.setProfile(OnboardingRules.profile(agreed: true, preferredLanguages: ["de-CH"]))

        XCTAssertTrue(profile.contributeToAggregates)
        XCTAssertNil(profile.contributeShelfStatistics)
        XCTAssertFalse(profile.isContributingShelfStatistics)
        XCTAssertNil(StoredProfile(localeID: VocabularyLanguage.en.rawValue, contributeToAggregates: true).contributeShelfStatistics)
    }

    func testAProfileFromTheServerHasTheConsentOff() throws {
        let store = try AccountStore.inMemory()

        try store.addSyncedProfile(profileValues(aggregates: true))

        XCTAssertNil(try store.profile()?.contributeShelfStatistics)
    }

    // MARK: - Two separate consents

    func testWritesOfTheAggregatesConsentNeverChangeTheShelfStatisticsConsent() throws {
        let store = try AccountStore.inMemory()
        let profile = try store.setProfile(profileValues(aggregates: false))
        try store.update(profile) { $0.isContributingShelfStatistics = true }

        try store.setProfile(profileValues(aggregates: true))
        XCTAssertEqual(try store.profile()?.contributeShelfStatistics, true)
        try store.setProfile(profileValues(aggregates: false))
        XCTAssertEqual(try store.profile()?.contributeShelfStatistics, true)

        let current = try XCTUnwrap(try store.profile())
        try store.update(current) { $0.isContributingShelfStatistics = false }
        try store.setProfile(profileValues(aggregates: true))
        XCTAssertEqual(try store.profile()?.contributeShelfStatistics, false, "agreeing to the aggregates sets nothing here")
    }

    func testTheShelfStatisticsConsentNeverChangesTheAggregatesConsent() throws {
        for aggregates in [false, true] {
            let store = try AccountStore.inMemory()
            let profile = try store.setProfile(profileValues(aggregates: aggregates))

            try store.update(profile) { $0.isContributingShelfStatistics = true }
            XCTAssertEqual(try store.profile()?.contributeToAggregates, aggregates)
            try store.update(try XCTUnwrap(try store.profile())) { $0.isContributingShelfStatistics = false }
            XCTAssertEqual(try store.profile()?.contributeToAggregates, aggregates)
        }
    }

    func testApplyingProfileValuesKeepsTheLocalConsent() throws {
        let store = try AccountStore.inMemory()
        let profile = try store.setProfile(profileValues(aggregates: false))
        try store.update(profile) { $0.isContributingShelfStatistics = true }
        let current = try XCTUnwrap(try store.profile())

        current.apply(API.Profile(
            locale: .en,
            consent: API.Consent(contributeToAggregates: true, contributeShelfStatistics: false)
        ))

        XCTAssertEqual(current.contributeShelfStatistics, true, "only adoptShelfStatistics(from:) takes the server's word")
        XCTAssertTrue(current.contributeToAggregates)
    }

    // MARK: - The body

    func testTheProfileBodyAlwaysCarriesTheConsent() throws {
        let store = try AccountStore.inMemory()
        let profile = try store.setProfile(profileValues(aggregates: true))
        XCTAssertEqual(try XCTUnwrap(try store.profile()).apiProfile().consent.contributeShelfStatistics, false, "none set is sent as false")

        try store.update(profile) { $0.isContributingShelfStatistics = true }
        let body = try XCTUnwrap(try store.profile()).apiProfile()

        XCTAssertEqual(body.consent.contributeShelfStatistics, true)
        XCTAssertTrue(body.consent.contributeToAggregates)
    }
}
