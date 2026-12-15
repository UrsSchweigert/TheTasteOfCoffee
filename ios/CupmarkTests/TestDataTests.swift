import SwiftData
import XCTest
@testable import Cupmark

/// Test data for TestFlight checks (M7-T144, ADR 0091): the gate of the Settings row, the plan, adding (once), what the
/// rows are (local-only: no outbox operation, ever), removing exactly what was added, and the screen's model.
final class TestDataTests: XCTestCase {
    // MARK: - The gate

    func testTheRowIsOpenInADebugBuildAndInASandboxReceiptBuildOnly() {
        XCTAssertTrue(TestDataGate(.init(isDebugBuild: true, receiptFileName: nil)).isOpen, "a Debug build (UI tests)")
        XCTAssertTrue(TestDataGate(.init(isDebugBuild: false, receiptFileName: "sandboxReceipt")).isOpen, "TestFlight")
        XCTAssertFalse(TestDataGate(.init(isDebugBuild: false, receiptFileName: "receipt")).isOpen, "the App Store")
        XCTAssertFalse(TestDataGate(.init(isDebugBuild: false, receiptFileName: nil)).isOpen, "no receipt")
        XCTAssertFalse(TestDataGate(.init(isDebugBuild: false, receiptFileName: "Sandboxreceipt")).isOpen, "an unknown name is closed")
        XCTAssertFalse(TestDataGate(.init(isDebugBuild: false, receiptFileName: "")).isOpen)
    }

    // MARK: - The plan

    func testEveryBagOfThePlanHasThreeRatedBrewsAndOneBagIsFinished() {
        XCTAssertGreaterThanOrEqual(TestDataPlan.bags.count, 3)
        for bag in TestDataPlan.bags {
            XCTAssertGreaterThanOrEqual(bag.brewDaysAgo.count, 3, "'Your usual notes' waits for three rated brews")
            XCTAssertLessThan(bag.brewDaysAgo.max() ?? 0, bag.roastedDaysAgo, "a brew is never made before the roast")
        }
        XCTAssertEqual(TestDataPlan.bags.filter(\.isFinished).count, 1)
        XCTAssertTrue(TestDataPlan.bags.contains { bag in !bag.isFinished && bag.brewDaysAgo.contains { days in days < 7 } }, "'Your week' has brews")
    }

    func testScoresAreOnTheScaleAndDifferFromBrewToBrew() {
        let scale = Vocabulary.Ranges.scale
        var seen = Set<Double>()
        for (bagIndex, bag) in TestDataPlan.bags.enumerated() {
            for brewIndex in bag.brewDaysAgo.indices {
                for position in Vocabulary.Criterion.allCases.indices {
                    let score = TestDataPlan.score(position: position, bagIndex: bagIndex, brewIndex: brewIndex)
                    XCTAssertTrue((scale.minimum...scale.maximum).contains(score))
                    XCTAssertEqual((score - scale.minimum).truncatingRemainder(dividingBy: scale.multipleOf), 0, accuracy: 0.0001, "on a step of the scale")
                    seen.insert(score)
                }
            }
        }
        XCTAssertGreaterThan(seen.count, 3, "varied scores")
    }

    func testFlavourNotesAreVocabularyIdsWithinTheLimitAndNeighbouringBrewsShareSome() {
        let known = Set(Vocabulary.FlavourNote.allCases.map(\.rawValue))
        let first = TestDataPlan.flavourNotes(bagIndex: 0, brewIndex: 0)
        let second = TestDataPlan.flavourNotes(bagIndex: 0, brewIndex: 1)
        for notes in [first, second] {
            XCTAssertFalse(notes.isEmpty)
            XCTAssertLessThanOrEqual(notes.count, Vocabulary.Constants.maxPicks)
            XCTAssertTrue(Set(notes).isSubset(of: known))
        }
        XCTAssertFalse(Set(first).intersection(second).isEmpty)
    }

    // MARK: - Adding

