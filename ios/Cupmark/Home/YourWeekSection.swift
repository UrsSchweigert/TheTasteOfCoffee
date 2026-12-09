import SwiftUI

/// What the "Your week" card says, as plain strings (M14-T20, ADR 0089). Pure, so the texts are tested without a view.
/// The average is on the shown scale in the device locale; the note's label is the vocabulary's.
struct YourWeekTexts: Equatable {
    let brews: String
    /// Nil without a rated brew in the window: the card shows a dash and VoiceOver says there is none.
    let average: String?
    let spokenAverage: String?
    let topNote: String?

    /// What VoiceOver reads for the card: the numbers with their names, or the invitation.
    func spoken(isEmpty: Bool, bundle: Bundle = .main) -> String {
        guard !isEmpty else {
            return L10n.homeWeekEmptySpoken(bundle: bundle)
        }
        let none = L10n.homeWeekNone(bundle: bundle)
        return L10n.homeWeekSpoken(brews, spokenAverage ?? none, topNote ?? none, bundle: bundle)
    }

    init(_ week: YourWeek, vocabulary: VocabularyStore, language: VocabularyLanguage, locale: Locale = .current, bundle: Bundle = .main) {
        brews = week.brewCount.formatted(.number.locale(locale))
        average = week.averageOverall.map { RatingFormat.shownScore($0, locale: locale) }
        spokenAverage = week.averageOverall.map { RatingFormat.spokenShownScore($0, locale: locale, bundle: bundle) }
        // A note whose label cannot be read shows a dash, never the raw id.
        topNote = week.topNote.flatMap { note in try? vocabulary.label(for: note, language: language) }
    }
}

/// "Your week" (M14-T20, ADR 0089): a header and one card that opens Statistics. With brews in the last seven days it
/// shows three numbers, the brews, the average Overall score and the most used note; with none it is an invitation.
/// The card is one button of at least 44 points; VoiceOver reads the title and the numbers as one sentence-like label.
/// Identifiers: `home-your-week-header`, `home-your-week`.
struct YourWeekSection: View {
    let model: YourWeekModel
    let vocabulary: VocabularyStore
    let language: VocabularyLanguage
    @Environment(\.rootNavigationPath) private var rootPath
    @Environment(\.dynamicTypeSize) private var dynamicTypeSize
    @ScaledMetric(relativeTo: .body) private var minHeight: CGFloat = HomeColumn.rowMinHeight

    var body: some View {
        let week = model.week
        let texts = YourWeekTexts(week, vocabulary: vocabulary, language: language)
        Section {
            HomeSectionHead(title: L10n.homeWeekTitle, identifier: "home-your-week-header")
                .marbleRow(horizontal: HomeColumn.inset)
            Button {
                rootPath?.wrappedValue.append(StatisticsRoute())
            } label: {
                HStack(alignment: .center, spacing: 12) {
                    content(week: week, texts: texts)
                    Image(systemName: "chevron.right")
                        .font(.body.weight(.semibold))
                        .foregroundStyle(Theme.accent)
                        .accessibilityHidden(true)
                }
                .padding(.horizontal, HomeColumn.contentPadding)
                .padding(.vertical, 10)
                .frame(minHeight: minHeight)
                .frame(maxWidth: .infinity, alignment: .leading)
                .minimumTapTarget()
                .themeCard(cornerRadius: HomeColumn.cornerRadius)
                .homeColumnMarker("home-your-week")
                .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .accessibilityElement(children: .ignore)
            .accessibilityLabel(Text(verbatim: spokenLabel(week: week, texts: texts)))
            .accessibilityHint(Text(L10n.homeWeekHint))
            .accessibilityAddTraits(.isButton)
            .accessibilityIdentifier("home-your-week")
            .marbleRow(horizontal: HomeColumn.inset)
        }
    }

    @ViewBuilder
    private func content(week: YourWeek, texts: YourWeekTexts) -> some View {
        if week.isEmpty {
            Text(L10n.homeWeekEmpty)
                .font(.body)
                .foregroundStyle(Theme.textPrimary)
                .multilineTextAlignment(.leading)
                .fixedSize(horizontal: false, vertical: true)
                .frame(maxWidth: .infinity, alignment: .leading)
        } else {
            let layout = dynamicTypeSize.isAccessibilitySize
                ? AnyLayout(VStackLayout(alignment: .leading, spacing: 8))
                : AnyLayout(HStackLayout(alignment: .top, spacing: 12))
            layout {
                figure(title: L10n.homeWeekBrews, value: texts.brews)
                figure(title: L10n.homeWeekAverage, value: texts.average ?? "–")
                figure(title: L10n.homeWeekTopNote, value: texts.topNote ?? "–")
            }
            .frame(maxWidth: .infinity, alignment: .leading)
        }
    }

    private func figure(title: LocalizedStringKey, value: String) -> some View {
        VStack(alignment: .leading, spacing: 2) {
            Text(value)
                .font(Theme.titleFont(.title3))
                .accentText()
                .lineLimit(2)
                .minimumScaleFactor(0.7)
            Text(title)
                .font(.caption)
                .foregroundStyle(Theme.textSecondary)
                .fixedSize(horizontal: false, vertical: true)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }

    private func spokenLabel(week: YourWeek, texts: YourWeekTexts) -> String {
        texts.spoken(isEmpty: week.isEmpty)
    }
}
