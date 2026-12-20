import XCTest
@testable import Cupmark

/// "Same again": the usual brew of a bag saved at once, through the brew form's own save. The rule is pure
/// (`UsualBrew.isOffered`), the stored brew has the last brew's numbers and the current time, the App Shortcut calls the
/// same function as the button, and the shortcut's answers are in plain words in both languages.
@MainActor
final class UsualBrewTests: XCTestCase {
    private func now() throws -> Date {
        try StoreFixtures.timestamp("2026-11-26T07:15:00.250Z").date
    }

    @discardableResult
    private func brew(on entry: StoredShelfEntry, at brewedAt: String, doseDg: Int, in store: AccountStore) throws -> StoredBrew {
        var values = try StoreFixtures.brewInput(brewedAt: brewedAt, rated: true)
        values.parameters.doseDg = doseDg
        var brew = try StoredBrew(values)
        try store.addBrew(&brew, shelfEntry: entry)
        return brew
    }

    // MARK: - The rule

    func testItIsOfferedOnlyForACurrentBagWithABrewOfItsOwn() {
        XCTAssertTrue(UsualBrew.isOffered(bagHasOwnBrew: true, bagIsFinished: false))
        XCTAssertFalse(UsualBrew.isOffered(bagHasOwnBrew: false, bagIsFinished: false))
        XCTAssertFalse(UsualBrew.isOffered(bagHasOwnBrew: true, bagIsFinished: true))
        XCTAssertFalse(UsualBrew.isOffered(bagHasOwnBrew: false, bagIsFinished: true))
    }

    func testTheStoreAgreesWithTheRule() throws {
        let store = try AccountStore.inMemory()
        let entry = try StoreFixtures.syncedShelfEntry(in: store)
        XCTAssertFalse(store.offersSameAgain(forBag: entry.localID), "no brew yet")
        try brew(on: entry, at: "2026-11-25T08:30:00.123Z", doseDg: 185, in: store)
        XCTAssertTrue(store.offersSameAgain(forBag: entry.localID))
        try store.writeAndSave {
            try store.sameItem(entry).finished = true
        }
        XCTAssertFalse(store.offersSameAgain(forBag: entry.localID), "a finished bag is not offered")
        XCTAssertFalse(store.offersSameAgain(forBag: UUID()), "a bag that is gone is not offered")
    }

    // MARK: - The save

    func testABagWithoutABrewSavesNothingAndSaysSo() throws {
        let store = try AccountStore.inMemory()
        let entry = try StoreFixtures.syncedShelfEntry(in: store)
        let spy = HapticsSpy()
        let outcome = UsualBrew.save(bag: entry.localID, in: store, haptics: spy)
        XCTAssertEqual(outcome, .noEarlierBrew)
        XCTAssertTrue(try store.brewsNewestFirst().isEmpty)
        XCTAssertTrue(try store.outboxOperations().isEmpty)
        XCTAssertTrue(spy.played.isEmpty, "nothing fires when nothing was saved")
    }

    func testAFinishedBagSavesNothing() throws {
        let store = try AccountStore.inMemory()
        let entry = try StoreFixtures.syncedShelfEntry(in: store)
        try brew(on: entry, at: "2026-11-25T08:30:00.123Z", doseDg: 185, in: store)
        try store.writeAndSave {
            try store.sameItem(entry).finished = true
        }
        XCTAssertEqual(UsualBrew.save(bag: entry.localID, in: store, haptics: HapticsSpy()), .noEarlierBrew)
        XCTAssertEqual(try store.brewsNewestFirst().count, 1)
    }

    func testTheStoredBrewHasTheLastNumbersAndTheCurrentTimeAndIsQueued() throws {
        let store = try AccountStore.inMemory()
        let entry = try StoreFixtures.syncedShelfEntry(in: store)
        try brew(on: entry, at: "2026-11-24T08:30:00.123Z", doseDg: 150, in: store)
        let last = try brew(on: entry, at: "2026-11-25T08:30:00.123Z", doseDg: 185, in: store)
        let queued = try store.outboxOperations().count
        let moment = try now()
        let spy = HapticsSpy()

        guard case .saved(let saved) = UsualBrew.save(bag: entry.localID, in: store, now: { moment }, haptics: spy) else {
            return XCTFail("the usual brew was not saved")
        }
        let stored = try XCTUnwrap(try store.brew(localID: saved.brewID))
        XCTAssertNotEqual(stored.localID, last.localID)
        XCTAssertEqual(BrewDraft(stored), BrewDraft(last), "the numbers of the bag's newest brew")
        XCTAssertEqual(stored.shelfEntry?.localID, entry.localID)
        XCTAssertNil(stored.rating, "the rating is not copied")
        XCTAssertEqual(stored.brewedAtMilliseconds, API.Timestamp(moment)?.millisecondsSince1970, "the current time")
        XCTAssertEqual(saved.copiedFrom, last.localID, "the rating offers the last brew's rating")
        XCTAssertEqual(stored.syncState, .pendingCreate)
        XCTAssertEqual(try store.outboxOperations().count, queued + 1, "one create in the outbox")
        XCTAssertEqual(spy.played, [.brewSaved])
    }

