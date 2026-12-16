import XCTest
@testable import Cupmark

/// The note row and the editor's logic (M4-T20, ADR 0044): what each of the four entitlement states
/// offers (add and edit for trial and subscribed; read and delete only for expired and free, with the
/// upgrade entry in place of add and edit), the model's reads, saves and deletes against a real
/// in-memory store, the 2,000-character draft rule, the blank text that is deleted and never saved,
/// and the place subject, which is the identifier alone.
@MainActor
final class NoteRowModelTests: XCTestCase {
    private func entitlement(_ state: API.EntitlementState) -> Entitlement {
        Entitlement(state: state)
    }

    private func makeRecipe(in store: AccountStore) throws -> UUID {
        var recipe = StoredRecipe(API.RecipeInput(vocabularyVersion: Vocabulary.version, parameters: try StoreFixtures.parameters()), serverID: nil)
        try store.addRecipe(&recipe, syncState: .pendingCreate)
        return recipe.localID
    }

    /// A model of a note on a new recipe, read with `state`; the note is written first with a paid state.
    private func model(_ state: API.EntitlementState, text: String? = nil) throws -> NoteRowModel {
        let store = try AccountStore.inMemory()
        let subject = PrivateNoteSubject.recipe(try makeRecipe(in: store))
        if let text {
            try store.savePrivateNote(text, for: subject, entitlement: entitlement(.subscribed))
        }
        let model = NoteRowModel(store: store, subject: subject)
        model.reload(entitlement: entitlement(state))
        return model
    }

    // MARK: - The four entitlement states

    func testTrialAndSubscribedAddEditAndDelete() throws {
        for state in [API.EntitlementState.trial, .subscribed] {
            let empty = NoteActions(entitlement: entitlement(state), hasNote: false)
            XCTAssertTrue(empty.canWrite, "\(state)")
            XCTAssertFalse(empty.showsUpgrade, "\(state)")
            XCTAssertFalse(empty.canDelete, "no note, nothing to delete: \(state)")
            let noted = NoteActions(entitlement: entitlement(state), hasNote: true)
            XCTAssertTrue(noted.canWrite && noted.canRead && noted.canDelete, "\(state)")
            XCTAssertFalse(noted.showsUpgrade, "\(state)")
        }
    }

    func testExpiredAndFreeReadAndDeleteButNeverAddOrEdit() throws {
        for state in [API.EntitlementState.expired, .free] {
            let empty = NoteActions(entitlement: entitlement(state), hasNote: false)
            XCTAssertFalse(empty.canWrite, "\(state)")
            XCTAssertTrue(empty.showsUpgrade, "the upgrade entry replaces add: \(state)")
            XCTAssertFalse(empty.canRead || empty.canDelete, "\(state)")
            let noted = NoteActions(entitlement: entitlement(state), hasNote: true)
            XCTAssertFalse(noted.canWrite, "\(state)")
            XCTAssertTrue(noted.canRead, "\(state)")
            XCTAssertTrue(noted.canDelete, "an ended subscription still deletes: \(state)")
            XCTAssertTrue(noted.showsUpgrade, "the upgrade entry replaces edit: \(state)")
        }
    }

    func testModelSavesEditsAndDeletesInTrialAndSubscribed() throws {
        for state in [API.EntitlementState.trial, .subscribed] {
            let model = try model(state)
            XCTAssertTrue(model.hasLoaded)
            XCTAssertNil(model.text)
            XCTAssertTrue(model.save("First"))
            XCTAssertEqual(model.text, "First")
            XCTAssertTrue(model.save("Second"))
            XCTAssertEqual(model.text, "Second")
            XCTAssertTrue(model.delete())
            XCTAssertNil(model.text)
            XCTAssertNil(model.failure)
        }
    }