    func testAddingMakesBagsWithRatedBrewsFromTheVocabularyAndNothingToSend() throws {
        let store = try AccountStore.inMemory()
        let outcome = try store.addTestData()

        let expectedBrews = TestDataPlan.bags.map(\.brewDaysAgo.count).reduce(0, +)
        XCTAssertEqual(outcome, .added(bags: TestDataPlan.bags.count, brews: expectedBrews))
        let entries = try store.context.fetch(FetchDescriptor<StoredShelfEntry>())
        let brews = try store.context.fetch(FetchDescriptor<StoredBrew>())
        XCTAssertEqual(entries.count, TestDataPlan.bags.count)
        XCTAssertEqual(brews.count, expectedBrews)
        XCTAssertEqual(entries.filter(\.finished).count, 1, "one finished bag")
        for entry in entries {
            XCTAssertNotNil(entry.bean)
            XCTAssertNil(entry.serverID)
            XCTAssertGreaterThanOrEqual(entry.liveBrewsNewestFirst.count, 3)
            XCTAssertNotNil(entry.roastDate)
        }
        let methods = Set(Vocabulary.Method.allCases.map(\.rawValue))
        let notes = Set(Vocabulary.FlavourNote.allCases.map(\.rawValue))
        for brew in brews {
            XCTAssertNil(brew.serverID)
            XCTAssertTrue(methods.contains(brew.methodID))
            let rating = try XCTUnwrap(brew.rating, "every test brew is rated")
            XCTAssertEqual(rating.scores.count, Vocabulary.Criterion.allCases.count)
            XCTAssertTrue(Set(rating.flavourNotes ?? []).isSubset(of: notes))
            XCTAssertLessThan(brew.brewedAt, Date())
            XCTAssertEqual(try store.brewPhotos(of: brew).count, 0, "no photo")
        }
        // Local-only: marked, and not one operation in the outbox.
        XCTAssertEqual(try store.localOnlyMarks(tag: .testData).count, entries.count + brews.count + (try store.context.fetch(FetchDescriptor<StoredBean>())).count)
        XCTAssertEqual(try store.outboxOperations().count, 0)
    }

    func testAddingTwiceDoesNotDuplicate() throws {
        let store = try AccountStore.inMemory()
        try store.addTestData()
        let marks = try store.localOnlyMarks(tag: .testData).count

        XCTAssertEqual(try store.addTestData(), .alreadyThere)

        XCTAssertEqual(try store.context.fetch(FetchDescriptor<StoredShelfEntry>()).count, TestDataPlan.bags.count)
        XCTAssertEqual(try store.localOnlyMarks(tag: .testData).count, marks)
        XCTAssertEqual(try store.outboxOperations().count, 0)
    }

    func testABagTheAccountHasFromTheCatalogueIsUsedAndStaysWhenTheTestDataGoes() throws {
        let store = try AccountStore.inMemory()
        var real = StoredBean()
        real.catalogueCoffeeID = FakeSyncBackend.id(801)
        try store.addBean(&real, syncState: .synced)
        try store.addTestData()
        XCTAssertEqual(try store.context.fetch(FetchDescriptor<StoredBean>()).count, TestDataPlan.bags.count, "one bean was there, the others are made")
        XCTAssertNil(try store.localOnlyMark(for: real.localID), "the account's own bean is not marked")

        try store.removeTestData()

        XCTAssertEqual(try store.context.fetch(FetchDescriptor<StoredBean>()).map(\.localID), [real.localID])
    }

    func testAFailedAddLeavesNothingBehind() throws {
        let store = try AccountStore.inMemory()
        store.willSave = { throw LocalStoreError.invalidDate }

        XCTAssertThrowsError(try store.addTestData())

        store.willSave = nil
        XCTAssertTrue(try store.context.fetch(FetchDescriptor<StoredShelfEntry>()).isEmpty)
        XCTAssertTrue(try store.context.fetch(FetchDescriptor<StoredBrew>()).isEmpty)
        XCTAssertTrue(try store.localOnlyMarks(tag: .testData).isEmpty, "no mark without its item")
        XCTAssertEqual(try store.outboxOperations().count, 0)
    }

    // MARK: - Local-only: nothing queued, whatever the person does

    func testEditsOfTestDataQueueNothing() throws {
        let store = try AccountStore.inMemory()
        try store.addTestData()
        let entry = try XCTUnwrap(try store.context.fetch(FetchDescriptor<StoredShelfEntry>()).first { entry in !entry.finished })
        let rated = try XCTUnwrap(entry.liveBrewsNewestFirst.first)

        // Rating a test brew again, finishing and un-finishing a test bag, changing its coffee.
        try store.write {
            try rated.setRating(RatingValues(scores: [Vocabulary.Criterion.overall.rawValue: Vocabulary.Ranges.scale.maximum]))
            try store.markUpdated(rated)
        }
        try store.setFinished(true, for: entry)
        try store.setFinished(false, for: entry)
        var other = StoredBean()
        try store.addBean(&other, syncState: .synced)
        try store.changeCoffee(of: entry, to: other)

        XCTAssertEqual(try store.outboxOperations().count, 0)
    }

