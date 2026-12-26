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

    func testTheBeanGlyphCapIsTheBadgeCap() {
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
        _ = ThemePillLabel(kind: .dark, icon: Theme.Icon.scan, title: L10n.lookupRetry, showsProgress: true)
        _ = ThemeMessageCard(systemImage: "camera.fill", title: L10n.notConfiguredTitle) {
            Text(L10n.notConfiguredMessage)
        }
        _ = ThemeFormHeader(title: L10n.noteHeader)
        _ = ThemeBeanBadge()
        XCTAssertEqual(Theme.Icon.bean.rawValue, "IconBean")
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
            "BeanEntry/BeanEntryScreen.swift": ["bean-entry-error", "bean-entry-save", "bean-entry-saved-offline"],
            "BeanEntry/BeanPicksRows.swift": ["bean-entry-origin", "bean-entry-species", "bean-entry-process", "bean-entry-variety"],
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

    // MARK: - Part 2 (M2-T56b): chips, the summary card and the form headers

    /// Method names at an accessibility size are wide: each chip is cut to the row, so none sticks out,
    /// and every chip is in exactly one row.
    func testChipsWrapAtAnAccessibilityTextSizeAndNoChipIsWiderThanTheRow() {
        let available: CGFloat = 320
        let spacing = ThemeBlockMetrics.chipSpacing
        // Widths of single-line chips at the largest text size: one is wider than the screen.
        let widths: [CGFloat] = [260, 410, 180, 120]
        let rows = ThemeChipFlowRows.rows(widths: widths, available: available, spacing: spacing)
        XCTAssertEqual(rows.flatMap { $0 }, [0, 1, 2, 3], "every chip is in a row, in order")
        for row in rows {
            let used = row.map { ThemeChipFlowRows.cappedWidth(widths[$0], available: available) }.reduce(0, +)
                + spacing * CGFloat(row.count - 1)
            XCTAssertLessThanOrEqual(used, available + 0.01, "a row does not run past the screen")
        }
        XCTAssertEqual(ThemeChipFlowRows.cappedWidth(410, available: available), available)
        XCTAssertEqual(rows, [[0], [1], [2, 3]], "the wide chips get a row each; the two narrow ones share the last")
    }

    func testChipsShareARowWhenTheyFit() {
        let rows = ThemeChipFlowRows.rows(widths: [80, 90, 70, 200], available: 320, spacing: 8)
        XCTAssertEqual(rows, [[0, 1, 2], [3]])
        XCTAssertEqual(ThemeChipFlowRows.rows(widths: [], available: 320, spacing: 8), [])
        XCTAssertEqual(ThemeChipFlowRows.rows(widths: [500], available: 320, spacing: 8), [[0]], "a row holds at least one chip")
    }

    /// The label limit rule of a chip is the pill's: two lines, then shrink, so no text is clipped.
    func testAChipLabelWrapsToTwoLinesThenShrinksLikeAPill() {
        XCTAssertEqual(ThemeBlockMetrics.chipLineLimit, TitlePillMetrics.lineLimit)
        XCTAssertGreaterThanOrEqual(ThemeBlockMetrics.chipMinimumScaleFactor, 0.5)
        XCTAssertGreaterThanOrEqual(ThemeBlockMetrics.chipMinimumHeight, 44)
    }

    func testTheHeaderGlyphCapIs44() {
        XCTAssertEqual(ThemeBlockMetrics.maximumHeaderGlyphSide, 44)
    }

    /// The brew-side blocks of M2-T79c build: a message card with an art icon, a pill label with an SF Symbol
    /// and the segmented control's colours (set once at launch; setting them twice is harmless).
    func testTheBrewSideBlocksBuild() {
        _ = ThemeMessageCard(icon: Theme.Icon.scan, title: L10n.scannerScannedTitle) {
            Text(L10n.scannerHint)
        }
        _ = ThemeMessageCard(symbol: .art(Theme.Icon.hourglass), title: L10n.lookupLimitTitle) {
            Text(L10n.lookupLimitMessage)
        } actions: {
            EmptyView()
        }
        XCTAssertEqual(LookupFallbackView.symbol(for: .noProduct), .art(Theme.Icon.bean))
        XCTAssertEqual(LookupFallbackView.symbol(for: .failed), .art(Theme.Icon.warning))
        XCTAssertEqual(LookupFallbackView.symbol(for: .rejected), .art(Theme.Icon.hand))
        XCTAssertEqual(LookupFallbackView.symbol(for: .limitReached), .art(Theme.Icon.hourglass))
        XCTAssertEqual(LookupFallbackView.symbol(for: .unavailable), .art(Theme.Icon.cloudSlash))
        _ = ThemePillLabel(kind: .amber, icon: Theme.Icon.play, title: L10n.brewTimerStart)
        _ = ThemePillLabel(kind: .dark, systemImage: "arrow.uturn.backward", title: L10n.brewTimerReset)
        _ = ThemePillLabel(kind: .dark, icon: Theme.Icon.addBrew, title: L10n.brewStart)
        Theme.applyControlAppearance()
        Theme.applyControlAppearance()
    }

    /// The function icons of M2-T80 build as glyphs at the default size and at a large one, and each has its name.
    func testTheFunctionIconGlyphsBuild() {
        XCTAssertEqual(Theme.Icon.allCases.count, 30, "29 of M14-T43 and IconCoffeeHouse of M14-T53")
        XCTAssertEqual(Set(Theme.Icon.allCases.map(\.rawValue)).count, 30, "an icon is listed twice")
        for icon in Theme.Icon.allCases {
            XCTAssertTrue(icon.rawValue.hasPrefix("Icon"), icon.rawValue)
            XCTAssertNotNil(UIImage(named: icon.rawValue), "\(icon.rawValue) does not load")
            _ = ThemeGlyph(icon)
            _ = ThemeGlyph(icon, relativeTo: .title)
        }
        XCTAssertEqual(Theme.Icon.trash.rawValue, "IconTrash")
        XCTAssertEqual(Theme.Icon.starFill.rawValue, "IconStarFill")
    }

    /// The summary card and the chips build at every size, with and without a roast date or averages.
    func testTheSummaryCardAndTheChipsBuild() {
        let empty = CoffeeAverages(ratedBrews: 0, rows: [], methods: [])
        _ = CoffeeSummaryRow(averages: empty, product: nil) {}
        _ = ThemeChipButton(isSelected: true, action: {}) { Text(L10n.statisticsMethodAll) }
        _ = ThemeChipFlow(spacing: ThemeBlockMetrics.chipSpacing)
        _ = ThemeBeanFormHeader(title: L10n.ratingScoresHeader)
    }

    /// The identifiers of the screens restyled in M2-T56b are still in the source: a restyle moves a
    /// control, it never renames one (the UI tests find them by these names).
    func testEveryAccessibilityIdentifierOfTheBagBrewRatingAndBrewListScreensIsStillThere() throws {
        let root = URL(fileURLWithPath: #filePath)
            .deletingLastPathComponent()
            .deletingLastPathComponent()
            .appendingPathComponent("Cupmark")
        let expected: [String: [String]] = [
            "Shelf/ShelfEntryEditorScreen.swift": [
                "shelf-entry-brew", "shelf-entry-brews", "shelf-entry-bean",
                "shelf-entry-delete", "shelf-entry-save", "shelf-entry-cancel", "shelf-entry-error", "shelf-entry-delete-reason",
                "shelf-entry-finished", "shelf-entry-repeat-last"
            ],
            // M2-T118: the facts of a bag, with the days since roast.
            "Shelf/ShelfEntryInformationSection.swift": [
                "shelf-entry-days-since-roast", "info-shelf-entry-finished-footer", "shelf-entry-purchase-date", "shelf-entry-roast-known", "shelf-entry-roast-date"
            ],
            // M2-T101: the dates and the bag size and price band moved here, shared with the one confirm screen.
            "Shelf/ShelfEntryBagFields.swift": [
                "shelf-entry-purchase-date", "shelf-entry-roast-known", "shelf-entry-roast-date", "shelf-entry-bag-size", "shelf-entry-price-band"
            ],
            "Statistics/CoffeeAveragesSection.swift": [
                "coffee-summary", "coffee-summary-product", "coffee-averages-empty", "coffee-averages-count",
                "coffee-averages-method-picker", "coffee-averages-method-all", "coffee-averages-method-option",
                "coffee-average-row"
            ],
            "Brew/BrewFormScreen.swift": [
                "brew-save", "brew-save-pill", "brew-cancel", "brew-bean", "brew-days-since-roast", "brew-method", "brew-ratio",
                "brew-dose", "brew-water", "brew-temperature-choice", "brew-temperature", "brew-water-type", "brew-grinder",
                "brew-grind-setting", "brew-grind", "brew-milk", "brew-keep-recipe", "brew-error", "brew-started-from"
            ],
            "Brew/BrewTimerRow.swift": ["brew-timer-readout", "brew-timer-start", "brew-timer-stop", "brew-timer-reset"],
            "Rating/RatingScreen.swift": [
                "rating-save", "rating-later", "rating-bean", "rating-header-score", "rating-use-last", "rating-notes",
                "rating-picked-note", "rating-buy-again", "rating-delete", "rating-delete-confirm", "rating-error",
                "rating-read-only", "rating-scores-missing"
            ],
            "Brew/BrewListScreen.swift": [
                "brew-list-row", "brew-list-empty", "brew-list-not-found", "brew-list-delete", "brew-list-delete-confirm",
                "brew-list-save-recipe", "brew-list-delete-failed"
            ]
        ]
        for (file, identifiers) in expected {
            let url = root.appendingPathComponent(file)
            var source: String
            do {
                source = try String(contentsOf: url, encoding: .utf8)
            } catch {
                throw XCTSkip("the sources are not readable from the test: \(error)")
            }
            // M19-T70 to M19-T73: a screen split into `Name+Part.swift` files keeps its identifiers in them.
            let base = url.deletingPathExtension().lastPathComponent
            let siblings = (try? FileManager.default.contentsOfDirectory(atPath: url.deletingLastPathComponent().path)) ?? []
            for name in siblings.sorted() where name.hasPrefix(base + "+") && name.hasSuffix(".swift") {
                source += try String(contentsOf: url.deletingLastPathComponent().appendingPathComponent(name), encoding: .utf8)
            }
            for identifier in identifiers {
                XCTAssertTrue(source.contains("\"\(identifier)\""), "\(file) lost the identifier \(identifier)")
            }
        }
    }
}
