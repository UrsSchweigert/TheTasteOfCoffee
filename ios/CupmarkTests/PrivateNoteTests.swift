import SwiftData
import XCTest
@testable import Cupmark

/// Private notes in the local store (M4-T19, ADR 0044): the 2,000-character limit enforced in the
/// model (refused, never cut), one note per subject for each kind, a place kept by its identifier
/// only, no sync fields, a note that goes with its brew or recipe, the entitlement's two rules, a
/// failed write, and the removal of other accounts' data.
@MainActor
final class PrivateNoteTests: XCTestCase {
    private let paid = Entitlement(state: .subscribed)
    private let start = Date(timeIntervalSince1970: 1_796_000_000)
    private var folders: [URL] = []

    private struct SaveRefused: Error {}

    override func tearDown() async throws {
        for folder in folders {
            try? FileManager.default.removeItem(at: folder)
        }
        folders = []
        // No super call: XCTest\'s own async tearDown only reports success (it does nothing else), and calling it
        // from the main actor would send `self` off it, which Swift 6.1 rejects.
    }

    // MARK: - Fixtures

    private func temporaryFolder() -> URL {
        let folder = FileManager.default.temporaryDirectory.appending(path: "PrivateNoteTests-\(UUID().uuidString)", directoryHint: .isDirectory)
        folders.append(folder)
        return folder
    }

    private func place(_ raw: String = "I6FD7682FD36BB3BE") throws -> PrivateNoteSubject {
        .place(try XCTUnwrap(PlaceIdentifier(rawValue: raw)))
    }

    /// A recipe made on the device (`pendingCreate`), or read from the server (`synced`).
    private func makeRecipe(in store: AccountStore, serverID: String? = nil) throws -> StoredRecipe {
        var recipe = StoredRecipe(API.RecipeInput(vocabularyVersion: Vocabulary.version, parameters: try StoreFixtures.parameters()), serverID: serverID)
        try store.addRecipe(&recipe, syncState: serverID == nil ? .pendingCreate : .synced)
        return recipe
    }

    private func allNotes(in store: AccountStore) throws -> [PrivateNote] {
        try store.allPrivateNotes(entitlement: paid)
    }

    private func text(of subject: PrivateNoteSubject, in store: AccountStore) throws -> String? {
        try store.privateNote(for: subject, entitlement: paid)?.text
    }

    // MARK: - The text limit

    /// 2,000 characters are kept as typed; 2,001 are refused for a new note and for an edit, and
    /// the stored text is not cut or changed. Characters are what the user sees: an emoji with a
    /// skin tone is one.
    func testTheTextIsAtMost2000CharactersAndALongerTextIsRefusedNeverCut() throws {
        let store = try AccountStore.inMemory()
        let subject = try place()
        let longest = String(repeating: "a", count: PrivateNoteRules.maxCharacters)
        XCTAssertEqual(PrivateNoteRules.maxCharacters, 2_000)

        try store.savePrivateNote(longest, for: subject, entitlement: paid, at: start)
        XCTAssertEqual(try text(of: subject, in: store), longest)

        XCTAssertThrowsError(try store.savePrivateNote(longest + "b", for: subject, entitlement: paid, at: start.addingTimeInterval(60))) { error in
            XCTAssertEqual(error as? PrivateNoteError, .textTooLong)
        }
        XCTAssertEqual(try text(of: subject, in: store), longest, "the edit is refused, the stored text is unchanged")
        XCTAssertEqual(try store.privateNote(for: subject, entitlement: paid)?.updatedAt, start)

        let other = try place("I0000000000000001")
        XCTAssertThrowsError(try store.savePrivateNote(longest + "b", for: other, entitlement: paid)) { error in
            XCTAssertEqual(error as? PrivateNoteError, .textTooLong)
        }
        XCTAssertNil(try store.privateNote(for: other, entitlement: paid), "nothing is stored, not even a cut text")
        XCTAssertEqual(try allNotes(in: store).count, 1)

        // Characters, not bytes or UTF-16 units.
        let emoji = String(repeating: "\u{1F44D}\u{1F3FD}", count: PrivateNoteRules.maxCharacters)
        XCTAssertEqual(emoji.count, 2_000)
        try store.savePrivateNote(emoji, for: other, entitlement: paid)
        XCTAssertEqual(try text(of: other, in: store), emoji)
    }

