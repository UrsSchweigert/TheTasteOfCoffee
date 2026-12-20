import XCTest
@testable import Cupmark

/// The A to Z sections and the recents of the roaster and coffee lists (M14-T32 a): letters, diacritics and case folding,
/// umlauts, digits to `#`, an empty list, one item, the rail's threshold, and the recents' order, cap and drops.
@MainActor
final class CataloguePickSectionsTests: XCTestCase {
    private struct Row: Identifiable, Sendable, Equatable {
        let id: String
        let name: String
    }

    private let english = Locale(identifier: "en")
    private let german = Locale(identifier: "de")

    private func sections(_ names: [String], locale: Locale? = nil) -> [CataloguePickSection<Row>] {
        let rows = names.enumerated().map { index, name in Row(id: String(format: "%03d", index), name: name) }
        return CataloguePickSections.sections(rows, name: \.name, locale: locale ?? english)
    }

    func testRowsAreSortedAndSplitByLetterWithOnlyTheLettersThatExist() {
        let result = sections(["Zebra Roastery", "alpha beans", "Café Nord", "Beta Roasters", "Bar Roasters"])
        XCTAssertEqual(result.map(\.letter), ["A", "B", "C", "Z"])
        XCTAssertEqual(result[1].items.map(\.name), ["Bar Roasters", "Beta Roasters"], "sorted within a letter")
    }

    func testCaseAndDiacriticsAreFolded() {
        let result = sections(["éclair", "Eber", "Ärger", "Apfel"], locale: german)
        XCTAssertEqual(result.map(\.letter), ["A", "E"], "Ä is under A, é under E")
        XCTAssertEqual(result[0].items.map(\.name), ["Apfel", "Ärger"])
    }

    func testDigitsAndSymbolsGoToHashWhichComesLast() {
        let result = sections(["7 Grams", "Anna", "&Co", "Zed"])
        XCTAssertEqual(result.map(\.letter), ["A", "Z", "#"])
        XCTAssertEqual(result.last?.items.count, 2)
    }

    func testEmptyAndSingleItem() {
        XCTAssertTrue(sections([]).isEmpty)
        let one = sections(["Solo"])
        XCTAssertEqual(one.map(\.letter), ["S"])
        XCTAssertEqual(one.first?.items.count, 1)
    }

    func testEqualNamesKeepAStableOrderByID() {
        let rows = [Row(id: "b", name: "Same"), Row(id: "a", name: "same")]
        let result = CataloguePickSections.sections(rows, name: \.name, locale: english)
        XCTAssertEqual(result.first?.items.map(\.id), ["a", "b"])
    }

    func testEverySectionHasAUniqueAnchor() {
        let result = sections(["Anna", "Bert", "Carl"])
        XCTAssertEqual(Set(result.map { CataloguePickSections.anchorID($0.letter) }).count, 3)
    }

    func testTheRailNeedsALongListWithTwoLetters() {
        let limit = CataloguePickSections.minimumItemsForIndex
        XCTAssertFalse(CataloguePickSections.showsIndex(itemCount: limit - 1, letterCount: 5))
        XCTAssertFalse(CataloguePickSections.showsIndex(itemCount: limit, letterCount: 1))
        XCTAssertTrue(CataloguePickSections.showsIndex(itemCount: limit, letterCount: 2))
    }

    func testAShortListHasNoSectionsAndALongOneHas() {
        let limit = CataloguePickSections.minimumItemsForIndex
        func rows(_ count: Int) -> [Row] {
            (0..<count).map { Row(id: String(format: "%03d", $0), name: "Name \($0)") }
        }
        XCTAssertNil(CataloguePickSections.indexedSections(rows(limit - 1), name: \.name, locale: english))
        XCTAssertNotNil(CataloguePickSections.indexedSections(rows(limit), name: \.name, locale: english))
    }

    // MARK: - Recents

