import XCTest
@testable import Cupmark

/// Which methods the brew form's picker offers (M9-T5, ADR 0071 points 1 and 2): the basic ones first, in the
/// vocabulary's order; an advanced one only with the master switch or its own row of Settings > Brewing methods; and
/// always the method the brew being logged or repeated already has. The setting is the phone's own: nothing of it is
/// stored in the account's store, queued or sent.
///
/// Tiers and order are read from the generated types and checked against the bundled JSON; the tests name a method
/// only where the task does (V60).
@MainActor
final class BrewMethodChoicesTests: XCTestCase {
    private let suiteName = "BrewMethodChoicesTests"
    private var defaults: UserDefaults!

    override func setUp() async throws {
        // No super call: XCTest\'s own async setUp only reports success (it does nothing else), and calling it
        // from the main actor would send `self` off it, which Swift 6.1 rejects.
        UserDefaults.standard.removePersistentDomain(forName: suiteName)
        defaults = try XCTUnwrap(UserDefaults(suiteName: suiteName))
    }

    override func tearDown() async throws {
        UserDefaults.standard.removePersistentDomain(forName: suiteName)
        defaults = nil
        // No super call: XCTest\'s own async tearDown only reports success (it does nothing else), and calling it
        // from the main actor would send `self` off it, which Swift 6.1 rejects.
    }

    private var settings: BrewMethodSettings { BrewMethodSettings(defaults: defaults) }

    private var basic: [Vocabulary.Method] {
        Vocabulary.Method.byOrder.filter { method in !method.isAdvanced }
    }

    private var advanced: [Vocabulary.Method] {
        Vocabulary.Method.advancedByOrder
    }

    private func form(_ entry: StoredShelfEntry, _ store: AccountStore, start: BrewStart = .blank) throws -> BrewFormModel {
        let now = try StoreFixtures.timestamp("2026-11-25T08:30:00.123Z").date
        return BrewFormModel(
            shelfEntry: entry.localID,
            store: store,
            now: { now },
            calendar: try StoreFixtures.calendar("Europe/Berlin"),
            start: start,
            haptics: HapticsSpy(),
            methodSettings: settings
        )
    }

    private func addBrew(of method: Vocabulary.Method, to entry: StoredShelfEntry, in store: AccountStore) throws -> StoredBrew {
        var input = try StoreFixtures.brewInput(brewedAt: "2026-11-25T08:30:00.123Z", rated: false)
        input.parameters = API.BrewParameters(method: method)
        var brew = try StoredBrew(input)
        try store.addBrew(&brew, shelfEntry: entry)
        return brew
    }

    // MARK: - Tier and order come from the vocabulary

    func testTierAndOrderAreTheBundledOnes() throws {
        let store = try VocabularyStore.load(from: Bundle(for: AppBundleToken.self))
        guard case .some(.array(let entries)) = store.value(at: "brew.methods") else {
            return XCTFail("brew.methods is not a list")
        }
        XCTAssertEqual(entries.count, Vocabulary.Method.allCases.count)
        for entry in entries {
            guard case .object(let fields) = entry, case .some(.string(let id)) = fields["id"] else {
                return XCTFail("a method entry without an id")
            }
            let method = try XCTUnwrap(Vocabulary.Method(rawValue: id), id)
            XCTAssertEqual(fields["tier"], .string(method.tier), id)
            XCTAssertEqual(fields["order"], .number(Double(method.order)), id)
            XCTAssertNotNil(BrewMethodTier(rawValue: method.tier), "\(id) has a tier the app does not know")
            XCTAssertEqual(method.isAdvanced, method.tier == BrewMethodTier.advanced.rawValue, id)
        }
    }

    func testTheOrderIsTheVocabularysAndEveryBasicMethodComesBeforeEveryAdvancedOne() {
        let ordered = Vocabulary.Method.byOrder
        XCTAssertEqual(Set(ordered), Set(Vocabulary.Method.allCases))
        XCTAssertEqual(ordered.map(\.order), ordered.map(\.order).sorted())
        XCTAssertEqual(Set(ordered.map(\.order)).count, ordered.count, "every order number is used once")
        XCTAssertEqual(ordered, basic + advanced, "the basic tier is listed first")
        XCTAssertFalse(basic.isEmpty)
        XCTAssertFalse(advanced.isEmpty)
        // Not the file order and not the labels: the vocabulary's own numbers.
        XCTAssertNotEqual(ordered, Vocabulary.Method.allCases)
    }

    // MARK: - The rule of the picker

    func testTheFirstStartOffersTheBasicMethodsInOrder() {
        XCTAssertFalse(settings.allAdvanced, "off until the person turns it on")
        XCTAssertEqual(settings.enabled, [])
        XCTAssertEqual(settings.offered(), basic)
        XCTAssertEqual(BrewMethodChoices.offered(allAdvanced: false, enabled: []), basic)
    }

