import XCTest
@testable import Cupmark

/// Community features follow the mode (ADR 0112 point 3): in local-only mode no community number, ranking, top recipe or
/// community on your bags is asked of the server, and each place that would show one says so with the short local-only
/// note; and the direct writes outside the sync engine (`POST /beans` of the entry form, the confirmed scan and the picked
/// catalogue coffee) are held on the phone, in the outbox, instead of sent. With all three answers on, or the build
/// switch off, everything is as before.
@MainActor
final class LocalOnlyCommunityTests: XCTestCase {
    private let on = LawyerPreviewConsent(isOn: true)
    private let allThree = SharingAnswers(communityNumbers: true, shelfStatistics: true, roasterTalks: true)
    private let beanID = "01JD00000000000000000000B1"

    // MARK: - A reader that counts

    /// Every community read of the app, counted; every one fails, so no answer is needed.
    private final class CountingReader: ExploreReading, ShelfCommunityReading, @unchecked Sendable {
        private let lock = NSLock()
        private var count = 0

        var calls: Int { lock.withLock { count } }

        private func record() {
            lock.withLock { count += 1 }
        }

        func getBeanCommunity(_ beanID: ResourceID) async throws -> API.Community {
            record()
            throw APIError.serviceUnavailable
        }

        func getShelfCommunity() async throws -> API.ShelfCommunity {
            record()
            throw APIError.serviceUnavailable
        }

        func getBeanTopRecipes(_ beanID: ResourceID, method: Vocabulary.Method) async throws -> API.TopRecipes {
            record()
            throw APIError.serviceUnavailable
        }

        func listRankings(filter: APIClient.RankingFilter?, cursor: API.Cursor?, limit: Int?) async throws -> API.RankingPage {
            record()
            throw APIError.serviceUnavailable
        }

        func getBean(_ beanID: ResourceID) async throws -> API.Bean {
            record()
            throw APIError.serviceUnavailable
        }
    }

    // MARK: - The reads

    func testTheCommunityLoaderAsksNothingInLocalOnlyMode() async {
        let reader = CountingReader()
        var mode = SharingMode.localOnly
        let loader = CommunityLoader(reader: reader, mode: { mode })

        let held = await loader.state(forBean: beanID, entitlement: Entitlement(state: .subscribed))
        XCTAssertEqual(held, .localOnly)
        XCTAssertEqual(reader.calls, 0)

        mode = .community
        _ = await loader.state(forBean: beanID, entitlement: Entitlement(state: .subscribed))
        XCTAssertEqual(reader.calls, 1, "community mode asks, as before")
    }

    func testTheConfirmScreenOfAnUnlistedCoffeeShowsTheNoteInLocalOnlyMode() async {
        let model = CommunityModel()
        await model.loadWithoutCatalogueBean(provider: nil, mode: .localOnly)
        XCTAssertEqual(model.state, .localOnly)
        await model.loadWithoutCatalogueBean(provider: nil, mode: .community)
        XCTAssertEqual(model.state, .locked, "as before")
    }

    func testTheBeanPageAndItsRecipesAskNothingInLocalOnlyMode() async throws {
        let reader = CountingReader()
        let model = ExploreBeanModel(beanID: beanID, reader: reader, names: ExploreNames())
        await model.load(entitlement: Entitlement(state: .subscribed), mode: .localOnly)
        await model.loadRecipes()
        XCTAssertTrue(model.isLocalOnly)
        XCTAssertEqual(reader.calls, 0)

        await model.load(entitlement: Entitlement(state: .subscribed), mode: .community)
        XCTAssertFalse(model.isLocalOnly)
        XCTAssertGreaterThan(reader.calls, 0, "community mode asks, as before")
    }

    func testExploreRankingsAskNothingInLocalOnlyMode() async {
        let reader = CountingReader()
        let model = ExploreRankingsModel(reader: reader, names: ExploreNames())
        await model.load(entitlement: Entitlement(state: .subscribed), mode: .localOnly)
        XCTAssertEqual(reader.calls, 0)
        XCTAssertTrue(model.rows.isEmpty)
        await model.load(entitlement: Entitlement(state: .subscribed), mode: .community)
        XCTAssertGreaterThan(reader.calls, 0)
    }

