import SwiftUI

/// The figure of one card of the bag choice (M14-T67): the same bag as on the shelf, labelled and with its photo,
/// from the looks the library already holds (`BagLookLibrary`). Nothing is made here. A pure function, so a test
/// gives the look.
enum BrewBagChoiceFigure {
    static func choice(for localID: UUID, look: BagLook?) -> BagGraphicChoice {
        BagGraphicChoice.choose(look: look, localID: localID)
    }
}

/// The list of bags a brew can be on (M2-T70): the bags on the shelf now (not finished, M2-T68),
/// each as a card with the same bag, name and score as the shelf: the labelled bag (`BagGraphicView`,
/// M14-T67), not the plain stock art. One tap on a card puts the brew on that bag and goes back to the form;
/// the back button leaves the choice as it was. Nothing is typed (invariant 1), and no search field: a shelf has
/// few bags.
///
/// The name is untrusted Open Food Facts text: `Text(verbatim:)`. Each card is one button for
/// VoiceOver ("name, Overall 6.9"; the chosen bag has the selected trait), at least 44 points high.
///
/// Identifiers: the cards are `brew-bag-choice`; the chosen one also reports the selected trait.
struct BrewBagChoiceScreen: View {
    let model: BrewFormModel
    let vocabulary: VocabularyStore
    let language: VocabularyLanguage
    @State private var choices: [ShelfRow] = []
    @Environment(\.dismiss) private var dismiss
    @Environment(\.locale) private var locale
    @Environment(\.apiClient) private var apiClient
    /// The bag's width on the card: the shelf's bag size, a little larger at the largest text sizes.
    @ScaledMetric(relativeTo: .body) private var scaledBagWidth: CGFloat = 104

    var body: some View {
        List {
            ForEach(choices) { row in
                Section {
                    card(row)
                }
                .cardRow()
            }
        }
        .listStyle(.insetGrouped)
        .bagTypeHierarchy()
        // Pushed in the drawer (M14-T69): the drawer's wood shows behind the cards.
        .drawerScreen()
        .navigationTitle(Text(L10n.brewBagChooseTitle))
        .navigationBarTitleDisplayMode(.inline)
        .onAppear {
            choices = model.bagChoices()
            // The looks in memory are drawn at once; a bag without one is made now, as the shelf makes its own (M14-T67).
            model.store.bagLookLibrary.refresh(choices.map(\.id), client: apiClient, first: choices.map(\.id))
        }
    }

    /// The shelf's bag for `row` (`BagGraphicView`), drawn from the library's looks, with the pop-in of its look.
    private func bagFigure(_ row: ShelfRow, title: String, score: String?) -> some View {
        let library = model.store.bagLookLibrary
        let width = min(scaledBagWidth, 128)
        let layout = HomeSceneLayout(bagWidth: width)
        return BagGraphicView(
            choice: BrewBagChoiceFigure.choice(for: row.id, look: library.look(of: row.id)),
            layout: layout,
            title: title,
            score: score,
            photo: library.photo(of: row.id),
            popIn: library.popIn(of: row.id, marker: "brew-bag-choice")
        )
        .frame(width: width, height: layout.bagHeight)
    }

    private func card(_ row: ShelfRow) -> some View {
        let title = row.bean.title(vocabulary: vocabulary, language: language)
        let score = HomeBagScore.text(row.averages.bag, locale: locale)
        let isSelected = row.id == model.shelfEntryLocalID
        return Button {
            model.chooseBag(row.id)
            dismiss()
        } label: {
            HStack(spacing: 12) {
                // The bag as on the shelf: labelled, with its photo and the pop-in of its look (M14-T67). Decorative:
                // the name and the score are read from the button.
                bagFigure(row, title: title, score: score)
                    .allowsHitTesting(false)
                VStack(alignment: .leading, spacing: 2) {
                    Text(verbatim: title)
                        .font(.headline)
                        .foregroundStyle(Theme.textPrimary)
                        .multilineTextAlignment(.leading)
                    if let score {
                        Text(verbatim: L10n.brewListOverall(score))
                            .font(.subheadline)
                            .monospacedDigit()
                            .accentText()
                    }
                }
                .frame(maxWidth: .infinity, alignment: .leading)
                if isSelected {
                    Image(systemName: "checkmark")
                        .foregroundStyle(Theme.accent)
                        .accessibilityHidden(true)
                }
            }
            .frame(minHeight: 44)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(Text(verbatim: HomeBagScore.accessibilityLabel(title: title, score: score)))
        .accessibilityHint(Text(L10n.brewBagChooseHint))
        .accessibilityAddTraits(isSelected ? [.isButton, .isSelected] : .isButton)
        .accessibilityIdentifier("brew-bag-choice")
    }
}
