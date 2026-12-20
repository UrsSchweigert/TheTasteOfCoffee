import XCTest
@testable import Cupmark

/// The catalogue coffee and its roaster on the bean screens (M7-T16, ADR 0053 points 3 and 6, ADR 0067 points 3 and
/// 4, ADR 0061 addendum, ADR 0058): the display model, the order of precedence of the names, and the read of the
/// roaster when a bean is shown. Every name and link is made up (ADR 0061).
@MainActor
final class CatalogueRecordTests: XCTestCase {
    private let english = Locale(identifier: "en")
    private let german = Locale(identifier: "de")
    private let coffeeURL = "https://coffeedb.pro/coffees/00000000-0000-4000-8000-000000000901"
    private let roasterURL = "https://coffeedb.pro/roasters/made-up-roasters"

    private func id(_ n: Int) -> String {
        FakeSyncBackend.id(n)
    }

    private var coffee: API.BeanCatalogueCoffee {
        API.BeanCatalogueCoffee(catalogueCoffeeId: id(901), name: "Made-up Lot", coffeedbUrl: coffeeURL)
    }

    private func roaster(name: String = "Made-up Roasters", city: String? = "Madeupburg", website: String? = "https://www.made-up-roasters.example/shop", code: String? = "de") -> API.Roaster {
        API.Roaster(
            roasterId: id(902),
            name: name,
            city: city,
            website: website,
            countryId: code == nil ? nil : id(903),
            countryCode: code,
            coffeedbUrl: roasterURL,
            linkSource: .catalogue
        )
    }

    private func catalogueBean(roaster: API.Roaster? = nil, beanID: Int = 904) throws -> API.Bean {
        API.Bean(
            beanId: id(beanID),
            vocabularyVersion: Vocabulary.version,
            verified: false,
            openFoodFactsMatch: false,
            pickedAttributes: API.BeanAttributes(process: try StoreFixtures.first(Vocabulary.Process.self)),
            operatorAttributes: API.BeanAttributes(),
            roaster: roaster,
            catalogueCoffee: coffee
        )
    }

    private var appBundle: Bundle { Bundle(for: AppBundleToken.self) }

    private func bundle(_ language: String) throws -> Bundle {
        let path = try XCTUnwrap(appBundle.path(forResource: language, ofType: "lproj"))
        return try XCTUnwrap(Bundle(path: path))
    }

    // MARK: - The display model

    func testABeanWithCoffeeAndRoasterShowsBothWithTheirCredits() throws {
        let record = CatalogueRecord(bean: try catalogueBean(roaster: roaster()), locale: english)
        XCTAssertFalse(record.isEmpty)
        XCTAssertEqual(record.coffee?.name, "Made-up Lot")
        XCTAssertEqual(record.coffee?.creditURL, URL(string: coffeeURL))
        let shown = try XCTUnwrap(record.roaster)
        XCTAssertEqual(shown.name, "Made-up Roasters")
        XCTAssertEqual(shown.city, "Madeupburg")
        XCTAssertEqual(shown.country, "Germany")
        XCTAssertEqual(shown.place, "Madeupburg, Germany")
        XCTAssertEqual(shown.website, URL(string: "https://www.made-up-roasters.example/shop"))
        XCTAssertEqual(shown.websiteHost, "made-up-roasters.example")
        XCTAssertEqual(shown.creditURL, URL(string: roasterURL))
    }

    func testTheCountryIsTheSystemsRegionNameInTheAppsLanguage() {
        XCTAssertEqual(CatalogueRecord.countryName(code: "de", locale: german), "Deutschland")
        XCTAssertEqual(CatalogueRecord.countryName(code: "de", locale: english), "Germany")
        XCTAssertNil(CatalogueRecord.countryName(code: nil, locale: english))
        XCTAssertNil(CatalogueRecord.countryName(code: "deu", locale: english))
    }

