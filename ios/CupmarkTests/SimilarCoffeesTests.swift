import XCTest
@testable import Cupmark

/// "Beans like yours": the pure scoring, and the model that reads the roasters' coffees. Fixed bags and a fixed catalogue
/// give a fixed list; a person without paid access makes no request; no community field is read.
@MainActor
final class SimilarCoffeesTests: XCTestCase {
    nonisolated private static let roasterA = "01JD00000000000000000000R1"
    nonisolated private static let roasterB = "01JD00000000000000000000R2"

    private func bag(
        _ rating: Double, roaster: String? = nil, coffee: String? = nil, origin: Vocabulary.Origin? = nil,
        process: Vocabulary.Process? = nil, roast: Vocabulary.RoastLevel? = nil, notes: [Vocabulary.FlavourNote] = []
    ) -> SimilarBag {
        SimilarBag(meanScore: rating, roasterID: roaster, catalogueCoffeeID: coffee, origin: origin, process: process, roastLevel: roast, flavourNotes: notes)
    }

    nonisolated private static func candidate(
        _ id: Int, roaster: String? = nil, origin: Vocabulary.Origin? = nil, process: Vocabulary.Process? = nil,
        roast: Vocabulary.RoastLevel? = nil, categories: [Vocabulary.FlavourCategory]? = nil, creditURL: URL? = nil
    ) -> SimilarCandidate {
        SimilarCandidate(
            catalogueCoffeeID: String(format: "C%02d", id), name: "Coffee \(id)", roasterID: roaster ?? Self.roasterA,
            origin: origin, process: process, roastLevel: roast, flavourCategories: categories, creditURL: creditURL
        )
    }

    private let entitled = Entitlement(state: .subscribed)

    // MARK: - The pure model

    func testFixedBagsAndAFixedCatalogueGiveAFixedList() {
        let bags = [
            bag(5, origin: .ethiopia, process: .washed, roast: .light, notes: [.jasmine, .lemon]),
            bag(4.5, origin: .colombia, process: .natural)
        ]
        let candidates = [
            Self.candidate(1, origin: .ethiopia, process: .washed, roast: .light, categories: [.floral]),
            Self.candidate(2, origin: .ethiopia),
            Self.candidate(3, process: .natural, roast: .medium),
            Self.candidate(4, origin: .kenya, process: .honey),
            Self.candidate(5, roast: .light)
        ]
        let first = SimilarCoffees.suggestions(bags: bags, candidates: candidates)
        XCTAssertEqual(first.map(\.id), ["C01", "C02"], "a process and nothing else is under the minimum")
        XCTAssertEqual(first.first?.shared, [.process(.washed), .origin(.ethiopia), .roastLevel(.light), .flavour(.floral)])
        XCTAssertEqual(first[1].shared, [.origin(.ethiopia)])
        XCTAssertEqual(SimilarCoffees.suggestions(bags: bags, candidates: candidates.reversed()), first, "the order of the answer does not matter")
    }

    func testNoBestRatedBagGivesNone() {
        let candidates = [Self.candidate(1, origin: .ethiopia, process: .washed)]
        XCTAssertTrue(SimilarCoffees.suggestions(bags: [], candidates: candidates).isEmpty)
        XCTAssertTrue(SimilarCoffees.suggestions(bags: [bag(3.5, origin: .ethiopia, process: .washed)], candidates: candidates).isEmpty)
        XCTAssertFalse(SimilarCoffees.suggestions(bags: [bag(4, origin: .ethiopia, process: .washed)], candidates: candidates).isEmpty)
    }

    func testAtMostFiveAndTheOwnCoffeesAreLeftOut() {
        let bags = [bag(5, coffee: "C01", origin: .ethiopia)]
        let candidates = (1...9).map { Self.candidate($0, origin: .ethiopia) }
        let result = SimilarCoffees.suggestions(bags: bags, candidates: candidates)
        XCTAssertEqual(result.count, 5)
        XCTAssertFalse(result.contains { $0.id == "C01" })
        XCTAssertEqual(result.map(\.id), ["C02", "C03", "C04", "C05", "C06"], "equal scores go by id")
    }

