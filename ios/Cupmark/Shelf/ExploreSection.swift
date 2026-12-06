import Observation
import SwiftUI

/// Pushes "Browse roasters" (M7-T85, M7-T86): the pick flow's country and roaster lists in a read-only mode.
struct BrowseRoastersRoute: Hashable {}

/// Which rows of the title screen's Explore section show (M7-T85, ADR 0070 points 2.2 and 2.4).
///
/// - "Browse roasters" and "Roasters near me" need the CoffeeDB lookup: they show only while `GET /roaster_countries`
///   answered `ok` with at least one country, the pick flow's rule (`CataloguePickEntry`) and its session answer, so no
///   second request is made. `not_available`, an error, no network or no answer within 8 seconds hide them, and
///   nothing waits for the answer: the section starts with the community row only.
/// - "Rankings and community numbers" is always shown; its locked state for free and expired users is Explore's own.
@MainActor
@Observable
final class ExploreSectionModel {
    /// Whether the "Roasters near me" screen exists in this build. M7-T88 builds it and sets this; until then the row
    /// would lead nowhere, so it stays away.
    static let hasNearMeScreen = false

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

/// The Explore section of the title screen (M7-T85): a header and card rows, between the nearby strips and "Your bags".
/// Identifiers: `home-explore-header`, `home-explore-browse`, `home-explore-near`, `home-explore-community`.
struct ExploreSection: View {
    let model: ExploreSectionModel

    var body: some View {
        Section {
            ThemeSectionHeader(title: L10n.homeExploreHeader, titleStyle: .title3, singleLine: true)
                .accessibilityIdentifier("home-explore-header")
                .marbleRow(horizontal: 0)
        }
        if model.showsBrowse {
            Section {
                NavigationLink(value: BrowseRoastersRoute()) {
                    row(title: L10n.homeExploreBrowse, icon: Theme.Art.iconList)
                }
                .accessibilityIdentifier("home-explore-browse")
            }
            .cardRow()
        }
        if model.showsNearMe {
            Section {
                row(title: L10n.homeExploreNear, icon: Theme.Art.iconSeal)
                    .accessibilityIdentifier("home-explore-near")
            }
            .cardRow()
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
