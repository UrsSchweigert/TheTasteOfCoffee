import SwiftUI

/// The numbers of the gallery's grid and tiles (M2-T56c), in one place so a test can pin them. The
/// screen's grid (`BrewPhotoGalleryScreen.columns`) is adaptive: as many columns as fit a cell of at
/// least `minimum` points, and one flexible column at an accessibility text size, so a tile never
/// shrinks below a readable size and nothing is clipped. `columnCount` is that rule as a pure function.
enum BrewPhotoGalleryLayout {
    /// The space between tiles, across and down.
    static let spacing: CGFloat = 12
    /// The smallest tile side at the default text size; it grows with the text (`ScaledMetric`).
    static let baseMinimum: CGFloat = 104
    /// The space between the screen's edge and the tiles and chips.
    static let screenPadding: CGFloat = 16
    /// A tile's corners, and the shadow under it (a soft dark one, like the shadow under the bags of
    /// the title screen; the marble is dark, so it is deep and not too wide).
    static let tileCornerRadius: CGFloat = 12
    static let shadowRadius: CGFloat = 6
    static let shadowOffset: CGFloat = 3
    static let shadowOpacity = 0.5

    /// How many columns the screen's grid gives in a row of `width` points: what the adaptive grid
    /// fits (at least one), and exactly one at an accessibility text size.
    static func columnCount(width: CGFloat, minimum: CGFloat, isAccessibilitySize: Bool) -> Int {
        if isAccessibilitySize {
            return 1
        }
        let fitting = Int(((width + spacing) / (minimum + spacing)).rounded(.down))
        return max(1, fitting)
    }
}