    func testWithoutARoasterTheKeptNameAndItsCreditStay() throws {
        let record = CatalogueRecord(bean: try catalogueBean(roaster: nil), locale: english)
        XCTAssertEqual(record.coffee?.name, "Made-up Lot")
        XCTAssertNotNil(record.coffee?.creditURL)
        XCTAssertNil(record.roaster)
        XCTAssertFalse(record.isEmpty)
    }

    func testABeanWithoutCatalogueCoffeeOrRoasterShowsNothing() throws {
        let record = CatalogueRecord(bean: try StoreFixtures.bean(), locale: english)
        XCTAssertTrue(record.isEmpty)
        XCTAssertTrue(CatalogueRecord(stored: nil, roaster: nil, locale: english).isEmpty)
    }

    func testARoasterWithoutCityOrCountryShowsItsNameOnly() throws {
        let record = CatalogueRecord(bean: try catalogueBean(roaster: roaster(city: nil, website: nil, code: nil)), locale: english)
        let shown = try XCTUnwrap(record.roaster)
        XCTAssertNil(shown.place)
        XCTAssertNil(shown.website)
        XCTAssertNil(shown.websiteHost)
    }

    /// M14-T77: the website on a roaster summary (the nearby list) is shown only when it is https with a host.
    func testASummaryWebsiteIsShownOnlyWhenHttpsWithAHost() {
        func shown(_ website: String?) -> URL? {
            let summary = API.RoasterSummary(roasterId: "01JD00000000000000000000R5", name: "Made-up Roasters", website: website, coffeedbUrl: "https://coffeedb.pro/roasters/made-up")
            return CatalogueRecord.websiteURL(summary.website)
        }
        XCTAssertEqual(shown("https://made-up-roasters.example/shop")?.host(), "made-up-roasters.example")
        XCTAssertNil(shown("http://made-up-roasters.example"))
        XCTAssertNil(shown("javascript:alert(1)"))
        XCTAssertNil(shown("https://"))
        XCTAssertNil(shown("https:///path"))
        XCTAssertNil(shown(nil))
    }

    func testOnlyHttpsLinksAreKeptAndCreditsOnlyOnCoffeeDB() {
        XCTAssertNil(CatalogueRecord.websiteURL("http://made-up-roasters.example"))
        XCTAssertNil(CatalogueRecord.websiteURL("javascript:alert(1)"))
        XCTAssertNil(CatalogueRecord.websiteURL("https://user:secret@made-up-roasters.example"))
        XCTAssertNil(CatalogueRecord.websiteURL("made-up-roasters.example"))
        XCTAssertNil(CatalogueRecord.websiteURL("  "))
        XCTAssertNotNil(CatalogueRecord.websiteURL("https://made-up-roasters.example"))
        XCTAssertNil(CatalogueRecord.creditURL("https://made-up-roasters.example/roasters/x"))
        XCTAssertNil(CatalogueRecord.creditURL("http://coffeedb.pro/roasters/x"))
        XCTAssertNil(CatalogueRecord.creditURL("https://coffeedb.pro.example/roasters/x"))
        XCTAssertEqual(CatalogueRecord.creditURL(roasterURL), URL(string: roasterURL))
    }

    func testABadLinkLeavesTheTextWithoutALink() throws {
        var bad = roaster(website: "http://made-up-roasters.example")
        bad.coffeedbUrl = "https://elsewhere.example/roasters/x"
        let shown = try XCTUnwrap(CatalogueRecord(bean: try catalogueBean(roaster: bad), locale: english).roaster)
        XCTAssertEqual(shown.name, "Made-up Roasters")
        XCTAssertNil(shown.website)
        XCTAssertNil(shown.creditURL)
    }