    func testAnAbsentCategoryListMeansNotKnownAndOtherAndUnknownNeverMatch() {
        let bags = [bag(5, origin: .other, process: .other, roast: .light, notes: [.jasmine])]
        let candidates = [
            Self.candidate(1, origin: .other, process: .other, roast: .light, categories: nil),
            Self.candidate(2, roast: .light, categories: [.floral, .citrus])
        ]
        XCTAssertTrue(SimilarCoffees.suggestions(bags: bags, candidates: candidates).isEmpty, "a roast level and one category are under the minimum")
        let withMore = [bag(5, process: .washed, roast: .light, notes: [.jasmine])]
        XCTAssertEqual(SimilarCoffees.suggestions(bags: withMore, candidates: [Self.candidate(3, process: .washed, roast: .light, categories: nil)]).map(\.id), ["C03"])
    }

    func testTheRoastersAreThoseOfTheBestRatedBagsAtMostThree() {
        let bags = [
            bag(4, roaster: "a"), bag(5, roaster: "b"), bag(3, roaster: "z"), bag(4.5, roaster: "b"), bag(4.5, roaster: nil),
            bag(4.5, roaster: "c"), bag(4, roaster: "d")
        ]
        XCTAssertEqual(SimilarCoffees.roasterIDs(of: bags), ["b", "c", "a"])
        XCTAssertTrue(SimilarCoffees.roasterIDs(of: [bag(5)]).isEmpty, "a bag without a roaster adds none")
    }

    func testNoCommunityScoreAggregateOrRankingIsInAnyInputType() {
        let bags = Mirror(reflecting: bag(5, roaster: "a", coffee: "c", origin: .ethiopia, process: .washed, roast: .light, notes: [.rose]))
        let candidates = Mirror(reflecting: Self.candidate(1))
        let banned = ["community", "aggregate", "rank", "rater", "average", "overall", "score", "buy"]
        for label in (Array(bags.children) + Array(candidates.children)).compactMap(\.label) {
            XCTAssertFalse(banned.contains { label.lowercased().contains($0) }, label)
        }
    }

    func testTheReasonReadsInWords() throws {
        let vocabulary = try VocabularyStore.load(from: Bundle(for: AppBundleToken.self))
        let text = SimilarReason.text([.process(.washed), .origin(.ethiopia), .flavour(.floral)], vocabulary: vocabulary, language: .en)
        let parts = text.components(separatedBy: ", ")
        XCTAssertEqual(parts.count, 3, text)
        XCTAssertEqual(parts[0], try vocabulary.label(for: Vocabulary.Process.washed, language: .en))
        XCTAssertEqual(parts[1], try vocabulary.label(for: Vocabulary.Origin.ethiopia, language: .en))
    }

    // MARK: - The model that reads

    nonisolated private static func page(_ coffees: [SimilarCandidate]) -> API.CatalogueCoffeePage {
        API.CatalogueCoffeePage(items: coffees.map { coffee in
            API.CatalogueCoffee(
                catalogueCoffeeId: coffee.catalogueCoffeeID, name: coffee.name, available: true, vocabularyVersion: Vocabulary.version,
                prefillAttributes: API.BeanAttributes(process: coffee.process, roastLevel: coffee.roastLevel, origin: coffee.origin),
                flavourCategories: coffee.flavourCategories,
                coffeedbUrl: "https://coffeedb.pro/coffees/x"
            )
        })
    }

    private actor Recorder {
        private(set) var roasters: [String] = []

        func note(_ id: String) {
            roasters.append(id)
        }
    }

    private func read(_ recorder: Recorder, answer: @escaping @Sendable (String) throws -> CatalogueResult<API.CatalogueCoffeePage>) -> SimilarCoffeesModel.Read {
        { @Sendable id in
            await recorder.note(id.rawValue)
            return try answer(id.rawValue)
        }
    }

    func testAFreeOrExpiredPersonMakesNoRequestAndSeesTheLockedLine() async {
        let model = SimilarCoffeesModel()
        let recorder = Recorder()
        let reader = read(recorder) { _ in .value(API.CatalogueCoffeePage(items: [])) }
        for entitlement: Entitlement? in [.free, Entitlement(state: .expired), nil] {
            await model.load(entitlement: entitlement, bags: [bag(5, roaster: Self.roasterA)], read: reader, session: CatalogueSession())
            XCTAssertEqual(model.state, .locked)
            XCTAssertEqual(model.requestCount, 0)
        }
        let calls = await recorder.roasters
        XCTAssertTrue(calls.isEmpty)
        await model.load(entitlement: .free, bags: [], read: reader, session: CatalogueSession())
        XCTAssertEqual(model.state, .hidden, "no rated bag, no section")
    }

