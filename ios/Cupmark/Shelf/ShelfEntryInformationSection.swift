import SwiftUI

/// "Information" of a stored bag (M2-T118): what is known about the bag, in compact read-only rows, open when the
/// screen opens. It reads the editor's draft, so it follows a change made in the groups below ("Dates", "Bag and
/// price") before it is saved. The first row is the link to the bag's brews, which the screen provides, then the bag's
/// last brew with the recipe it used (M2-T130; a tap opens that brew as the brew list does). The "Status" row says
/// whether the bag is finished and carries the explanation of the "Finished" button. Below it are the controls of the
/// bag's own photo (M2-T166) and at the bottom "Wrong coffee?" (M2-T148), both provided by the screen. No row names the coffee: the name at the top of the screen says it.
struct ShelfEntryInformationSection<Brews: View, Photo: View, WrongCoffee: View>: View {
    let model: ShelfEntryEditorModel
    let vocabulary: VocabularyStore
    let language: VocabularyLanguage
    @ViewBuilder let brews: Brews
    /// The own photo's controls (M2-T166, `BagOwnPhotoRows`), which the screen provides; no row without a camera.
    @ViewBuilder let photo: Photo
    @ViewBuilder let wrongCoffee: WrongCoffee

    var body: some View {
        CollapsibleFormSection(title: L10n.shelfEntryInformationHeader, identifier: "form-information", startsOpen: true) {
            brews
            if let last = model.lastBrew {
                lastBrewRow(last)
            }
            if let days = model.daysSinceRoast {
                row(L10n.shelfDaysSinceRoast, identifier: "shelf-entry-days-since-roast") {
                    Text(days, format: .number)
                }
            }
            if let day = model.draft.roastDate, let date = ShelfDates.date(of: day) {
                row(L10n.shelfRoastDate, identifier: "shelf-entry-info-roast-date") {
                    Text(date, format: DisplayDate.day)
                }
            }
            if let day = model.draft.purchaseDate, let date = ShelfDates.date(of: day) {
                row(L10n.shelfPurchaseDate, identifier: "shelf-entry-info-purchase-date") {
                    Text(date, format: DisplayDate.day)
                }
            }
            if let size = model.draft.bagSize {
                row(L10n.shelfEntryBagSize, identifier: "shelf-entry-info-bag-size") {
                    Text(verbatim: VocabularyLabels.label(for: size, in: vocabulary, language: language))
                }
            }
            if let band = model.draft.priceBand {
                row(L10n.shelfEntryPriceBand, identifier: "shelf-entry-info-price-band") {
                    Text(verbatim: VocabularyLabels.label(for: band, in: vocabulary, language: language))
                }
            }
            RowWithInfo(InfoSpec(L10n.shelfEntryFinishedFooter, identifier: "info-shelf-entry-finished-footer"), subject: L10n.shelfEntryFinishedHeader) {
                row(L10n.shelfEntryFinishedHeader, identifier: "shelf-entry-info-status") {
                    Text(model.isFinished ? L10n.shelfFinishedHeader : L10n.shelfEntryStatusInUse)
                }
            }
            photo
            wrongCoffee
        }
    }

    /// A value link, resolved at the stack root (M2-T40): the same destination as a row of the brew list.
    private func lastBrewRow(_ last: BagLastBrew) -> some View {
        NavigationLink(value: BrewRatingRoute(brewLocalID: last.id)) {
            VStack(alignment: .leading, spacing: 4) {
                LabeledContent {
                    Text(last.brewedAt, format: DisplayDate.day)
                } label: {
                    Text(L10n.shelfEntryLastBrew)
                        .foregroundStyle(Theme.textPrimary)
                }
                BrewSummaryView(title: nil, summary: last.summary, vocabulary: vocabulary, language: language)
            }
            .minimumTapTarget()
        }
        .accessibilityIdentifier("shelf-entry-last-brew")
    }

    private func row<Value: View>(_ title: LocalizedStringKey, identifier: String, @ViewBuilder value: () -> Value) -> some View {
        LabeledContent {
            value()
        } label: {
            Text(title)
        }
        .accessibilityElement(children: .combine)
        .accessibilityIdentifier(identifier)
    }
}