    /// The app loads nothing from coffeedb.pro by itself: the display model has no picture and no address but the
    /// two links that open only on a tap (the credit and the website).
    func testTheRecordBuildsNoRemoteImageURL() throws {
        let record = CatalogueRecord(bean: try catalogueBean(roaster: roaster()), locale: english)
        var urls: [String] = []
        var labels: [String] = []
        func walk(_ value: Any, path: String) {
            for child in Mirror(reflecting: value).children {
                let label = child.label ?? ""
                labels.append(label)
                // An optional's one child is "some": it adds nothing to the path.
                let childPath = label == "some" ? path : "\(path).\(label)"
                if let url = child.value as? URL {
                    urls.append(childPath)
                    XCTAssertFalse(url.pathExtension.lowercased().contains("jp"), "\(url)")
                    XCTAssertFalse(url.pathExtension.lowercased().contains("png"), "\(url)")
                } else {
                    walk(child.value, path: childPath)
                }
            }
        }
        walk(record, path: "record")
        XCTAssertFalse(labels.contains { label in label.lowercased().contains("image") || label.lowercased().contains("logo") }, "\(labels)")
        XCTAssertEqual(
            Set(urls),
            ["record.coffee.creditURL", "record.roaster.website", "record.roaster.creditURL"]
        )
    }

    func testVoiceOverReadsRoasterNameAndCityInBothLanguages() throws {
        let shown = try XCTUnwrap(CatalogueRecord(bean: try catalogueBean(roaster: roaster()), locale: english).roaster)
        XCTAssertEqual(CatalogueRecord.roasterAccessibilityLabel(shown, bundle: try bundle("en")), "Roaster, Made-up Roasters, Madeupburg")
        XCTAssertEqual(CatalogueRecord.roasterAccessibilityLabel(shown, bundle: try bundle("de")), "Rösterei, Made-up Roasters, Madeupburg")
        let noCity = try XCTUnwrap(CatalogueRecord(bean: try catalogueBean(roaster: roaster(city: nil)), locale: english).roaster)
        XCTAssertEqual(CatalogueRecord.roasterAccessibilityLabel(noCity, bundle: try bundle("en")), "Roaster, Made-up Roasters")
    }

    func testTheSourceTakesTheAnsweredRoasterFirst() throws {
        let answered = BeanCatalogueSource(answered: try catalogueBean(roaster: roaster(name: "Answered")))
        XCTAssertNil(answered.readBeanID)
        XCTAssertTrue(answered.isFromCatalogueCoffee)
        XCTAssertEqual(answered.record(sessionRoaster: roaster(name: "Session"), locale: english).roaster?.name, "Answered")
        let stored = StoredBean(try catalogueBean())
        let source = BeanCatalogueSource(stored: stored)
        XCTAssertEqual(source.readBeanID, id(904))
        XCTAssertEqual(source.record(sessionRoaster: roaster(name: "Session"), locale: english).roaster?.name, "Session")
        XCTAssertNil(BeanCatalogueSource(stored: StoredBean(try StoreFixtures.bean())).readBeanID)
    }

    // MARK: - The order of precedence of the names (ADR 0061 addendum, ADR 0058)

    func testTheCatalogueNameWinsOverOpenFoodFactsAndTheOwnNameWinsOverIt() throws {
        var bean = try catalogueBean()
        bean.openFoodFacts = API.OpenFoodFactsProduct(name: "Off Name", brand: "Off Brand")
        bean.openFoodFactsMatch = true
        let stored = StoredBean(bean)
        stored.openFoodFactsConfirmed = true
        let summary = ShelfBeanSummary(stored)
        XCTAssertEqual(summary.name, "Made-up Lot")
        XCTAssertNil(summary.brand, "no Open Food Facts brand on a bean from a catalogue coffee")
        XCTAssertEqual(summary.title, "Made-up Lot")
        XCTAssertEqual(ShelfBeanSummary(apiBean: bean).title, "Made-up Lot")
        XCTAssertEqual(ExploreBeanTitle.summary(of: bean).title, "Made-up Lot")

        let named = summary.named("My Morning", maker: "My Roaster").withCatalogueRoaster("Made-up Roasters")
        XCTAssertEqual(named.title, "My Morning")
        XCTAssertEqual(named.maker, "My Roaster")
        XCTAssertEqual(named.catalogueMaker, "Made-up Roasters")
        let catalogueOnly = summary.withCatalogueRoaster("Made-up Roasters")
        XCTAssertEqual(catalogueOnly.makerLine, "Made-up Roasters")
    }