    /// The model refuses too: a note cannot be made or changed with a longer text, whoever calls.
    func testTheModelItselfRefusesALongerText() throws {
        let longest = String(repeating: "x", count: 2_000)
        XCTAssertThrowsError(try PrivateNote.make(subject: try place(), text: longest + "x", at: start)) { error in
            XCTAssertEqual(error as? PrivateNoteError, .textTooLong)
        }
        let note = try PrivateNote.make(subject: try place(), text: "Short", at: start)
        XCTAssertThrowsError(try note.replaceText(longest + "x", at: start.addingTimeInterval(1))) { error in
            XCTAssertEqual(error as? PrivateNoteError, .textTooLong)
        }
        XCTAssertEqual(note.text, "Short")
        XCTAssertEqual(note.updatedAt, start)
        try note.replaceText(longest, at: start.addingTimeInterval(2))
        XCTAssertEqual(note.text, longest)
        XCTAssertEqual(note.updatedAt, start.addingTimeInterval(2))
    }

    func testAnEmptyTextIsRefused() throws {
        let store = try AccountStore.inMemory()
        for blank in ["", " ", "\n\t "] {
            XCTAssertThrowsError(try store.savePrivateNote(blank, for: try place(), entitlement: paid)) { error in
                XCTAssertEqual(error as? PrivateNoteError, .textEmpty)
            }
        }
        XCTAssertTrue(try allNotes(in: store).isEmpty)
    }

    // MARK: - One note per subject

    /// For a recipe, a brew and a place: a second save updates the one note (same id, same creation
    /// time, the new text and update time) and never adds a second.
    func testASecondSaveUpdatesTheOneNoteOfEachKind() throws {
        let store = try AccountStore.inMemory()
        let recipe = try makeRecipe(in: store)
        let brew = try BrewPhotoFixtures.brew(in: store, serverID: nil)
        let subjects: [PrivateNoteSubject] = [.recipe(recipe.localID), .brew(brew.localID), try place()]
        XCTAssertEqual(Set(subjects.map(\.kind)), Set(PrivateNoteKind.allCases), "every kind is tested")

        for subject in subjects {
            let first = try store.savePrivateNote("First \(subject.kind)", for: subject, entitlement: paid, at: start)
            let second = try store.savePrivateNote("Second \(subject.kind)", for: subject, entitlement: paid, at: start.addingTimeInterval(120))

            XCTAssertEqual(second.localID, first.localID, "\(subject.kind): the same note")
            let stored = try XCTUnwrap(try store.privateNote(for: subject, entitlement: paid))
            XCTAssertEqual(stored.text, "Second \(subject.kind)")
            XCTAssertEqual(stored.createdAt, start)
            XCTAssertEqual(stored.updatedAt, start.addingTimeInterval(120))
            XCTAssertEqual(stored.subject, subject)
            let all = try store.context.fetch(FetchDescriptor<PrivateNote>())
            XCTAssertEqual(all.filter { note in note.subject == subject }.count, 1, "\(subject.kind): one note")
        }
        XCTAssertEqual(try allNotes(in: store).count, 3)
        // Another place has its own note.
        try store.savePrivateNote("Another place", for: try place("I0000000000000002"), entitlement: paid)
        XCTAssertEqual(try allNotes(in: store).count, 4)
        XCTAssertEqual(try text(of: try place(), in: store), "Second place")
    }

    /// A recipe or brew that is not in the store, or that the user removed, takes no note.
    func testANoteNeedsALiveRecipeOrBrew() throws {
        let store = try AccountStore.inMemory()
        for subject in [PrivateNoteSubject.recipe(UUID()), .brew(UUID())] {
            XCTAssertThrowsError(try store.savePrivateNote("Note", for: subject, entitlement: paid)) { error in
                XCTAssertEqual(error as? PrivateNoteError, .subjectNotFound)
            }
        }
        let brew = try BrewPhotoFixtures.brew(in: store)
        try store.markDeleted(brew)
        XCTAssertEqual(brew.syncState, .pendingDelete)
        XCTAssertThrowsError(try store.savePrivateNote("Note", for: .brew(brew.localID), entitlement: paid)) { error in
            XCTAssertEqual(error as? PrivateNoteError, .subjectNotFound)
        }
        XCTAssertTrue(try allNotes(in: store).isEmpty)
    }

    // MARK: - What a note holds

