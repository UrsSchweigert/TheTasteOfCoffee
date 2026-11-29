import Foundation

extension Theme {
    /// The names of the title-screen art in `Assets.xcassets` (M2-T58, M2-T59). Pictures, not
    /// text: no image holds a word or a logo, the app draws every label. Screens use these
    /// constants with `Image(decorative:)` (the art is decoration; a control around an icon has
    /// its own accessibility label) and `.allowsHitTesting(false)`.
    ///
    /// Layering of the shelf scene, bottom to top: `shelfBack`, `bagShadow`, the bags, `shelfFront`.
    /// The numbers are in pixels of the 1200 px wide shelf (`Scene`; `HomeSceneLayout` turns them
    /// into points).
    enum Art {
        /// Dark brown veined marble, the page background (portrait, JPEG).
        static let marble = "TitleMarble"
        /// The top surface of the shelf board.
        static let shelfBack = "TitleShelfBack"
        /// The front edge of the board; it overlaps the back layer and hides the bags' feet.
        static let shelfFront = "TitleShelfFront"
        static let bagKraft = "TitleBagKraft"
        static let bagBlack = "TitleBagBlack"
        static let bagCream = "TitleBagCream"
        /// A soft contact shadow under one bag.
        static let bagShadow = "TitleBagShadow"
        /// The calm dark pill (Cup Shot); cream text.
        static let pillDark = "TitlePillDark"
        /// The bright amber pill (Add Brew); dark espresso text.
        static let pillAmber = "TitlePillAmber"

        /// Line icons, 256 px square, drawn in one colour.
        static let iconSettings = "IconSettings"
        static let iconStatistics = "IconStatistics"
        static let iconStatisticsCream = "IconStatisticsCream"
        static let iconScan = "IconScan"
        static let iconScanDark = "IconScanDark"
        static let iconBeanAmber = "IconBeanAmber"
        static let iconBeanCream = "IconBeanCream"
        static let iconGallery = "IconGallery"
        static let iconCupShot = "IconCupShot"
        static let iconAddBrew = "IconAddBrew"

        /// Every name with the pixel size of its image (`scripts/art/README.md`).
        static let sizes: [(name: String, width: Int, height: Int)] = [
            (marble, 860, 1864),
            (shelfBack, 1200, 60), (shelfFront, 1200, 50),
            (bagKraft, 250, 340), (bagBlack, 250, 340), (bagCream, 250, 340),
            (bagShadow, 340, 70),
            (pillDark, 700, 180), (pillAmber, 700, 180),
            (iconSettings, 256, 256), (iconStatistics, 256, 256), (iconStatisticsCream, 256, 256),
            (iconScan, 256, 256), (iconScanDark, 256, 256), (iconBeanAmber, 256, 256),
            (iconBeanCream, 256, 256), (iconGallery, 256, 256), (iconCupShot, 256, 256),
            (iconAddBrew, 256, 256)
        ]

        /// The standing line of the shelf scene, in pixels of the 1200 px wide shelf
        /// (docs/design/title-screen-look.md).
        enum Scene {
            static let width = 1200.0
            static let height = 384.0
            static let backHeight = 60.0
            static let frontHeight = 50.0
            /// The front layer starts at this y; it overlaps the back layer by 10.
            static let frontTop = 50.0
            /// The bags' feet, on the back layer (0.933 of its height).
            static let bagBase = 56.0
            static let shadowWidth = 340.0
            static let shadowHeight = 70.0
            /// The shadow's top, with its centre under the bag.
            static let shadowTop = 19.0
            /// A bag's base stays at least this far from either end.
            static let endInset = 110.0
            /// The bag art (all three bags share this size).
            static let bagWidth = 250.0
            static let bagHeight = 340.0
            /// The gap between two tiles on the shelf.
            static let tileGap = 30.0
            /// The scene may take at most this share of the screen's height (M2-T59, owner: 20 %).
            static let maxScreenHeightFraction = 0.20
            /// The plain area of a bag that the app writes the bag's name on, as fractions of the bag
            /// (pixels 80 to 200 by 140 to 280 of 250 by 340; inside the label of the kraft and the
            /// black bag, on the body of the cream bag). The worst pixel under it is measured by
            /// `scripts/check-ios-colours.mjs`.
            static let labelX = 76.0 / 250.0
            static let labelY = 132.0 / 340.0
            static let labelWidth = 132.0 / 250.0
            static let labelHeight = 156.0 / 340.0
        }

        /// The pill art is 700 by 180 pixels with round ends; its straight middle, which fills
        /// any button, is the pixels 90 to 610 (`TitlePillArt`).
        enum Pill {
            static let width = 700.0
            static let height = 180.0
            static let endWidth = 90.0
            static var middleWidth: Double { width - 2 * endWidth }
        }
    }
}
