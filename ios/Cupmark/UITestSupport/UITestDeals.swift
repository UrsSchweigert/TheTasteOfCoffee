#if DEBUG
import Foundation
import UIKit

/// The deals of a UI-test launch: `-CupmarkUITestDeals ok` says there are deals and answers two made-up ones,
/// `empty` says there are deals and answers none; `bags` gives the two deals bags (ADR 0122) with made-up pictures and percentages in the titles, one
/// of which does not load; `roaster` is `bags`
/// with a third deal, a "Roaster of the month"; `barcode` is `bags` with a barcode nobody knows on the red bag (ADR
/// 0124): both lookups answer 404 and `POST /beans` answers a new bean without a name for it; `bagoffer` also says that
/// the shop sells the fixture bag's barcode, with the first deal (ADR 0127). Without the argument both
/// routes are unavailable, so no other launch has the row. The launch also shows the address "Open shop" asks for
/// (`UITestOpenedURL`).
enum UITestDeals {
    static let argument = "-CupmarkUITestDeals"
    /// The red bag's barcode in the `barcode` mode: a valid EAN-13 no fixture knows.
    static let unknownBarcode = "4000000123453"
    static let createdBeanID = "01JD00000000000000000000DB"

    static func isOn(arguments: [String] = ProcessInfo.processInfo.arguments) -> Bool {
        arguments.contains(argument)
    }

    static func answer(method: String, path: String, arguments: [String] = ProcessInfo.processInfo.arguments) -> (status: Int, body: Data)? {
        guard let index = arguments.firstIndex(of: argument), index + 1 < arguments.endIndex else {
            return nil
        }
        let encoder = JSONEncoder()
        let mode = arguments[index + 1]
        if mode == "barcode" {
            if method == "POST", path == "/beans" {
                let bean = API.Bean(
                    beanId: createdBeanID, vocabularyVersion: Vocabulary.version, verified: false, barcode: unknownBarcode,
                    openFoodFactsMatch: false, pickedAttributes: API.BeanAttributes(), operatorAttributes: API.BeanAttributes()
                )
                return (try? encoder.encode(bean)).map { (201, $0) }
            }
            if method == "GET", path == "/barcodes/\(unknownBarcode)" || path == "/barcodes/\(unknownBarcode)/open_food_facts" {
                return (404, Data())
            }
        }
        guard method == "GET" else {
            return nil
        }
        if path == "/offers/status" {
            return (try? encoder.encode(API.OffersStatus(available: false, dealsAvailable: true))).map { (200, $0) }
        }
        if path == "/offers/coffees", mode == "bagoffer" {
            let coffee = API.OfferCoffee(
                barcode: UITestFixtures.barcode, placementId: "awino_3000001", shop: .roastmarket, dealId: "awin_1000001"
            )
            return (try? encoder.encode(API.OfferCoffees(coffees: [coffee]))).map { (200, $0) }
        }
        if path.hasPrefix("/deals/pictures/") {
            let imageID = String(path.dropFirst("/deals/pictures/".count))
            guard let colour = pictureColours[imageID] else {
                return (404, Data())
            }
            return (200, picture(colour))
        }
        if path == "/deals" {
            let hasBags = mode == "bags" || mode == "roaster" || mode == "barcode"
            var deals = mode == "empty" ? [] : [
                API.Deal(
                    placementId: "awin_1000001", offerKind: .couponCode, code: "TESTCODE10",
                    validUntil: API.CalendarDate.utcDay(of: Date().addingTimeInterval(30 * 86_400)),
                    shopName: "Test Bean Shop", title: hasBags ? "10% on made-up beans" : "Ten percent on made-up beans",
                    shortText: "A made-up offer for the tests. See www.example.test for nothing.",
                    bags: hasBags ? firstBags(barcode: mode == "barcode" ? unknownBarcode : nil) : nil
                ),
                API.Deal(
                    placementId: "awin_1000002", offerKind: .partnerLink,
                    shopName: "Second Test Shop", title: hasBags ? "15% on made-up decaf" : "Free made-up delivery", shortText: "Another made-up offer.",
                    bags: hasBags ? secondBags : nil
                ),
            ]
            if mode == "roaster" {
                deals.append(
                    API.Deal(
                        placementId: "awin_1000003", offerKind: .partnerLink, shopName: "Test Bean Shop",
                        title: "Roaster of the month: 5% on made-up roasts", shortText: "A made-up pick.", bags: monthBags
                    )
                )
            }
            return (try? encoder.encode(API.Deals(deals: deals))).map { (200, $0) }
        }
        return nil
    }

