#if DEBUG
import Foundation

/// The deals of a UI-test launch: `-CupmarkUITestDeals ok` says there are deals and answers two made-up ones,
/// `empty` says there are deals and answers none. Without the argument both routes are unavailable, so no other
/// launch has the row. The launch also shows the address "Open shop" asks for (`UITestOpenedURL`).
enum UITestDeals {
    static let argument = "-CupmarkUITestDeals"

    static func isOn(arguments: [String] = ProcessInfo.processInfo.arguments) -> Bool {
        arguments.contains(argument)
    }

    static func answer(method: String, path: String, arguments: [String] = ProcessInfo.processInfo.arguments) -> (status: Int, body: Data)? {
        guard method == "GET", let index = arguments.firstIndex(of: argument), index + 1 < arguments.endIndex else {
            return nil
        }
        let encoder = JSONEncoder()
        if path == "/offers/status" {
            return (try? encoder.encode(API.OffersStatus(available: false, dealsAvailable: true))).map { (200, $0) }
        }
        if path == "/deals" {
            let deals = arguments[index + 1] == "empty" ? [] : [
                API.Deal(
                    placementId: "awin_1000001", offerKind: .couponCode, code: "TESTCODE10",
                    validUntil: API.CalendarDate.utcDay(of: Date().addingTimeInterval(30 * 86_400)),
                    shopName: "Test Bean Shop", title: "Ten percent on made-up beans",
                    shortText: "A made-up offer for the tests. See www.example.test for nothing."
                ),
                API.Deal(
                    placementId: "awin_1000002", offerKind: .partnerLink,
                    shopName: "Second Test Shop", title: "Free made-up delivery", shortText: "Another made-up offer."
                ),
            ]
            return (try? encoder.encode(API.Deals(deals: deals))).map { (200, $0) }
        }
        return nil
    }
}
#endif