    func testABeanFromACatalogueCoffeeNeverAsksForAnOwnName() throws {
        // Only the id on the device (no name was given): still no own name is asked.
        let create = API.BeanCreate(vocabularyVersion: Vocabulary.version, attributes: API.BeanAttributes(), catalogueCoffeeId: id(905))
        let onlyID = StoredBean(create)
        XCTAssertTrue(ShelfBeanSummary(onlyID).isCatalogueCoffee)
        XCTAssertFalse(ShelfBeanSummary(onlyID).needsOwnName)

        let described = StoredBean(API.BeanCreate(vocabularyVersion: Vocabulary.version, attributes: API.BeanAttributes()))
        XCTAssertTrue(ShelfBeanSummary(described).needsOwnName, "a described bean still asks")
    }

    func testTheAddFlowOfABeanFromACatalogueCoffeeAsksNoName() throws {
        let store = try AccountStore.inMemory()
        var stored = StoredBean(try catalogueBean())
        try store.addBean(&stored, syncState: .synced)
        let adding = ShelfEntryEditorModel(mode: .addStored(stored.localID), store: store)
        XCTAssertFalse(adding.needsName)
        XCTAssertEqual(adding.titleSummary.title, "Made-up Lot")
        XCTAssertEqual(adding.catalogue.readBeanID, id(904))

        let answered = ShelfEntryEditorModel(mode: .add(try catalogueBean(roaster: roaster())), store: store)
        XCTAssertFalse(answered.needsName)
        XCTAssertEqual(answered.catalogue.answeredRoaster?.name, "Made-up Roasters")
        XCTAssertEqual(answered.bean.title, "Made-up Lot")
    }

    // MARK: - The read of the roaster when a bean is shown

    /// A fake `GET /beans/{bean_id}` that counts its calls.
    @MainActor
    private final class FakeRead {
        var calls: [String] = []
        var answer: Result<API.Bean, APIError>

        init(_ answer: Result<API.Bean, APIError>) {
            self.answer = answer
        }

        var read: CatalogueRoasterReader.Read {
            { [self] beanID in
                calls.append(beanID.rawValue)
                return try answer.get()
            }
        }
    }

    func testTheRoasterIsReadOnceWhenShownAndThenTakenFromTheSession() async throws {
        let store = try AccountStore.inMemory()
        let bean = try catalogueBean(roaster: roaster())
        try store.addBean(syncState: .synced) { StoredBean(try catalogueBean()) }
        let fake = FakeRead(.success(bean))
        let reader = CatalogueRoasterReader()

        await reader.show(beanServerID: bean.beanId, isFromCatalogueCoffee: true, store: store, read: fake.read)
        XCTAssertEqual(reader.roaster?.name, "Made-up Roasters")
        XCTAssertEqual(fake.calls, [bean.beanId])
        XCTAssertEqual(store.catalogueSession.roaster(ofBean: bean.beanId)?.name, "Made-up Roasters")

        // Shown again, and by another screen: no second read.
        await reader.show(beanServerID: bean.beanId, isFromCatalogueCoffee: true, store: store, read: fake.read)
        let other = CatalogueRoasterReader()
        await other.show(beanServerID: bean.beanId, isFromCatalogueCoffee: true, store: store, read: fake.read)
        XCTAssertEqual(fake.calls.count, 1)
        XCTAssertEqual(other.roaster?.name, "Made-up Roasters")
    }

