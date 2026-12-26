#if DEBUG
import Foundation
import os

/// `-CupmarkUITestCurated`: the stub lists one made-up curated maker with one coffee, so the add flow offers the pick
/// without a barcode. Without it the routes answer 503, as every unknown request.
enum UITestCurated {
    static let argument = "-CupmarkUITestCurated"
    static let makerID = "01JD00000000000000000000M7"

    static func answer(method: String, path: String) -> (status: Int, body: Data)? {
        guard method == "GET", ProcessInfo.processInfo.arguments.contains(argument) else {
            return nil
        }
        if path == "/curated_makers" {
            return encoded(API.CuratedMakerPage(items: [API.CuratedMaker(makerId: makerID, name: "Cupmark Curated Roastery")]))
        }
        if path == "/curated_makers/\(makerID)/coffees" {
            var bean = UITestFixtures.catalogueBean()
            bean.openFoodFacts = nil
            bean.curated = API.BeanCurated(name: "Cupmark Curated Lot", makerId: makerID, maker: "Cupmark Curated Roastery", revision: 1)
            return encoded(API.CuratedCoffeePage(items: [bean]))
        }
        return nil
    }

    private static func encoded<Value: Encodable>(_ value: Value) -> (status: Int, body: Data) {
        guard let body = try? JSONEncoder().encode(value) else {
            return (500, Data())
        }
        return (200, body)
    }
}

/// `-CupmarkUITestContributor code|role|ready`: the stub answers the contributor routes. `code` has no role, `role` has
/// the role and no consent yet, `ready` has both. Without the argument the routes answer 503, as every unknown request.
/// Nothing is sent anywhere.
enum UITestContributorMode: String, Sendable {
    case code
    case role
    case ready

    static let argument = "-CupmarkUITestContributor"
    static let sampleCode = "7KQ2M9XC4D"

    static var ofProcess: UITestContributorMode? {
        let arguments = ProcessInfo.processInfo.arguments
        guard let index = arguments.firstIndex(of: argument), index + 1 < arguments.endIndex else {
            return nil
        }
        return UITestContributorMode(rawValue: arguments[index + 1])
    }

    /// The consent given or withdrawn during this launch; nil until a `PUT`.
    private static let consent = OSAllocatedUnfairLock<Bool?>(initialState: nil)

    func answer(method: String, path: String) -> (status: Int, body: Data)? {
        switch (method, path) {
        case ("GET", "/contributor"):
            return status()
        case ("POST", "/contributions"):
            return submission()
        case ("PUT", "/contributor/consent"):
            // The app sends the other answer than the one held, so the stub does not read the body.
            Self.consent.withLock { $0 = !($0 ?? (self == .ready)) }
            return status()
        default:
            return nil
        }
    }

    private func submission() -> (status: Int, body: Data) {
        guard let createdAt = API.Timestamp(millisecondsSince1970: 0) else {
            return (500, Data())
        }
        let created = API.Contribution(
            contributionId: "01JD00000000000000000000N1",
            state: .pending,
            createdAt: createdAt,
            photoIds: []
        )
        guard let body = try? JSONEncoder().encode(created) else {
            return (500, Data())
        }
        return (201, body)
    }

    private func status() -> (status: Int, body: Data) {
        let given = Self.consent.withLock { $0 } ?? (self == .ready)
        let status = API.ContributorStatus(contributorCode: Self.sampleCode, contributor: self != .code, publicationConsent: given)
        guard let body = try? JSONEncoder().encode(status) else {
            return (500, Data())
        }
        return (200, body)
    }
}
#endif
