import SwiftUI

/// One bag as a row of the list "All bags" (moved here from the title screen by M14-T20, ADR 0085).
///
    /// The bag as a card: the link to its screen, the Repeat icon and the swipe actions. A current bag has "Add Brew"
    /// and "Repeat last brew" on the leading edge (M2-T19, M2-T27); every bag has "Mark as finished" or
    /// "Put back on the shelf" on the trailing edge (M2-T68): a plain tinted button, not destructive, so
    /// without a confirmation, and it needs no full swipe.
    ///
    /// The Repeat icon at the row's end (M14-T12, review N9) is the visible twin of the "Repeat last brew" swipe:
    /// the same route, shown under the same rule (`ShelfRowActions.offersRepeat`), so a repeat from the list needs
    /// no hidden gesture. It is a button of its own in the row (44 points), the link keeps the rest.
struct ShelfBagRowView: View {
    let row: ShelfRow
    let model: ShelfModel
    let vocabulary: VocabularyStore
    let language: VocabularyLanguage
    /// Opens the brew sheet for a route (Add Brew or Repeat of this bag).
    let onBrew: (BrewRoute) -> Void

    var body: some View {
        let offersRepeat = ShelfRowActions.offersRepeat(isFinished: row.isFinished, canRepeatLastBrew: model.canRepeatLastBrew)
        return HStack(spacing: 4) {
            NavigationLink(value: ShelfEntryRoute(localID: row.id)) {
                ShelfRowView(row: row, vocabulary: vocabulary, language: language)
            }
            .accessibilityIdentifier(row.isFinished ? "shelf-finished-row" : "shelf-entry-row")
            if offersRepeat {
                Button {
                    onBrew(BrewRoute(shelfEntryLocalID: row.id, start: .lastBrew))
                } label: {
                    Image(systemName: "arrow.clockwise")
                        .font(.body.weight(.semibold))
                        .foregroundStyle(Theme.accent)
                        .frame(minWidth: 44, minHeight: 44)
                        .contentShape(Rectangle())
                }
                .ownTapInSharedRow()
                .accessibilityLabel(Text(verbatim: L10n.shelfEntryActionRepeat))
                .accessibilityHint(Text(L10n.brewRepeatHint))
                .accessibilityIdentifier("shelf-row-repeat")
            }
        }
        .swipeActions(edge: .leading, allowsFullSwipe: !row.isFinished) {
            if !row.isFinished {
                // Adds a brew of this bag (M2-T19); VoiceOver lists it as an action.
                Button {
                    onBrew(BrewRoute(shelfEntryLocalID: row.id))
                } label: {
                    Label {
                        Text(L10n.brewStart)
                    } icon: {
                        Image(systemName: "cup.and.saucer")
                    }
                }
                .tint(Theme.swipeAction)
                .accessibilityIdentifier("shelf-entry-brew")
                // Repeats the last brew on this bag, prefilled (M2-T27).
                if offersRepeat {
                    Button {
                        onBrew(BrewRoute(shelfEntryLocalID: row.id, start: .lastBrew))
                    } label: {
                        Label {
                            Text(L10n.brewRepeatLast)
                        } icon: {
                            Image(systemName: "arrow.clockwise")
                        }
                    }
                    .tint(Theme.swipeActionSecondary)
                    .accessibilityIdentifier("shelf-entry-repeat")
                }
            }
        }
        .swipeActions(edge: .trailing, allowsFullSwipe: false) {
            Button {
                model.setFinished(!row.isFinished, rowID: row.id)
            } label: {
                Label {
                    Text(row.isFinished ? L10n.shelfFinishedPutBack : L10n.shelfFinishedMark)
                } icon: {
                    Image(systemName: row.isFinished ? "arrow.uturn.backward" : "checkmark.circle")
                }
            }
            .tint(Theme.swipeActionSecondary)
            .accessibilityIdentifier(row.isFinished ? "shelf-entry-put-back" : "shelf-entry-finish")
        }
    }
}
