import SwiftData
import XCTest
@testable import Cupmark

/// The person's own name and maker for a bag (M2-T128, ADR 0058): its rules, the store, where the bag
/// shows it, the add flow that requires it for a bag without a catalogue name, and what removes
/// it. Isolation from the server is `BagTextIsolationTests`; old store files with bag texts are in
/// `StoreBaselineTests`.
@MainActor
final class BagTextTests: XCTestCase {
    private var vocabulary: VocabularyStore!
    private var folder = FileManager.default.temporaryDirectory.appending(path: "BagTextTests-\(UUID().uuidString)", directoryHint: .isDirectory)

    override func setUp() async throws {
        // No super call: XCTest\'s own async setUp only reports success (it does nothing else), and calling it
        // from the main actor would send `self` off it, which Swift 6.1 rejects.
        vocabulary = try VocabularyStore.load(from: .main)
    }

    override func tearDown() async throws {
        try? FileManager.default.removeItem(at: folder)
        // No super call: XCTest\'s own async tearDown only reports success (it does nothing else), and calling it
        // from the main actor would send `self` off it, which Swift 6.1 rejects.
    }

    /// A catalogue bean without an Open Food Facts product: one the person described.
    private func describedBean(_ beanID: String = "01JD00000000000000000BEAN2") throws -> API.Bean {
        API.Bean(
            beanId: beanID,
            vocabularyVersion: Vocabulary.version,
            verified: false,
            barcode: nil,
            openFoodFactsMatch: false,
            openFoodFacts: nil,
            pickedAttributes: API.BeanAttributes(process: try StoreFixtures.first(Vocabulary.Process.self)),
            operatorAttributes: API.BeanAttributes()
        )
    }

    /// A stored bag of a described bean, added with `name` (nil: an entry without a name, as an
    /// older store or another device's bag has it).
    private func describedBag(in store: AccountStore, name: String?) throws -> StoredShelfEntry {
        var bean = StoredBean(try describedBean())
        try store.addBean(&bean, syncState: .synced)
        var entry = StoredShelfEntry(try StoreFixtures.shelfEntryInput(), serverID: StoreFixtures.shelfEntryID)
        try store.addShelfEntry(&entry, bean: bean, syncState: .synced)
        if let name {
            try store.setOwnTexts(name: name, maker: nil, for: entry)
        }
        return entry
    }

    private func recordCount(_ store: AccountStore) throws -> Int {
        try store.context.fetchCount(FetchDescriptor<OwnBagText>())
    }

    private func title(_ summary: ShelfBeanSummary) -> String {
        summary.title(vocabulary: vocabulary, language: .fallback)
    }

    // MARK: - The rules

    func testATextIsOneTrimmedLineOfAtMostFortyCharacters() throws {
        XCTAssertEqual(BagTextRules.maxCharacters, 40)
        XCTAssertEqual(BagTextRules.value(from: "  Morning bag  "), "Morning bag")
        XCTAssertEqual(BagTextRules.value(from: "Morning\nbag\r"), "Morning bag")
        XCTAssertEqual(BagTextRules.value(from: "Morning\tbag\u{2028}"), "Morning bag")
        XCTAssertNil(BagTextRules.value(from: ""))
        XCTAssertNil(BagTextRules.value(from: " \n\t "))
        XCTAssertTrue(BagTextRules.isAllowed(" "), "blank stores nothing")
        XCTAssertEqual(BagTextRules.value(from: String(repeating: "a", count: 40))?.count, 40)
        XCTAssertNil(BagTextRules.value(from: String(repeating: "a", count: 41)), "refused, never cut")
        XCTAssertFalse(BagTextRules.isAllowed(String(repeating: "a", count: 41)))
        // Characters as the person sees them; the spaces at the ends do not count.
        XCTAssertNotNil(BagTextRules.value(from: " " + String(repeating: "👨‍👩‍👧", count: 40) + " "))
        XCTAssertThrowsError(try BagTextRules.checked(String(repeating: "a", count: 41))) { error in
            XCTAssertEqual(error as? BagTextError, .tooLong)
        }
    }

    // MARK: - The store

