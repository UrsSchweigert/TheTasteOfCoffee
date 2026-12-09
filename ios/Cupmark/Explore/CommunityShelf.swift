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
        now: Date = Date()
    ) async {
        guard entitlement?.canAddOrEditPaidContent() == true else {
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

/// The shelf: side by side and scrolled sideways at normal text sizes, one under the other at accessibility sizes. A bag
/// opens the coffee's community page. Identifier: `home-community-bag`.
struct CommunityShelfRow: View {
    let bags: [CommunityShelfBag]
    let pictures: CataloguePictureLoader?
    let looks: NewTodayLooks
    @Environment(\.rootNavigationPath) private var rootPath
    @Environment(\.dynamicTypeSize) private var dynamicTypeSize
    @Environment(\.locale) private var locale
    @ScaledMetric(relativeTo: .footnote) private var cardWidth: CGFloat = 112

    var body: some View {
        if dynamicTypeSize.isAccessibilitySize {
            VStack(spacing: HomeColumn.tileGap) {
                ForEach(bags) { bag in
                    button(bag)
                }
            }
            .padding(.horizontal, HomeColumn.inset)
        } else {
            ScrollView(.horizontal, showsIndicators: false) {
                HStack(alignment: .top, spacing: HomeColumn.tileGap) {
                    ForEach(bags) { bag in
                        button(bag)
                            .frame(width: cardWidth)
                    }
                }
                .padding(.horizontal, HomeColumn.inset)
            }
        }
    }

    private func button(_ bag: CommunityShelfBag) -> some View {
        let overall = bag.overall.formatted(StatisticsRules.meanStyle().locale(locale))
        let spokenCoffee = [bag.title, bag.maker].compactMap { $0 }.joined(separator: ", ")
        return Button {
            rootPath?.wrappedValue.append(ExploreBeanRoute(beanID: bag.beanID, title: bag.title))
        } label: {
            card(bag, overall: overall)
                .minimumTapTarget()
        }
        .buttonStyle(.borderless)
        .accessibilityLabel(Text(verbatim: L10n.exploreRankSpoken(
            bag.rank.formatted(.number.locale(locale)),
            spokenCoffee,
            AccessibilityValue.ofScale(overall, maximum: Vocabulary.Ranges.scale.maximum, locale: locale)
        )))
        .accessibilityIdentifier("home-community-bag")
        .task(id: bag.imageID) {
            guard let pictures else {
                return
            }
            await looks.load(bag.imageID) { imageID in
                await pictures.data(for: imageID)
            }
        }
    }

    private func card(_ bag: CommunityShelfBag, overall: String) -> some View {
        let stacked = dynamicTypeSize.isAccessibilitySize
        let layout = stacked
            ? AnyLayout(HStackLayout(alignment: .center, spacing: 12))
            : AnyLayout(VStackLayout(alignment: .center, spacing: 6))
        let scene = HomeSceneLayout.Scene.self
        let figure = HomeSceneLayout(bagWidth: NewTodayCardView.artHeight * CGFloat(scene.tileWidth / scene.tileHeight))
        return layout {
            BagFigure(choice: looks.choice(imageID: bag.imageID, art: bag.artName), layout: figure, photo: looks.photo(imageID: bag.imageID))
                .accessibilityHidden(true)
            VStack(alignment: stacked ? .leading : .center, spacing: 2) {
                Text(verbatim: bag.title)
                    .font(.footnote.weight(.semibold))
                    .foregroundStyle(Theme.textPrimary)
                    .lineLimit(stacked ? nil : 3)
                if let maker = bag.maker {
                    Text(verbatim: maker)
                        .font(.caption)
                        .secondaryText()
                        .lineLimit(stacked ? nil : 2)
                }
                Text(verbatim: overall)
                    .font(.footnote.weight(.semibold))
                    .monospacedDigit()
                    .accentText()
            }
            .fixedSize(horizontal: false, vertical: true)
            .multilineTextAlignment(stacked ? .leading : .center)
            .frame(maxWidth: .infinity, alignment: stacked ? .leading : .center)
        }
        .padding(8)
        .frame(maxWidth: .infinity, alignment: .top)
        .themeCard(cornerRadius: HomeColumn.cornerRadius)
        .contentShape(RoundedRectangle(cornerRadius: HomeColumn.cornerRadius, style: .continuous))
    }
}
