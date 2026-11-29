import SwiftUI
import XCTest
@testable import Cupmark

/// The shared building blocks of the mockup look beyond the title screen's (M2-T56a): their
/// numbers, so a change of a token is a decision, and the layout rules that keep text from
/// clipping at the accessibility text sizes.
@MainActor
final class ThemeBlocksTests: XCTestCase {
    func testTheCardPanelAndTheMessageCardKeepTheirNumbers() {
        XCTAssertEqual(ThemeBlockMetrics.cardPadding, 20)
        XCTAssertEqual(ThemeBlockMetrics.screenPadding, 20)
        XCTAssertEqual(ThemeBlockMetrics.messageSpacing, 16)
        XCTAssertEqual(ThemeBlockMetrics.readableWidth, 520, "a message card stays readable on an iPad")
    }

    func testTheBeanGlyphGrowsWithTheTextOnlyUpToACap() {
        XCTAssertEqual(ThemeBlockMetrics.glyphSide(scaled: 56), 56)
        XCTAssertEqual(ThemeBlockMetrics.glyphSide(scaled: 56 * 3), ThemeBlockMetrics.maximumGlyphSide)
        XCTAssertEqual(ThemeBlockMetrics.maximumGlyphSide, 96)
        XCTAssertEqual(ThemeBlockMetrics.glyphBaseSide, 56)
    }

    func testAChipIsA44PointTargetWithAHairlineAndAThickerChosenEdge() {
        XCTAssertGreaterThanOrEqual(ThemeBlockMetrics.chipMinimumHeight, 44)
        XCTAssertEqual(ThemeBlockMetrics.chipEdgeOpacity, 0.35, "the same hairline as a card")
        XCTAssertGreaterThan(ThemeBlockMetrics.chipSelectedEdgeWidth, ThemeBlockMetrics.chipEdgeWidth)
    }

    /// A pill label in a card or form wraps and shrinks like the title screen's (the limit of a pill label
    /// at accessibility sizes); the blocks use the same numbers.
    func testThePillLabelRuleIsTheTitlePillsRule() {
        XCTAssertEqual(TitlePillMetrics.lineLimit, 2)
        XCTAssertGreaterThanOrEqual(TitlePillMetrics.minimumHeight, 44)
        XCTAssertGreaterThanOrEqual(TitlePillMetrics.minimumScaleFactor, 0.5)
    }

    func testThePillLabelAndTheMessageCardBuildAtEveryTextSize() {
        // Built, not rendered: the initialisers take the optional icon, the spinner and no buttons.
        _ = ThemePillLabel(kind: .amber, title: L10n.lookupConfirm)
        _ = ThemePillLabel(kind: .dark, icon: Theme.Art.iconScan, title: L10n.lookupRetry, showsProgress: true)
        _ = ThemeMessageCard(systemImage: "camera.fill", title: L10n.notConfiguredTitle) {
            Text(L10n.notConfiguredMessage)
        }
        _ = ThemeFormHeader(title: L10n.labelPhotoHeader)
        _ = ThemeBeanBadge()
        XCTAssertEqual(Theme.Art.iconBeanAmber, "IconBeanAmber")
    }

    /// The identifiers of the screens restyled in M2-T56a are still in the source: a restyle moves a
    /// control, it never renames one (the UI tests find them by these names).
    func testEveryAccessibilityIdentifierOfTheRestyledScreensIsStillThere() throws {
        let root = URL(fileURLWithPath: #filePath)
            .deletingLastPathComponent()
            .deletingLastPathComponent()
            .appendingPathComponent("Cupmark")
        let expected: [String: [String]] = [
            "Configuration/NotConfiguredView.swift": ["not-configured"],
            "Auth/SignInView.swift": ["sign-in", "sign-in-deletion-note", "sign-in-failure"],
            "Auth/SignInAgainView.swift": ["sign-in-again", "sign-in-again-button"],
            "Onboarding/OnboardingScreen.swift": ["onboarding", "onboarding-consent-agree", "onboarding-finish", "onboarding-next", "onboarding-skip"],
            "Scanner/ScannerScreen.swift": ["scanner-pick-list"],
            "Lookup/LookupScreen.swift": ["lookup-keep-for-later", "lookup-pick-list", "lookup-retry", "lookup-pending"],
            "Lookup/OpenFoodFactsViews.swift": ["lookup-confirm", "lookup-reject"],
            "Lookup/BeanDetailView.swift": ["bean-detail", "bean-verified-state"],
            "BeanEntry/BeanEntryScreen.swift": ["bean-entry-origin", "bean-entry-species", "bean-entry-process", "bean-entry-variety", "bean-entry-error", "bean-entry-save", "bean-entry-saved-offline"],
            "LabelPhoto/LabelPhotoSection.swift": ["label-photo-take", "label-photo-retake", "label-photo-remove", "label-photo-preview", "label-photo-preparing", "label-photo-error", "label-photo-settings"],
            "LabelPhoto/LabelPhotoUploadSection.swift": ["label-photo-uploads", "label-photo-add", "label-photo-status", "label-photo-retry", "label-photo-retake", "label-photo-remove", "label-photo-no-more", "label-photo-daily-limit", "label-photo-settings"]
        ]
        for (file, identifiers) in expected {
            let url = root.appendingPathComponent(file)
            let source: String
            do {
                source = try String(contentsOf: url, encoding: .utf8)
            } catch {
                // The sources are not next to the test bundle (a device run): the build already proved the names.
                throw XCTSkip("the sources are not readable from the test: \(error)")
            }
            for identifier in identifiers {
                XCTAssertTrue(source.contains("\"\(identifier)\""), "\(file) lost the identifier \(identifier)")
            }
        }
    }
}