    func testTextsAreSavedChangedAndRemovedWithoutAnOutboxOperation() throws {
        let store = try AccountStore.inMemory()
        let entry = try StoreFixtures.syncedShelfEntry(in: store)
        XCTAssertNil(entry.ownName)
        XCTAssertNil(entry.ownMaker)

        XCTAssertTrue(try store.setOwnTexts(name: " Morning ", maker: nil, for: entry))
        XCTAssertEqual(entry.ownName, "Morning")
        XCTAssertNil(entry.ownMaker)
        try store.setOwnTexts(name: "Evening", maker: "Corner Roaster", for: entry)
        XCTAssertEqual(entry.ownName, "Evening")
        XCTAssertEqual(entry.ownMaker, "Corner Roaster")
        XCTAssertEqual(try recordCount(store), 1, "one record per bag")
        XCTAssertEqual(entry.syncState, .synced)
        XCTAssertTrue(try store.outboxOperations().isEmpty)

        XCTAssertThrowsError(try store.setOwnTexts(name: "Night", maker: String(repeating: "a", count: 41), for: entry))
        XCTAssertEqual(entry.ownName, "Evening", "a refused text changes nothing")
        XCTAssertEqual(entry.ownMaker, "Corner Roaster")

        // The maker alone, then nothing: the record goes with its last value.
        try store.setOwnTexts(name: "", maker: "Corner Roaster", for: entry)
        XCTAssertNil(entry.ownName)
        XCTAssertEqual(entry.ownMaker, "Corner Roaster")
        try store.setOwnTexts(name: nil, maker: " ", for: entry)
        XCTAssertNil(entry.ownMaker)
        XCTAssertEqual(try recordCount(store), 0)
        XCTAssertTrue(try store.outboxOperations().isEmpty)
        // The catalogue bean is untouched.
        XCTAssertEqual(entry.bean?.openFoodFactsName, "Bohne")
        XCTAssertEqual(entry.bean?.openFoodFactsBrand, "Röster")
    }

    func testAFailedWriteKeepsTheStoredTexts() throws {
        let store = try AccountStore.inMemory()
        let entry = try StoreFixtures.syncedShelfEntry(in: store)
        try store.setOwnTexts(name: "Morning", maker: "Corner", for: entry)
        struct Refused: Error {}
        store.willSave = { throw Refused() }

        XCTAssertThrowsError(try store.setOwnTexts(name: "Evening", maker: nil, for: entry))
        XCTAssertEqual(entry.ownName, "Morning")
        XCTAssertEqual(entry.ownMaker, "Corner")
        XCTAssertThrowsError(try store.setOwnTexts(name: nil, maker: nil, for: entry))
        XCTAssertEqual(entry.ownName, "Morning")
        let editor = ShelfEntryEditorModel(mode: .edit(entry.localID), store: store)
        XCTAssertFalse(editor.saveOwnTexts(name: "Night", maker: "Corner"))
        XCTAssertEqual(editor.failure, .saveFailed)
        XCTAssertEqual(editor.ownName, "Morning")

        store.willSave = nil
        XCTAssertTrue(editor.saveOwnTexts(name: "Night", maker: "Corner"))
        XCTAssertNil(editor.failure)
        XCTAssertEqual(entry.ownName, "Night")
    }

    // MARK: - Where the bag shows it

