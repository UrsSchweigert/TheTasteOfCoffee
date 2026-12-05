import SwiftUI

/// Where the scan flow saves a shelf entry (M2-T18): the signed-in account's store, and what
/// happens once an entry was saved (the shelf closes the flow).
struct ShelfAddContext {
    let store: AccountStore
    /// The stored bag that "Scan or describe another coffee" puts on what this flow saves (M2-T152, ADR 0064 point
    /// 11): the flow's Save changes that bag's coffee instead of adding a bag. Nil adds a bag.
    var replacing: UUID? = nil
    /// Called with the entry's local id once the bag was saved (the new bag's, or the replaced bag's own): from a
    /// sheet after it has closed, from the one confirm screen (M2-T101) right after the write.
    let onSaved: @MainActor (UUID) -> Void
}

/// The bar "Add to Shelf Now" for a scanned barcode the lookup could not answer (M2-T25): it opens the shelf entry
/// form, which saves the pending bean with the entry, in a sheet. A found, confirmed or described bean no longer
/// uses it: those lead to the one confirm screen (M2-T101). With `presentsAtOnce` the form opens as soon as the
/// bar appears, so the fallback needs no second tap.
struct AddToShelfBar: View {
    let mode: ShelfEntryEditorModel.Mode
    let context: ShelfAddContext
    let vocabulary: VocabularyStore
    let language: VocabularyLanguage
    let presentsAtOnce: Bool
    @State private var isAdding = false
    @State private var savedID: UUID?
    @State private var didPresentAtOnce = false

    /// A barcode the lookup could not answer (M2-T25): the form saves the pending bean with the
    /// entry, so cancelling it stores nothing.
    init(
        scanned barcode: CanonicalBarcode,
        context: ShelfAddContext,
        vocabulary: VocabularyStore,
        language: VocabularyLanguage,
        presentsAtOnce: Bool = false
    ) {
        self.mode = .addScanned(barcode)
        self.context = context
        self.vocabulary = vocabulary
        self.language = language
        self.presentsAtOnce = presentsAtOnce
    }

    var body: some View {
        Button {
            savedID = nil
            isAdding = true
        } label: {
            // The amber pill with the bean picture (M2-T79c).
            ThemePillLabel(kind: .amber, icon: Theme.Art.iconBeanAmber, title: L10n.shelfAdd)
        }
        .buttonStyle(.titlePill(.amber))
        .accessibilityIdentifier("add-to-shelf")
        .padding()
        .background(.regularMaterial)
        .onAppear {
            if presentsAtOnce, !didPresentAtOnce {
                didPresentAtOnce = true
                savedID = nil
                isAdding = true
            }
        }
        .sheet(isPresented: $isAdding, onDismiss: {
            // After the sheet is gone, so the shelf can close the flow without a clash.
            if let savedID {
                context.onSaved(savedID)
            }
        }) {
            NavigationStack {
                ShelfEntryEditorScreen(
                    store: context.store,
                    mode: mode,
                    vocabulary: vocabulary,
                    language: language,
                    replacing: context.replacing,
                    onFinished: { localID in
                        savedID = localID
                    }
                )
            }
        }
    }
}
