import SwiftUI

/// The panel that unfolds under the shelf's page controls when a community tag is tapped (ADR 0098,
/// docs/design/community-on-your-bags.md section 2): a card in the title screen's column, no screen pushed.
///
/// - Paid: the bag's name and "Community", the overall large with the number of raters, "Would buy again" and up to three
///   most-picked flavour notes as plain chips, a closed "Details" group with the criteria, intensities, method breakdown
///   and recipe ranges of the bean page, and the line about the minimum of raters.
/// - Free with a rated coffee (give-to-get): the head, the overall and the locked outline with "View plans".
///
/// Every number is the server's. The panel is one container for VoiceOver named "Community for <coffee>"; when it opens,
/// VoiceOver's focus moves to its head. Identifiers: `home-community-panel`, `home-community-details`, `home-community-close` (folds the panel).
struct ShelfCommunityPanel: View {
    let title: String
    let numbers: ShelfCommunityTag.Numbers
    /// The full community read of the bean (paid only); nil for the overall only.
    let details: ExploreBeanModel?
    let vocabulary: VocabularyStore
    let language: VocabularyLanguage
    /// Folds the panel: the same toggle as a second tap on the tag.
    let onClose: () -> Void
    @State private var isDetailsOpen = false
    @AccessibilityFocusState private var headFocused: Bool
    @Environment(\.locale) private var locale
    @Environment(\.dynamicTypeSize) private var dynamicTypeSize
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            let layout = dynamicTypeSize.isAccessibilitySize
                ? AnyLayout(VStackLayout(alignment: .leading, spacing: 4))
                : AnyLayout(HStackLayout(alignment: .top, spacing: 8))
            layout {
                head
                closeButton
            }
            overall
            if numbers.isFull {
                taste
                detailsGroup
            } else {
                UpgradeEntry(text: L10n.exploreBeanOverallOnly, access: .allowed, identifier: "home-community-upgrade")
            }
            Text(L10n.exploreMinRaters)
                .font(.footnote)
                .secondaryText()
                .fixedSize(horizontal: false, vertical: true)
        }
        .padding(HomeColumn.contentPadding)
        .frame(maxWidth: .infinity, alignment: .leading)
        .themeCard(cornerRadius: HomeColumn.cornerRadius)
        .accessibilityElement(children: .contain)
        .accessibilityLabel(Text(verbatim: L10n.homeCommunityPanelSpoken(title)))
        .accessibilityIdentifier("home-community-panel")
        .task {
            // The focus moves into the panel once it is built.
            try? await Task.sleep(for: .milliseconds(300))
            headFocused = true
        }
    }

    private var closeButton: some View {
        Button(action: onClose) {
            Text(L10n.homeCommunityPanelClose)
                .font(.subheadline.weight(.semibold))
                .foregroundStyle(Theme.accent)
                .minimumTapTarget()
        }
        .buttonStyle(.plain)
        .accessibilityLabel(Text(L10n.homeCommunityPanelClose))
        .accessibilityIdentifier("home-community-close")
    }

    private var head: some View {
        VStack(alignment: .leading, spacing: 2) {
            Text(verbatim: title)
                .font(Theme.titleFont(.headline))
                .foregroundStyle(Theme.textPrimary)
                .fixedSize(horizontal: false, vertical: true)
            Text(L10n.homeCommunityPanelTitle)
                .font(.footnote)
                .secondaryText()
            if numbers.verified == false {
                CommunityUnverifiedLabel()
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .accessibilityElement(children: .combine)
        .accessibilityAddTraits(.isHeader)
        .accessibilityFocused($headFocused)
        .accessibilityIdentifier("home-community-head")
    }

    private var overall: some View {
        let score = numbers.overall.formatted(StatisticsRules.meanStyle().locale(locale))
        let raters = numbers.raters.formatted(.number.locale(locale))
        return VStack(alignment: .leading, spacing: 2) {
            Text(verbatim: score)
                .font(.title.weight(.semibold))
                .monospacedDigit()
                .foregroundStyle(Theme.textPrimary)
            Text(verbatim: L10n.exploreRaters(raters))
                .font(.footnote)
                .secondaryText()
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(Text(verbatim: L10n.homeCommunityTagSpoken(
            title,
            AccessibilityValue.ofScale(score, maximum: Vocabulary.Ranges.scale.maximum, locale: locale),
            raters
        )))
        .accessibilityIdentifier("home-community-overall")
    }

    /// "Would buy again" and the most-picked notes, when the server sent them.
    @ViewBuilder
    private var taste: some View {
        if let share = numbers.buyAgainShare {
            Text(verbatim: L10n.homeCommunityPanelBuyAgain(share.formatted(.percent.precision(.fractionLength(0)).locale(locale))))
                .font(.subheadline)
                .foregroundStyle(Theme.textPrimary)
                .accessibilityIdentifier("home-community-buy-again")
        }
        if !numbers.flavourNotes.isEmpty {
            ThemeChipFlow {
                ForEach(numbers.flavourNotes, id: \.self) { note in
                    Text(verbatim: VocabularyLabels.label(for: note, in: vocabulary, language: language))
                        .font(.footnote)
                        .foregroundStyle(Theme.textPrimary)
                        .themeChip()
                }
            }
            .accessibilityIdentifier("home-community-notes")
        }
    }

    private var detailsGroup: some View {
        VStack(alignment: .leading, spacing: 8) {
            NestedGroupHeader(title: L10n.homeCommunityPanelDetails, isExpanded: isDetailsOpen, identifier: "home-community-details") {
                if reduceMotion {
                    isDetailsOpen.toggle()
                } else {
                    withAnimation(.easeInOut(duration: 0.25)) {
                        isDetailsOpen.toggle()
                    }
                }
            }
            if isDetailsOpen, let details {
                detailsContent(details)
            }
        }
    }

    @ViewBuilder
    private func detailsContent(_ model: ExploreBeanModel) -> some View {
        let sections = ExploreBeanSections(model: model, vocabulary: vocabulary, language: language, locale: locale)
        switch model.state {
        case .loading:
            ProgressView()
                .frame(maxWidth: .infinity, minHeight: 44)
                .accessibilityLabel(Text(L10n.exploreLoading))
        case .numbers(let page) where !page.isOverallOnly:
            VStack(alignment: .leading, spacing: 8) {
                sections.criteriaSection(page.criteria)
                sections.intensitiesSection(page.intensities)
                sections.methodsSection(page.methods)
                sections.recipesSection
            }
            .task(id: model.recipeReadKey) {
                await model.loadRecipes()
            }
        case .localOnly:
            LocalOnlyNote(identifier: "shelf-community-local-only")
        default:
            Text(L10n.exploreFailed)
                .font(.footnote)
                .secondaryText()
                .fixedSize(horizontal: false, vertical: true)
        }
    }
}
