import Observation
import SwiftUI

/// Pushes "Browse roasters" (M7-T85, M7-T86): the pick flow's country and roaster lists in a read-only mode.
struct BrowseRoastersRoute: Hashable {}

/// What the title screen shows of the roaster lookup and the community (M7-T124, ADR 0070 addendum of 2026-12-08 point 7;
/// it replaced the Explore section of M7-T85).
///
/// - "More Artisans" is always shown: its list works from Apple Maps alone.
/// - The globe needs the CoffeeDB lookup: it shows only while `GET /roaster_countries` answered `ok` with at least one
///   country, the pick flow's rule (`CataloguePickEntry`) and its session answer. Nothing waits for the answer.
/// - "Rankings and community numbers", in its own "Community" section, is always shown; its locked state for free and
///   expired users is the screen's own.
@MainActor
@Observable
final class ExploreSectionModel {
    private let entry: CataloguePickEntry

    init(entry: CataloguePickEntry = CataloguePickEntry()) {
        self.entry = entry
    }

    /// The globe is a locked teaser: a free or expired person whose probe answered 403 (ADR 0093 point 6). It opens the
    /// paywall, and `showsBrowse` is off while it stands.
    private(set) var showsTeaser = false

    func setTeaser(_ shown: Bool) {
        showsTeaser = shown
    }

    /// Paid access came back: the next check asks the server again.
    func reopen() {
        entry.reset()
    }

    var showsBrowse: Bool {
        entry.isOffered && !showsTeaser
    }

    var showsNearMe: Bool {
        true
    }

    /// The parts of the one lookup row (M7-T97): "More Artisans" and the globe "Explore all". A part that does not show
    /// leaves the full width to the other.
    var rowParts: ExploreRowParts {
        ExploreRowParts(showsNearMe: showsNearMe, showsAll: showsBrowse || showsTeaser)
    }

    private var isChecking = false

    /// Asks the server once per opening of the title screen (a repeat keeps the answer, so the rows do not flicker).
    func check(read: CataloguePickEntry.Read?, session: CatalogueSession?, deadline: Duration = CataloguePickEntry.deadline) async {
        guard !isChecking else {
            return
        }
        isChecking = true
        defer {
            isChecking = false
        }
        await entry.checkOnce(read: read, session: session, deadline: deadline)
    }

    /// Asks again when the title screen reappears or the app returns to the foreground, but only if the last check got
    /// no answer (a cold server can take longer than the deadline). A `not_available` or an `ok` is kept, so a
    /// successful answer still costs one request per life of the title screen. One call is at most one request.
    func checkAgainIfUnanswered(read: CataloguePickEntry.Read?, session: CatalogueSession?, deadline: Duration = CataloguePickEntry.deadline) async {
        guard entry.hasAnswered, entry.lastCheckFailed, !isChecking else {
            return
        }
        isChecking = true
        defer {
            isChecking = false
        }
        await entry.check(read: read, session: session, deadline: deadline)
    }
}

/// The two parts of the lookup row of the title screen (M7-T97, owner request of 2026-12-07): about 80% of the
/// width for "More Artisans", about 20% for the globe "Explore all", each at least 44 pt wide.
struct ExploreRowParts: Equatable {
    static let nearShare: CGFloat = 0.8
    static let minimumSide: CGFloat = 44

    let showsNearMe: Bool
    let showsAll: Bool

    var isShown: Bool {
        showsNearMe || showsAll
    }

    /// The widths of the parts in `total` points, the near-me part first; a hidden part is 0.
    func widths(total: CGFloat) -> (near: CGFloat, all: CGFloat) {
        switch (showsNearMe, showsAll) {
        case (true, true):
            let all = max(ExploreRowParts.minimumSide, total * (1 - ExploreRowParts.nearShare))
            return (total - all, all)
        case (true, false):
            return (total, 0)
        case (false, true):
            return (0, total)
        case (false, false):
            return (0, 0)
        }
    }
}

/// Lays the two parts of the lookup row side by side with `ExploreRowParts.widths`; the row is as high as the higher part.
private struct ExploreRowLayout: Layout {
    let parts: ExploreRowParts

