import UIKit
import XCTest
@testable import Cupmark

/// The title-screen art (M2-T58): every named image set loads from the app bundle at the size
/// the layout numbers assume. A wrong name or a replaced picture of another size fails here
/// before a screen draws it.
final class ThemeArtTests: XCTestCase {
    private func pixelSize(_ name: String) throws -> (width: Int, height: Int) {
        let image = try XCTUnwrap(UIImage(named: name, in: Bundle.main, compatibleWith: nil), "\(name) does not load")
        let cgImage = try XCTUnwrap(image.cgImage, "\(name) has no bitmap")
        return (cgImage.width, cgImage.height)
    }

    func testEveryNamedImageSetLoadsAtItsSize() throws {
        XCTAssertEqual(Theme.Art.sizes.count, 19)
        XCTAssertEqual(Set(Theme.Art.sizes.map(\.name)).count, Theme.Art.sizes.count, "a name is listed twice")
        for entry in Theme.Art.sizes {
            let size = try pixelSize(entry.name)
            XCTAssertEqual(size.width, entry.width, "\(entry.name) width")
            XCTAssertEqual(size.height, entry.height, "\(entry.name) height")
        }
    }

    func testTheThreeBagsAndTheTwoPillsShareOneSize() throws {
        let bags = try [Theme.Art.bagKraft, Theme.Art.bagBlack, Theme.Art.bagCream].map(pixelSize)
        XCTAssertEqual(Set(bags.map { "\($0.width)x\($0.height)" }).count, 1)
        let pills = try [Theme.Art.pillDark, Theme.Art.pillAmber].map(pixelSize)
        XCTAssertEqual(Set(pills.map { "\($0.width)x\($0.height)" }).count, 1)
    }

    func testTheShelfLayersOverlapByTenPixelsAndTheBagStandsOnTheBackLayer() {
        typealias Scene = Theme.Art.Scene
        XCTAssertEqual(Scene.backHeight - Scene.frontTop, 10)
        XCTAssertEqual(Scene.frontTop + Scene.frontHeight, 100)
        XCTAssertEqual(Scene.bagBase / Scene.backHeight, 0.933, accuracy: 0.001)
        XCTAssertEqual(Scene.shadowTop, 19)
        // 340 px bag on the base at 56: 284 px above the back layer, 100 px of shelf below it.
        XCTAssertEqual(340 - Scene.bagBase + 100, Scene.height)
        // The scene is 15 % of a 2556 px screen at 1200 px wide.
        XCTAssertEqual(Scene.height / 2556, 0.15, accuracy: 0.001)
    }

    func testTheMarbleCoversAPortraitScreen() throws {
        let size = try pixelSize(Theme.Art.marble)
        XCTAssertGreaterThan(size.height, size.width * 2)
    }
}
