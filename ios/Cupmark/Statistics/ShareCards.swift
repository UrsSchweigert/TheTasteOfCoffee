import SwiftUI
import UIKit

// The share images (M12-T25, ADR 0083 point g, ADR 0058, ADR 0044): the yearly review from "Your coffee year" and a rating
// card from a rated catalogue coffee. Each image is made on the phone with `ImageRenderer` and handed to the system share
// sheet; nothing is uploaded, nothing is typed, and no tracking link is in it, only a small app mark.
//
// The image models hold only vocabulary labels, numbers and the catalogue's own coffee and maker name. They never take the
// person's own name or maker for a bag (ADR 0058), a private note (ADR 0044) or a photo: the factories read the catalogue
// name of a summary only when the bean is a catalogue coffee, and the catalogue's roaster, never the own maker
// (`ShareCardsTests` checks the fields of every model).

/// One score on a card: the criterion's vocabulary label and the person's own mean.
struct ShareCardScore: Hashable, Sendable {
    let label: String
    let value: Double
}

/// What the yearly review image shows.
struct YearReviewCard: Hashable, Sendable {
    /// The best bag of one method: the method's label, the catalogue coffee's name (nil for a coffee the person described
    /// or named themselves), the bean's attribute labels and the mean overall.
    struct Best: Hashable, Sendable {
        let methodLabel: String
        let catalogueCoffeeName: String?
        let attributeLabels: [String]
        let overall: Double
    }

    let year: Int
    let cups: Int
    /// Twelve numbers, January first.
    let monthCups: [Int]
    let best: [Best]
    /// The top of the rating scale, for "4.5 of 5".
    let scaleMaximum: Double
}

/// What the rating card image shows: a catalogue coffee and the person's own rating of it.
struct RatingCard: Hashable, Sendable {
    let catalogueCoffeeName: String
    /// The catalogue's roaster, when the screen read it; never the person's own maker.
    let catalogueMakerName: String?
    let attributeLabels: [String]
    /// The person's mean overall, nil while no rated brew scores it.
    let overall: Double?
    /// The other criteria with a mean, in vocabulary order.
    let scores: [ShareCardScore]
    let ratedBrews: Int
    let scaleMaximum: Double
}

/// The labels the factories need, from the vocabulary in the person's language.
struct ShareCardLabels {
    let method: (Vocabulary.Method) -> String
    let criterion: (Vocabulary.Criterion) -> String
    let attribute: (BeanAttributeRow) -> String

    init(
        method: @escaping (Vocabulary.Method) -> String,
        criterion: @escaping (Vocabulary.Criterion) -> String,
        attribute: @escaping (BeanAttributeRow) -> String
    ) {
        self.method = method
        self.criterion = criterion
        self.attribute = attribute
    }

    init(vocabulary: VocabularyStore, language: VocabularyLanguage) {
        self.init(
            method: { (try? vocabulary.label(for: $0, language: language)) ?? $0.rawValue },
            criterion: { (try? vocabulary.label(for: $0, language: language)) ?? $0.rawValue },
            attribute: { row in (try? vocabulary.label(namespace: row.field.namespace, id: row.valueID, language: language)) ?? row.valueID }
        )
    }
}

extension ShelfBeanSummary {
    /// The coffee's name as the catalogue (CoffeeDB) has it, for an image: nil unless the bean is a catalogue coffee. The
    /// person's own name never reaches an image (ADR 0058).
    var shareableCatalogueName: String? {
        isCatalogueCoffee ? name : nil
    }

    /// The catalogue's roaster, for an image: never the person's own maker.
    var shareableCatalogueMaker: String? {
        isCatalogueCoffee ? catalogueRoaster : nil
    }
}

extension YearReviewCard {
    /// The card of `year`: its cups per month and the best bag per method, with labels only.
    static func make(_ year: CoffeeYear, labels: ShareCardLabels) -> YearReviewCard {
        YearReviewCard(
            year: year.year,
            cups: year.cups,
            monthCups: year.months.map(\.cups),
            best: year.bestBags.map { best in
                Best(
                    methodLabel: labels.method(best.method),
                    catalogueCoffeeName: best.bag.summary.shareableCatalogueName,
                    attributeLabels: best.bag.summary.attributes.map(labels.attribute),
                    overall: best.score.mean
                )
            },
            scaleMaximum: RatingScale.shownScale.maximum
        )
    }
}

extension RatingCard {
    /// The card of a bag: nil unless the bean is a catalogue coffee with a name and the bag has a rated brew.
    static func make(summary: ShelfBeanSummary, averages: CoffeeAverages, labels: ShareCardLabels) -> RatingCard? {
        guard let name = summary.shareableCatalogueName, !averages.isEmpty, !averages.rows.isEmpty else { return nil }
        return RatingCard(
            catalogueCoffeeName: name,
            catalogueMakerName: summary.shareableCatalogueMaker,
            attributeLabels: summary.attributes.map(labels.attribute),
            overall: averages.overall?.mean,
            scores: averages.rows.filter { $0.criterion != .overall }.map { ShareCardScore(label: labels.criterion($0.criterion), value: $0.mean) },
            ratedBrews: averages.ratedBrews,
            scaleMaximum: RatingScale.shownScale.maximum
        )
    }
}

// MARK: - The images

/// The fixed look of a share image: cream on espresso (the pairing of the title bar, 13.45:1), the same in both
/// appearances, a fixed width and a fixed text size so the image does not follow the phone's settings.
enum ShareCardLayout {
    static let width: CGFloat = 360
    static let padding: CGFloat = 24
    static let scale: CGFloat = 3
}