    func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) -> CGSize {
        let total = proposal.width ?? 320
        let widths = childWidths(total: total, count: subviews.count)
        var height: CGFloat = ExploreRowParts.minimumSide
        for index in subviews.indices {
            let size = subviews[index].sizeThatFits(ProposedViewSize(width: widths[index], height: nil))
            height = max(height, size.height)
        }
        return CGSize(width: total, height: height)
    }

    func placeSubviews(in bounds: CGRect, proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) {
        let widths = childWidths(total: bounds.width, count: subviews.count)
        var x = bounds.minX
        for index in subviews.indices {
            subviews[index].place(at: CGPoint(x: x, y: bounds.minY), anchor: .topLeading, proposal: ProposedViewSize(width: widths[index], height: bounds.height))
            x += widths[index]
        }
    }

    private func childWidths(total: CGFloat, count: Int) -> [CGFloat] {
        let widths = parts.widths(total: total)
        if count >= 2 {
            return [widths.near, widths.all]
        }
        return [max(widths.near, widths.all)]
    }
}

/// "More Artisans" and the globe (M7-T97, M7-T124), directly under the roaster strip: a navigation row with a second
/// target (M14-T40). One plate, the column's width and radius, around the main part (icon, title, chevron) and, after
/// a thin divider, the globe. At accessibility text sizes the two are two rows, the globe's with its text. Identifiers:
/// `home-explore-near` (the 80% part), `home-explore-browse` (the globe).
struct RoasterLookupRow: View {
    let model: ExploreSectionModel
    @Environment(\.rootNavigationPath) private var rootPath
    @Environment(\.dynamicTypeSize) private var dynamicTypeSize
    @Environment(\.subscriptionStore) private var subscriptionStore
    /// The paywall, opened by the globe while it is a locked teaser.
    @State private var isShowingPaywall = false

    private var teaser: CoffeeDBTeaserModel {
        CoffeeDBTeaserModel(kind: .roasters)
    }

    /// The globe's identifier: its own while it is the locked teaser.
    private var globeIdentifier: String {
        model.showsTeaser ? teaser.identifier : "home-explore-browse"
    }

    /// The globe's tap: the paywall while it is the locked teaser, else the list of countries.
    private func openGlobe() {
        if model.showsTeaser {
            isShowingPaywall = true
        } else {
            rootPath?.wrappedValue.append(BrowseRoastersRoute())
        }
    }

    private var globeLabel: Text {
        model.showsTeaser ? Text(verbatim: teaser.line) : Text(L10n.homeExploreAllAccessibility)
    }

    var body: some View {
        Section {
            if dynamicTypeSize.isAccessibilitySize, model.rowParts.showsNearMe, model.rowParts.showsAll {
                nearButton
                    .homeRowPlate()
                    .homeColumnMarker("home-explore-near")
                    .homeRow(above: .block)
                globeRow
                    .homeRowPlate()
                    .homeColumnMarker(globeIdentifier)
                    .homeRow(above: .item)
            } else {
                lookupRow
                    .homeRowPlate()
                    .homeColumnMarker("home-lookup")
                    .homeRow(above: .block)
            }
        }
    }

    /// One row, two buttons (M7-T97), a thin divider between them.
    private var lookupRow: some View {
        ExploreRowLayout(parts: model.rowParts) {
            if model.rowParts.showsNearMe {
                nearButton
            }
            if model.rowParts.showsAll {
                globeButton
                    .overlay(alignment: .leading) {
                        Rectangle()
                            .fill(Theme.textSecondary.opacity(0.35))
                            .frame(width: 1)
                            .padding(.vertical, 8)
                            .accessibilityHidden(true)
                    }
            }
        }
    }

    private var nearButton: some View {
        Button {
            rootPath?.wrappedValue.append(NearMeRoute())
        } label: {
            HomeRowContent(title: L10n.homeExploreNear, icon: .art(.roasterMark))
                .contentShape(Rectangle())
                .minimumTapTarget()
        }
        .buttonStyle(.plain)
        .accessibilityLabel(Text(L10n.homeExploreNear))
        .accessibilityIdentifier("home-explore-near")
    }

    /// The globe alone, in the slot of 20% (at least 44 pt).
    private var globeButton: some View {
        Button {
            openGlobe()
        } label: {
            Label {
                Text(L10n.homeExploreAll)
            } icon: {
                // The same slot and tint as every row icon (M14-T42); the long press shows it large at accessibility sizes.
                ThemeIcon(.system("globe"), family: .row)
            }
            .labelStyle(.iconOnly)
            .frame(maxWidth: .infinity, minHeight: ExploreRowParts.minimumSide, maxHeight: .infinity)
            .contentShape(Rectangle())
            .minimumTapTarget()
        }
        .buttonStyle(.plain)
        .accessibilityLabel(globeLabel)
        .accessibilityShowsLargeContentViewer {
            globeLabel
        }
        .accessibilityIdentifier(globeIdentifier)
        .sheet(isPresented: $isShowingPaywall) {
            PaywallSheet(store: subscriptionStore, teaser: teaser.line)
        }
    }