    func testTheCommunityShelfOfTheTitleScreenAsksNothingInLocalOnlyMode() async throws {
        let reader = CountingReader()
        let model = CommunityShelfModel()
        let vocabulary = try VocabularyStore.load(from: Bundle(for: AppBundleToken.self))
        await model.load(entitlement: Entitlement(state: .subscribed), reader: reader, owned: [], vocabulary: vocabulary, language: .en, mode: .localOnly)
        XCTAssertEqual(reader.calls, 0)
        XCTAssertTrue(model.bags.isEmpty)
        await model.load(entitlement: Entitlement(state: .subscribed), reader: reader, owned: [], vocabulary: vocabulary, language: .en, mode: .community)
        XCTAssertGreaterThan(reader.calls, 0)
    }

    func testCommunityOnYourBagsAsksNothingInLocalOnlyMode() async {
        let reader = CountingReader()
        // The pauses of the quick tries after the reader's failure return at once.
        let model = ShelfCommunityModel(sleep: { _ in })
        await model.load(beanIDs: [beanID], reader: reader, mode: .localOnly)
        XCTAssertEqual(reader.calls, 0)
        XCTAssertTrue(model.tags.isEmpty)
        let details = await model.loadDetails(forBean: beanID, reader: reader, names: ExploreNames(), entitlement: Entitlement(state: .subscribed), mode: .localOnly)
        XCTAssertTrue(details.isLocalOnly)
        XCTAssertEqual(reader.calls, 0)
        await model.load(beanIDs: [beanID], reader: reader, mode: .community)
        XCTAssertEqual(reader.calls, 1 + ShelfCommunityModel.quickRetryPauses.count, "the read and its quick tries after the failure")
    }

    // MARK: - The search

    /// The folder of the stubs that answer the routes in UI-test launches; they declare no call site of their own.
    private let stubFolder = "UI" + "TestSupport/"

