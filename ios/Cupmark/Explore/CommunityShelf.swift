import Observation
import SwiftUI

/// One bag of the small shelf in "Community" (M7-T127): the server's bean, its place and overall mean, and the name,
/// maker and picture read with it. Server and catalogue text is shown verbatim only. Nothing is stored.
struct CommunityShelfBag: Identifiable, Equatable, Sendable {
    let rank: Int
    let beanID: String
    let overall: Double
    let title: String
    let maker: String?
    let imageID: String?

    var id: String { beanID }

    /// A stock bag per place, as the "New today" cards have one.
    var artName: String {
        HomeBagArt.names[(rank - 1) % HomeBagArt.names.count]
    }
}

/// The best community coffees on the title screen (M7-T127): the first places of `GET /rankings` without a filter, for a
/// user with paid access only. Without it nothing is asked. An empty, stale or failed answer shows nothing; so does a
/// bean that cannot be read. The server leaves hidden and blocked beans and beans with too few raters out of the
/// ranking; the device counts nothing and never reorders.
@MainActor
@Observable
final class CommunityShelfModel {
    static let maximumBags = 5
    /// An answer is kept this long, so returning to the title screen asks nothing again.
    static let maximumAge: TimeInterval = 60 * 60

    private(set) var bags: [CommunityShelfBag] = []
    @ObservationIgnored private var loadedAt: Date?
    @ObservationIgnored private var isLoading = false

    func load(
        entitlement: Entitlement?,
        reader: (any ExploreReading)?,
        owned: [ExploreCoffee],
        vocabulary: VocabularyStore,
        language: VocabularyLanguage,
        mode: SharingMode = .community,
        now: Date = Date()
    ) async {
        // Local-only mode (ADR 0112 point 3): no rankings, no request.
        guard !mode.isLocalOnly, entitlement?.canAddOrEditPaidContent() == true else {
            bags = []
            loadedAt = nil
            return
        }
        guard let reader, !isLoading else {
            return
        }
        if let loadedAt, now.timeIntervalSince(loadedAt) < CommunityShelfModel.maximumAge {
            return
        }
        isLoading = true
        defer {
            isLoading = false
        }
        let scale = Vocabulary.Ranges.scale
        guard
            let page = try? await reader.listRankings(filter: nil, cursor: nil, limit: CommunityShelfModel.maximumBags),
            page.status == .ok,
            page.items.allSatisfy({ item in scale.minimum <= item.overall && item.overall <= scale.maximum })
        else {
            if !Task.isCancelled {
                bags = []
                loadedAt = nil
            }
            return
        }
        var read: [CommunityShelfBag] = []
        for (index, item) in page.items.prefix(CommunityShelfModel.maximumBags).enumerated() {
            guard !Task.isCancelled else {
                return
            }
            guard let id = ResourceID(item.beanId), let bean = try? await reader.getBean(id) else {
                continue
            }
            var summary = ShelfBeanSummary(apiBean: bean)
            summary = summary.withCatalogueRoaster(bean.roaster?.name)
            let own = owned.first { coffee in coffee.beanID == item.beanId }?.title
            let title = own ?? bean.curated?.name ?? summary.title(vocabulary: vocabulary, language: language)
            let maker = bean.curated?.maker ?? summary.maker
            read.append(CommunityShelfBag(
                rank: index + 1,
                beanID: item.beanId,
                overall: item.overall,
                title: title,
                maker: maker == title ? nil : maker,
                imageID: bean.curated?.imageId ?? bean.openFoodFacts?.imageId
            ))
        }
        guard !Task.isCancelled else {
            return
        }
        bags = read
        loadedAt = now
    }
}

extension CommunityShelfBag {
    /// The bag as it stands on the community shelf (M14-T49): the coffee's name and the community score on its label,
    /// what VoiceOver read before ("place, coffee and maker, score").
    func item(locale: Locale) -> HomeShelfBagItem {
        let overall = self.overall.formatted(StatisticsRules.meanStyle().locale(locale))
        let spokenCoffee = [title, maker].compactMap { $0 }.joined(separator: ", ")
        return HomeShelfBagItem(
            id: id,
            title: title,
            score: overall,
            imageID: imageID,
            artName: artName,
            spokenLabel: L10n.exploreRankSpoken(
                rank.formatted(.number.locale(locale)),
                spokenCoffee,
                AccessibilityValue.ofScale(overall, maximum: Vocabulary.Ranges.scale.maximum, locale: locale)
            )
        )
    }
}

/// The community shelf (M7-T127, M14-T49, M14-T54): the best community coffees on pages of the title shelf's board, four
/// to a page, swiped sideways from page to page with page dots under them (owner, 2026-12-10: a paginated swipe shelf,
/// not one long board). A bag opens the coffee's community page. Identifiers: `home-community-shelf` (each page),
/// `home-community-pages`, `home-community-bag`.
struct CommunityShelfBoard: View {
    let bags: [CommunityShelfBag]
    let pictures: CataloguePictureLoader?
    let looks: NewTodayLooks
    let layout: HomeShelfBoardLayout
    @Environment(\.rootNavigationPath) private var rootPath
    @Environment(\.locale) private var locale

    var body: some View {
        HomeShelfPagedBoard(
            layout: layout,
            bags: bags.map { $0.item(locale: locale) },
            looks: looks,
            prefix: "home-community",
            bagIdentifier: "home-community-bag",
            read: pictureReader
        ) { item in
            rootPath?.wrappedValue.append(ExploreBeanRoute(beanID: item.id, title: item.title))
        }
    }

    private var pictureReader: NewTodayLooks.ReadPicture? {
        guard let pictures else {
            return nil
        }
        return { imageID in
            await pictures.data(for: imageID)
        }
    }
}