    func testAnEntitledPersonAsksOncePerRoasterAtMostThreeAndKeepsTheDay() async {
        let bags = ["01JD00000000000000000000R1", "01JD00000000000000000000R2", "01JD00000000000000000000R3", "01JD00000000000000000000R4"].enumerated().map { index, id in
            bag(5 - Double(index) * 0.1, roaster: id, origin: .ethiopia)
        }
        let recorder = Recorder()
        let reader = read(recorder) { id in
            .value(Self.page([Self.candidate(Int(id.suffix(1)) ?? 0, roaster: id, origin: .ethiopia)]))
        }
        let session = CatalogueSession()
        let model = SimilarCoffeesModel()
        await model.load(entitlement: entitled, bags: bags, roasterNames: ["x": "Maker"], read: reader, session: session)
        XCTAssertEqual(model.requestCount, 3)
        let calls = await recorder.roasters
        XCTAssertEqual(calls, Array(bags.prefix(3).compactMap(\.roasterID)))
        guard case .suggestions(let list) = model.state else {
            return XCTFail("no suggestions")
        }
        XCTAssertEqual(list.count, 3)
        await model.load(entitlement: entitled, bags: bags, read: reader, session: session)
        XCTAssertEqual(model.requestCount, 0, "the day's answer is kept")
    }

    func testAnyAnswerButOkDropsThatRoastersCoffees() async {
        let bags = [bag(5, roaster: Self.roasterA, origin: .ethiopia), bag(4.5, roaster: Self.roasterB, origin: .ethiopia)]
        let cases: [(String, @Sendable (String) throws -> CatalogueResult<API.CatalogueCoffeePage>)] = [
            ("403", { _ in .subscriptionNeeded }),
            ("429", { _ in throw APIError.tooManyRequests }),
            ("503", { _ in throw APIError.serviceUnavailable }),
            ("undecodable", { _ in throw APIError.undecodable })
        ]
        for (name, answer) in cases {
            let model = SimilarCoffeesModel()
            await model.load(entitlement: entitled, bags: bags, read: read(Recorder(), answer: answer), session: CatalogueSession())
            XCTAssertEqual(model.state, .hidden, name)
        }
        // One roaster fails, the other still counts; a 429 stops the rest.
        let recorder = Recorder()
        let mixed = read(recorder) { id in
            if id == Self.roasterA {
                throw APIError.serviceUnavailable
            }
            return .value(Self.page([Self.candidate(7, roaster: id, origin: .ethiopia)]))
        }
        let model = SimilarCoffeesModel()
        await model.load(entitlement: entitled, bags: bags, read: mixed, session: CatalogueSession())
        guard case .suggestions(let list) = model.state else {
            return XCTFail("the second roaster still counts")
        }
        XCTAssertEqual(list.map(\.id), ["C07"])
        let limited = Recorder()
        let capped = read(limited) { _ in throw APIError.tooManyRequests }
        await SimilarCoffeesModel().load(entitlement: entitled, bags: bags, read: capped, session: CatalogueSession())
        let seen = await limited.roasters
        XCTAssertEqual(seen.count, 1, "a 429 stops the remaining roasters")
    }

    func testNoPictureIsKeptOfACandidate() {
        let labels = Mirror(reflecting: Self.candidate(1)).children.compactMap(\.label)
        XCTAssertFalse(labels.contains { $0.lowercased().contains("image") || $0.lowercased().contains("picture") })
    }

    func testOnlyAnHttpsCoffeeDBLinkIsKeptForTheCredit() {
        func credit(_ url: String) -> URL? {
            let coffee = API.CatalogueCoffee(
                catalogueCoffeeId: "C01", name: "Coffee", available: true, vocabularyVersion: Vocabulary.version,
                prefillAttributes: API.BeanAttributes(), coffeedbUrl: url
            )
            return SimilarCoffeesModel.candidates(of: API.CatalogueCoffeePage(items: [coffee]), roaster: Self.roasterA).first?.creditURL
        }
        XCTAssertEqual(credit("https://coffeedb.pro/coffees/x")?.host, "coffeedb.pro")
        XCTAssertNil(credit("http://coffeedb.pro/coffees/x"), "not https")
        XCTAssertNil(credit("https://example.com/coffees/x"), "not on coffeedb.pro")
        XCTAssertNil(credit("javascript:alert(1)"))
    }
}
