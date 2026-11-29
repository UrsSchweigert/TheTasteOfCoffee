import SwiftUI
import XCTest
@testable import Cupmark

/// The look of the recipes, gallery, viewer, statistics, settings and sync issue screens (M2-T56c):
/// the layout rules at an accessibility text size (the gallery grid and the filter chips) and the
/// identifiers, which a restyle must not rename.
@MainActor
final class ThemeScreensTests: XCTestCase {
    // MARK: - Gallery grid

    /// `columnCount` is the rule of `BrewPhotoGalleryScreen.columns` (one flexible column at an
    /// accessibility size, else `GridItem(.adaptive(minimum:))`), written as a pure function; the
    /// parity is stated here and pinned by the static test in `scripts/ios-scripts.test.mjs`.
    func testTheGalleryGridDropsColumnsAsTheTextGrows() {
        let width: CGFloat = 393 - 2 * BrewPhotoGalleryLayout.screenPadding
        let base = BrewPhotoGalleryLayout.baseMinimum
        XCTAssertEqual(BrewPhotoGalleryLayout.columnCount(width: width, minimum: base, isAccessibilitySize: false), 3)
        // A larger text size scales the minimum cell up: fewer columns.
        XCTAssertEqual(BrewPhotoGalleryLayout.columnCount(width: width, minimum: base * 1.4, isAccessibilitySize: false), 2)
        // At an accessibility size there is one column, however wide the screen.
        XCTAssertEqual(BrewPhotoGalleryLayout.columnCount(width: width, minimum: base * 2.5, isAccessibilitySize: true), 1)
        XCTAssertEqual(BrewPhotoGalleryLayout.columnCount(width: 1024, minimum: base, isAccessibilitySize: true), 1)
        // A row narrower than one cell still holds one.
        XCTAssertEqual(BrewPhotoGalleryLayout.columnCount(width: 60, minimum: base, isAccessibilitySize: false), 1)
    }

    func testTheGalleryTilesAreRoundedWithAShadow() {
        XCTAssertGreaterThanOrEqual(BrewPhotoGalleryLayout.tileCornerRadius, 12)
        XCTAssertGreaterThan(BrewPhotoGalleryLayout.shadowRadius, 0)
        XCTAssertGreaterThan(BrewPhotoGalleryLayout.shadowOpacity, 0)
    }

    // MARK: - Filter chips at an accessibility size

    /// The two filter menus and "Clear" are chips: at an accessibility size each is as wide as the row
    /// or wider, so none shares a row and none sticks out; at the default size the two menus share one.
    func testTheGalleryFilterChipsStackAtAnAccessibilityTextSize() {
        let available: CGFloat = 393 - 2 * BrewPhotoGalleryLayout.screenPadding
        let spacing = ThemeBlockMetrics.chipSpacing
        let accessibilityWidths: [CGFloat] = [420, 380, 160]
        let stacked = ThemeChipFlowRows.rows(widths: accessibilityWidths, available: available, spacing: spacing)
        XCTAssertEqual(stacked, [[0], [1], [2]], "one chip per row, nothing clipped")
        for row in stacked {
            let used = row.map { ThemeChipFlowRows.cappedWidth(accessibilityWidths[$0], available: available) }.reduce(0, +)
                + spacing * CGFloat(row.count - 1)
            XCTAssertLessThanOrEqual(used, available + 0.01)
        }
        let defaultRows = ThemeChipFlowRows.rows(widths: [150, 170, 70], available: available, spacing: spacing)
        XCTAssertEqual(defaultRows, [[0, 1], [2]], "the two menus side by side, Clear wraps")
        XCTAssertGreaterThanOrEqual(ThemeBlockMetrics.chipMinimumHeight, 44)
    }

    /// The bag filter's choice is user data: the chip's label wraps and never truncates, and stacks
    /// name over value at an accessibility size (pinned in the static test; here the chip's own rule).
    func testAFilterChipWithALongValueIsCutToTheRowSoItsTextWraps() {
        let available: CGFloat = 393 - 2 * BrewPhotoGalleryLayout.screenPadding
        XCTAssertEqual(ThemeChipFlowRows.cappedWidth(700, available: available), available)
    }

    // MARK: - Identifiers

    /// The identifiers of the screens restyled in M2-T56c are still in the source: a restyle moves a
    /// control, it never renames one (the UI tests find them by these names).
    func testEveryAccessibilityIdentifierOfTheRecipeGalleryViewerStatisticsSettingsAndSyncScreensIsStillThere() throws {
        let root = URL(fileURLWithPath: #filePath)
            .deletingLastPathComponent()
            .deletingLastPathComponent()
            .appendingPathComponent("Cupmark")
        let expected: [String: [String]] = [
            "Brew/RecipeViews.swift": ["recipe-list", "recipe-row", "brew-repeat-last"],
            "Brew/StartingPointViews.swift": ["starting-point-group", "starting-point-row", "starting-point-copy", "starting-point-kept"],
            "Brew/RecipeDetail.swift": ["recipe-detail-values", "recipe-detail-brew", "recipe-detail-not-found"],
            "BrewPhoto/BrewPhotoGalleryScreen.swift": [
                "gallery-empty", "gallery-empty-filtered", "gallery-count", "gallery-filter-clear", "gallery-method-filter",
                "gallery-bag-filter", "gallery-method-any", "gallery-bag-any", "gallery-bag-option", "gallery-photo"
            ],
            "BrewPhoto/BrewPhotoViewerScreen.swift": [
                "gallery-viewer-photo", "gallery-viewer-not-found", "viewer-delete-confirm", "viewer-link-brew",
                "viewer-link-bag", "viewer-link-recipe", "viewer-delete", "viewer-delete-failed"
            ],
            "Statistics/StatisticsScreen.swift": [
                "statistics", "statistics-brews-total", "statistics-week", "statistics-method-below", "statistics-method-picker",
                "statistics-method-option", "statistics-note", "statistics-best-method", "statistics-best-bean", "statistics-buy-again"
            ],
            "Settings/SettingsScreen.swift": [
                "settings", "shelf-statistics", "settings-consent", "settings-photo-backup", "settings-export",
                "settings-sign-out", "settings-delete-account", "settings-remove-local-data"
            ],
            "Export/ExportScreen.swift": ["export-start", "export-share", "export-done", "export-failure"],
            "AccountDeletion/AccountDeletionScreen.swift": ["account-deletion", "account-deletion-continue", "account-deletion-confirm"],
            "Shelf/SyncIssuesScreen.swift": ["sync-issues-error", "sync-issue-retry", "sync-issue-discard", "sync-issue-dismiss"],
            "Lookup/PendingBeanConfirmation.swift": ["pending-beans-close", "pending-beans-skip"]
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
