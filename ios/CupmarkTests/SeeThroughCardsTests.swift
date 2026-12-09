import SwiftUI
import UIKit
import XCTest
@testable import Cupmark

/// The see-through cards of the bag and confirm screens (M7-T130). The contrast over the lightest and darkest package
/// colours is also recomputed by `scripts/check-ios-colours.mjs`.
@MainActor
final class SeeThroughCardsTests: XCTestCase {
    private typealias RGB = (Double, Double, Double)

    private func dark(_ name: String) throws -> RGB {
        let colour = try XCTUnwrap(UIColor(named: name, in: Bundle(for: CardEdgeView.self), compatibleWith: UITraitCollection(userInterfaceStyle: .dark)))
        var r: CGFloat = 0, g: CGFloat = 0, b: CGFloat = 0, a: CGFloat = 0
        colour.getRed(&r, green: &g, blue: &b, alpha: &a)
        return (Double(r), Double(g), Double(b))
    }

    private func luminance(_ colour: RGB) -> Double {
        func linear(_ value: Double) -> Double {
            value <= 0.04045 ? value / 12.92 : pow((value + 0.055) / 1.055, 2.4)
        }
        return 0.2126 * linear(colour.0) + 0.7152 * linear(colour.1) + 0.0722 * linear(colour.2)
    }

    private func ratio(_ a: RGB, _ b: RGB) -> Double {
        let (x, y) = (luminance(a), luminance(b))
        return (max(x, y) + 0.05) / (min(x, y) + 0.05)
    }

    func testTextKeepsItsContrastOverTheLightestAndDarkestPackage() throws {
        let espresso = try dark("Espresso")
        let dim = Theme.bagBackdropDimOpacity
        let keep = 1 - Theme.seeThroughCardOpacity
        for package in [1.0, 0.0] {
            let under: RGB = (
                espresso.0 * dim + package * (1 - dim),
                espresso.1 * dim + package * (1 - dim),
                espresso.2 * dim + package * (1 - dim)
            )
            let card: RGB = (under.0 * keep, under.1 * keep, under.2 * keep)
            for name in ["TextPrimary", "TextSecondary", "AccentColor", "ErrorText", "AverageMarker"] {
                XCTAssertGreaterThanOrEqual(ratio(try dark(name), card), 4.5, "\(name) over package \(package)")
            }
        }
    }

    func testTheCardStillLetsTheBackdropThrough() {
        XCTAssertGreaterThan(Theme.seeThroughCardOpacity, 0)
        XCTAssertLessThan(Theme.seeThroughCardOpacity, 0.75)
    }

    func testTheEdgeFollowsTheRowsPlaceInItsCard() {
        let rect = CGRect(x: 0, y: 0, width: 300, height: 50)
        let middle = CardEdgeShape(radius: 20, roundsTop: false, roundsBottom: false).path(in: rect, width: 1)
        XCTAssertEqual(middle.boundingBox.minY, 0, accuracy: 0.01)
        XCTAssertEqual(middle.boundingBox.maxY, 50, accuracy: 0.01)
        let first = CardEdgeShape(radius: 20, roundsTop: true, roundsBottom: false).path(in: rect, width: 1)
        XCTAssertEqual(first.boundingBox.minY, 0.5, accuracy: 0.01)
        XCTAssertEqual(first.boundingBox.maxY, 50, accuracy: 0.01)
    }

    /// The system rounds the first and last row of a section, which the edge reads.
    func testTheSystemRoundingIsFoundInARealForm() async throws {
        let form = Form {
            Section {
                ForEach(0..<3, id: \.self) { index in
                    Text(verbatim: String(index))
                }
                .surfaceRow()
            }
        }
        .seeThroughCards()
        let scene = try XCTUnwrap(UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }.first)
        let window = UIWindow(windowScene: scene)
        window.frame = CGRect(x: 0, y: 0, width: 390, height: 700)
        window.rootViewController = UIHostingController(rootView: form)
        window.makeKeyAndVisible()
        try await Task.sleep(for: .milliseconds(800))
        func edges(in view: UIView) -> [CardEdgeView] {
            (view as? CardEdgeView).map { [$0] } ?? view.subviews.flatMap(edges)
        }
        let found = edges(in: window).sorted { $0.convert($0.bounds, to: window).minY < $1.convert($1.bounds, to: window).minY }
        XCTAssertEqual(found.count, 3)
        let shapes = found.map { CardEdgeShape.read(from: $0) }
        XCTAssertEqual(shapes.map(\.roundsTop), [true, false, false])
        XCTAssertEqual(shapes.map(\.roundsBottom), [false, false, true])
        XCTAssertGreaterThan(shapes.first?.radius ?? 0, 0)
        print("RADIUS", shapes.map(\.radius))
        window.isHidden = true
    }
}