    /// A place note keeps the identifier's raw value and nothing else of the place: no property
    /// of the model can hold a name, an address or a position, and a name or an address is not an
    /// identifier.
    func testAPlaceIsKeptByItsIdentifierOnly() throws {
        let entity = try XCTUnwrap(AccountStore.schema.entities.first { entity in entity.name == "PrivateNote" })
        let properties = Set(entity.attributes.map(\.name)).union(entity.relationships.map(\.name))
        XCTAssertEqual(properties, ["localID", "kindRaw", "subjectKey", "text", "createdAt", "updatedAt"])
        XCTAssertTrue(entity.relationships.isEmpty)
        let placeWords = ["name", "address", "street", "city", "postal", "country", "coordinate", "latitude", "longitude", "location", "region", "phone", "url"]
        for property in properties {
            for word in placeWords {
                XCTAssertFalse(property.lowercased().contains(word), "\(property) could hold a place's \(word)")
            }
        }

        let store = try AccountStore.inMemory()
        let raw = "I6FD7682FD36BB3BE"
        try store.savePrivateNote("Good espresso", for: try place(raw), entitlement: paid, at: start)
        let note = try XCTUnwrap(try allNotes(in: store).first)
        XCTAssertEqual(note.kindRaw, PrivateNoteKind.place.rawValue)
        XCTAssertEqual(note.subjectKey, raw)
        XCTAssertEqual(note.subject, try place(raw))

        XCTAssertNil(PlaceIdentifier(rawValue: ""))
        XCTAssertNil(PlaceIdentifier(rawValue: "Café Kranzler"), "a name is not an identifier")
        XCTAssertNil(PlaceIdentifier(rawValue: "Kurfürstendamm 18, Berlin"), "an address is not an identifier")
        XCTAssertNil(PlaceIdentifier(rawValue: "52.5034 13.3317"), "a position is not an identifier")
        XCTAssertNil(PlaceIdentifier(rawValue: String(repeating: "I", count: PlaceIdentifier.maxLength + 1)))
        XCTAssertNotNil(PlaceIdentifier(rawValue: String(repeating: "I", count: PlaceIdentifier.maxLength)))
    }

    /// A note has no sync fields, is not a synced model, and adds no outbox operation.
    func testANoteHasNoSyncFieldsAndQueuesNothing() throws {
        let entity = try XCTUnwrap(AccountStore.schema.entities.first { entity in entity.name == "PrivateNote" })
        let properties = Set(entity.attributes.map(\.name))
        for syncField in ["serverID", "syncStateRaw", "syncIssueRaw", "vocabularyVersion"] {
            XCTAssertFalse(properties.contains(syncField), "a note has no \(syncField)")
        }
        let model: any PersistentModel.Type = PrivateNote.self
        XCTAssertFalse(model is any SyncTracked.Type)
        XCTAssertFalse(model is any LocalDeletable.Type)
        XCTAssertFalse(OutboxResource.allCases.map(\.rawValue).contains { raw in raw.contains("note") })

        let store = try AccountStore.inMemory()
        let recipe = try makeRecipe(in: store)
        let before = try store.outboxOperations().map(\.sequence)
        try store.savePrivateNote("Note", for: .recipe(recipe.localID), entitlement: paid)
        try store.savePrivateNote("Edited", for: .recipe(recipe.localID), entitlement: paid)
        try store.deletePrivateNote(for: .recipe(recipe.localID), entitlement: paid)
        XCTAssertEqual(try store.outboxOperations().map(\.sequence), before, "no operation for a note")
    }

    // MARK: - A note goes with its brew or recipe

