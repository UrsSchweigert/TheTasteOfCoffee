import Foundation

/// One block of the home screen, top to bottom (M14-T13, review N7). The sync notes, the scanned bags to check and
/// the trial banner are not blocks: they stand above the shelf whenever there is something to say.
enum HomeBlock: Hashable, Sendable {
    /// The shelf scene with the one large invitation "Add your first bag" in the place of the bags.
    case firstBagInvitation
    /// The shelf scene: the "Add a bag" tile and the bags.
    case shelf
    /// The Add Brew pill, with the Brew Shot pill while a brew is recent.
    case addBrew
    /// The nearby strips, or the tile that offers them, with "More Artisans" and the globe (M7-T124).
    case nearby
    /// The day's coffees (ADR 0073); the section shows nothing while there are none.
    case newToday
    /// "Community": the rankings and community numbers (M7-T124).
    case community
    /// "Your bags" with its finished sub-group, or the note of an empty shelf.
    case yourBags
    /// "Your Brew Shots" with the Gallery link.
    case brewShots
}

/// Which blocks the home screen shows, as a pure function of what the person has (M14-T13).
///
/// With no bag and no brew the screen is one invitation and "New today": Add Brew, the nearby strips, the community, "Your
/// bags", the Brew Shots and their explanatory notes have nothing to act on yet, so they are not in the layout. With
/// the first bag everything appears as before.
enum HomeBlocks {
    /// Every block of a home screen in use, in order.
    static let all: [HomeBlock] = [.shelf, .addBrew, .nearby, .newToday, .community, .yourBags, .brewShots]

    /// The first-run home screen: the invitation and "New today".
    static let firstRun: [HomeBlock] = [.firstBagInvitation, .newToday]

    static func isFirstRun(bagCount: Int, brewCount: Int) -> Bool {
        bagCount <= 0 && brewCount <= 0
    }

    /// The blocks for `bagCount` bags (current and finished) and `brewCount` brews on the device.
    static func list(bagCount: Int, brewCount: Int) -> [HomeBlock] {
        isFirstRun(bagCount: bagCount, brewCount: brewCount) ? firstRun : all
    }
}