    func testTheMasterSwitchOffersEveryAdvancedMethodAfterTheBasicOnes() {
        settings.allAdvanced = true
        XCTAssertEqual(settings.offered(), Vocabulary.Method.byOrder)
        settings.allAdvanced = false
        XCTAssertEqual(settings.offered(), basic)
    }

    func testAMethodSwitchedOnAloneIsOfferedWithTheMasterSwitchOff() throws {
        for method in advanced {
            settings.enabled = [method]
            XCTAssertFalse(settings.allAdvanced)
            XCTAssertEqual(settings.offered(), basic + [method], "\(method)")
        }
        // Two of them: in the vocabulary's order, whatever order they were switched on in.
        let first = try XCTUnwrap(advanced.first)
        let last = try XCTUnwrap(advanced.last)
        settings.enabled = [last, first]
        XCTAssertEqual(settings.offered(), basic + [first, last])
        settings.enabled = []
        XCTAssertEqual(settings.offered(), basic)
    }

    func testAMethodTheBrewAlreadyHasIsAlwaysListed() {
        for method in advanced {
            XCTAssertEqual(settings.offered(always: [method]), basic + [method], "\(method)")
            XCTAssertEqual(settings.offered(always: [nil, method, method]), basic + [method], "\(method)")
        }
        for method in basic {
            XCTAssertEqual(settings.offered(always: [method]), basic, "\(method) is offered anyway")
        }
    }

    // MARK: - The setting

    func testTheSettingIsKeptInItsOwnDefaultsAndReadsOnlyAdvancedMethodsItKnows() throws {
        let method = try XCTUnwrap(advanced.first)
        settings.allAdvanced = true
        settings.enabled = [method]
        XCTAssertEqual(defaults.object(forKey: BrewMethodSettings.allAdvancedKey) as? Bool, true)
        XCTAssertEqual(defaults.stringArray(forKey: BrewMethodSettings.enabledKey), [method.rawValue])
        XCTAssertEqual(BrewMethodSettings(defaults: defaults).enabled, [method], "kept for the next start")

        // An id of another vocabulary and a basic method's id are not rows of the page: left out.
        let basicID = try XCTUnwrap(basic.first).rawValue
        defaults.set([method.rawValue, "method_of_a_newer_vocabulary", basicID], forKey: BrewMethodSettings.enabledKey)
        XCTAssertEqual(settings.enabled, [method])
    }

    func testTheSettingsPageHasOneRowPerAdvancedMethodAndTheMasterSwitchKeepsTheRowsOwnChoices() throws {
        let model = BrewMethodSettingsModel(settings: settings)
        XCTAssertEqual(model.methods, advanced)
        XCTAssertFalse(model.allAdvanced)
        let method = try XCTUnwrap(advanced.first)
        let other = try XCTUnwrap(advanced.last)
        XCTAssertNotEqual(method, other)

        model.setEnabled(true, for: method)
        XCTAssertTrue(model.isOffered(method))
        XCTAssertFalse(model.isOffered(other))
        XCTAssertEqual(settings.offered(), basic + [method])

        model.setAllAdvanced(true)
        XCTAssertTrue(model.isOffered(other), "the master switch offers them all")
        XCTAssertTrue(model.isEnabled(method))
        XCTAssertFalse(model.isEnabled(other))
        XCTAssertEqual(settings.offered(), Vocabulary.Method.byOrder)

        model.setAllAdvanced(false)
        XCTAssertEqual(settings.offered(), basic + [method], "the method switched on alone stays")
        model.setEnabled(false, for: method)
        XCTAssertEqual(settings.offered(), basic)
        // A new model (the page opened again) reads what was kept.
        model.setEnabled(true, for: other)
        XCTAssertTrue(BrewMethodSettingsModel(settings: settings).isEnabled(other))
    }

    // MARK: - The form

    func testTheFormOffersTheBasicListAndFollowsTheSettingAtOnce() throws {
        let store = try AccountStore.inMemory()
        let entry = try StoreFixtures.syncedShelfEntry(in: store)
        let form = try form(entry, store)
        XCTAssertNil(form.draft.method)
        XCTAssertEqual(form.methodChoices, basic)

        settings.allAdvanced = true
        XCTAssertEqual(form.methodChoices, Vocabulary.Method.byOrder, "the same form, right after the switch")
        settings.allAdvanced = false
        XCTAssertEqual(form.methodChoices, basic)
    }

