import Foundation

extension Theme {
    /// The one-colour icons of `Assets.xcassets` (M14-T42, `docs/design/icon-system.md`): every `Icon*` image set is a
    /// template (its `Contents.json` says so), so the colour is never in the file. Drawn only by `ThemeIcon`; a raw
    /// `"Icon..."` string appears only here. One drawing per concept: no colour or appearance in a name.
    enum Icon: String, CaseIterable, Sendable {
        case addBrew = "IconAddBrew"
        case bookmarkFill = "IconBookmarkFill"
        case bean = "IconBean"
        case clear = "IconClear"
        case clock = "IconClock"
        case coffeeHouse = "IconCoffeeHouse"
        case cloudIssue = "IconCloudIssue"
        case cloudSlash = "IconCloudSlash"
        case cupShot = "IconCupShot"
        case deleteAccount = "IconDeleteAccount"
        case gallery = "IconGallery"
        case group = "IconGroup"
        case hand = "IconHand"
        case hourglass = "IconHourglass"
        case list = "IconList"
        case lock = "IconLock"
        case play = "IconPlay"
        case reset = "IconReset"
        case roasterMark = "IconRoasterMark"
        case scan = "IconScan"
        case seal = "IconSeal"
        case settings = "IconSettings"
        case share = "IconShare"
        case signOut = "IconSignOut"
        case star = "IconStar"
        case starFill = "IconStarFill"
        case statistics = "IconStatistics"
        case stop = "IconStop"
        case trash = "IconTrash"
        case warning = "IconWarning"
    }

    /// The marks that are never recoloured, redrawn or stretched (`Brand*` image sets, original rendering).
    enum Brand: String, CaseIterable, Sendable {
        /// The app icon at 256 pt, for the title screen's top row (an app icon set cannot be drawn by name).
        case appBean = "BrandAppBean"
        /// The coffeeDB mark as supplied (white, 3x only; `ios/README.md` has the licence note).
        case coffeeDBMarkWhite = "BrandCoffeeDBMarkWhite"
        /// The handwritten signature that stands for the app's name where it is a title (M14-T51; drawn only by
        /// `BrandSignatureView`). White strokes on transparent, 852 by 324 px, the picture as it is.
        case signature = "BrandSignature"

        /// The pixel size of each file: the app bean 256 square, the signature 852 by 324; the coffeeDB mark is checked by
        /// `ThemeArtTests` only to load.
        static let sizes: [(name: String, width: Int, height: Int)] = [(appBean.rawValue, 256, 256), (signature.rawValue, 852, 324)]
    }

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
        /// Light maple wood (1024x1024, JPEG; dark roast oak before M14-T79), the background and frame of the brew drawer (M14-T69). Seamless: it
        /// tiles without a seam (made with `scripts/art` tooling, ADR 0032 addendum 2026-12-13).
        static let drawerWood = "DrawerWood"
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
        /// The grain of a bag's silhouette while its look is made (M14-T64): a 128 px tile of white speckles, the noise in
        /// its alpha, drawn as a template in `Theme.busy` (`GhostGrain`, `Theme.swift`). Generated once with a fixed seed.
        static let ghostGrain = "GhostGrain"

        /// Every name with the pixel size of its image (`scripts/art/README.md`).
        private static let titleSizes: [(name: String, width: Int, height: Int)] = [
            (marble, 860, 1864),
            (shelfBack, 1200, 60), (shelfFront, 1200, 50),
            (bagKraft, 250, 340), (bagBlack, 250, 340), (bagCream, 250, 340),
            (bagShadow, 340, 70),
            (pillDark, 700, 180), (pillAmber, 700, 180),
            (ghostGrain, 128, 128)
        ]

        /// The roast photos behind the nearby tiles (M2-T89): `NearbyRoast01` to `NearbyRoast50`, close-ups of the roasting
        /// process, chosen from a place's name by `NearbyRules.backgroundIndex` (index 0 is `NearbyRoast01`). Not in `sizes`:
        /// they are 640x320 photographs, checked by `ThemeArtTests` to load and by `scripts/ios-scripts.test.mjs`
        /// to exist.
        static let nearbyRoastCount = 50