    /// The user's delete of a brew or a recipe deletes its note in the same save: an item the
    /// server never had and one kept as `pendingDelete` alike. Other notes stay.
    func testDeletingABrewOrARecipeDeletesItsNote() throws {
        let store = try AccountStore.inMemory()
        let localRecipe = try makeRecipe(in: store)
        let syncedRecipe = try makeRecipe(in: store, serverID: StoreFixtures.recipeID)
        let syncedBrew = try BrewPhotoFixtures.brew(in: store)
        let localBrew = try BrewPhotoFixtures.brew(in: store, entry: syncedBrew.shelfEntry, serverID: nil, minute: 1)
        let keptBrew = try BrewPhotoFixtures.brew(in: store, entry: syncedBrew.shelfEntry, serverID: FakeSyncBackend.id(77), minute: 2)
        let subjects: [PrivateNoteSubject] = [
            .recipe(localRecipe.localID), .recipe(syncedRecipe.localID), .brew(syncedBrew.localID), .brew(localBrew.localID),
            .brew(keptBrew.localID), try place(),
        ]
        for subject in subjects {
            try store.savePrivateNote("Note", for: subject, entitlement: paid)
        }

        try store.markDeleted(localRecipe)
        try store.markDeleted(syncedRecipe)
        try store.markDeleted(syncedBrew)
        try store.markDeleted(localBrew)

        XCTAssertNil(try store.recipe(localID: localRecipe.localID), "removed at once")
        XCTAssertEqual(syncedRecipe.syncState, .pendingDelete)
        XCTAssertEqual(syncedBrew.syncState, .pendingDelete)
        XCTAssertEqual(Set(try allNotes(in: store).compactMap(\.subject)), [.brew(keptBrew.localID), try place()])
    }

    /// A brew and a recipe removed by sync (gone from the server at a pull) take their notes with
    /// them; a place note stays.
    func testABrewAndARecipeRemovedByAPullTakeTheirNotes() async throws {
        let store = try AccountStore.inMemory()
        let server = try FakeSyncServer()
        let recipe = try makeRecipe(in: store, serverID: StoreFixtures.recipeID)
        let brew = try BrewPhotoFixtures.brew(in: store)
        try store.savePrivateNote("Recipe", for: .recipe(recipe.localID), entitlement: paid)
        try store.savePrivateNote("Brew", for: .brew(brew.localID), entitlement: paid)
        try store.savePrivateNote("Place", for: try place(), entitlement: paid)

        let result = await Puller(store: store, client: server.client()).pull()

        guard case .completed = result else {
            return XCTFail("the pull did not complete: \(result)")
        }
        XCTAssertTrue(try store.recipes().isEmpty)
        XCTAssertTrue(try store.brewsNewestFirst().isEmpty)
        XCTAssertEqual(try allNotes(in: store).compactMap(\.subject), [try place()])
    }

    /// A sync issue the user discards removes a brew or a recipe through the same path.
    func testDeleteFromDeviceTakesTheNoteOfABrewOrARecipe() throws {
        let store = try AccountStore.inMemory()
        let recipe = try makeRecipe(in: store)
        let brew = try BrewPhotoFixtures.brew(in: store, serverID: nil)
        try store.savePrivateNote("Recipe", for: .recipe(recipe.localID), entitlement: paid)
        try store.savePrivateNote("Brew", for: .brew(brew.localID), entitlement: paid)

        try store.writeAndSave {
            try store.deleteFromDevice(try store.sameItem(recipe))
            try store.deleteFromDevice(try store.sameItem(brew))
        }

        XCTAssertTrue(try allNotes(in: store).isEmpty)
    }

    // MARK: - Entitlement (M4-T18's two rules)

    /// Every state reads and deletes; only trial and subscribed add or edit. An expired state
    /// keeps the notes already written and cannot change them.
    func testOnlyTrialAndSubscribedAddOrEditAndEveryStateReadsAndDeletes() throws {
        for state in API.EntitlementState.allCases {
            let entitlement = Entitlement(state: state)
            let mayWrite = state == .trial || state == .subscribed
            XCTAssertEqual(entitlement.canAddOrEditPaidContent(), mayWrite, "\(state)")
            XCTAssertTrue(entitlement.canReadOrDeleteExistingContent(), "\(state)")

            let store = try AccountStore.inMemory()
            let written = try place()
            try store.savePrivateNote("Written while paying", for: written, entitlement: paid, at: start)

            // Read.
            XCTAssertEqual(try store.privateNote(for: written, entitlement: entitlement)?.text, "Written while paying", "\(state)")
            XCTAssertEqual(try store.allPrivateNotes(entitlement: entitlement).count, 1, "\(state)")

            // Edit.
            if mayWrite {
                try store.savePrivateNote("Edited", for: written, entitlement: entitlement)
                XCTAssertEqual(try text(of: written, in: store), "Edited", "\(state)")
            } else {
                XCTAssertThrowsError(try store.savePrivateNote("Edited", for: written, entitlement: entitlement), "\(state)") { error in
                    XCTAssertEqual(error as? PrivateNoteError, .notEntitled)
                }
                XCTAssertEqual(try text(of: written, in: store), "Written while paying", "\(state): unchanged")
            }

            // Add.
            let fresh = try place("I0000000000000003")
            if mayWrite {
                try store.savePrivateNote("New", for: fresh, entitlement: entitlement)
                XCTAssertEqual(try text(of: fresh, in: store), "New", "\(state)")
            } else {
                XCTAssertThrowsError(try store.savePrivateNote("New", for: fresh, entitlement: entitlement), "\(state)") { error in
                    XCTAssertEqual(error as? PrivateNoteError, .notEntitled)
                }
                XCTAssertNil(try store.privateNote(for: fresh, entitlement: entitlement), "\(state): nothing added")
            }

            // Delete.
            try store.deletePrivateNote(for: written, entitlement: entitlement)
            XCTAssertNil(try store.privateNote(for: written, entitlement: entitlement), "\(state): deleted")
        }
    }

