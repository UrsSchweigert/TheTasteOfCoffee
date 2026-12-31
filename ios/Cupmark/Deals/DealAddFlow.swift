import SwiftUI

/// Which screen the add of a deal's bag shows for a lookup state (ADR 0124 point 2): the flow of a scan from the lookup
/// on, without holding the bag. Pure, so it is tested without a view.
enum DealAddStep: Equatable, Sendable {
    /// The lookup's own screens: looking up, the confirm screen of a catalogue bean or an Open Food Facts hit, a failure
    /// with "Try again", the bag kept for later, signing in again.
    case lookup
    /// Nobody knows the barcode (or "Not my coffee"): the describe screen at once, without the label photo section and
    /// without the "nothing found" card.
    case describe
    /// The lookup cannot answer now: the bag goes on the shelf now and the coffee is looked up later (ADR 0112).
    case keepForLater

    static func step(for state: LookupModel.State) -> DealAddStep {
        switch state {
        case .pickList(.noProduct), .pickList(.rejected):
            .describe
        case .pickList(.unavailable), .pickList(.limitReached):
            .keepForLater
        case .idle, .lookingUp, .bean, .openFoodFacts, .confirming, .pickList(.failed), .keptForLater, .signInRequired:
            .lookup
        }
    }
}

/// What the add of a deal's bag needs: the account's store, our API and the vocabulary.
struct DealAddContext {
    let store: AccountStore
    let client: APIClient
    let vocabulary: VocabularyStore
    let language: VocabularyLanguage
}

/// "Add to Shelf" of a deal's bag (ADR 0124): with a barcode the flow of a scan from the lookup on, without a barcode the
/// describe screen. Neither asks for a label photo. Once the bag is saved the shop's picture is kept for it on the
/// phone, and its name and maker fill what the coffee lacks (`DealBagFill`). In local-only mode nothing is sent: the
/// coffee is saved on the phone with its queued create, as after a scan. Nothing of the shop's text or picture is ever
/// sent, and adding counts nothing for the deal (no placement event).
struct DealAddFlowView: View {
    let fill: DealBagFill
    let context: DealAddContext
    let pictures: DealPictures
    /// Called with the new bag's local id once it is saved.
    let onSaved: @MainActor (UUID) -> Void
    @State private var lookup: LookupModel?
    @State private var entry: BeanEntryModel
    /// The describe screen was asked for from the lookup's failure card.
    @State private var isDescribing = false

    init(
        fill: DealBagFill,
        barcode: CanonicalBarcode?,
        context: DealAddContext,
        pictures: DealPictures,
        onSaved: @escaping @MainActor (UUID) -> Void
    ) {
        self.fill = fill
        self.context = context
        self.pictures = pictures
        self.onSaved = onSaved
        let store = context.store
        _lookup = State(initialValue: barcode.map { code in
            LookupModel(
                barcode: code,
                client: context.client,
                isLocalOnly: { store.sharingMode().isLocalOnly },
                onConsentRefused: { store.noteConsentRefusal() }
            )
        })
        // No label photo account: nothing of this add is uploaded.
        _entry = State(initialValue: BeanEntryModel(
            barcode: barcode, client: context.client, labelPhotos: nil, offlineStore: store, previewSwitch: .live
        ))
    }

    var body: some View {
        content
            .environment(\.dealBagFill, fill)
            .onAppear {
                keepForLaterIfDue()
            }
            .onChange(of: lookup?.state) { _, _ in
                keepForLaterIfDue()
            }
    }

    @ViewBuilder
    private var content: some View {
        if let lookup, !isDescribing {
            switch DealAddStep.step(for: lookup.state) {
            case .lookup:
                LookupScreen(
                    model: lookup,
                    vocabulary: context.vocabulary,
                    language: context.language,
                    onPickListEntry: { isDescribing = true },
                    shelf: shelf
                )
            case .describe:
                describe
            case .keepForLater:
                // One frame at most: the bag is kept for later at once.
                ProgressView()
                    .frame(maxWidth: .infinity, maxHeight: .infinity)
                    .marbleScreen()
            }
        } else {
            describe
        }
    }

    private var describe: some View {
        BeanEntryScreen(
            model: entry,
            vocabulary: context.vocabulary,
            language: context.language,
            shelf: shelf,
            showsLabelPhoto: false
        )
    }

    /// The bag is saved: the shop's picture is kept for it while the flow closes; a picture that cannot be had leaves the
    /// bag without one.
    private var shelf: ShelfAddContext {
        let fill = fill
        let store = context.store
        let pictures = pictures
        let onSaved = onSaved
        return ShelfAddContext(store: store, onSaved: { localID in
            Task { @MainActor in
                await DealBagPictureKeeper.keep(fill, forShelfEntry: localID, in: store) { imageID in
                    await pictures.data(for: imageID)
                }
            }
            onSaved(localID)
        })
    }

    private func keepForLaterIfDue() {
        guard let lookup, DealAddStep.step(for: lookup.state) == .keepForLater else {
            return
        }
        lookup.keepForLater()
    }
}
