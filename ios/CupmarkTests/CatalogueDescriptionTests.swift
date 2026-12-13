#if DEBUG
import XCTest
@testable import Cupmark

/// The roaster's description on the coffee page (M7-T119, ADR 0076), with made-up texts: read once, the session's held
/// answer first, no section without a text or a roaster, silent on failure, and kept in memory only.
@MainActor
final class CatalogueDescriptionTests: XCTestCase {
    private let coffeeID = FakeSyncBackend.id(901)
    private let text = "A made-up text of a made-up roaster: [a link](https://example.invalid) **not bold**."

    private func detail(_ description: String?) -> API.CatalogueCoffeeDetail {
        API.CatalogueCoffeeDetail(
            catalogueCoffeeId: coffeeID, name: "Made-up Lot", available: true, vocabularyVersion: Vocabulary.version,
            prefillAttributes: API.BeanAttributes(), coffeedbUrl: "https://coffeedb.pro/coffees/made-up", roasterDescription: description
        )
    }

    private final class Count {
        var reads = 0
    }

    private func source(_ session: CatalogueSession, _ count: Count, _ answer: Result<API.CatalogueCoffeeDetail, Error>) -> CatalogueDescriptionSource {
        CatalogueDescriptionSource(session: session) { _ in
            count.reads += 1
            return try answer.get()
        }
    }

    func testTheTextIsReadOnceAndThenTakenFromTheSession() async {
        let session = CatalogueSession()
        let count = Count()
        let source = source(session, count, .success(detail(text)))
        let first = await source.text(of: coffeeID)
        let second = await source.text(of: coffeeID)
        XCTAssertEqual(first, text, "as it is, not translated or rendered")
        XCTAssertEqual(second, text)
        XCTAssertEqual(count.reads, 1)
    }

    func testWithoutATextOrOnAFailureThereIsNothing() async {
        for description in [nil, "", "   "] {
            let none = await source(CatalogueSession(), Count(), .success(detail(description))).text(of: coffeeID)
            XCTAssertNil(none)
        }
        let failed = await source(CatalogueSession(), Count(), .failure(URLError(.notConnectedToInternet))).text(of: coffeeID)
        XCTAssertNil(failed)
    }

    /// M7-T141: there is no heading; the text shows only with the roaster's name above it and the record's credit link.
    func testTheTextShowsOnlyWithTheRoastersNameAndTheCredit() throws {
        let url = try XCTUnwrap(URL(string: "https://coffeedb.pro/coffees/made-up"))
        XCTAssertEqual(CatalogueDescriptionSource.shownText("A made-up lot", roaster: "Made-up Roastery", credit: url), "A made-up lot")
        XCTAssertNil(CatalogueDescriptionSource.shownText("A made-up lot", roaster: nil, credit: url))
        XCTAssertNil(CatalogueDescriptionSource.shownText("A made-up lot", roaster: "  ", credit: url))
        XCTAssertNil(CatalogueDescriptionSource.shownText("A made-up lot", roaster: "Made-up Roastery", credit: nil), "never without the credit")
        XCTAssertNil(CatalogueDescriptionSource.shownText(nil, roaster: "Made-up Roastery", credit: url))
        XCTAssertNil(CatalogueDescriptionSource.shownText("", roaster: "Made-up Roastery", credit: url))
    }

    /// M7-T135: the credit follows the text in brackets on the same paragraph, as the only link; the roaster's own text is
    /// taken as it is (no Markdown, no link of its own), in German too.
    func testTheCreditFollowsTheTextInBracketsAsTheOnlyLink() throws {
        let url = try XCTUnwrap(URL(string: "https://coffeedb.pro/coffees/made-up"))
        for language in ["en", "de"] {
            let bundle = try XCTUnwrap(Bundle(for: AppBundleToken.self).path(forResource: language, ofType: "lproj").flatMap(Bundle.init(path:)))
            let credit = L10n.catalogueCreditText(bundle: bundle)
            XCTAssertFalse(credit.isEmpty)
            let paragraph = CatalogueDescriptionSource.paragraph(text: text, credit: credit, url: url)
            XCTAssertEqual(String(paragraph.characters), text + " (" + credit + ")")
            let links = paragraph.runs.compactMap(\.link)
            XCTAssertEqual(links, [url], "one link: the credit")
            let linked = paragraph.runs.filter { $0.link != nil }.map { String(paragraph[$0.range].characters) }
            XCTAssertEqual(linked, [credit])
        }
    }

    /// The credit text of the paragraph is the same words as the credit row's key, in both languages.
    func testTheInlineCreditTextEqualsTheCreditRowsText() throws {
        for language in ["en", "de"] {
            let bundle = try XCTUnwrap(Bundle(for: AppBundleToken.self).path(forResource: language, ofType: "lproj").flatMap(Bundle.init(path:)))
            XCTAssertEqual(L10n.catalogueCreditText(bundle: bundle), String(localized: "catalogue.credit", bundle: bundle))
        }
    }

    func testTheApiSessionWritesNoDiskCache() {
        let configuration = APIClient.makeSession().configuration
        XCTAssertNil(configuration.urlCache)
        XCTAssertNil(configuration.httpCookieStorage)
    }

    /// The field is named only where it is read for the coffee page: not in the store, the outbox, the sync or the export.
    func testTheDescriptionIsUsedByTheCoffeePagesSourceOnly() throws {
        let app = URL(fileURLWithPath: #filePath).deletingLastPathComponent().deletingLastPathComponent().appendingPathComponent("Cupmark")
        let files = try XCTUnwrap(FileManager.default.enumerator(at: app, includingPropertiesForKeys: nil))
        var users: Set<String> = []
        for case let file as URL in files where file.pathExtension == "swift" {
            if try String(contentsOf: file, encoding: .utf8).contains("roasterDescription") {
                users.insert(file.lastPathComponent)
            }
        }
        XCTAssertEqual(users, ["API.swift", "CatalogueDescription.swift", "UITestFixtures.swift"])
    }
}
#endif