    func testTheBagShowsItsOwnTextsAndTheCatalogueOnesStayOnTheBagScreen() throws {
        let store = try AccountStore.inMemory()
        let entry = try StoreFixtures.syncedShelfEntry(in: store)
        try store.setOwnTexts(name: "Morning", maker: "Corner", for: entry)

        // The shelf, the list and the bag choice.
        let shelf = ShelfModel(store: store)
        shelf.reload()
        XCTAssertEqual(shelf.rows.map { row in title(row.bean) }, ["Morning"])
        XCTAssertEqual(shelf.rows.map(\.bean.makerLine), ["Corner"], "the own maker wins")
        XCTAssertEqual(shelf.sceneRows.map { row in title(row.bean) }, ["Morning"])
        // The brew form.
        let form = BrewFormModel(shelfEntry: entry.localID, store: store)
        XCTAssertEqual(title(form.bean), "Morning")
        XCTAssertEqual(form.bean.makerLine, "Corner")
        // The rating screen of a brew of the bag.
        var brew = try StoredBrew(try StoreFixtures.brewInput(), serverID: StoreFixtures.brewID)
        try store.addBrew(&brew, shelfEntry: entry, syncState: .synced)
        let rating = RatingFormModel(brew: brew.localID, store: store)
        XCTAssertEqual(title(rating.bean), "Morning")
        XCTAssertEqual(rating.bean.makerLine, "Corner")

        // The bag screen: the own texts, and the catalogue's still there to show below them.
        let editor = ShelfEntryEditorModel(mode: .edit(entry.localID), store: store)
        XCTAssertEqual(title(editor.titleSummary), "Morning")
        XCTAssertEqual(editor.titleSummary.makerLine, "Corner")
        XCTAssertEqual(editor.titleSummary.name, "Bohne")
        XCTAssertEqual(editor.titleSummary.brand, "Röster")
        XCTAssertEqual(title(editor.bean), "Bohne", "the bean keeps the catalogue's name")
        // The bean itself never has the bag's texts (the bean choice, the statistics).
        XCTAssertEqual(title(ShelfBeanSummary(entry.bean)), "Bohne")
        XCTAssertEqual(ShelfBeanSummary(entry.bean).makerLine, "Röster")

        XCTAssertFalse(editor.mustKeepOwnName)
        XCTAssertFalse(editor.canSaveOwnTexts(name: " Morning ", maker: "Corner"), "nothing differs")
        XCTAssertTrue(editor.saveOwnTexts(name: "", maker: ""))
        XCTAssertEqual(title(editor.titleSummary), "Bohne")
        XCTAssertEqual(editor.titleSummary.makerLine, "Röster")
        shelf.reload()
        XCTAssertEqual(shelf.rows.map { row in title(row.bean) }, ["Bohne"])
    }

    /// A bean with a brand and no name is titled by its maker, so the own maker takes that place.
    func testTheOwnMakerWinsWhereTheMakerIsTheTitle() {
        let brandOnly = ShelfBeanSummary(name: nil, brand: "Röster", attributes: [])
        XCTAssertEqual(title(brandOnly), "Röster")
        XCTAssertNil(brandOnly.makerLine)
        XCTAssertEqual(title(brandOnly.named(nil, maker: "Corner")), "Corner")
        XCTAssertNil(brandOnly.named(nil, maker: "Corner").makerLine)
        XCTAssertEqual(title(brandOnly.named("Morning", maker: "Corner")), "Morning")
        XCTAssertEqual(brandOnly.named("Morning").makerLine, "Röster")
        // A described bean: the maker never becomes the title.
        let described = ShelfBeanSummary(name: nil, brand: nil, attributes: [])
        XCTAssertNil(described.named(nil, maker: "Corner").title)
        XCTAssertEqual(described.named(nil, maker: "Corner").makerLine, "Corner")
        XCTAssertEqual(described.named("Mine", maker: "Corner").title, "Mine")
    }

    /// On another device (and for a bag of an older version) there is no local name: the
    /// composed name is the fallback, and a name once given is changed but not removed. The
    /// maker stays optional.
    func testABagWithoutACatalogueNameFallsBackAndItsNameCannotBeRemoved() throws {
        let store = try AccountStore.inMemory()
        let entry = try describedBag(in: store, name: nil)
        let editor = ShelfEntryEditorModel(mode: .edit(entry.localID), store: store)
        XCTAssertTrue(editor.needsName)
        XCTAssertNil(editor.titleSummary.ownName)
        XCTAssertEqual(title(editor.titleSummary), title(ShelfBeanSummary(entry.bean)))
        XCTAssertFalse(editor.isAwaitingName, "a stored bag shows the fallback, it does not ask")
        // Other edits of an unnamed stored bag are not blocked, nor is a maker alone.
        editor.setBagSize(try StoreFixtures.last(Vocabulary.BagSize.self))
        XCTAssertEqual(entry.bagSize, try StoreFixtures.last(Vocabulary.BagSize.self))
        XCTAssertFalse(editor.mustKeepOwnName)
        XCTAssertTrue(editor.saveOwnTexts(name: "", maker: "Corner"))
        XCTAssertEqual(entry.ownMaker, "Corner")

        XCTAssertTrue(editor.saveOwnTexts(name: "Mine", maker: "Corner"))
        XCTAssertEqual(title(editor.titleSummary), "Mine")
        XCTAssertTrue(editor.mustKeepOwnName)
        XCTAssertFalse(editor.saveOwnTexts(name: "  ", maker: "Corner"), "a blank name is not a removal here")
        XCTAssertTrue(editor.saveOwnTexts(name: "Mine", maker: ""), "the maker is removed on its own")
        XCTAssertEqual(entry.ownName, "Mine")
        XCTAssertNil(entry.ownMaker)
    }