    func testRecentIDsAreNewestFirstAndEachOnce() {
        let base = Date(timeIntervalSince1970: 1_000_000)
        let ids = CataloguePickSections.recentIDs(from: [
            (id: "old", usedAt: base),
            (id: "new", usedAt: base.addingTimeInterval(200)),
            (id: "mid", usedAt: base.addingTimeInterval(100)),
            (id: "new", usedAt: base.addingTimeInterval(50)),
        ])
        XCTAssertEqual(ids, ["new", "mid", "old"])
    }

    func testRecentsFollowTheOrderOfTheIDsAndAreCapped() {
        let items = (1...6).map { Row(id: "c\($0)", name: "Coffee \($0)") }
        let recents = CataloguePickSections.recents(among: items, recentIDs: ["c5", "c2", "c6", "c1"])
        XCTAssertEqual(recents.map(\.id), ["c5", "c2", "c6"], "newest first, at most the cap")
        XCTAssertEqual(CataloguePickSections.recentLimit, 3)
        XCTAssertEqual(CataloguePickSections.recents(among: items, recentIDs: ["c1", "c2"], limit: 1).map(\.id), ["c1"])
    }

    func testRecentsDropIDsTheListNoLongerOffers() {
        let items = [Row(id: "c1", name: "One")]
        XCTAssertEqual(CataloguePickSections.recents(among: items, recentIDs: ["gone", "c1"]).map(\.id), ["c1"])
        XCTAssertTrue(CataloguePickSections.recents(among: items, recentIDs: []).isEmpty, "no use yet, no section")
        XCTAssertTrue(CataloguePickSections.recents(among: [Row](), recentIDs: ["c1"]).isEmpty)
    }

    func testTiesInTimeAreBrokenByID() {
        let when = Date(timeIntervalSince1970: 1_000_000)
        XCTAssertEqual(CataloguePickSections.recentIDs(from: [(id: "b", usedAt: when), (id: "a", usedAt: when)]), ["a", "b"])
    }

    func testABagWaitingToBeDeletedAndABeanWithoutABagAreNotRecents() throws {
        let store = try AccountStore.inMemory()
        let base = Date(timeIntervalSince1970: 1_700_000_000)
        func bean(_ coffee: String) throws -> StoredBean {
            var bean = StoredBean(API.BeanCreate(vocabularyVersion: Vocabulary.version, barcode: nil, attributes: API.BeanAttributes()))
            bean.catalogueCoffeeID = coffee
            try store.addBean(&bean)
            return bean
        }
        let kept = try bean("kept")
        let deleted = try bean("deleted")
        _ = try bean("no-bag")
        var keptEntry = StoredShelfEntry(try StoreFixtures.shelfEntryInput())
        keptEntry.createdAt = base
        try store.addShelfEntry(&keptEntry, bean: kept)
        var deletedEntry = StoredShelfEntry(try StoreFixtures.shelfEntryInput())
        deletedEntry.createdAt = base.addingTimeInterval(100)
        try store.addShelfEntry(&deletedEntry, bean: deleted)
        deletedEntry.syncState = .pendingDelete
        XCTAssertEqual(store.recentCatalogueCoffeeIDs(), ["kept"])
    }

    func testTheStoreGivesTheCoffeesUsedForABagNewestFirst() throws {
        let store = try AccountStore.inMemory()
        let base = Date(timeIntervalSince1970: 1_700_000_000)
        func addBag(coffee: String?, at date: Date) throws {
            var bean = StoredBean(API.BeanCreate(vocabularyVersion: Vocabulary.version, barcode: nil, attributes: API.BeanAttributes()))
            bean.catalogueCoffeeID = coffee
            try store.addBean(&bean)
            var entry = StoredShelfEntry(try StoreFixtures.shelfEntryInput())
            entry.createdAt = date
            try store.addShelfEntry(&entry, bean: bean)
        }
        XCTAssertEqual(store.recentCatalogueCoffeeIDs(), [], "nothing used yet")
        try addBag(coffee: "older", at: base)
        try addBag(coffee: nil, at: base.addingTimeInterval(500))
        try addBag(coffee: "newer", at: base.addingTimeInterval(1_000))
        XCTAssertEqual(store.recentCatalogueCoffeeIDs(), ["newer", "older"], "a bean without a catalogue coffee is not a recent")
    }
}