    func testAnAnswerOfThePullIsUsedWithoutARead() async throws {
        let store = try AccountStore.inMemory()
        let bean = try catalogueBean(roaster: roaster())
        store.catalogueSession.take(bean)
        let fake = FakeRead(.failure(.serviceUnavailable))
        let reader = CatalogueRoasterReader()
        await reader.show(beanServerID: bean.beanId, isFromCatalogueCoffee: true, store: store, read: fake.read)
        XCTAssertTrue(fake.calls.isEmpty)
        XCTAssertEqual(reader.roaster?.name, "Made-up Roasters")
    }

    func testAFailedReadShowsNoRoasterAndIsNotRepeatedAtOnce() async throws {
        let store = try AccountStore.inMemory()
        let fake = FakeRead(.failure(.serviceUnavailable))
        let reader = CatalogueRoasterReader()
        let beanID = id(904)
        for _ in 0..<5 {
            await reader.show(beanServerID: beanID, isFromCatalogueCoffee: true, store: store, read: fake.read)
        }
        XCTAssertNil(reader.roaster)
        XCTAssertEqual(fake.calls.count, 1, "no read loop")
    }

    func testTheSwitchOffAnswerShowsNoRoasterAndNoFurtherRead() async throws {
        let store = try AccountStore.inMemory()
        let fake = FakeRead(.success(try catalogueBean(roaster: nil)))
        let reader = CatalogueRoasterReader()
        await reader.show(beanServerID: id(904), isFromCatalogueCoffee: true, store: store, read: fake.read)
        await reader.show(beanServerID: id(904), isFromCatalogueCoffee: true, store: store, read: fake.read)
        XCTAssertNil(reader.roaster)
        XCTAssertEqual(fake.calls.count, 1)
    }

    func testABeanThatIsNotFromACatalogueCoffeeIsNeverRead() async throws {
        let store = try AccountStore.inMemory()
        let fake = FakeRead(.success(try StoreFixtures.bean()))
        let reader = CatalogueRoasterReader()
        await reader.show(beanServerID: StoreFixtures.beanID, isFromCatalogueCoffee: false, store: store, read: fake.read)
        await reader.show(beanServerID: nil, isFromCatalogueCoffee: true, store: store, read: fake.read)
        XCTAssertTrue(fake.calls.isEmpty)
        XCTAssertNil(reader.roaster)
    }

    func testTheSessionLetsAFailedDisplayReadGoAgainOnlyAfterTheInterval() {
        var now = Date(timeIntervalSince1970: 1_000_000)
        let session = CatalogueSession(now: { now })
        XCTAssertTrue(session.beginDisplayRead(ofBean: id(904)))
        XCTAssertFalse(session.beginDisplayRead(ofBean: id(904)))
        XCTAssertTrue(session.beginDisplayRead(ofBean: id(905)), "another bean has its own read")
        now += CatalogueSession.displayReadInterval
        XCTAssertTrue(session.beginDisplayRead(ofBean: id(904)))
        session.removeAll()
        XCTAssertTrue(session.beginDisplayRead(ofBean: id(904)))
    }

    func testAShownBeanRefreshesTheKeptNameOfASyncedCopyOnly() throws {
        let store = try AccountStore.inMemory()
        var stored = StoredBean(try catalogueBean())
        try store.addBean(&stored, syncState: .synced)
        var renamed = try catalogueBean(roaster: roaster())
        renamed.catalogueCoffee?.name = "Made-up Lot, renamed"
        XCTAssertTrue(try store.takeShownBean(renamed))
        XCTAssertEqual(stored.catalogueCoffeeName, "Made-up Lot, renamed")
        XCTAssertFalse(try store.takeShownBean(renamed), "the same answer writes nothing")

        // A copy that waits for its create keeps its values.
        var waiting = StoredBean(try catalogueBean(beanID: 906))
        try store.addBean(&waiting)
        var other = try catalogueBean(beanID: 906)
        other.catalogueCoffee?.name = "Not taken"
        XCTAssertFalse(try store.takeShownBean(other))
        XCTAssertEqual(waiting.catalogueCoffeeName, "Made-up Lot")
        XCTAssertNotNil(store.catalogueSession.roaster(ofBean: renamed.beanId))
    }
}
