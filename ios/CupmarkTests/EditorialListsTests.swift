import XCTest
@testable import Cupmark

/// The "Picks" of Explore: which list is locked, paging, and the states of one list.
@MainActor
final class EditorialListsTests: XCTestCase {
    private struct Reader: EditorialListReading {
        var pages: [API.EditorialListPage] = []
        var coffees: [String] = []
        var indexError: APIError?
        var listError: APIError?

        func listEditorialLists(cursor: API.Cursor?, limit: Int?) async throws -> API.EditorialListPage {
            if let indexError {
                throw indexError
            }
            return pages[cursor.flatMap { Int($0) } ?? 0]
        }

        func getEditorialList(_ listID: ResourceID) async throws -> API.EditorialListCoffees {
            if let listError {
                throw listError
            }
            return API.EditorialListCoffees(listId: listID.rawValue, beanIds: coffees)
        }
    }

    private let listID = "01JD00000000000000000000E1"

    private func list(_ id: String, free: Bool) -> API.EditorialList {
        API.EditorialList(listId: id, title: "Made-up list", blurb: "Made up.", coffeeTotal: 1, free: free, editorial: true)
    }

    private func reader() -> Reader {
        Reader(pages: [
            API.EditorialListPage(items: [list(listID, free: true)], nextCursor: "1"),
            API.EditorialListPage(items: [list("01JD00000000000000000000E2", free: false)]),
        ])
    }

    func testWithoutPaidAccessOnlyTheFreeListIsOpen() async {
        for entitlement in [Entitlement.free, Entitlement(state: .expired), nil] {
            let model = EditorialListsModel()
            await model.load(entitlement: entitlement, reader: reader())
            XCTAssertEqual(model.lists.map { model.isLocked($0) }, [false, true], "both pages, in the server's order")
        }
    }

    func testTheTrialAndASubscriptionOpenEveryList() async {
        for state in [API.EntitlementState.trial, .subscribed] {
            let model = EditorialListsModel()
            await model.load(entitlement: Entitlement(state: state), reader: reader())
            XCTAssertEqual(model.lists.map { model.isLocked($0) }, [false, false])
        }
    }

    func testAFailedReadKeepsWhatWasShown() async {
        let model = EditorialListsModel()
        await model.load(entitlement: .free, reader: Reader(indexError: .transport(.notConnectedToInternet)))
        XCTAssertEqual(model.lists, [])
        await model.load(entitlement: .free, reader: reader())
        await model.load(entitlement: .free, reader: Reader(indexError: .transport(.notConnectedToInternet)))
        XCTAssertEqual(model.lists.count, 2)
    }

    func testOneListShowsTheServersIdsInOrder() async {
        let model = EditorialListModel(listID: listID)
        await model.load(reader: Reader(coffees: ["b", "a"]))
        XCTAssertEqual(model.state, .loaded(["b", "a"]))
    }

    func testAPassingErrorOnAReReadKeepsTheCoffees() async {
        let model = EditorialListModel(listID: listID)
        await model.load(reader: Reader(coffees: ["a"]))
        for error in [APIError.transport(.notConnectedToInternet), .server(status: 500), .tooManyRequests] {
            await model.load(reader: Reader(listError: error))
            XCTAssertEqual(model.state, .loaded(["a"]))
        }
    }

    func testARefusalOrARemovedListDropsTheCoffeesAlreadyShown() async {
        let cases: [(APIError, EditorialListModel.State)] = [(.entitlementRequired, .locked), (.notFound, .gone)]
        for (error, state) in cases {
            let model = EditorialListModel(listID: listID)
            await model.load(reader: Reader(coffees: ["a"]))
            await model.load(reader: Reader(listError: error))
            XCTAssertEqual(model.state, state)
        }
    }

    func testOneListFollowsTheServersRefusal() async {
        let cases: [(APIError, EditorialListModel.State)] = [
            (.entitlementRequired, .locked),
            (.notFound, .gone),
            (.transport(.notConnectedToInternet), .failed),
        ]
        for (error, state) in cases {
            let model = EditorialListModel(listID: listID)
            await model.load(reader: Reader(listError: error))
            XCTAssertEqual(model.state, state)
        }
    }
}