    // MARK: - Adding

    func testABagWithoutACatalogueNameCannotBeAddedWithoutAName() throws {
        let store = try AccountStore.inMemory()
        let editor = ShelfEntryEditorModel(mode: .add(try describedBean()), store: store)
        XCTAssertTrue(editor.needsName)
        XCTAssertTrue(editor.isAwaitingName)
        XCTAssertFalse(editor.canSave)
        XCTAssertNil(editor.save())
        editor.nameInput = "   "
        XCTAssertFalse(editor.canSave)
        editor.nameInput = String(repeating: "a", count: 41)
        XCTAssertFalse(editor.canSave)
        XCTAssertNil(editor.save())
        XCTAssertTrue(try store.shelfEntries().isEmpty)
        XCTAssertEqual(try recordCount(store), 0)

        editor.nameInput = " Mine "
        XCTAssertTrue(editor.canSave)
        XCTAssertFalse(editor.isAwaitingName)
        XCTAssertEqual(title(editor.titleSummary), "Mine")
        let localID = try XCTUnwrap(editor.save())
        XCTAssertEqual(try store.shelfEntry(localID: localID)?.ownName, "Mine")
        XCTAssertNil(try store.shelfEntry(localID: localID)?.ownMaker, "never asked for")
        XCTAssertEqual(try store.outboxOperations().map(\.resourceRaw), ["shelf_entry"], "the name queues nothing")
    }

    func testABagWithACatalogueNameIsAddedWithoutBeingAskedForOne() throws {
        let store = try AccountStore.inMemory()
        let editor = ShelfEntryEditorModel(mode: .add(try StoreFixtures.bean()), store: store)
        XCTAssertFalse(editor.needsName)
        XCTAssertTrue(editor.canSave)
        // Text left over from an earlier choice is not stored.
        editor.nameInput = "Ignored"
        let localID = try XCTUnwrap(editor.save())
        XCTAssertNil(try store.shelfEntry(localID: localID)?.ownName)
        XCTAssertEqual(try recordCount(store), 0)
    }

    func testABarcodeNotAnsweredYetIsNamedAsItIsAdded() throws {
        let store = try AccountStore.inMemory()
        let barcode = try XCTUnwrap(CanonicalBarcode("4006381333931"))
        let editor = ShelfEntryEditorModel(mode: .addScanned(barcode), store: store)
        XCTAssertTrue(editor.needsName)
        XCTAssertNil(editor.save())
        editor.nameInput = "From the market"
        let localID = try XCTUnwrap(editor.save())
        XCTAssertEqual(try store.shelfEntry(localID: localID)?.ownName, "From the market")
    }

    func testTheConfirmScreenAsksOnlyForAHitWithoutNameAndBrand() throws {
        let store = try AccountStore.inMemory()
        let editor = ShelfEntryEditorModel(mode: .addConfirming, store: store)
        XCTAssertFalse(editor.needsName, "nothing is asked before the product is known")
        editor.setConfirmingProduct(name: "Bohne", brand: nil)
        XCTAssertFalse(editor.needsName)
        editor.setConfirmingProduct(name: nil, brand: "Röster")
        XCTAssertFalse(editor.needsName)
        editor.setConfirmingProduct(name: " ", brand: nil)
        XCTAssertTrue(editor.needsName)
        XCTAssertFalse(editor.canSave)
        editor.nameInput = "Mine"
        XCTAssertTrue(editor.canSave)
        let localID = try XCTUnwrap(editor.save(confirmedBean: try describedBean()))
        XCTAssertEqual(try store.shelfEntry(localID: localID)?.ownName, "Mine")
    }