    /// Each call is one brew; a second call a moment later makes a second brew, copied from the first. Nothing is
    /// merged or skipped: the person asked twice.
    func testASecondCallMakesASecondBrew() throws {
        let store = try AccountStore.inMemory()
        let entry = try StoreFixtures.syncedShelfEntry(in: store)
        try brew(on: entry, at: "2026-11-25T08:30:00.123Z", doseDg: 185, in: store)
        let moment = try now()
        guard case .saved(let first) = UsualBrew.save(bag: entry.localID, in: store, now: { moment }, haptics: HapticsSpy()),
              case .saved(let second) = UsualBrew.save(bag: entry.localID, in: store, now: { moment.addingTimeInterval(20) }, haptics: HapticsSpy())
        else {
            return XCTFail("two taps, two brews")
        }
        XCTAssertNotEqual(first.brewID, second.brewID)
        XCTAssertEqual(second.copiedFrom, first.brewID)
        XCTAssertEqual(try store.brewsNewestFirst().count, 3)
    }

    func testTheSavedBrewOpensTheSheetOnItsRating() throws {
        let store = try AccountStore.inMemory()
        let entry = try StoreFixtures.syncedShelfEntry(in: store)
        let last = try brew(on: entry, at: "2026-11-25T08:30:00.123Z", doseDg: 185, in: store)
        guard case .saved(let saved) = UsualBrew.save(bag: entry.localID, in: store, haptics: HapticsSpy()) else {
            return XCTFail("not saved")
        }
        let flow = BrewFlowModel(route: BrewRoute(shelfEntryLocalID: entry.localID, saved: saved), store: store, haptics: HapticsSpy())
        XCTAssertEqual(flow.phase, .rating(brewLocalID: saved.brewID), "no form first")
        XCTAssertEqual(flow.copiedBrewID, last.localID)
        XCTAssertEqual(try store.brewsNewestFirst().count, 2, "opening the sheet saves nothing more")
    }

    // MARK: - Registration and the gate

    func testAHandlerRemovedOnDisappearAnswersNotReady() async {
        let coordinator = UsualBrewCoordinator()
        let owner = UUID()
        coordinator.register(owner: owner) { .noEarlierBrew }
        coordinator.unregister(owner: owner)
        let outcome = await coordinator.request(attempts: 1, interval: .milliseconds(1))
        XCTAssertEqual(outcome, .notReady)
    }

    func testAnOldScreensUnregisterKeepsANewerRegistration() async {
        let coordinator = UsualBrewCoordinator()
        let old = UUID()
        let new = UUID()
        coordinator.register(owner: old) { .failed }
        coordinator.register(owner: new) { .noEarlierBrew }
        coordinator.unregister(owner: old)
        let outcome = await coordinator.request(attempts: 1, interval: .milliseconds(1))
        XCTAssertEqual(outcome, .noEarlierBrew, "the new screen's handler stays")
    }

    func testTheGateAllowsOnlyTheBareVisibleHomeScreen() {
        let bare = HomeOfferGate(isOnScreen: true, isWelcoming: false, isConfirmingBeans: false, isShowingWhatsNew: false, isBrewing: false, isScanning: false, isCapturing: false, isSelecting: false)
        XCTAssertTrue(UsualBrewGate.allows(offers: bare, isShowingSyncIssues: false, modalPresented: false))
        XCTAssertFalse(UsualBrewGate.allows(offers: bare, isShowingSyncIssues: true, modalPresented: false), "sync issues pushed")
        XCTAssertFalse(UsualBrewGate.allows(offers: bare, isShowingSyncIssues: false, modalPresented: true), "any other sheet or alert")
        var covered = bare
        covered.isOnScreen = false
        XCTAssertFalse(UsualBrewGate.allows(offers: covered, isShowingSyncIssues: false, modalPresented: false), "a pushed screen")
        for change in [
            { (gate: inout HomeOfferGate) in gate.isWelcoming = true },
            { (gate: inout HomeOfferGate) in gate.isConfirmingBeans = true },
            { (gate: inout HomeOfferGate) in gate.isShowingWhatsNew = true },
            { (gate: inout HomeOfferGate) in gate.isBrewing = true },
            { (gate: inout HomeOfferGate) in gate.isScanning = true },
            { (gate: inout HomeOfferGate) in gate.isCapturing = true },
            { (gate: inout HomeOfferGate) in gate.isSelecting = true },
        ] {
            var gate = bare
            change(&gate)
            XCTAssertFalse(UsualBrewGate.allows(offers: gate, isShowingSyncIssues: false, modalPresented: false))
        }
    }