    static let redPicture = "01JD00000000000000000000D1"
    static let greenPicture = "01JD00000000000000000000D2"
    static let bluePicture = "01JD00000000000000000000D3"
    /// No picture answers for this id.
    static let missingPicture = "01JD00000000000000000000D4"

    private static let pictureColours: [String: UIColor] = [
        redPicture: UIColor(red: 0.62, green: 0.12, blue: 0.1, alpha: 1),
        greenPicture: UIColor(red: 0.1, green: 0.34, blue: 0.22, alpha: 1),
        bluePicture: UIColor(red: 0.08, green: 0.2, blue: 0.45, alpha: 1),
    ]

    private static func firstBags(barcode: String?) -> [API.DealBag] {
        [
            API.DealBag(placementId: "awinp_2000001", productName: "Made-up Espresso Red", brand: "Test Roaster", imageId: redPicture, barcode: barcode),
            API.DealBag(placementId: "awinp_2000002", productName: "Made-up Filter Green with a very long product name", brand: "Test Roaster", imageId: greenPicture),
            API.DealBag(placementId: "awinp_2000003", productName: "Made-up Missing Picture", brand: "Test Roaster", imageId: missingPicture),
        ]
    }

    private static var secondBags: [API.DealBag] {
        [API.DealBag(placementId: "awinp_2000004", productName: "Made-up Decaf Blue", brand: "Other Test Roaster", imageId: bluePicture)]
    }

    private static var monthBags: [API.DealBag] {
        [
            API.DealBag(placementId: "awinp_2000005", productName: "Made-up Month House", brand: "Month Roaster", imageId: greenPicture),
            API.DealBag(placementId: "awinp_2000006", productName: "Made-up Month Crema", brand: "Month Roaster", imageId: redPicture),
        ]
    }

    /// A made-up product photo on white: a bag that fills the middle of the picture, where the launch's stand-in for
    /// Vision says the package is.
    private static func picture(_ colour: UIColor) -> Data {
        let size = CGSize(width: 450, height: 600)
        let format = UIGraphicsImageRendererFormat()
        format.scale = 1
        let image = UIGraphicsImageRenderer(size: size, format: format).image { context in
            UIColor.white.setFill()
            context.fill(CGRect(origin: .zero, size: size))
            let bag = CGRect(origin: .zero, size: size).insetBy(dx: size.width * 0.1, dy: size.height * 0.08)
            colour.setFill()
            context.fill(bag)
            UIColor(white: 0, alpha: 0.28).setFill()
            context.fill(CGRect(x: bag.minX, y: bag.minY, width: bag.width, height: 34))
            UIColor(red: 0.95, green: 0.9, blue: 0.8, alpha: 1).setFill()
            context.fill(CGRect(x: bag.minX + 50, y: bag.midY - 30, width: bag.width - 100, height: 130))
            ("TEST" as NSString).draw(
                at: CGPoint(x: bag.midX - 52, y: bag.midY + 6),
                withAttributes: [.font: UIFont.boldSystemFont(ofSize: 42), .foregroundColor: colour]
            )
        }
        return image.jpegData(compressionQuality: 0.9) ?? Data()
    }
}
#endif
