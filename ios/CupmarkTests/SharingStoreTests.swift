import SwiftData
import XCTest
@testable import Cupmark

/// The sharing opt-out on the profile (ADR 0102 point 2): the schema step from version 13 to 14, the build switch (point
/// 8) and the phone-only notice marker (point 4).
private final class Counter: @unchecked Sendable {
    private let lock = NSLock()
    private var count = 0
    func bump() { lock.withLock { count += 1 } }
    var value: Int { lock.withLock { count } }
}

@MainActor
final class SharingStoreTests: XCTestCase {
    private let account = AccountID(subject: AuthFixtures.subject)
    private var folders: [URL] = []

    override func tearDown() async throws {
        for folder in folders {
            try? FileManager.default.removeItem(at: folder)
        }
        folders = []
    }

    private func newFolder() throws -> URL {
        let folder = FileManager.default.temporaryDirectory.appending(path: "SharingStoreTests-\(UUID().uuidString)", directoryHint: .isDirectory)
        folders.append(folder)
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        return folder
    }

    /// Writes a store with the previous schema (version 13, no plan), holding one profile.
    private func writeVersion13Store(in folder: URL, contribute: Bool, locale: String) throws {
        let schema = Schema(versionedSchema: CupmarkSchemaV13.self)
        let configuration = ModelConfiguration(
            try StoreLocation.fileStem(for: account),
            schema: schema,
            url: try StoreLocation.fileURL(for: account, in: folder),
            allowsSave: true,
            cloudKitDatabase: .none
        )
        let container = try ModelContainer(for: schema, configurations: configuration)
        let context = ModelContext(container)
        let profile = CupmarkSchemaV13.StoredProfile(localeID: locale, contributeToAggregates: contribute)
        profile.syncStateRaw = SyncState.synced.rawValue
        context.insert(profile)
        try context.save()
    }

    // MARK: - The migration

    func testAVersion13StoreWithConsentTrueMigratesWithEveryValueUnchanged() throws {
        let folder = try newFolder()
        try writeVersion13Store(in: folder, contribute: true, locale: "de")
        let file = try StoreLocation.fileURL(for: account, in: folder)
        XCTAssertFalse(StoreOpening.isOfAnotherSchema(file), "version 13 is a known schema, never reset")

        let store = try AccountStore.open(for: account, in: folder)

        XCTAssertEqual(store.openOutcome, .opened)
        let profile = try XCTUnwrap(try store.profile())
        XCTAssertTrue(profile.contributeToAggregates)
        XCTAssertEqual(profile.localeID, "de")
        XCTAssertEqual(profile.syncState, .synced)
        XCTAssertNil(profile.sharingOptOut, "absent for a record of the older schema")
        XCTAssertFalse(profile.isSharingOptedOut, "and read as false")
    }

    func testAVersion13StoreWithConsentFalseMigratesWithEveryValueUnchanged() throws {
        let folder = try newFolder()
        try writeVersion13Store(in: folder, contribute: false, locale: "en")

        let store = try AccountStore.open(for: account, in: folder)

        let profile = try XCTUnwrap(try store.profile())
        XCTAssertFalse(profile.contributeToAggregates)
        XCTAssertEqual(profile.localeID, "en")
        XCTAssertNil(profile.sharingOptOut)
        XCTAssertFalse(profile.isSharingOptedOut)
    }

    func testTheMigratedStoreKeepsAnOptOutAcrossAReopenAndNeverChangesTheOldFlag() throws {
        let folder = try newFolder()
        try writeVersion13Store(in: folder, contribute: true, locale: "en")
        do {
            let store = try AccountStore.open(for: account, in: folder)
            try store.writeAndSave {
                try XCTUnwrap(try store.profile()).isSharingOptedOut = true
            }
        }

        let reopened = try AccountStore.open(for: account, in: folder)

        let profile = try XCTUnwrap(try reopened.profile())
        XCTAssertEqual(profile.sharingOptOut, true)
        XCTAssertTrue(profile.contributeToAggregates, "the old flag is a separate value")
    }

    func testAnOptOutOfFalseIsKeptAsFalseAndNotAsAbsent() throws {
        let store = try AccountStore.inMemory()
        let profile = StoredProfile(localeID: "en", contributeToAggregates: false)
        store.context.insert(profile)
        profile.isSharingOptedOut = false
        try store.context.save()
        XCTAssertEqual(try store.profile()?.sharingOptOut, false)
    }

    // MARK: - The build switch