    func testTheNewBrewLandsOnTheBagThatHasTheEarlierBrew() throws {
        let store = try AccountStore.inMemory()
        let first = try StoreFixtures.syncedShelfEntry(in: store)
        var other = StoredShelfEntry(try StoreFixtures.shelfEntryInput(), serverID: "01JD00000000000000000SHEF2")
        try store.addShelfEntry(&other, bean: try XCTUnwrap(first.bean), syncState: .synced)
        try brew(on: first, at: "2026-11-25T08:30:00.123Z", doseDg: 185, in: store)
        guard case .saved(let saved) = UsualBrew.save(bag: first.localID, in: store, haptics: HapticsSpy()) else {
            return XCTFail("not saved")
        }
        XCTAssertEqual(try store.brew(localID: saved.brewID)?.shelfEntry?.localID, first.localID)
        XCTAssertTrue(other.liveBrewsNewestFirst.isEmpty, "the other bag got nothing")
        XCTAssertEqual(UsualBrew.save(bag: other.localID, in: store, haptics: HapticsSpy()), .noEarlierBrew)
    }

    // MARK: - The shortcut

    func testTheShortcutCallsTheSameFunctionAsTheButton() async throws {
        let store = try AccountStore.inMemory()
        let entry = try StoreFixtures.syncedShelfEntry(in: store)
        try brew(on: entry, at: "2026-11-25T08:30:00.123Z", doseDg: 185, in: store)
        let coordinator = UsualBrewCoordinator()
        var calls = 0
        coordinator.register(owner: UUID()) {
            calls += 1
            return UsualBrew.save(bag: entry.localID, in: store, haptics: HapticsSpy())
        }
        let outcome = await coordinator.request()
        guard case .saved(let saved) = outcome else {
            return XCTFail("the shortcut did not save: \(outcome)")
        }
        XCTAssertEqual(calls, 1)
        let stored = try XCTUnwrap(try store.brew(localID: saved.brewID))
        XCTAssertEqual(BrewDraft(stored).value(of: .dose), 18.5)
        XCTAssertEqual(try store.brewsNewestFirst().count, 2)
    }

    func testTheShortcutWithoutAnEarlierBrewDoesNothingAndSaysSo() async throws {
        let store = try AccountStore.inMemory()
        let entry = try StoreFixtures.syncedShelfEntry(in: store)
        let coordinator = UsualBrewCoordinator()
        coordinator.register(owner: UUID()) { UsualBrew.save(bag: entry.localID, in: store, haptics: HapticsSpy()) }
        let outcome = await coordinator.request()
        XCTAssertEqual(outcome, .noEarlierBrew)
        XCTAssertTrue(try store.brewsNewestFirst().isEmpty)
        for language in ["en", "de"] {
            let text = UsualBrewMessage.text(for: outcome, bundle: try languageBundle(language))
            XCTAssertFalse(text.isEmpty)
            XCTAssertNotEqual(text, "usual_brew.intent.none", "\(language) has no text")
        }
    }

    func testTheShortcutWaitsForTheHomeScreenAndThenGivesUp() async {
        let coordinator = UsualBrewCoordinator()
        let none = await coordinator.request(attempts: 2, interval: .milliseconds(1))
        XCTAssertEqual(none, .notReady)

        let late = UsualBrewCoordinator()
        Task { @MainActor in
            try? await Task.sleep(for: .milliseconds(20))
            late.register(owner: UUID()) { .noEarlierBrew }
        }
        let found = await late.request(attempts: 100, interval: .milliseconds(5))
        XCTAssertEqual(found, .noEarlierBrew, "a home screen that appears while the shortcut waits is found")
    }

    func testEveryAnswerIsPlainWordsInBothLanguages() throws {
        let outcomes: [UsualBrew.Outcome] = [.saved(.init(brewID: UUID(), copiedFrom: nil)), .noEarlierBrew, .failed, .notReady]
        var seen: Set<String> = []
        for language in ["en", "de"] {
            let bundle = try languageBundle(language)
            for outcome in outcomes {
                let text = UsualBrewMessage.text(for: outcome, bundle: bundle)
                XCTAssertFalse(text.isEmpty)
                XCTAssertFalse(text.hasPrefix("usual_brew."), "\(language): a key without text")
                seen.insert("\(language)|\(text)")
            }
        }
        XCTAssertEqual(seen.count, 8, "every answer differs in each language")
    }

    private func languageBundle(_ language: String) throws -> Bundle {
        let app = Bundle(for: AppBundleToken.self)
        return try XCTUnwrap(app.path(forResource: language, ofType: "lproj").flatMap(Bundle.init(path:)))
    }
}
