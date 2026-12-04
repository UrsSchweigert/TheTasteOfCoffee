import SwiftUI

/// The list of bags a brew can be on (M2-T70): the bags on the shelf now (not finished, M2-T68),
/// each as a card with the same picture, name and score as the shelf. One tap on a card puts the
/// brew on that bag and goes back to the form; the back button leaves the choice as it was. Nothing
/// is typed (invariant 1), and no search field: a shelf has few bags.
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
    @ScaledMetric(relativeTo: .body) private var scaledPicture: CGFloat = 40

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
        .marbleScreen()
        .navigationTitle(Text(L10n.brewBagChooseTitle))
        .navigationBarTitleDisplayMode(.inline)
        .onAppear {
            choices = model.bagChoices()
        }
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
                // The bag's picture, as on the shelf scene: decorative, takes no touches.
                Image(decorative: HomeBagArt.name(for: row.id))
                    .resizable()
                    .scaledToFit()
                    .frame(width: min(scaledPicture, 64), height: min(scaledPicture, 64) * 1.36)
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