    func testTheSwitchIsOnInADebugBuild() {
        XCTAssertTrue(SharingAlwaysOn(.init(isDebugBuild: true, receiptFileName: nil)).isOn)
        XCTAssertTrue(SharingAlwaysOn(.init(isDebugBuild: true, receiptFileName: "receipt")).isOn)
    }

    func testTheSwitchIsOnInATestFlightBuild() {
        XCTAssertTrue(SharingAlwaysOn(.init(isDebugBuild: false, receiptFileName: "sandboxReceipt")).isOn)
    }

    func testTheSwitchIsOffInAnAppStoreBuildAndForAnythingUnknown() {
        XCTAssertFalse(SharingAlwaysOn(.init(isDebugBuild: false, receiptFileName: "receipt")).isOn)
        XCTAssertFalse(SharingAlwaysOn(.init(isDebugBuild: false, receiptFileName: nil)).isOn)
        XCTAssertFalse(SharingAlwaysOn(.init(isDebugBuild: false, receiptFileName: "")).isOn)
        XCTAssertFalse(SharingAlwaysOn(.init(isDebugBuild: false, receiptFileName: "SandboxReceipt")).isOn)
    }

    // MARK: - The notice marker

    private func marker() throws -> (SharingNoticeMarker, UserDefaults) {
        let suite = "SharingNoticeMarkerTests-\(UUID().uuidString)"
        let defaults = try XCTUnwrap(UserDefaults(suiteName: suite))
        addTeardownBlock { defaults.removePersistentDomain(forName: suite) }
        return (SharingNoticeMarker(defaults: defaults), defaults)
    }

    func testTheMarkerStartsAtNothingSeenAndRemembersTheVersion() throws {
        let (marker, _) = try marker()
        XCTAssertEqual(marker.seenVersion(for: account), 0)
        XCTAssertFalse(marker.hasSeen(1, account: account))
        marker.markSeen(1, account: account)
        XCTAssertTrue(marker.hasSeen(1, account: account))
        XCTAssertFalse(marker.hasSeen(2, account: account), "a newer notice is shown again")
        marker.markSeen(2, account: account)
        marker.markSeen(1, account: account)
        XCTAssertEqual(marker.seenVersion(for: account), 2, "an older version never lowers it")
    }

    func testTheMarkerIsPerAccount() throws {
        let (marker, _) = try marker()
        let other = AccountID(subject: "another-subject")
        marker.markSeen(1, account: account)
        XCTAssertFalse(marker.hasSeen(1, account: other), "a second person on the phone still gets their notice")
        XCTAssertTrue(marker.hasSeen(1, account: account))
    }

    func testForgettingTheMarkerShowsTheNoticeAgainForEveryAccount() throws {
        let (marker, defaults) = try marker()
        let other = AccountID(subject: "another-subject")
        marker.markSeen(3, account: account)
        marker.markSeen(3, account: other)
        marker.forget()
        XCTAssertEqual(marker.seenVersion(for: account), 0)
        XCTAssertEqual(marker.seenVersion(for: other), 0)
        XCTAssertNil(defaults.object(forKey: SharingNoticeMarker.key(for: account)))
    }

    func testRemovingLocalDataForgetsTheMarker() throws {
        let folder = try newFolder()
        let forgotten = Counter()
        let remover = LocalDataRemover(
            storesDirectory: folder,
            labelPhotos: LabelPhotoFolders(root: folder.appending(path: "L")),
            brewPhotos: BrewPhotoFolders(root: folder.appending(path: "B")),
            forgetSharingNotice: { forgotten.bump() },
            cancelFreshnessReminders: {}
        )
        try remover.removeOtherAccounts(keeping: account)
        XCTAssertEqual(forgotten.value, 1)
    }

    func testDeletingTheAccountForgetsTheMarker() throws {
        let folder = try newFolder()
        let forgotten = Counter()
        let data = AccountLocalData(
            storesDirectory: folder,
            labelPhotos: LabelPhotoFolders(root: folder.appending(path: "L")),
            brewPhotos: BrewPhotoFolders(root: folder.appending(path: "B")),
            catalogueImages: nil,
            catalogueBagLooks: nil,
            forgetEntitlement: {},
            forgetPlacementEvents: {},
            forgetSharingNotice: { forgotten.bump() },
            forgetFreshnessReminders: {}
        )
        data.removeCaches()
        XCTAssertEqual(forgotten.value, 1)
    }

    func testTheMarkerIsInNoStoreModel() {
        let names = CupmarkSchemaV17.models.map { model in String(describing: model) }
        XCTAssertFalse(names.contains { name in name.localizedCaseInsensitiveContains("notice") })
    }
}