/// The yearly review image.
struct YearReviewImageView: View {
    let card: YearReviewCard
    let locale: Locale

    var body: some View {
        VStack(alignment: .leading, spacing: 16) {
            Text(verbatim: L10n.shareYearTitle)
                .font(.headline)
            Text(verbatim: card.year.formatted(.number.grouping(.never).locale(locale)))
                .font(Theme.titleFont(.largeTitle))
            Text(verbatim: L10n.shareYearCups(card.cups.formatted(.number.locale(locale))))
                .font(.title3)
            monthBars
            ForEach(Array(card.best.enumerated()), id: \.offset) { _, best in
                VStack(alignment: .leading, spacing: 2) {
                    Text(verbatim: best.methodLabel)
                        .font(.subheadline.weight(.semibold))
                    if let name = best.catalogueCoffeeName {
                        Text(verbatim: name)
                            .font(.subheadline)
                    }
                    if !best.attributeLabels.isEmpty {
                        Text(verbatim: CatalogueBrowse.line(best.attributeLabels))
                            .font(.footnote)
                    }
                    Text(verbatim: L10n.shareScoreOf(best.overall.formatted(StatisticsRules.meanStyle().locale(locale)), card.scaleMaximum.formatted(.number.locale(locale))))
                        .font(.footnote)
                }
            }
            ShareCardMark()
        }
        .shareCardFrame()
    }

    /// Twelve bars of cups per month, decorative.
    private var monthBars: some View {
        let top = max(card.monthCups.max() ?? 0, 1)
        return HStack(alignment: .bottom, spacing: 4) {
            ForEach(Array(card.monthCups.enumerated()), id: \.offset) { _, cups in
                RoundedRectangle(cornerRadius: 2)
                    .fill(Theme.cream.opacity(cups == 0 ? 0.25 : 0.9))
                    .frame(height: max(4, 60 * CGFloat(cups) / CGFloat(top)))
                    .frame(maxWidth: .infinity)
            }
        }
        .frame(height: 60, alignment: .bottom)
    }
}

/// The rating card image.
struct RatingCardImageView: View {
    let card: RatingCard
    let locale: Locale

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            Text(verbatim: L10n.shareRatingTitle)
                .font(.headline)
            Text(verbatim: card.catalogueCoffeeName)
                .font(Theme.titleFont(.title))
            if let maker = card.catalogueMakerName {
                Text(verbatim: maker)
                    .font(.title3)
            }
            if !card.attributeLabels.isEmpty {
                Text(verbatim: CatalogueBrowse.line(card.attributeLabels))
                    .font(.subheadline)
            }
            if let overall = card.overall {
                Text(verbatim: L10n.shareScoreOf(overall.formatted(StatisticsRules.meanStyle().locale(locale)), card.scaleMaximum.formatted(.number.locale(locale))))
                    .font(Theme.titleFont(.largeTitle))
            }
            ForEach(card.scores, id: \.label) { score in
                HStack {
                    Text(verbatim: score.label)
                    Spacer()
                    Text(verbatim: score.value.formatted(StatisticsRules.meanStyle().locale(locale)))
                        .monospacedDigit()
                }
                .font(.subheadline)
            }
            Text(verbatim: L10n.shareRatedBrews(card.ratedBrews.formatted(.number.locale(locale))))
                .font(.footnote)
            ShareCardMark()
        }
        .shareCardFrame()
    }
}

/// The small app mark at the foot of an image: the app's name, no link.
private struct ShareCardMark: View {
    var body: some View {
        Text(L10n.appTitle)
            .font(.footnote.weight(.semibold))
            .frame(maxWidth: .infinity, alignment: .trailing)
            .padding(.top, 8)
    }
}

private extension View {
    func shareCardFrame() -> some View {
        self
            .foregroundStyle(Theme.cream)
            .padding(ShareCardLayout.padding)
            .frame(width: ShareCardLayout.width, alignment: .leading)
            .background(Theme.espresso)
            .environment(\.colorScheme, .dark)
            .dynamicTypeSize(.large)
    }
}

/// Makes a share image of a view on the phone.
@MainActor
enum ShareImageRenderer {
    static func image(of view: some View, locale: Locale) -> UIImage? {
        let renderer = ImageRenderer(content: view.environment(\.locale, locale))
        renderer.scale = ShareCardLayout.scale
        return renderer.uiImage
    }
}

/// A button that shares one image through the system share sheet. The image is made when the button appears and again
/// when its content changes; until then the button waits, not offered.
struct ShareImageButton: View {
    let title: LocalizedStringKey
    let previewTitle: String
    let identifier: String
    /// What the image shows; a change makes it again.
    let key: AnyHashable
    let render: @MainActor () -> UIImage?
    @State private var image: UIImage?

    var body: some View {
        Group {
            if let image {
                ShareLink(item: Image(uiImage: image), preview: SharePreview(previewTitle, image: Image(uiImage: image))) {
                    Label {
                        Text(title)
                    } icon: {
                        ThemeGlyph(Theme.Icon.share)
                            .accessibilityHidden(true)
                    }
                    .foregroundStyle(Theme.accent)
                    .frame(minHeight: 44, alignment: .leading)
                }
                .accessibilityHint(Text(L10n.shareHint))
                .accessibilityIdentifier(identifier)
            } else {
                ProgressView()
                    .accessibilityLabel(Text(L10n.shareMaking))
            }
        }
        .task(id: key) {
            image = render()
        }
    }
}