        /// The image set name of a roast photo; an index outside 0 to 49 is brought into range.
        static func nearbyRoast(_ index: Int) -> String {
            let wrapped = ((index % nearbyRoastCount) + nearbyRoastCount) % nearbyRoastCount
            return String(format: "NearbyRoast%02d", wrapped + 1)
        }

        /// Every name with the pixel size of its image: the title screen set and the brand marks. The `Icon*` sets are
        /// vector templates (M14-T43, `art/icons/`) and have no pixel size; `ThemeArtTests` checks that each loads as a
        /// template image.
        static let sizes: [(name: String, width: Int, height: Int)] = titleSizes + Theme.Brand.sizes

        /// The standing line of the shelf scene, in pixels of the 1200 px wide shelf
        /// (docs/design/title-screen-look.md).
        enum Scene {
            static let width = 1200.0
            /// The scene's height with the bags at the art's own size (M2-T59); the drawn scene is `sceneHeight`.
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
            /// Tiles on one shelf page (M2-T107, owner: three, the scan tile counts on the first page).
            static let tilesPerPage = 3
            /// The space between the shelf's end and the first tile of a page, and between the last tile and
            /// the other end: the same on both sides (M2-T107; M2-T100 had 55 on the left only).
            static let endInset = 60.0
            /// The gap between two tiles on the shelf (M2-T107: 40, it was 30).
            static let tileGap = 40.0
            /// The bag art's own size in pixels (all three bags share it); `ThemeArtTests` pins it to the images.
            static let bagWidth = 250.0
            static let bagHeight = 340.0
            /// The width a tile is drawn at: three tiles, two gaps and two end insets fill the 1200 px of the
            /// shelf, (1200 - 2 x 60 - 2 x 40) / 3 = 333.3 px, a third more than the art's 250 (M2-T107).
            static var tileWidth: Double { (width - 2 * endInset - Double(tilesPerPage - 1) * tileGap) / Double(tilesPerPage) }
            /// How much larger than the art's own size a tile is drawn (4/3); the height follows the art's ratio.
            static var tileFactor: Double { tileWidth / bagWidth }
            static var tileHeight: Double { bagHeight * tileFactor }
            /// The height of the scene when the tiles are `tileHeight` high: the back layer starts
            /// `bagBase` above the tiles' feet, the front layer ends the scene. With the art's own size
            /// this is `height` (340 - 56 + 100 = 384); with the larger tiles 497.3. The shelf layers keep
            /// their pixel size: the shelf only stands lower.
            static var sceneHeight: Double { tileHeight - bagBase + frontTop + frontHeight }
            /// The scene may take at most this share of the screen's height (M2-T59, owner: 20 %).
            static let maxScreenHeightFraction = 0.20
            /// The plain area of a bag that the app writes the bag's name on, as fractions of the bag
            /// (pixels 76 to 208 by 132 to 288 of 250 by 340; inside the label of the kraft and the
            /// black bag, on the body of the cream bag). The worst pixel under it is measured by
            /// `scripts/check-ios-colours.mjs`.
            static let labelX = 76.0 / 250.0
            static let labelY = 132.0 / 340.0
            static let labelWidth = 132.0 / 250.0
            static let labelHeight = 156.0 / 340.0
            /// The label with the package's front (M2-T156), in pixels of the 250 by 340 bag art: x, y, width and
            /// height, and of it the cream strip at the bottom with the name and the score.
            static let photoLabel = (x: 60.0, y: 70.0, width: 166.0, height: 242.0)
            static let photoStripHeight = 66.0
            /// The plain cream label of a bag in its package's colour without a photo label (M2-T156), in the same
            /// pixels: it covers the printed label of the black art and holds the name's area above.
            static let colourLabel = (x: 66.0, y: 121.0, width: 154.0, height: 178.0)
            /// The bands of the second colour at the top and bottom of that label.
            static let colourBandTop = 10.0
            static let colourBandBottom = 6.0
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
