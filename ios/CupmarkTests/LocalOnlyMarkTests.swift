import SwiftData
import XCTest
@testable import Cupmark

/// Local-only items (ADR 0091): a marked bean, bag or brew, and a brew of a marked bag, stays on the phone. No operation
/// is ever queued for it and a delete removes it at once. Phones that hold rows of an earlier test build keep them so.
final class LocalOnlyMarkTests: XCTestCase {
    func testEditsOfMarkedItemsQueueNothing() throws {
        let store = try AccountStore.inMemory()
        try LocalOnlyFixtures.addMarkedBags(to: store)
        let entry = try XCTUnwrap(try store.context.fetch(FetchDescriptor<StoredShelfEntry>()).first { entry in !entry.finished })
        let rated = try XCTUnwrap(entry.liveBrewsNewestFirst.first)

        // Rating a brew again, finishing and un-finishing a bag, changing its coffee.
        try store.update(rated) { same in
            try same.setRating(RatingValues(scores: [Vocabulary.Criterion.overall.rawValue: Vocabulary.Ranges.scale.maximum]))
        }
        try store.setFinished(true, for: entry)
        try store.setFinished(false, for: entry)
        var other = StoredBean()
        try store.addBean(&other, syncState: .synced)
        try store.changeCoffee(of: entry, to: other)

        XCTAssertEqual(try store.outboxOperations().count, 0)
    }

    func testABrewAddedToAMarkedBagStaysLocal() throws {
        let store = try AccountStore.inMemory()
        try LocalOnlyFixtures.addMarkedBags(to: store)
        let entry = try XCTUnwrap(try store.context.fetch(FetchDescriptor<StoredShelfEntry>()).first)
        var brew = StoredBrew(brewedAtMilliseconds: 1_000, methodID: try StoreFixtures.first(Vocabulary.Method.self).rawValue)

        try store.addBrew(&brew, shelfEntry: entry)

        XCTAssertEqual(brew.syncState, .pendingCreate, "made on the device like any new brew")
        XCTAssertEqual(try store.outboxOperations().count, 0, "but never queued: its bag is local-only")
    }

    func testDeletingAMarkedBrewOrBagRemovesItAtOnceWithoutADeleteOperation() throws {
        let store = try AccountStore.inMemory()
        try LocalOnlyFixtures.addMarkedBags(to: store)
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

    func testARealBagStillQueuesItsEditsNextToMarkedOnes() throws {
        let store = try AccountStore.inMemory()
        let real = try StoreFixtures.syncedShelfEntry(in: store)
        try LocalOnlyFixtures.addMarkedBags(to: store)

        try store.setFinished(true, for: real)

        XCTAssertEqual(try store.outboxOperations().map { operation in "\(operation.actionRaw) \(operation.resourceRaw) \(operation.localID == real.localID)" }, ["update shelf_entry true"])
    }
}

/// Rows as an earlier test build left them on a phone: bags with rated brews, each row marked local-only.
enum LocalOnlyFixtures {
    static func addMarkedBags(to store: AccountStore) throws {
        let method = try StoreFixtures.first(Vocabulary.Method.self).rawValue
        for bagIndex in 0..<3 {
            let bean = StoredBean()
            bean.pickedOriginID = try StoreFixtures.first(Vocabulary.Origin.self).rawValue
            bean.syncState = .synced
            let entry = StoredShelfEntry(purchaseDate: try XCTUnwrap(API.CalendarDate(year: 2026, month: 11, day: 1 + bagIndex)))
            entry.finished = bagIndex == 2
            entry.syncState = .synced
            try store.writeAndSave {
                store.context.insert(bean)
                store.context.insert(entry)
                entry.bean = bean
                try store.stageLocalOnlyMark(for: bean.localID, tag: .testData)
                try store.stageLocalOnlyMark(for: entry.localID, tag: .testData)
                for brewIndex in 0..<3 {
                    let brew = StoredBrew(brewedAtMilliseconds: Int64(1_000 * (bagIndex * 3 + brewIndex + 1)), methodID: method)
                    try brew.setRating(RatingValues(scores: [Vocabulary.Criterion.overall.rawValue: Vocabulary.Ranges.scale.maximum]))
                    brew.syncState = .synced
                    store.context.insert(brew)
                    brew.shelfEntry = entry
                    try store.stageLocalOnlyMark(for: brew.localID, tag: .testData)
                }
            }
        }
    }
}
