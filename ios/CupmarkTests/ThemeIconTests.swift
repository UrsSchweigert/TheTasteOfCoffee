import SwiftUI
import UIKit
import XCTest
@testable import Cupmark

/// `ThemeIcon` (M14-T42, `docs/design/icon-system.md`): each family's base size, text style, cap and tint, the row family's
/// slot, and the asset conventions (`Icon*` are templates, `Brand*` are original) as the catalogue loads them.
@MainActor
final class ThemeIconTests: XCTestCase {
    func testTheRowFamilyIs24InA28Slot() {
        XCTAssertEqual(ThemeIcon.rowSpec, ThemeIcon.Spec(base: 24, style: .body, cap: 44))
        XCTAssertEqual(ThemeIcon.rowSpec.base + ThemeIcon.rowSlotExtra, 28, "the slot is 28 at the default size")
        // The slot grows with the icon, and the icon is capped, so a row never outgrows itself.
        XCTAssertEqual(ThemeIcon.rowSpec.side(scaled: 60), 44)
        XCTAssertEqual(ThemeIcon.rowSpec.side(scaled: 24), 24)
    }

    func testTheInlineFamilyIs16To22AndCappedAtTwiceItsBase() {
        let expected: [(Font.TextStyle, CGFloat)] = [(.footnote, 16), (.subheadline, 18), (.body, 22)]
        for (style, base) in expected {
            let spec = ThemeIcon.inlineSpec(style)
            XCTAssertEqual(spec.base, base, "\(style)")
            XCTAssertEqual(spec.style, style)
            XCTAssertEqual(spec.cap, base * 2, "\(style)")
        }
        XCTAssertEqual(ThemeIcon.inlineSpec(.title).base, 36, "the warning of the account deletion card")
    }

    func testTheControlFamilyIs30InAPillAnd22InATile() {
        XCTAssertEqual(ThemeIcon.controlSpec(.pill), ThemeIcon.Spec(base: 30, style: .headline, cap: TitlePillMetrics.maximumIconSide))
        XCTAssertEqual(ThemeIcon.controlSpec(.tile).base, 22)
        XCTAssertEqual(ThemeIcon.controlSpec(.tile).style, .body)
        XCTAssertEqual(ThemeIcon.controlSpec(.compact).base, 18)
        XCTAssertEqual(ThemeIcon.controlSpec(.compact).style, .footnote)
    }

    func testThePlateFamilySizes() {
        let gear = ThemeIcon.plateSpec(.gear)
        XCTAssertEqual(gear.base, 24)
        XCTAssertNil(gear.style, "the gear's row is fixed (M2-T64), it does not scale")
        XCTAssertEqual(gear.slot, 40, "on a 40 circle")
        XCTAssertEqual(ThemeIcon.plateSpec(.disc), ThemeIcon.Spec(base: 28, style: .title2, cap: 44))
        XCTAssertEqual(ThemeIcon.plateSpec(.badge), ThemeIcon.Spec(base: 56, style: .title, cap: 96))
        let mini = ThemeIcon.plateSpec(.mini)
        XCTAssertEqual(mini.base, 12)
        XCTAssertEqual(mini.slot, 20, "12 on a 20 plate")
        XCTAssertNil(mini.style)
    }

    func testTheHeroFamilyIs40ForArtAndSystemSymbolsAlike() {
        XCTAssertEqual(ThemeIcon.heroSpec, ThemeIcon.Spec(base: 40, style: .largeTitle, cap: 72))
    }

    func testTheSourceTileIs42AndTheBrandMarkIsTheAppBean() {
        XCTAssertEqual(ThemeIcon.sourceSpec.base, 42, "14 x 3: the coffeeDB clear-space rule")
        XCTAssertEqual(ThemeIcon.sourceSpec.base, CatalogueRowSource.tileSide)
        XCTAssertEqual(ThemeIcon.sourceSpec.cap, CatalogueRowSource.tileSide * 1.6, accuracy: 0.001)
        XCTAssertEqual(ThemeIcon.sourceGlyphShare, 0.55)
        XCTAssertEqual(ThemeIcon.brandSpec, ThemeIcon.Spec(base: 24, style: .title3, cap: 40))
    }