    func testABrewAddedToATestBagStaysLocalAndGoesWithTheBag() throws {
        let store = try AccountStore.inMemory()
        try store.addTestData()
        let entry = try XCTUnwrap(try store.context.fetch(FetchDescriptor<StoredShelfEntry>()).first)
        var brew = StoredBrew(brewedAtMilliseconds: 1_000, methodID: try StoreFixtures.first(Vocabulary.Method.self).rawValue)

        try store.addBrew(&brew, shelfEntry: entry)

        XCTAssertEqual(brew.syncState, .pendingCreate, "made on the device like any new brew")
        XCTAssertEqual(try store.outboxOperations().count, 0, "but never queued: its bag is local-only")

        try store.removeTestData()

        XCTAssertNil(try store.brew(localID: brew.localID))
        XCTAssertTrue(try store.context.fetch(FetchDescriptor<StoredBrew>()).isEmpty)
    }

    func testDeletingATestBrewOrBagRemovesItAtOnceWithoutADeleteOperation() throws {
        let store = try AccountStore.inMemory()
        try store.addTestData()
        let entry = try XCTUnwrap(try store.context.fetch(FetchDescriptor<StoredShelfEntry>()).first)
        let brewCount = entry.liveBrewsNewestFirst.count
        let brew = try XCTUnwrap(entry.liveBrewsNewestFirst.first)
        let brewID = brew.localID

        try store.markDeleted(brew)

        XCTAssertNil(try store.brew(localID: brewID), "gone at once, not parked as pendingDelete")
        XCTAssertNil(try store.localOnlyMark(for: brewID))
        XCTAssertEqual(entry.liveBrewsNewestFirst.count, brewCount - 1)
        for remaining in entry.liveBrewsNewestFirst {
            try store.markDeleted(remaining)
        }
        try store.markDeleted(entry)
        XCTAssertNil(try store.shelfEntry(localID: entry.localID))
        XCTAssertNil(try store.localOnlyMark(for: entry.localID))
        XCTAssertEqual(try store.outboxOperations().count, 0)
    }

    func testARealBagStillQueuesItsEditsNextToTestData() throws {
        let store = try AccountStore.inMemory()
        let real = try StoreFixtures.syncedShelfEntry(in: store)
        try store.addTestData()

        try store.setFinished(true, for: real)

        XCTAssertEqual(try store.outboxOperations().map { operation in "\(operation.actionRaw) \(operation.resourceRaw) \(operation.localID == real.localID)" }, ["update shelf_entry true"])
    }

    // MARK: - Removing

    func testRemovingDeletesExactlyTheTestDataAndKeepsEverythingElse() throws {
        let store = try AccountStore.inMemory()
        let real = try StoreFixtures.syncedShelfEntry(in: store)
        let realBean = try XCTUnwrap(real.bean)
        var realBrew = StoredBrew(brewedAtMilliseconds: 2_000, methodID: try StoreFixtures.first(Vocabulary.Method.self).rawValue)
        try store.addBrew(&realBrew, shelfEntry: real, syncState: .synced)
        try store.addTestData()
        let operationsBefore = try store.outboxOperations().map(\.sequence)

        let removed = try store.removeTestData()

        XCTAssertEqual(removed.bags, TestDataPlan.bags.count)
        XCTAssertEqual(removed.brews, TestDataPlan.bags.map(\.brewDaysAgo.count).reduce(0, +))
        XCTAssertEqual(try store.context.fetch(FetchDescriptor<StoredShelfEntry>()).map(\.localID), [real.localID])
        XCTAssertEqual(try store.context.fetch(FetchDescriptor<StoredBrew>()).map(\.localID), [realBrew.localID])
        XCTAssertEqual(try store.context.fetch(FetchDescriptor<StoredBean>()).map(\.localID), [realBean.localID])
        XCTAssertTrue(try store.context.fetch(FetchDescriptor<LocalOnlyMark>()).isEmpty)
        XCTAssertEqual(try store.outboxOperations().map(\.sequence), operationsBefore, "the outbox is as it was")
        XCTAssertFalse(try store.hasTestData())
        XCTAssertEqual(try store.removeTestData(), TestDataSummary(), "removing again removes nothing")
    }

    func testTestDataCanBeAddedAgainAfterRemoving() throws {
        let store = try AccountStore.inMemory()
        try store.addTestData()
        try store.removeTestData()

        XCTAssertEqual(try store.addTestData(), .added(bags: TestDataPlan.bags.count, brews: TestDataPlan.bags.map(\.brewDaysAgo.count).reduce(0, +)))
        XCTAssertEqual(try store.testDataSummary().bags, TestDataPlan.bags.count)
    }

