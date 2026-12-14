#if DEBUG
import XCTest
@testable import Cupmark

/// The marketing bags of the screenshots (ADR 0091): off without the launch argument, and every text fits the own-name
/// rules (ADR 0058).
@MainActor
final class MarketingBagsTests: XCTestCase {
    func testNoFolderWithoutTheArgument() {
        XCTAssertNil(MarketingBags.folder(arguments: ["Cupmark"]))
        XCTAssertNil(MarketingBags.folder(arguments: ["Cupmark", MarketingBags.argument]))
        XCTAssertNil(MarketingBags.folder(arguments: ["Cupmark", MarketingBags.argument, ""]))
    }

    func testFolderFromTheArgument() {
        let folder = MarketingBags.folder(arguments: ["Cupmark", MarketingBags.argument, "/tmp/bags"])
        XCTAssertEqual(folder?.path, "/tmp/bags")
    }

    func testOneTextPerPlannedBagWithinTheOwnNameRules() {
        XCTAssertEqual(MarketingBags.texts.count, TestDataPlan.bags.count)
        for text in MarketingBags.texts {
            XCTAssertEqual(BagTextRules.value(from: text.name), text.name)
            XCTAssertEqual(BagTextRules.value(from: text.maker), text.maker)
        }
    }
}
#endif
