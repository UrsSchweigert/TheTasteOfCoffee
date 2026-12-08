import Observation
import SwiftUI

/// Pushes "Browse roasters" (M7-T85, M7-T86): the pick flow's country and roaster lists in a read-only mode.
struct BrowseRoastersRoute: Hashable {}

/// Which rows of the title screen's Explore section show (M7-T85, ADR 0070 points 2.2 and 2.4).
///
/// - "Browse roasters" and "Artisan Roasters" need the CoffeeDB lookup: they show only while `GET /roaster_countries`
///   answered `ok` with at least one country, the pick flow's rule (`CataloguePickEntry`) and its session answer, so no
///   second request is made. `not_available`, an error, no network or no answer within 8 seconds hide them, and
///   nothing waits for the answer: the section starts with the community row only.
/// - "Rankings and community numbers" is always shown; its locked state for free and expired users is Explore's own.
@MainActor
@Observable
final class ExploreSectionModel {
    /// Whether the "Artisan Roasters" screen exists in this build (M7-T88 built it).
    static let hasNearMeScreen = true

    private let entry: CataloguePickEntry

    init(entry: CataloguePickEntry = CataloguePickEntry()) {
        self.entry = entry
    }

    var showsBrowse: Bool {
        entry.isOffered
    }

    var showsNearMe: Bool {
        entry.isOffered && ExploreSectionModel.hasNearMeScreen
    }

    /// The parts of the one lookup row (M7-T97): "Artisan Roasters" and the globe "Explore all". The row hides when
    /// neither shows; a part that does not show leaves the full width to the other.
    var rowParts: ExploreRowParts {
        ExploreRowParts(showsNearMe: showsNearMe, showsAll: showsBrowse)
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

/// The two parts of the lookup row in the Explore section (M7-T97, owner request of 2026-12-07): about 80% of the
/// width for "Artisan Roasters", about 20% for the globe "Explore all", each at least 44 pt wide.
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

/// The Explore section of the title screen (M7-T85): a header and card rows, between the nearby strips and "Your bags".
/// Identifiers: `home-explore-header`, `home-explore-near` (the 80% part), `home-explore-browse` (the globe),
/// `home-explore-community`.
struct ExploreSection: View {
    let model: ExploreSectionModel
    @Environment(\.rootNavigationPath) private var rootPath

    var body: some View {
        Section {
            ThemeSectionHeader(title: L10n.homeExploreHeader, titleStyle: .title3, singleLine: true)
                .accessibilityIdentifier("home-explore-header")
                .marbleRow(horizontal: 0)
        }
        if model.rowParts.isShown {
            Section {
                lookupRow
            }
            .cardRow()
            .listRowInsets(EdgeInsets())
        }
        Section {
            // Paid: the community's numbers and the rankings. Open to everyone; the screen shows the locked state with
            // the paywall entry to a user without paid access (M4-T25, unchanged).
            NavigationLink(value: ExploreRoute()) {
                row(title: L10n.homeExploreCommunity, icon: Theme.Art.iconGroup)
            }
            .accessibilityIdentifier("home-explore-community")
        }
        .cardRow()
    }

    /// One row, two buttons (M7-T97): "Artisan Roasters" and the globe "Explore all", a thin divider between them.
    private var lookupRow: some View {
        ExploreRowLayout(parts: model.rowParts) {
            if model.rowParts.showsNearMe {
                Button {
                    rootPath?.wrappedValue.append(NearMeRoute())
                } label: {
                    row(title: L10n.homeExploreNear, icon: Theme.Art.iconSeal)
                        .padding(.horizontal, 16)
                        .minimumTapTarget()
                }
                .buttonStyle(.borderless)
                .foregroundStyle(Theme.textPrimary)
                .accessibilityIdentifier("home-explore-near")
            }
            if model.rowParts.showsAll {
                Button {
                    rootPath?.wrappedValue.append(BrowseRoastersRoute())
                } label: {
                    Label {
                        Text(L10n.homeExploreAll)
                    } icon: {
                        Image(systemName: "globe")
                            .font(.title3)
                    }
                    .labelStyle(.iconOnly)
                    .accentText()
                    .frame(maxWidth: .infinity, minHeight: ExploreRowParts.minimumSide, maxHeight: .infinity)
                    .minimumTapTarget()
                }
                .buttonStyle(.borderless)
                .overlay(alignment: .leading) {
                    Rectangle()
                        .fill(Theme.textSecondary.opacity(0.35))
                        .frame(width: 1)
                        .padding(.vertical, 8)
                        .accessibilityHidden(true)
                }
                .accessibilityLabel(Text(L10n.homeExploreAllAccessibility))
                .accessibilityIdentifier("home-explore-browse")
            }
        }
    }

    private func row(title: LocalizedStringKey, icon: String) -> some View {
        Label {
            Text(title)
                .frame(maxWidth: .infinity, alignment: .leading)
        } icon: {
            ThemeRowIcon(icon: icon)
        }
        .frame(minHeight: 44)
    }
}