    func testTestDataDeletedByHandCannotLeaveAddAndRemoveStuck() throws {
        let store = try AccountStore.inMemory()
        try store.addTestData()
        // The person deletes every test brew and bag by hand; the marked test beans stay.
        for entry in try store.context.fetch(FetchDescriptor<StoredShelfEntry>()) {
            for brew in entry.liveBrewsNewestFirst {
                try store.markDeleted(brew)
            }
            try store.markDeleted(entry)
        }
        XCTAssertFalse(try store.testDataSummary().isEmpty, "Remove stays possible: marks are left")
        XCTAssertFalse(try store.hasTestData(), "no test bag is left, so adding is not 'already there'")

        XCTAssertEqual(try store.addTestData(), .added(bags: TestDataPlan.bags.count, brews: TestDataPlan.bags.map(\.brewDaysAgo.count).reduce(0, +)))
        XCTAssertEqual(try store.context.fetch(FetchDescriptor<StoredBean>()).count, TestDataPlan.bags.count, "no orphaned bean is left over")

        // And again by hand, then Remove alone cleans everything, orphaned beans included.
        for entry in try store.context.fetch(FetchDescriptor<StoredShelfEntry>()) {
            for brew in entry.liveBrewsNewestFirst {
                try store.markDeleted(brew)
            }
            try store.markDeleted(entry)
        }
        try store.removeTestData()
        XCTAssertTrue(try store.context.fetch(FetchDescriptor<StoredBean>()).isEmpty)
        XCTAssertTrue(try store.context.fetch(FetchDescriptor<LocalOnlyMark>()).isEmpty)
        XCTAssertTrue(try store.testDataSummary().isEmpty)
    }

    func testAFailedRemovalLeavesEverythingInPlace() throws {
        let store = try AccountStore.inMemory()
        try store.addTestData()
        let before = try store.testDataSummary()
        store.willSave = { throw LocalStoreError.invalidDate }

        XCTAssertThrowsError(try store.removeTestData())

        store.willSave = nil
        XCTAssertEqual(try store.testDataSummary(), before)
        XCTAssertEqual(try store.context.fetch(FetchDescriptor<StoredBean>()).count, TestDataPlan.bags.count)
        XCTAssertEqual(try store.localOnlyMarks(tag: .testData).count, before.marks)
        XCTAssertEqual(try store.outboxOperations().count, 0)
    }

    // MARK: - The model

    @MainActor
    func testTheModelAddsOnceRemovesAndCounts() throws {
        let store = try AccountStore.inMemory()
        let model = TestDataModel(store: store)
        XCTAssertTrue(model.summary.isEmpty)
        XCTAssertEqual(model.result, .untouched)

        model.add()
        XCTAssertEqual(model.result, .added)
        XCTAssertEqual(model.summary.bags, TestDataPlan.bags.count)

        model.add()
        XCTAssertEqual(model.result, .alreadyThere)
        XCTAssertEqual(model.summary.bags, TestDataPlan.bags.count, "not doubled")

        model.remove()
        XCTAssertEqual(model.result, .removed)
        XCTAssertTrue(model.summary.isEmpty)
    }

    @MainActor
    func testTheModelReportsAFailedWrite() throws {
        let store = try AccountStore.inMemory()
        store.willSave = { throw LocalStoreError.invalidDate }
        let model = TestDataModel(store: store)

        model.add()

        XCTAssertEqual(model.result, .failed)
        XCTAssertTrue(model.summary.isEmpty)
    }

    // MARK: - Strings

    func testTheTestDataStringsAreInBothLanguages() throws {
        let app = Bundle(for: AppBundleToken.self)
        for language in ["en", "de"] {
            let bundle = try XCTUnwrap(app.path(forResource: language, ofType: "lproj").flatMap(Bundle.init(path:)))
            for key in ["settings.test_data", "test_data.title", "test_data.add", "test_data.remove", "test_data.hint", "test_data.added", "test_data.removed"] {
                let value = bundle.localizedString(forKey: key, value: nil, table: nil)
                XCTAssertNotEqual(value, key, "\(language) \(key)")
                XCTAssertFalse(value.isEmpty)
            }
            XCTAssertEqual(L10n.testDataSummary("3", "12", bundle: bundle).contains("12"), true)
        }
    }
}