    func testModelReadsAndDeletesButRefusesToSaveWhenExpiredOrFree() throws {
        for state in [API.EntitlementState.expired, .free] {
            let model = try model(state, text: "Written while paying")
            XCTAssertEqual(model.text, "Written while paying", "an ended subscription still reads: \(state)")
            XCTAssertFalse(model.save("Changed"), "\(state)")
            XCTAssertEqual(model.failure, .saveFailed)
            XCTAssertEqual(model.text, "Written while paying", "a refused save changes nothing: \(state)")
            model.clearFailure()
            XCTAssertTrue(model.delete(), "\(state)")
            XCTAssertNil(model.text)
        }
    }

    func testModelRefusesToAddWhenExpiredOrFree() throws {
        for state in [API.EntitlementState.expired, .free] {
            let model = try model(state)
            XCTAssertFalse(model.save("New"), "\(state)")
            XCTAssertNil(model.text)
        }
    }

    func testWithoutAProviderTheUserIsFree() async throws {
        let store = try AccountStore.inMemory()
        let model = NoteRowModel(store: store, subject: .recipe(try makeRecipe(in: store)))
        await model.reload(using: nil)
        XCTAssertEqual(model.entitlement, .free)
        XCTAssertFalse(model.actions.canWrite)
    }

    func testTheModelReadsTheProvidersEntitlement() async throws {
        let store = try AccountStore.inMemory()
        let model = NoteRowModel(store: store, subject: .recipe(try makeRecipe(in: store)))
        await model.reload(using: FixedEntitlementProvider(entitlement(.trial)))
        XCTAssertTrue(model.actions.canWrite)
    }

    func testBlankTextIsNeverSavedAndTheEditorDeletesInstead() throws {
        let model = try model(.subscribed, text: "Keep")
        XCTAssertFalse(NoteDraft(text: "   \n").canSave)
        XCTAssertFalse(model.save("   \n"))
        XCTAssertEqual(model.text, "Keep", "a refused save leaves the note")
        XCTAssertTrue(model.delete())
        XCTAssertNil(model.text)
    }

    // MARK: - The draft and the counter

    func testTheDraftCountsCharactersAndRefusesMoreThanTheLimit() {
        XCTAssertEqual(PrivateNoteRules.maxCharacters, 2_000)
        var draft = NoteDraft(text: String(repeating: "a", count: 2_000))
        XCTAssertEqual(draft.count, 2_000)
        XCTAssertEqual(draft.overLimit, 0)
        XCTAssertTrue(draft.canSave)
        draft.text += "a"
        XCTAssertEqual(draft.overLimit, 1)
        XCTAssertFalse(draft.canSave, "never cut: Save stays off until the text fits")
        XCTAssertEqual(NoteDraft(text: "").count, 0)
        // A character is what the user sees: a flag is one.
        XCTAssertEqual(NoteDraft(text: "\u{1F1E9}\u{1F1EA}").count, 1)
    }

    func testTheDraftOffersSaveOnlyForAChange() {
        XCTAssertFalse(NoteDraft(text: "Same").hasChanges(from: "Same"))
        XCTAssertTrue(NoteDraft(text: "Other").hasChanges(from: "Same"))
        XCTAssertTrue(NoteDraft(text: "New").hasChanges(from: nil))
        XCTAssertFalse(NoteDraft(text: "").hasChanges(from: nil))
    }

    // MARK: - The place subject

    func testAPlaceSubjectIsTheIdentifierAlone() throws {
        XCTAssertEqual(PlaceNoteSubject.subject(forMapItemIdentifier: "I6FD7682FD36BB3BE")?.key, "I6FD7682FD36BB3BE")
        XCTAssertNil(PlaceNoteSubject.subject(forMapItemIdentifier: nil), "no identifier, no note row")
        XCTAssertNil(PlaceNoteSubject.subject(forMapItemIdentifier: ""))
        XCTAssertNil(PlaceNoteSubject.subject(forMapItemIdentifier: "Cafe Central, Main Street 1"), "a name or an address is not an identifier")
    }