    /// The globe's own row at accessibility sizes: the globe and its text, the chevron.
    private var globeRow: some View {
        Button {
            openGlobe()
        } label: {
            HomeRowContent(title: L10n.homeExploreAll, icon: .symbol("globe"))
                .contentShape(Rectangle())
                .minimumTapTarget()
        }
        .buttonStyle(.plain)
        .accessibilityLabel(globeLabel)
        .accessibilityIdentifier(globeIdentifier)
        .sheet(isPresented: $isShowingPaywall) {
            PaywallSheet(store: subscriptionStore, teaser: teaser.line)
        }
    }
}

/// The "Community" section of the title screen (M7-T124, owner 2026-12-08): the paid community numbers and rankings.
/// Above the row stands the small shelf of the best community coffees when there is one (M7-T127).
/// Identifiers: `home-community-header`, `home-community-bag`, `home-explore-community`.
struct CommunitySection: View {
    let shelf: CommunityShelfModel
    let pictures: CataloguePictureLoader?
    let looks: NewTodayLooks
    /// The loading gate's phase of the bags (M14-T48): held behind an empty place of the shelf's height until the
    /// ranking is in. The head and the row are local and appear with the group.
    var shelfPhase: HomeSectionPhase = .shown
    /// Whether the bags are on screen (they fade in with the group, or into their place when they came late).
    var shelfRevealed = true
    var screenWidth: CGFloat = 0
    var screenHeight: CGFloat = 0
    @Environment(\.rootNavigationPath) private var rootPath
    @Environment(\.dynamicTypeSize) private var dynamicTypeSize
    @Environment(\.sharingMode) private var sharingMode

    var body: some View {
        Section {
            HomeSectionHead(title: L10n.homeCommunityHeader, identifier: "home-community-header")
                .homeRow(above: .block)
            if sharingMode.isLocalOnly {
                // Local-only mode (ADR 0112 point 3): no community coffees and no way into the rankings; the short note
                // and its button to the sharing choices stand in their place.
                LocalOnlyNote(identifier: "home-community-local-only")
                    .homeRow(above: .item)
            } else if shelfPhase == .placeholder {
                // The shelf's exact height for the most bags, empty (M14-T48, M14-T49): its board and, with more than one
                // page, the page dots (M14-T54).
                HomePlaceholder(height: CommunitySection.height(layout(.bags(CommunityShelfModel.maximumBags)), bags: CommunityShelfModel.maximumBags))
                    .homeRow(above: .item, horizontal: 0)
            } else if !shelf.bags.isEmpty {
                CommunityShelfBoard(bags: shelf.bags, pictures: pictures, looks: looks, layout: layout(.bags(shelf.bags.count)))
                    .homeRow(above: .item, horizontal: 0)
                    .environment(\.homeRevealed, shelfRevealed)
            }
            // Paid: open to everyone; the screen shows the locked state with the paywall entry to a user without paid
            // access (M4-T25, unchanged).
            if !sharingMode.isLocalOnly {
                HomeNavigationRow(
                    title: L10n.homeExploreCommunity,
                    icon: .art(Theme.Icon.group),
                    identifier: "home-explore-community"
                ) {
                    rootPath?.wrappedValue.append(ExploreRoute())
                }
                .homeRow(above: .item)
            }
        }
    }

    /// The height of the paged community shelf holding `bags` bags.
    static func height(_ layout: HomeShelfBoardLayout, bags: Int) -> CGFloat {
        HomeShelfPages(count: bags, perPage: layout.bagsPerPage).height(board: layout.boardHeight)
    }

    private func layout(_ content: HomeShelfBoardContent) -> HomeShelfBoardLayout {
        HomeShelfBoardLayout(
            bagsPerBoard: HomeShelfBoardLayout.communityBagsPerBoard,
            content: content,
            columnWidth: screenWidth - 2 * HomeColumn.inset,
            screenHeight: screenHeight,
            isAccessibilitySize: dynamicTypeSize.isAccessibilitySize
        )
    }
}