    /// The task's own case: V60 is advanced; a V60 brew logged while the switch was on still opens with its method
    /// and lists it once the switch is off.
    func testARepeatOfAnAdvancedBrewListsItsMethodWithTheSwitchOff() throws {
        let v60 = try XCTUnwrap(Vocabulary.Method(rawValue: "v60"))
        XCTAssertTrue(v60.isAdvanced)
        let store = try AccountStore.inMemory()
        let entry = try StoreFixtures.syncedShelfEntry(in: store)
        settings.allAdvanced = true
        let first = try form(entry, store)
        XCTAssertTrue(first.methodChoices.contains(v60))
        first.method = v60
        XCTAssertNotNil(first.save())
        settings.allAdvanced = false

        for start in [BrewStart.lastBrew, .ownLastBrew, .blank] {
            let again = try form(entry, store, start: start)
            XCTAssertEqual(again.draft.method, v60, "\(start): the form opens with the brew's method")
            XCTAssertEqual(again.methodChoices, basic + [v60], "\(start): and lists it")
            // Picking a basic method keeps the opened one in the list, so it can be picked again.
            again.method = try XCTUnwrap(basic.first)
            XCTAssertEqual(again.methodChoices, basic + [v60], "\(start)")
        }
        // Another bag without a brew: only the basic list.
        let otherStore = try AccountStore.inMemory()
        let other = try form(try StoreFixtures.syncedShelfEntry(in: otherStore), otherStore)
        XCTAssertEqual(other.methodChoices, basic)
    }

    func testARecipeOfAnAdvancedMethodListsItsMethod() throws {
        let method = try XCTUnwrap(advanced.last)
        let store = try AccountStore.inMemory()
        let entry = try StoreFixtures.syncedShelfEntry(in: store)
        let recipe = try store.saveRecipe(API.BrewParameters(method: method))
        let form = try form(entry, store, start: .recipe(recipe.localID))
        XCTAssertEqual(form.draft.method, method)
        XCTAssertEqual(form.methodChoices, basic + [method])
    }

    // MARK: - Local only

    /// The switches are written to the phone's defaults and nowhere else: the account's store has no write queued,
    /// and a sync that then runs (the brew of an advanced method goes out, the pull follows) sends no request that
    /// carries a switch.
    func testNoRequestCarriesTheSetting() async throws {
        let store = try AccountStore.inMemory()
        let server = try FakeSyncServer()
        var bean = try StoreFixtures.bean()
        bean.beanId = FakeSyncBackend.id(901)
        var values = try StoreFixtures.shelfEntryInput()
        values.beanId = FakeSyncBackend.id(901)
        server.backend.seed(bean: bean)
        server.backend.seed(shelfEntry: FakeSyncBackend.id(902), values)
        var local = StoredBean(bean)
        try store.addBean(&local, syncState: .synced)
        var entry = StoredShelfEntry(values, serverID: FakeSyncBackend.id(902))
        try store.addShelfEntry(&entry, bean: local, syncState: .synced)

        let model = BrewMethodSettingsModel(settings: settings)
        model.setAllAdvanced(true)
        for method in advanced {
            model.setEnabled(true, for: method)
        }
        XCTAssertTrue(try store.outboxOperations().isEmpty, "a switch queues nothing")
        XCTAssertNil(try store.profile(), "and writes no profile")

        let form = try form(entry, store)
        form.method = try XCTUnwrap(advanced.first)
        XCTAssertNotNil(form.save())
        let client = server.client(tokens: FakeTokenProvider())
        let engine = SyncEngine(store: store, client: client, now: { Date() }, jitter: { 1 }, sleep: { _ in }, isCurrentAccount: { true })
        let drained = await engine.drain()
        XCTAssertEqual(drained, .idle)
        _ = await Puller(store: store, client: client).pull()

        XCTAssertFalse(server.requests.isEmpty)
        let words = [BrewMethodSettings.allAdvancedKey, BrewMethodSettings.enabledKey, "advanced", "tier", "basic"]
        for request in server.requests {
            let body = request.body.flatMap { data in String(data: data, encoding: .utf8) } ?? ""
            let text = (request.url.absoluteString + " " + body).lowercased()
            for word in words {
                XCTAssertFalse(text.contains(word.lowercased()), "\(request.method) \(request.path) carries \(word)")
            }
        }
        // The one write is the brew, with the fields of a brew and nothing else.
        let writes = server.requests.filter { request in request.method == "POST" || request.method == "PUT" }
        XCTAssertEqual(writes.map { request in "\(request.method) \(request.path)" }, ["POST /brews"])
        let json = try XCTUnwrap(try JSONSerialization.jsonObject(with: try XCTUnwrap(writes.first?.body)) as? [String: Any])
        XCTAssertEqual(Set(json.keys), ["vocabulary_version", "shelf_entry_id", "brewed_at", "parameters"])
        withExtendedLifetime(server) {}
    }
}