    /// The tint of each family (T42): the row is caramel, `textSecondary` when disabled and the system red when
    /// destructive; the plate and the source tile are cream; the hero is caramel; `inline`, `control` and `brand` take the
    /// colour of the line or the control (the brand mark none at all). The contrast of the tokens is checked at 4.5:1 by
    /// `scripts/check-ios-colours.mjs`.
    func testEveryFamilyHasItsTint() {
        XCTAssertEqual(ThemeIcon.tint(for: .row), .token(Theme.accent))
        XCTAssertEqual(ThemeIcon.tint(for: .row, isEnabled: false), .token(Theme.textSecondary))
        XCTAssertEqual(ThemeIcon.tint(for: .row, isDestructive: true), .token(Color.red))
        XCTAssertEqual(ThemeIcon.tint(for: .row, isEnabled: false, isDestructive: true), .token(Theme.textSecondary))
        for size in ThemeIcon.PlateSize.allCases {
            XCTAssertEqual(ThemeIcon.tint(for: .plate(size)), .token(Theme.cream), "plate \(size)")
        }
        XCTAssertEqual(ThemeIcon.tint(for: .hero), .token(Theme.accent))
        XCTAssertEqual(ThemeIcon.tint(for: .source(.appleMaps)), .token(Theme.cream))
        XCTAssertEqual(ThemeIcon.tint(for: .source(.coffeeDB)), .token(Theme.cream))
        for style in [Font.TextStyle.footnote, .subheadline, .body, .title3] {
            XCTAssertEqual(ThemeIcon.tint(for: .inline(style)), .inherited, "inline \(style)")
        }
        for size in ThemeIcon.ControlSize.allCases {
            XCTAssertEqual(ThemeIcon.tint(for: .control(size)), .inherited, "control \(size)")
        }
        XCTAssertEqual(ThemeIcon.tint(for: .brand), .inherited)
        // The tokens differ, so a swapped one is seen.
        XCTAssertNotEqual(Theme.accent, Theme.cream)
        XCTAssertNotEqual(Theme.accent, Theme.textSecondary)
    }

    /// Every family is drawn for every kind of source: the family's own view, rendered to an image, has a size.
    @MainActor
    func testEveryFamilyIsDrawnForEverySource() {
        let sources: [ThemeIcon.Source] = [.art(.bean), .system("globe"), .brand(.appBean)]
        let families: [ThemeIcon.Family] = [
            .row, .inline(.footnote), .control(.pill), .plate(.gear), .plate(.disc), .plate(.badge), .plate(.mini), .hero, .brand,
        ]
        for source in sources {
            for family in families {
                let renderer = ImageRenderer(content: ThemeIcon(source, family: family))
                XCTAssertGreaterThan(renderer.uiImage?.size.width ?? 0, 0, "\(source) in \(family)")
            }
        }
        let tile = ImageRenderer(content: ThemeIcon(.brand(.coffeeDBMarkWhite), family: .source(.coffeeDB)))
        XCTAssertEqual(tile.uiImage?.size.width ?? 0, ThemeIcon.sourceSpec.base, accuracy: 0.5)
        let apple = ImageRenderer(content: ThemeIcon(.system("mappin"), family: .source(.appleMaps)))
        XCTAssertEqual(apple.uiImage?.size.width ?? 0, ThemeIcon.sourceSpec.base, accuracy: 0.5)
        XCTAssertNotNil(ImageRenderer(content: ThemeRatingBean(fill: 0.5, side: 28)).uiImage)
    }

    // MARK: The assets

    /// Every `Icon*` image set loads as a template image (its `Contents.json` says so), so no colour is in a file; every
    /// `Brand*` image set loads as it is.
    func testIconSetsAreTemplatesAndBrandSetsAreOriginals() throws {
        for icon in Theme.Icon.allCases {
            let image = try XCTUnwrap(UIImage(named: icon.rawValue), "\(icon.rawValue) does not load")
            XCTAssertEqual(image.renderingMode, .alwaysTemplate, "\(icon.rawValue) is a template")
        }
        for mark in Theme.Brand.allCases {
            let image = try XCTUnwrap(UIImage(named: mark.rawValue), "\(mark.rawValue) does not load")
            XCTAssertNotEqual(image.renderingMode, .alwaysTemplate, "\(mark.rawValue) is never recoloured")
        }
    }

    func testNoAssetNameCarriesAColourOrAnAppearance() {
        for icon in Theme.Icon.allCases {
            XCTAssertNil(icon.rawValue.range(of: "^Icon.*(Amber|Cream|Dark|White)", options: .regularExpression), icon.rawValue)
        }
        XCTAssertEqual(Set(Theme.Icon.allCases.map(\.rawValue)).count, Theme.Icon.allCases.count)
    }

    func testTheAmberTokenIsOneOfTheNamedColourSets() {
        XCTAssertNotNil(UIColor(named: "Amber"))
        XCTAssertEqual(ThemeRatingBean.emptyOpacity, 0.35)
    }
}
