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
        XCTAssertEqual(Theme.Art.sizes.count, 10 + 2, "the title screen set (with the ghost's grain, M14-T64) and the brand marks (the bean, the signature)")
        XCTAssertEqual(Set(Theme.Art.sizes.map(\.name)).count, Theme.Art.sizes.count, "a name is listed twice")
        for entry in Theme.Art.sizes {
            let size = try pixelSize(entry.name)
            XCTAssertEqual(size.width, entry.width, "\(entry.name) width")
            XCTAssertEqual(size.height, entry.height, "\(entry.name) height")
        }
    }

    /// M14-T43: every `Icon*` set is a vector template (the approved SVG of `art/icons/`): it loads, is a template image
    /// and has a drawing size.
    func testEveryIconLoadsAsATemplateImage() throws {
        XCTAssertEqual(Theme.Icon.allCases.count, 30, "29 of M14-T43 and IconCoffeeHouse of M14-T53")
        for icon in Theme.Icon.allCases {
            let image = try XCTUnwrap(UIImage(named: icon.rawValue, in: Bundle.main, compatibleWith: nil), "\(icon.rawValue) does not load")
            XCTAssertEqual(image.renderingMode, .alwaysTemplate, "\(icon.rawValue) is not a template")
            XCTAssertGreaterThan(image.size.width, 0, icon.rawValue)
            XCTAssertGreaterThan(image.size.height, 0, icon.rawValue)
        }
    }

    /// M2-T89: the 50 roast photos behind the nearby tiles load by the names the background rule gives.
    func testTheFiftyNearbyRoastPhotosLoad() throws {
        XCTAssertEqual(Theme.Art.nearbyRoastCount, 50)
        for index in 0..<Theme.Art.nearbyRoastCount {
            let name = Theme.Art.nearbyRoast(index)
            let size = try pixelSize(name)
            XCTAssertGreaterThan(size.width, 0, name)
            XCTAssertGreaterThan(size.height, 0, name)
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

    /// M2-T59: the layout numbers of the scene are the bags' real size, and the pill numbers the pills'.
    func testTheSceneNumbersAreTheSizesOfTheArt() throws {
        let bag = try pixelSize(Theme.Art.bagKraft)
        XCTAssertEqual(Double(bag.width), Theme.Art.Scene.bagWidth)
        XCTAssertEqual(Double(bag.height), Theme.Art.Scene.bagHeight)
        let shadow = try pixelSize(Theme.Art.bagShadow)
        XCTAssertEqual(Double(shadow.width), Theme.Art.Scene.shadowWidth)
        XCTAssertEqual(Double(shadow.height), Theme.Art.Scene.shadowHeight)
        let back = try pixelSize(Theme.Art.shelfBack)
        XCTAssertEqual(Double(back.width), Theme.Art.Scene.width)
        XCTAssertEqual(Double(back.height), Theme.Art.Scene.backHeight)
        let front = try pixelSize(Theme.Art.shelfFront)
        XCTAssertEqual(Double(front.height), Theme.Art.Scene.frontHeight)
        let pill = try pixelSize(Theme.Art.pillAmber)
        XCTAssertEqual(Double(pill.width), Theme.Art.Pill.width)
        XCTAssertEqual(Double(pill.height), Theme.Art.Pill.height)
        // The name's label area lies inside the bag.
        XCTAssertLessThanOrEqual(Theme.Art.Scene.labelX + Theme.Art.Scene.labelWidth, 1)
        XCTAssertLessThanOrEqual(Theme.Art.Scene.labelY + Theme.Art.Scene.labelHeight, 1)
    }

    /// The multiplied cream marble and the crema texture are gone (M2-T59), and the two colour sets
    /// of the title screen are there.
    func testTheOldMarbleAndCremaSetsAreGone() {
        XCTAssertNil(UIImage(named: "Marble", in: Bundle.main, compatibleWith: nil))
        XCTAssertNil(UIImage(named: "Crema", in: Bundle.main, compatibleWith: nil))
        XCTAssertNotNil(UIColor(named: "Cream", in: Bundle.main, compatibleWith: nil))
        XCTAssertNotNil(UIColor(named: "Espresso", in: Bundle.main, compatibleWith: nil))
    }
}
