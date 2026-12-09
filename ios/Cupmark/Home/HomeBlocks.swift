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
    /// "Your week" (M14-T20, ADR 0089): the person's own numbers of the last seven days; a tap opens Statistics.
    case yourWeek
    /// The nearby strips, or the tile that offers them, with "More Artisans" and the globe (M7-T124).
    case nearby
    /// The day's coffees (ADR 0073); the section shows nothing while there are none.
    case newToday
    /// "Community": the rankings and community numbers (M7-T124).
    case community
    /// The row "Your Brew Shots", which opens the Gallery (M14-T20; the grid of photos left the title screen).
    case brewShots
    /// The row "All bags", which opens the full list including the finished bags (M14-T20).
    case allBags
}

/// Which blocks the home screen shows, as a pure function of what the person has (M14-T13).
///
/// With no bag and no brew the screen is one invitation and "Highlight of the day": Add Brew, "Your week", the nearby
/// strips, the community and the rows to the Brew Shots and all bags have nothing to act on yet, so they are not in the
/// layout. With the first bag everything appears in the fixed order of ADR 0089.
enum HomeBlocks {
    /// Every block of a home screen in use, in order.
    static let all: [HomeBlock] = [.shelf, .addBrew, .yourWeek, .nearby, .newToday, .community, .brewShots, .allBags]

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
