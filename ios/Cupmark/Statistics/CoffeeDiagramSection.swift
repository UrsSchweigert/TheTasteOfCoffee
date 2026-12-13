import SwiftUI

/// The criteria diagram of a stored bag, in a card of its own directly under the action button bar (M2-T198, owner
/// 2026-12-08: "first thing under the button bar"), outside every group that can be closed.
///
/// - It is the diagram "My brews" drew before (M2-T182): the own shape, the reference range and the community's
///   shape, of the choice the chips of "My brews" show (`choice` is the screen's state, so the chips switch it).
///   The numbers are the rows of `CoffeeAverages`, the ones the bars show; nothing new is computed, stored or sent.
/// - Nothing is drawn where `CriteriaDiagramPlacement` says `.none`: no rated brew, or fewer than three criteria with
///   a value. No empty card, no text.
/// - The info icon in the card's top trailing corner says what the group's own says: these are averages, or the one
///   brew's values. It adds no text to the screen.
struct CoffeeDiagramSection: View {
    let averages: CoffeeAverages
    let choice: CoffeeAveragesChoice
    let vocabulary: VocabularyStore
    let language: VocabularyLanguage
    /// The taste reference of the bag, nil when nothing matches: the light band of the diagram.
    var reference: TasteReferenceMatch? = nil

    /// The identifier of the card, for the UI tests: the diagram inside it keeps `criteria-radar`.
    static let identifier = "bag-criteria-diagram"

    var body: some View {
        if CriteriaDiagramPlacement.place(averages, choice: choice, isStoredBag: true) == .underActions, let axes {
            Section {
                CriteriaRadarView(axes: axes)
                    .frame(maxWidth: .infinity)
                    .overlay(alignment: .topTrailing) {
                        // One brew is not an average, several are: the sentence of the header of "My brews".
                        InfoButton(shown.ratedBrews == 1 ? L10n.coffeeAveragesFooterSingle : L10n.coffeeAveragesFooterMany, identifier: "info-criteria-diagram", subject: L10n.radarInfoSubject)
                    }
                    .accessibilityElement(children: .contain)
                    .accessibilityIdentifier(CoffeeDiagramSection.identifier)
            }
            .surfaceRow()
        }
    }

    private var shown: CoffeeAveragesShown {
        averages.shown(for: choice)
    }

    /// The axes of the diagram of the shown choice, nil when there is none (`CoffeeAveragesShown.radarAxes`).
    private var axes: [CriteriaRadarAxis]? {
        shown.radarAxes(labels: { criterion in label(criterion) }, references: { criterion in reference?.range(for: criterion) })
    }

    /// A vocabulary label from contracts/i18n, the id if the bundle has none.
    private func label<Item: VocabularyItem>(_ item: Item) -> String {
        (try? vocabulary.label(for: item, language: language)) ?? item.rawValue
    }
}