    /// Every Swift file of the app that makes a community request, found by its call. A new call site must be added here
    /// and must read the rule; the file may not be listed without reading it.
    func testEveryCommunityCallSiteReadsTheRule() throws {
        let app = URL(fileURLWithPath: #filePath).deletingLastPathComponent().deletingLastPathComponent().appending(path: "Cupmark", directoryHint: .isDirectory)
        let calls = ["getBeanCommunity(", "getShelfCommunity(", "getBeanTopRecipes(", "listRankings("]
        var sites: [String: String] = [:]
        let files = try XCTUnwrap(FileManager.default.enumerator(at: app, includingPropertiesForKeys: nil))
        for case let url as URL in files where url.pathExtension == "swift" {
            let relative = url.path.replacingOccurrences(of: app.path + "/", with: "")
            // The generated types, the API client itself and the UI-test stubs only declare or answer the routes.
            guard !["Generated", "Networking"].contains(relative.split(separator: "/").first.map(String.init) ?? ""), !relative.hasPrefix(stubFolder) else {
                continue
            }
            let source = try String(contentsOf: url, encoding: .utf8)
            let makesCall = source.split(separator: "\n").contains { line in
                let text = line.trimmingCharacters(in: .whitespaces)
                return !text.hasPrefix("//") && !text.contains("func ") && calls.contains { text.contains($0) }
            }
            if makesCall {
                sites[relative] = source
            }
        }
        XCTAssertEqual(Set(sites.keys), [
            "Community/CommunityLoader.swift",
            "Community/ShelfCommunity.swift",
            "Explore/CommunityShelf.swift",
            "Explore/ExploreBeanModel.swift",
            "Explore/ExploreRankingsModel.swift",
        ], "a community request is made in a file this test does not know")
        for (file, source) in sites {
            XCTAssertTrue(source.contains("isLocalOnly"), "\(file) makes a community request without reading the sharing mode")
        }
    }

    /// The direct writes of `POST /beans` outside the sync engine, found by their call: each reads the mode.
    func testEveryDirectBeanWriteReadsTheRule() throws {
        let app = URL(fileURLWithPath: #filePath).deletingLastPathComponent().deletingLastPathComponent().appending(path: "Cupmark", directoryHint: .isDirectory)
        var sites: [String: String] = [:]
        let files = try XCTUnwrap(FileManager.default.enumerator(at: app, includingPropertiesForKeys: nil))
        for case let url as URL in files where url.pathExtension == "swift" {
            let relative = url.path.replacingOccurrences(of: app.path + "/", with: "")
            guard !["Generated", "Networking", "Sync"].contains(relative.split(separator: "/").first.map(String.init) ?? ""), !relative.hasPrefix(stubFolder) else {
                continue
            }
            let source = try String(contentsOf: url, encoding: .utf8)
            if source.contains("client.createBean(") {
                sites[relative] = source
            }
        }
        XCTAssertEqual(Set(sites.keys), ["BeanEntry/BeanEntryModel.swift", "Catalogue/CatalogueCoffeeChoice.swift", "Lookup/LookupModel.swift"])
        for (file, source) in sites {
            XCTAssertTrue(source.contains("sharingMode()") || source.contains("isLocalOnly()"), "\(file) sends POST /beans without reading the sharing mode")
        }
    }

    // MARK: - The direct writes

    private func store(answers: SharingAnswers) throws -> AccountStore {
        let store = try AccountStore.inMemory(previewSwitch: on)
        try store.addSyncedProfile(API.Profile(locale: .en, consent: API.Consent(contributeToAggregates: false)))
        try store.setSharingAnswers(answers, version: 1)
        return store
    }

    private func postedBeans(_ server: FakeSyncServer) -> Int {
        server.log.filter { $0 == "POST /beans" }.count
    }

    func testTheEntryFormHoldsTheBeanOnThePhoneInLocalOnlyMode() async throws {
        let store = try store(answers: SharingAnswers(communityNumbers: true, shelfStatistics: false, roasterTalks: true))
        XCTAssertEqual(store.sharingMode(), .localOnly)
        let server = try FakeSyncServer()
        let model = BeanEntryModel(barcode: nil, client: server.client(), offlineStore: store)
        model.picks.process = try StoreFixtures.first(Vocabulary.Process.self)

        await model.save()

        guard case .savedOffline = model.state else {
            return XCTFail("the bean is saved on the phone: \(model.state)")
        }
        XCTAssertEqual(server.log, [], "nothing was sent")
        XCTAssertEqual(try store.outboxOperations().filter { $0.resourceRaw == OutboxResource.bean.rawValue }.count, 1, "the create waits in the outbox")
    }

    func testTheEntryFormSendsTheBeanInCommunityMode() async throws {
        let store = try store(answers: allThree)
        let server = try FakeSyncServer()
        let model = BeanEntryModel(barcode: nil, client: server.client(), offlineStore: store)

        await model.save()

        guard case .saved = model.state else {
            return XCTFail("the bean is saved on the server: \(model.state)")
        }
        XCTAssertEqual(postedBeans(server), 1)
    }

    func testTheEntryFormIsAsBeforeWithTheBuildSwitchOff() async throws {
        let store = try AccountStore.inMemory(previewSwitch: LawyerPreviewConsent(isOn: false))
        try store.addSyncedProfile(API.Profile(locale: .en, consent: API.Consent(contributeToAggregates: false)))
        let server = try FakeSyncServer()
        let model = BeanEntryModel(barcode: nil, client: server.client(), offlineStore: store)
        await model.save()
        XCTAssertEqual(postedBeans(server), 1)
    }

    func testAConfirmedScanKeepsTheBarcodeForLaterInLocalOnlyMode() async throws {
        let store = try store(answers: .none)
        let digits = "4006381333931"
        let server = try FakeSyncServer()
        server.backend.seed(openFoodFacts: API.OpenFoodFactsProduct(name: "Made Up Coffee", brand: "Made Up Roastery"), barcode: digits)
        let model = LookupModel(barcode: try XCTUnwrap(CanonicalBarcode(digits)), client: server.client(), isLocalOnly: { store.sharingMode().isLocalOnly })

        await model.lookUp()
        guard case .openFoodFacts = model.state else {
            return XCTFail("the Open Food Facts hit: \(model.state)")
        }
        await model.confirm()

        XCTAssertEqual(model.state, .keptForLater)
        XCTAssertEqual(postedBeans(server), 0, "no POST /beans")
    }

    func testAConfirmedScanCreatesTheBeanInCommunityMode() async throws {
        let store = try store(answers: allThree)
        let digits = "4006381333931"
        let server = try FakeSyncServer()
        server.backend.seed(openFoodFacts: API.OpenFoodFactsProduct(name: "Made Up Coffee", brand: "Made Up Roastery"), barcode: digits)
        let model = LookupModel(barcode: try XCTUnwrap(CanonicalBarcode(digits)), client: server.client(), isLocalOnly: { store.sharingMode().isLocalOnly })

        await model.lookUp()
        await model.confirm()

        guard case .bean = model.state else {
            return XCTFail("the bean: \(model.state)")
        }
        XCTAssertEqual(postedBeans(server), 1)
    }

    private func catalogueCoffee() -> API.CatalogueCoffeeDetail {
        API.CatalogueCoffeeDetail(
            catalogueCoffeeId: FakeSyncBackend.id(801),
            name: "Made Up Lot",
            available: true,
            vocabularyVersion: Vocabulary.version,
            prefillAttributes: API.BeanAttributes(),
            coffeedbUrl: "https://coffeedb.pro/coffees/00000000-0000-4000-8000-000000000801"
        )
    }

    func testAPickedCatalogueCoffeeIsHeldOnThePhoneInLocalOnlyMode() async throws {
        let store = try store(answers: .none)
        let server = try FakeSyncServer()
        let bag = ShelfEntryEditorModel(mode: .addConfirming, store: store)
        let model = CatalogueCoffeeConfirmModel(coffee: catalogueCoffee(), bag: bag, client: server.client())

        let localID = await model.save()

        XCTAssertNotNil(localID, "the bag is written")
        XCTAssertEqual(server.log, [], "nothing was sent")
        XCTAssertEqual(try store.outboxOperations().filter { $0.resourceRaw == OutboxResource.bean.rawValue }.count, 1, "the bean's create waits")
    }

    func testAPickedCatalogueCoffeeCreatesTheBeanInCommunityMode() async throws {
        let store = try store(answers: allThree)
        let server = try FakeSyncServer()
        server.backend.seed(catalogueCoffee: API.BeanCatalogueCoffee(catalogueCoffeeId: FakeSyncBackend.id(801), name: "Made Up Lot", coffeedbUrl: "https://coffeedb.pro/coffees/00000000-0000-4000-8000-000000000801"), roaster: nil)
        let bag = ShelfEntryEditorModel(mode: .addConfirming, store: store)
        let model = CatalogueCoffeeConfirmModel(coffee: catalogueCoffee(), bag: bag, client: server.client())

        let localID = await model.save()

        XCTAssertNotNil(localID)
        XCTAssertEqual(postedBeans(server), 1)
    }

    // MARK: - The mode follows the answers

    func testTheModeModelReadsTheStoreAndChangesWithAnAnswer() async throws {
        let store = try store(answers: .none)
        let model = SharingModeModel { store.sharingMode() }
        XCTAssertEqual(model.mode, .localOnly)
        try store.setSharingAnswers(allThree, version: 1)
        model.refresh()
        XCTAssertEqual(model.mode, .community)
        try store.setSharingAnswers(SharingAnswers(communityNumbers: true, shelfStatistics: true, roasterTalks: false), version: 1)
        model.refresh()
        XCTAssertEqual(model.mode, .localOnly, "dropping below three switches at once")
    }

    func testWithoutAStoreTheModeIsCommunity() {
        let model = SharingModeModel { .community }
        XCTAssertEqual(model.mode, .community)
    }
}