    func testAFailedAddLeavesNeitherTheBagNorTheName() throws {
        let store = try AccountStore.inMemory()
        struct Refused: Error {}
        let editor = ShelfEntryEditorModel(mode: .add(try describedBean()), store: store)
        editor.nameInput = "Mine"
        store.willSave = { throw Refused() }

        XCTAssertNil(editor.save())
        XCTAssertEqual(editor.failure, .saveFailed)
        XCTAssertTrue(try store.shelfEntries().isEmpty)
        XCTAssertEqual(try recordCount(store), 0)

        store.willSave = nil
        XCTAssertNotNil(editor.save())
        XCTAssertEqual(try recordCount(store), 1)
    }

    // MARK: - Removal

    func testTheTextsGoWithTheBagTheUserRemoves() throws {
        for syncState in [SyncState.synced, .pendingCreate] {
            let store = try AccountStore.inMemory()
            var bean = StoredBean(try StoreFixtures.bean())
            try store.addBean(&bean, syncState: .synced)
            var entry = StoredShelfEntry(try StoreFixtures.shelfEntryInput())
            try store.addShelfEntry(&entry, bean: bean, syncState: syncState)
            var other = StoredShelfEntry(try StoreFixtures.shelfEntryInput())
            try store.addShelfEntry(&other, bean: bean, syncState: .synced)
            try store.setOwnTexts(name: "Gone", maker: "Gone too", for: entry)
            try store.setOwnTexts(name: nil, maker: "Stays", for: other)

            try store.markDeleted(entry)

            XCTAssertEqual(try recordCount(store), 1, "\(syncState)")
            XCTAssertEqual(other.ownMaker, "Stays")
        }
    }

    func testTheTextsGoWithTheBagSyncRemoves() throws {
        let store = try AccountStore.inMemory()
        let entry = try StoreFixtures.syncedShelfEntry(in: store)
        try store.setOwnTexts(name: "Gone", maker: "Gone too", for: entry)

        try store.writeAndSave {
            try store.deleteFromDevice(try store.sameItem(entry))
        }

        XCTAssertEqual(try recordCount(store), 0)
    }

    func testAFailedRemovalKeepsTheTexts() throws {
        let store = try AccountStore.inMemory()
        let entry = try StoreFixtures.syncedShelfEntry(in: store)
        try store.setOwnTexts(name: "Stays", maker: nil, for: entry)
        struct Refused: Error {}
        store.willSave = { throw Refused() }

        XCTAssertThrowsError(try store.markDeleted(entry))

        store.willSave = nil
        XCTAssertEqual(entry.ownName, "Stays")
    }

    /// Another account's names are in its store file, which "Remove Data of Other Accounts"
    /// deletes; the signed-in account's stay. Account deletion deletes the file the same way
    /// (`AccountDeletionTests`).
    func testRemovingOtherAccountsDataRemovesTheirTextsOnly() throws {
        let own = AccountID(subject: AuthFixtures.subject)
        let other = AccountID(subject: AuthFixtures.otherSubject)
        for account in [own, other] {
            let store = try AccountStore.open(for: account, in: folder)
            let entry = try StoreFixtures.syncedShelfEntry(in: store)
            try store.setOwnTexts(name: "Mine", maker: "Mine too", for: entry)
        }
        let remover = LocalDataRemover(
            storesDirectory: folder,
            labelPhotos: LabelPhotoFolders(root: folder.appending(path: "Labels", directoryHint: .isDirectory)),
            brewPhotos: BrewPhotoFolders(root: folder.appending(path: "Brews", directoryHint: .isDirectory))
        )

        try remover.removeOtherAccounts(keeping: own)

        XCTAssertEqual(try recordCount(try AccountStore.open(for: other, in: folder)), 0)
        XCTAssertEqual(try recordCount(try AccountStore.open(for: own, in: folder)), 1)
    }
}

/// For the tests of other features that add a bag of a bean without a catalogue name (a scan
/// kept offline, a described bean): such a bag is saved only with a name (M2-T128).
extension ShelfEntryEditorModel {
    convenience init(namedBag mode: Mode, store: AccountStore) {
        self.init(mode: mode, store: store)
        nameInput = "Test Bag"
    }
}