    func testAPlaceNoteIsKeptByItsIdentifier() throws {
        let store = try AccountStore.inMemory()
        let subject = try XCTUnwrap(PlaceNoteSubject.subject(forMapItemIdentifier: "I6FD7682FD36BB3BE"))
        let model = NoteRowModel(store: store, subject: subject)
        model.reload(entitlement: entitlement(.trial))
        XCTAssertTrue(model.save("Good filter coffee"))
        XCTAssertEqual(try store.allPrivateNotes(entitlement: entitlement(.free)).map(\.subjectKey), ["I6FD7682FD36BB3BE"])
    }
}

// MARK: - The entitlement arriving later, and the place tile's choice (M4-T20 review)

@MainActor
final class NoteEntitlementArrivalTests: XCTestCase {
    private var suiteName = ""
    private var defaults = UserDefaults.standard

    override func setUp() async throws {
        // No super call: XCTest\'s own async setUp only reports success (it does nothing else), and calling it
        // from the main actor would send `self` off it, which Swift 6.1 rejects.
        suiteName = "cupmark-note-entitlement-tests-\(UUID().uuidString)"
        defaults = UserDefaults(suiteName: suiteName) ?? .standard
    }

    override func tearDown() async throws {
        defaults.removePersistentDomain(forName: suiteName)
        // No super call: XCTest\'s own async tearDown only reports success (it does nothing else), and calling it
        // from the main actor would send `self` off it, which Swift 6.1 rejects.
    }

    private func makeRecipe(in store: AccountStore) throws -> UUID {
        var recipe = StoredRecipe(API.RecipeInput(vocabularyVersion: Vocabulary.version, parameters: try StoreFixtures.parameters()), serverID: nil)
        try store.addRecipe(&recipe, syncState: .pendingCreate)
        return recipe.localID
    }

    /// A new user: the first read is free (no profile yet), then the pull or the refresh after onboarding
    /// brings the trial, and the same row becomes writable without a new model.
    func testARowBecomesWritableWhenTheTrialArrivesInTheCache() async throws {
        let store = try AccountStore.inMemory()
        let model = NoteRowModel(store: store, subject: .recipe(try makeRecipe(in: store)))
        let provider = ServerEntitlementProvider(account: AccountID(subject: "note-arrival-subject"), defaults: defaults, fetchProfile: {
            throw APIError.notFound
        })
        provider.record(.free)
        await model.reload(using: provider)
        XCTAssertFalse(model.actions.canWrite)
        XCTAssertFalse(model.save("Too early"))

        let changed = expectation(forNotification: ServerEntitlementProvider.didChangeNotification, object: nil)
        provider.record(Entitlement(state: .trial))
        await fulfillment(of: [changed], timeout: 5)
        await model.reload(using: provider)
        XCTAssertTrue(model.actions.canWrite)
        XCTAssertTrue(model.save("Now it works"))
        XCTAssertEqual(model.text, "Now it works")
    }

    func testAPlaceTileOpensTheSheetOnlyWhereItHasAPurpose() {
        let id = "I6FD7682FD36BB3BE"
        for state in [API.EntitlementState.trial, .subscribed] {
            XCTAssertTrue(PlaceNoteSubject.opensSheet(mapItemIdentifier: id, entitlement: Entitlement(state: state), hasNote: false), "\(state)")
        }
        for state in [API.EntitlementState.free, .expired] {
            XCTAssertFalse(PlaceNoteSubject.opensSheet(mapItemIdentifier: id, entitlement: Entitlement(state: state), hasNote: false), "Apple Maps directly: \(state)")
            XCTAssertTrue(PlaceNoteSubject.opensSheet(mapItemIdentifier: id, entitlement: Entitlement(state: state), hasNote: true), "a note to read or delete: \(state)")
        }
        // No identifier (iOS 17) or one that is not identifier-shaped: always Apple Maps.
        XCTAssertFalse(PlaceNoteSubject.opensSheet(mapItemIdentifier: nil, entitlement: Entitlement(state: .trial), hasNote: true))
        XCTAssertFalse(PlaceNoteSubject.opensSheet(mapItemIdentifier: "Cafe Central", entitlement: Entitlement(state: .trial), hasNote: false))
    }
}
