import SwiftUI
import UIKit
import XCTest
@testable import Cupmark

/// One mark per kind of place, in one box (M14-T53, owner 2026-12-10: "The iconography is not consistent: Apple roaster,
/// coffeeDB roaster, coffee bar. And the boxes are not of equal size", then "please use three different icons. Apple and
/// CoffeeDB roasters: you have the icon. A cup shall be a coffee house"). Every kind is drawn by the same source tile, at
/// the same size at every text size; the three kinds have three different marks; each place on screen asks for its kind.
@MainActor
final class PlaceSourceMarkTests: XCTestCase {
    private var appBundle: Bundle { Bundle(for: AppBundleToken.self) }

    private func size(of view: some View, at size: DynamicTypeSize) -> CGSize {
        let host = UIHostingController(rootView: AnyView(view.environment(\.dynamicTypeSize, size)))
        return host.sizeThatFits(in: CGSize(width: 400, height: 400))
    }

    func testEveryKindHasTheSameBoxAtEveryTextSize() {
        for typeSize in [DynamicTypeSize.xSmall, .large, .xxxLarge, .accessibility1, .accessibility5] {
            let sizes = PlaceMarkKind.allCases.map { kind in size(of: PlaceSourceMark(kind: kind), at: typeSize) }
            let first = sizes[0]
            XCTAssertEqual(first.width, first.height, accuracy: 0.01, "\(typeSize): a square box")
            for (kind, measured) in zip(PlaceMarkKind.allCases, sizes) {
                XCTAssertEqual(measured.width, first.width, accuracy: 0.01, "\(typeSize) \(kind): the same width")
                XCTAssertEqual(measured.height, first.height, accuracy: 0.01, "\(typeSize) \(kind): the same height")
            }
            if typeSize == .large {
                XCTAssertEqual(first.width, CatalogueRowSource.tileSide, accuracy: 0.01, "42 pt at the default size")
            }
            // Within a pixel of the cap: the layout rounds the side to the screen's pixels.
            XCTAssertLessThanOrEqual(first.width, ThemeIcon.sourceSpec.cap + 0.5, "\(typeSize): never past the cap")
        }
    }

    /// The wrappers every screen uses draw the same box as the kind they stand for.
    func testTheRowStripAndHeaderMarksAreTheSameBox() {
        let reference = size(of: PlaceSourceMark(kind: .appleRoaster), at: .large)
        // The marks on the Home photo tiles are about 70 % of the row's box (M14-T65, ThemeIcon.nearbyTileShare); measured
        // 29.67 pt against 42 pt, so the tolerance is half a point.
        let views: [(AnyView, CGFloat)] = [
            (AnyView(CatalogueRowSourceMark(source: .coffeeDB)), 1),
            (AnyView(CatalogueRowSourceMark(source: .appleMaps)), 1),
            (AnyView(CatalogueSourceMark()), 1),
            (AnyView(NearbyPlaceMark(kind: .roaster)), ThemeIcon.nearbyTileShare),
            (AnyView(NearbyPlaceMark(kind: .coffeeShop)), ThemeIcon.nearbyTileShare),
        ]
        for (view, share) in views {
            let measured = size(of: view, at: .large)
            XCTAssertEqual(measured.width, reference.width * share, accuracy: 0.5)
            XCTAssertEqual(measured.height, reference.height * share, accuracy: 0.5)
        }
    }

    func testThreeKindsHaveThreeMarksFromTheIconSet() throws {
        let sources = PlaceMarkKind.allCases.map(\.source)
        XCTAssertEqual(Set(sources.map { "\($0)" }).count, PlaceMarkKind.allCases.count, "three different marks")
        XCTAssertEqual(PlaceMarkKind.coffeeDBRoaster.source, .brand(.coffeeDBMarkWhite))
        XCTAssertEqual(PlaceMarkKind.appleRoaster.source, .art(.roasterMark))
        XCTAssertEqual(PlaceMarkKind.coffeeHouse.source, .art(.coffeeHouse), "a cup is a coffee house (its own plain cup)")
        XCTAssertNotEqual(PlaceMarkKind.coffeeHouse.source, .art(.cupShot), "the Brew Shot cup keeps its one meaning")
        XCTAssertEqual(PlaceMarkKind.coffeeDBRoaster.origin, .coffeeDB, "coffeeDB's mark keeps its clear space")
        XCTAssertEqual(PlaceMarkKind.appleRoaster.origin, .appleMaps)
        XCTAssertEqual(PlaceMarkKind.coffeeHouse.origin, .appleMaps)
        // Every glyph is art that already exists in the asset catalogue: no new art.
        for source in sources {
            switch source {
            case .art(let icon):
                XCTAssertNotNil(UIImage(named: icon.rawValue, in: appBundle, compatibleWith: nil), icon.rawValue)
            case .brand(let mark):
                XCTAssertNotNil(UIImage(named: mark.rawValue, in: appBundle, compatibleWith: nil), mark.rawValue)
            case .system:
                XCTFail("a place mark is our own art or the supplied brand mark")
            }
        }
    }

    /// Each place asks for its own kind: the strip's roasters and coffee houses, and coffeeDB roasters everywhere.
    func testEachPlaceAsksForItsKind() {
        XCTAssertEqual(PlaceMarkKind(.roaster), .appleRoaster)
        XCTAssertEqual(PlaceMarkKind(.coffeeShop), .coffeeHouse)
        XCTAssertTrue(CatalogueRowSource.markCoversStripTilesAndPageHeader, "owner, 2026-12-10: one mark for a coffeeDB roaster everywhere")
        XCTAssertEqual(PlaceMarkKind.coffeeDBOnStripAndHeader, .coffeeDBRoaster)
    }
}