    // MARK: - A failed write

    /// A save that fails puts the note back as it was: an edit keeps the old text, a new note is
    /// not there, a delete keeps the note.
    func testAFailedWriteLeavesTheNotesAsTheyWere() throws {
        let store = try AccountStore.inMemory()
        let subject = try place()
        try store.savePrivateNote("Kept", for: subject, entitlement: paid, at: start)

        store.willSave = { throw SaveRefused() }
        XCTAssertThrowsError(try store.savePrivateNote("Lost", for: subject, entitlement: paid, at: start.addingTimeInterval(5)))
        XCTAssertThrowsError(try store.savePrivateNote("Lost", for: try place("I0000000000000004"), entitlement: paid))
        XCTAssertThrowsError(try store.deletePrivateNote(for: subject, entitlement: paid))
        store.willSave = nil

        let remaining = try allNotes(in: store)
        XCTAssertEqual(remaining.count, 1)
        XCTAssertEqual(remaining.first?.text, "Kept")
        XCTAssertEqual(remaining.first?.updatedAt, start)
    }

    // MARK: - On disk

    /// The notes are in the account's store file: they are there after the store opens again.
    func testTheNotesAreThereAfterTheStoreOpensAgain() throws {
        let folder = temporaryFolder()
        let account = AccountID(subject: AuthFixtures.subject)
        let recipeID: UUID
        do {
            let store = try AccountStore.open(for: account, in: folder)
            let recipe = try makeRecipe(in: store)
            recipeID = recipe.localID
            try store.savePrivateNote("Recipe", for: .recipe(recipeID), entitlement: paid)
            try store.savePrivateNote("Place", for: try place(), entitlement: paid)
        }

        let reopened = try AccountStore.open(for: account, in: folder)

        XCTAssertEqual(try text(of: .recipe(recipeID), in: reopened), "Recipe")
        XCTAssertEqual(try text(of: try place(), in: reopened), "Place")
    }

    /// "Remove Data of Other Accounts" deletes the other accounts' stores, and their notes with
    /// them; the signed-in account's notes stay.
    func testRemovingOtherAccountsDataDeletesTheirNotes() throws {
        let folder = temporaryFolder()
        let own = AccountID(subject: AuthFixtures.subject)
        let other = AccountID(subject: AuthFixtures.otherSubject)
        let labelPhotos = LabelPhotoFolders(root: temporaryFolder())
        let brewPhotos = BrewPhotoFolders(root: temporaryFolder())
        do {
            let ownStore = try AccountStore.open(for: own, in: folder)
            try ownStore.savePrivateNote("Mine", for: try place(), entitlement: paid)
            let otherStore = try AccountStore.open(for: other, in: folder)
            try otherStore.savePrivateNote("Theirs", for: try place(), entitlement: paid)
            try otherStore.savePrivateNote("Theirs too", for: .recipe(try makeRecipe(in: otherStore).localID), entitlement: paid)
        }

        let remover = LocalDataRemover(storesDirectory: folder, labelPhotos: labelPhotos, brewPhotos: brewPhotos)
        XCTAssertEqual(try remover.removeOtherAccounts(keeping: own), 1)

        let otherAgain = try AccountStore.open(for: other, in: folder)
        XCTAssertTrue(try allNotes(in: otherAgain).isEmpty, "the other account's notes are gone with its store")
        let ownAgain = try AccountStore.open(for: own, in: folder)
        XCTAssertEqual(try allNotes(in: ownAgain).map(\.text), ["Mine"])
    }
}
