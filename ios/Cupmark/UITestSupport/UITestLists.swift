#if DEBUG
import Foundation

/// The editorial lists of a UI-test launch (`-CupmarkUITestLists ok`): a free newest list and an older one, both made
/// up. The free list holds the two fixture beans, whose reads the rankings stub answers.
enum UITestLists {
    static let argument = "-CupmarkUITestLists"
    static let freeListID = "01JD00000000000000000000E1"
    static let olderListID = "01JD00000000000000000000E2"

    static func answer(method: String, path: String) -> (status: Int, body: Data)? {
        let arguments = ProcessInfo.processInfo.arguments
        guard arguments.contains(argument), method == "GET" else {
            return nil
        }
        if path == "/lists" {
            let page = API.EditorialListPage(items: [
                API.EditorialList(listId: freeListID, title: "Test pick, newest", blurb: "Two made-up coffees.", coffeeTotal: 2, free: true, editorial: true),
                API.EditorialList(listId: olderListID, title: "Test pick, older", blurb: "An earlier made-up pick.", coffeeTotal: 1, free: false, editorial: true),
            ])
            return (200, (try? JSONEncoder().encode(page)) ?? Data())
        }
        if path == "/lists/\(freeListID)" {
            let coffees = API.EditorialListCoffees(listId: freeListID, beanIds: [UITestFixtures.catalogueBeanID, UITestFixtures.describedBeanID])
            return (200, (try? JSONEncoder().encode(coffees)) ?? Data())
        }
        return nil
    }
}
#endif
