import SwiftUI

/// The dates of a bag: purchase date, and the optional roast date behind a toggle. Shared by the bag screen
/// (`ShelfEntryEditorScreen`) and the one confirm screen of an Open Food Facts hit (M2-T101), so the two cannot
/// drift apart. Nothing is typed.
struct ShelfEntryDatesSection: View {
    @Bindable var model: ShelfEntryEditorModel
    /// Whether the days since the roast date are listed under it (not on a stored bag, which shows them in its card).
    let showsDaysSinceRoast: Bool

    var body: some View {
        CollapsibleFormSection(title: L10n.shelfEntryDatesHeader, identifier: "form-dates") {
            DatePicker(selection: model.purchaseDateBinding, in: ...model.latestDate, displayedComponents: .date) {
                Text(L10n.shelfPurchaseDate)
            }
            // The opened calendar takes the accent, not the system blue (M2-T81).
            .tint(Theme.accent)
            .accessibilityIdentifier("shelf-entry-purchase-date")
            Toggle(isOn: model.hasRoastDateBinding) {
                Text(L10n.shelfEntryRoastDateKnown)
            }
            .tint(Theme.accent)
            .accessibilityIdentifier("shelf-entry-roast-known")
            if model.hasRoastDate {
                DatePicker(selection: model.roastDateBinding, in: ...model.latestDate, displayedComponents: .date) {
                    Text(L10n.shelfRoastDate)
                }
                .tint(Theme.accent)
                .accessibilityIdentifier("shelf-entry-roast-date")
                if showsDaysSinceRoast, let days = model.daysSinceRoast {
                    LabeledContent {
                        Text(days, format: .number)
                    } label: {
                        Text(L10n.shelfDaysSinceRoast)
                    }
                    .accessibilityElement(children: .combine)
                }
            }
        }
    }
}

/// The bag size and the price band, two pick lists from the bundled vocabulary. Shared like the dates section. While
/// adding it is the group "Bag and price"; on a stored bag it is "Details" (M2-T179).
struct ShelfEntryBagSection: View {
    @Bindable var model: ShelfEntryEditorModel
    let vocabulary: VocabularyStore
    let language: VocabularyLanguage
    /// The note that a new bag is saved on the device and sent when online; not on the confirm screen of an Open
    /// Food Facts hit, which needs the network to create the bean.
    var showsOfflineNote = true

    var body: some View {
        CollapsibleFormSection(
            title: model.isAdding ? L10n.shelfEntryBagHeader : L10n.shelfEntryDetailsHeader,
            identifier: model.isAdding ? "form-bag" : "form-details"
        ) {
            OptionalVocabularyPicker(title: L10n.shelfEntryBagSize, selection: bagSize, vocabulary: vocabulary, language: language)
                .accessibilityIdentifier("shelf-entry-bag-size")
            OptionalVocabularyPicker(title: L10n.shelfEntryPriceBand, selection: priceBand, vocabulary: vocabulary, language: language)
                .accessibilityIdentifier("shelf-entry-price-band")
        } footer: {
            if model.isAdding, showsOfflineNote {
                Text(L10n.shelfEntryOfflineNote)
                    .sectionNotePlate()
            }
        }
    }

    /// On a stored bag each pick is written at once (M2-T168).
    private var bagSize: Binding<Vocabulary.BagSize?> {
        Binding(
            get: { model.draft.bagSize },
            set: { size in model.setBagSize(size) }
        )
    }

    private var priceBand: Binding<Vocabulary.PriceBand?> {
        Binding(
            get: { model.draft.priceBand },
            set: { band in model.setPriceBand(band) }
        )
    }
}

extension ShelfEntryEditorModel {
    /// The three date controls of the dates, shared by the add and confirm screens (`ShelfEntryDatesSection`) and the
    /// "Information" group of a stored bag (`ShelfEntryInformationSection`, M2-T179): one place for the model calls.
    var purchaseDateBinding: Binding<Date> {
        Binding(get: { self.purchaseDateValue }, set: { date in self.setPurchaseDate(date) })
    }

    var hasRoastDateBinding: Binding<Bool> {
        Binding(get: { self.hasRoastDate }, set: { isOn in self.setHasRoastDate(isOn) })
    }

    var roastDateBinding: Binding<Date> {
        Binding(get: { self.roastDateValue }, set: { date in self.setRoastDate(date) })
    }
}
