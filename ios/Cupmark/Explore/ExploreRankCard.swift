import SwiftUI

/// One place of a ranking as a card (ADR 0098, docs/design/community-on-your-bags.md section 3): the picture on the
/// left, then the rank, the coffee's name, the maker, and the community's overall with the number of raters. Community
/// numbers only: the card never shows the person's own score, whether or not the coffee is on their shelf.
///
/// The picture is the curated one, else the stored Open Food Facts one, else the stock bag; none is requested in Low Data
/// Mode (the loader answers nothing then), and nothing is stored. At the accessibility text sizes the picture shrinks
/// first (to 40 points), then moves above the text. Name and maker are catalogue text: `Text(verbatim:)` only.
struct ExploreRankCard: View {
    let row: RankingRow
    let title: String
    let maker: String?
    let imageID: String?
    let pictures: CataloguePictureLoader?
    @Environment(\.locale) private var locale
    @Environment(\.dynamicTypeSize) private var dynamicTypeSize
    @ScaledMetric(relativeTo: .body) private var pictureWidth: CGFloat = 56
    @State private var picture: UIImage?

    private static let smallestPictureWidth: CGFloat = 40
    private static let pictureAspect: CGFloat = 1.36

    var body: some View {
        Group {
            if dynamicTypeSize.isAccessibilitySize {
                VStack(alignment: .leading, spacing: 10) {
                    pictureView(width: Self.smallestPictureWidth)
                    texts
                }
            } else {
                HStack(alignment: .center, spacing: 12) {
                    pictureView(width: min(pictureWidth, 84))
                    texts
                }
            }
        }
        .padding(HomeColumn.contentPadding)
        .frame(maxWidth: .infinity, minHeight: 44, alignment: .leading)
        .themeCard(cornerRadius: HomeColumn.cornerRadius)
        .contentShape(Rectangle())
        .task(id: imageID) {
            guard let pictures, let imageID else {
                picture = nil
                return
            }
            picture = pictures.cachedImage(for: imageID, maxPixelSize: 240)
            if picture == nil {
                picture = await pictures.image(for: imageID, maxPixelSize: 240)
            }
        }
    }

    private var texts: some View {
        VStack(alignment: .leading, spacing: 2) {
            HStack(alignment: .firstTextBaseline, spacing: 8) {
                Text(verbatim: row.rank.formatted(.number.locale(locale)))
                    .font(.headline)
                    .monospacedDigit()
                    .accentText()
                Text(verbatim: title)
                    .font(.headline)
                    .foregroundStyle(Theme.textPrimary)
                    .fixedSize(horizontal: false, vertical: true)
            }
            if let maker {
                Text(verbatim: maker)
                    .font(.subheadline)
                    .secondaryText()
                    .fixedSize(horizontal: false, vertical: true)
            }
            Text(verbatim: community)
                .font(.subheadline.weight(.semibold))
                .monospacedDigit()
                .foregroundStyle(Theme.textPrimary)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }

    /// `4.2 (23)`, or `4.2` when the server sent no count.
    private var community: String {
        let score = row.overall.formatted(StatisticsRules.meanStyle().locale(locale))
        guard let raters = row.raters else {
            return score
        }
        return L10n.homeCommunityTagValue(score, raters.formatted(.number.locale(locale)))
    }

    @ViewBuilder
    private func pictureView(width: CGFloat) -> some View {
        Group {
            if let picture {
                Image(uiImage: picture)
                    .resizable()
                    .scaledToFill()
            } else {
                Image(decorative: HomeBagArt.names[(row.rank - 1) % HomeBagArt.names.count])
                    .resizable()
                    .scaledToFit()
            }
        }
        .frame(width: width, height: width * Self.pictureAspect)
        .clipShape(RoundedRectangle(cornerRadius: 6, style: .continuous))
        .accessibilityHidden(true)
    }
}
