import SwiftUI

/// "Information" of a stored bag (M2-T118): what is known about the bag, in compact rows, open when the
/// screen opens. The purchase date and the roast date are shown here once and are editable (M2-T179); bag size and price
/// are in "Details". The first row is the link to the bag's brews, which the screen provides, then the bag's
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
            // The dates are shown once, here, and editable (M2-T179): each change is written at once.
            Toggle(isOn: hasRoastDate) {
                Text(L10n.shelfEntryRoastDateKnown)
            }
            .tint(Theme.accent)
            .accessibilityIdentifier("shelf-entry-roast-known")
            if model.hasRoastDate {
                DatePicker(selection: roastDate, in: ...model.latestDate, displayedComponents: .date) {
                    Text(L10n.shelfRoastDate)
                }
                .tint(Theme.accent)
                .accessibilityIdentifier("shelf-entry-roast-date")
            }
            DatePicker(selection: purchaseDate, in: ...model.latestDate, displayedComponents: .date) {
                Text(L10n.shelfPurchaseDate)
            }
            .tint(Theme.accent)
            .accessibilityIdentifier("shelf-entry-purchase-date")
            RowWithInfo(InfoSpec(L10n.shelfEntryFinishedFooter, identifier: "info-shelf-entry-finished-footer"), subject: L10n.shelfEntryFinishedHeader) {
                row(L10n.shelfEntryFinishedHeader, identifier: "shelf-entry-info-status") {
                    Text(model.isFinished ? L10n.shelfFinishedHeader : L10n.shelfEntryStatusInUse)
                }
            }
            photo
            wrongCoffee
        }
    }

    private var purchaseDate: Binding<Date> {
        Binding(
            get: { model.purchaseDateValue },
            set: { date in model.setPurchaseDate(date) }
        )
    }

    private var hasRoastDate: Binding<Bool> {
        Binding(
            get: { model.hasRoastDate },
            set: { isOn in model.setHasRoastDate(isOn) }
        )
    }

    private var roastDate: Binding<Date> {
        Binding(
            get: { model.roastDateValue },
            set: { date in model.setRoastDate(date) }
        )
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
