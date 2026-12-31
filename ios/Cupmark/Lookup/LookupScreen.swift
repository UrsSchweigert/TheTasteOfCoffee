import SwiftUI

/// F1 steps 2 and 3 on screen (M2-T14): shows the state of a `LookupModel`. A known bean, an
/// Open Food Facts hit to confirm or reject, or a message with the pick-list entry.
/// `onPickListEntry` opens the pick-list entry (`ScanFlowView` pushes `BeanEntryScreen`, M2-T22).
/// With a `shelf` (M2-T101) the found bean, the Open Food Facts hit and the bag are one confirm screen with one
/// Save, and a saved bag closes the flow. A 401 asks the user to sign in again.
struct LookupScreen: View {
    @Bindable var model: LookupModel
    let vocabulary: VocabularyStore
    let language: VocabularyLanguage
    let onPickListEntry: @MainActor () -> Void
    var shelf: ShelfAddContext? = nil
    /// The bag of the one confirm screen (M2-T101), made when the screen appears and only with a `shelf`.
    @State private var bag: ShelfEntryEditorModel? = nil
    /// The Open Food Facts hit whose bean and bag are being saved together; set by the one button and kept
    /// while the lookup model moves on to `.bean`, so the form stays on screen until the bag is written.
    @State private var savingProduct: API.OpenFoodFactsProduct? = nil
    /// The bean the one button created, kept when the bag could not be written, so a second tap only retries the bag.
    @State private var createdBean: API.Bean? = nil
    /// The one button is working (the bean, then the bag): a second tap does nothing.
    @State private var isWorking = false
    @Environment(\.dismiss) private var dismiss
    /// The shop's name and maker of a bag added from a deal (ADR 0124); nil for a scan.
    @Environment(\.dealBagFill) private var dealBagFill

    var body: some View {
        content
            .navigationTitle(Text(L10n.lookupTitle))
            .navigationBarTitleDisplayMode(.inline)
            .onAppear {
                if bag == nil, let shelf {
                    let made = ShelfEntryEditorModel(mode: .addConfirming, store: shelf.store)
                    made.applyDealFill(dealBagFill)
                    bag = made
                }
                // Not `.task`: leaving the screen must not cancel a lookup or a confirmation
                // the server may already be acting on. The model ignores a second start.
                guard model.state == .idle else {
                    return
                }
                Task {
                    await model.lookUp()
                }
            }
    }

    @ViewBuilder
    private var content: some View {
        switch model.state {
        case .idle, .lookingUp:
            // A card on the marble (M2-T79): the text is on `Surface`, not on the veins.
            ProgressView {
                Text(L10n.lookupLookingUp)
            }
            .themeCardPanel()
            .frame(maxWidth: .infinity, maxHeight: .infinity)
            .marbleScreen()
        case .bean(let bean):
            if let savingProduct {
                // The bean was just created by the one button: the form stays until the bag is written.
                confirmView(savingProduct, isSaving: isWorking)
            } else if let shelf {
                // A bean the catalogue already has: the bag screen is the one confirm screen (M2-T101).
                ShelfEntryEditorScreen(
                    store: shelf.store,
                    mode: .add(bean),
                    vocabulary: vocabulary,
                    language: language,
                    isEmbedded: true,
                    onFinished: { localID in
                        if let localID {
                            shelf.onSaved(localID)
                        }
                    }
                )
            } else {
                BeanDetailView(bean: bean, vocabulary: vocabulary, language: language, loadImage: loadImage)
            }
        case .signInRequired:
            SignInAgainView()
        case .openFoodFacts(let product), .confirming(let product):
            // One branch for both, so the form keeps its identity (scroll position, image)
            // while the confirmation is sent.
            confirmView(product, isSaving: model.state == .confirming(product) || isWorking)
        case .pickList(let reason):
            LookupFallbackView(
                reason: reason,
                onRetry: {
                    Task {
                        await model.lookUp()
                    }
                },
                onPickListEntry: onPickListEntry,
                onKeepForLater: keepForLater(reason)
            )
        case .keptForLater:
            PendingBeanView(barcode: model.barcode)
                .safeAreaInset(edge: .bottom) {
                    if let shelf {
                        AddToShelfBar(scanned: model.barcode, context: shelf, vocabulary: vocabulary, language: language, presentsAtOnce: true)
                    }
                }
        }
    }

    /// "Add to Shelf Now" while the lookup cannot answer (M2-T25): opens the shelf entry form
    /// for the scanned barcode, which saves the pending bean with the entry. Only with a shelf.
    private func keepForLater(_ reason: LookupModel.PickListReason) -> (@MainActor () -> Void)? {
        guard shelf != nil, reason.allowsKeepingForLater else {
            return nil
        }
        return { [model] in
            model.keepForLater()
        }
    }

    private func confirmView(_ product: API.OpenFoodFactsProduct, isSaving: Bool) -> some View {
        OpenFoodFactsConfirmView(
            product: product,
            isSaving: isSaving,
            picks: $model.picks,
            vocabulary: vocabulary,
            language: language,
            loadImage: loadImage,
            onConfirm: {
                if let shelf, let bag {
                    // The one button: the bean first, then the bag, in one tap (M2-T101).
                    guard !isWorking else {
                        return
                    }
                    isWorking = true
                    savingProduct = product
                    Task {
                        if createdBean == nil {
                            await model.confirm()
                            if case .bean(let bean) = model.state {
                                createdBean = bean
                            }
                        }
                        if let bean = createdBean {
                            // A failed write leaves the form, the draft and `bag.failure` on screen; the next
                            // tap retries the bag only (the bean exists).
                            if let localID = bag.save(confirmedBean: bean) {
                                shelf.onSaved(localID)
                            }
                        } else {
                            // The bean was not created: the model shows the form again or its message.
                            savingProduct = nil
                        }
                        isWorking = false
                    }
                } else {
                    Task {
                        await model.confirm()
                    }
                }
            },
            onReject: {
                model.reject()
                onPickListEntry()
            },
            bag: bag,
            looksLikeCoffee: model.looksLikeCoffee,
            // Nothing is saved before the one button, so leaving is the removal (M2-T110).
            onCancel: { dismiss() }
        )
    }

    private var loadImage: CatalogueImageLoader {
        { [model] imageID in
            await model.image(imageID)
        }
    }
}

/// No bean for the barcode: why, and the pick-list entry. "Try again" where a later answer
/// may differ (503, no network, another failure).
struct LookupFallbackView: View {
    let reason: LookupModel.PickListReason
    let onRetry: @MainActor () -> Void
    let onPickListEntry: @MainActor () -> Void
    /// Keeps the barcode as a pending bean and adds it to the shelf (M2-T25); nil hides it.
    var onKeepForLater: (@MainActor () -> Void)? = nil

    var body: some View {
        // A card on the marble that scrolls at the largest text sizes (M2-T33, M2-T56a).
        ThemeMessageCard(
            symbol: LookupFallbackView.symbol(for: reason),
            title: LookupFallbackView.title(for: reason)
        ) {
            Text(LookupFallbackView.message(for: reason))
        } actions: {
            if let onKeepForLater {
                Button {
                    onKeepForLater()
                } label: {
                    ThemePillLabel(kind: .amber, title: L10n.lookupKeepForLater)
                }
                .buttonStyle(.titlePill(.amber))
                .accessibilityHint(Text(L10n.lookupKeepForLaterHint))
                .accessibilityIdentifier("lookup-keep-for-later")
            }
            pickListButton(kind: onKeepForLater == nil ? .amber : .dark)
            if reason.allowsRetry {
                Button {
                    onRetry()
                } label: {
                    ThemePillLabel(kind: .dark, title: L10n.lookupRetry)
                }
                .buttonStyle(.titlePill(.dark))
                .accessibilityIdentifier("lookup-retry")
            }
        }
    }

    private func pickListButton(kind: TitlePillKind) -> some View {
        Button {
            onPickListEntry()
        } label: {
            ThemePillLabel(kind: kind, title: L10n.scannerPickListEntry)
        }
        .buttonStyle(.titlePill(kind))
        .accessibilityIdentifier("lookup-pick-list")
    }

    static func title(for reason: LookupModel.PickListReason) -> LocalizedStringKey {
        switch reason {
        case .rejected: L10n.lookupRejectedTitle
        case .noProduct: L10n.lookupNoProductTitle
        case .limitReached: L10n.lookupLimitTitle
        case .unavailable: L10n.lookupUnavailableTitle
        case .failed: L10n.lookupFailedTitle
        }
    }

    static func message(for reason: LookupModel.PickListReason) -> LocalizedStringKey {
        switch reason {
        case .rejected: L10n.lookupRejectedMessage
        case .noProduct: L10n.lookupNoProductMessage
        case .limitReached: L10n.lookupLimitMessage
        case .unavailable: L10n.lookupUnavailableMessage
        case .failed: L10n.lookupFailedMessage
        }
    }

    /// The card's picture: the bean glyph where no bean was found, the picture of the reason elsewhere
    /// (the raised hand, the hourglass, the slashed cloud and the warning of M2-T80).
    static func symbol(for reason: LookupModel.PickListReason) -> ThemeCardSymbol {
        switch reason {
        case .rejected: .art(Theme.Icon.hand)
        case .noProduct: .art(Theme.Icon.bean)
        case .limitReached: .art(Theme.Icon.hourglass)
        case .unavailable: .art(Theme.Icon.cloudSlash)
        case .failed: .art(Theme.Icon.warning)
        }
    }
}

/// A barcode the lookup could not answer, to be put on the shelf now (M2-T25): once its bag is
/// on the shelf it can have brews, and it is looked up when the device is online. An Open Food
/// Facts hit is then offered for confirmation, and a bean nothing was found for for a
/// description, the next time the app is opened.
struct PendingBeanView: View {
    let barcode: CanonicalBarcode

    var body: some View {
        // A card on the marble that scrolls at the largest text sizes (M2-T33, M2-T56a).
        ThemeMessageCard(icon: Theme.Icon.bean, title: L10n.lookupPendingTitle) {
            VStack(spacing: 8) {
                Text(L10n.lookupPendingMessage)
                // Digits only, checked by CanonicalBarcode; not translatable text.
                Text(verbatim: barcode.digits)
                    .monospacedDigit()
                    .accessibilityLabel(Text(L10n.beanEntryBarcode))
                    .accessibilityValue(Text(verbatim: barcode.digits))
            }
        }
        .accessibilityIdentifier("lookup-pending")
    }
}

/// The "Scan a bag" flow: the scanner until the first valid barcode, then the lookup for it,
/// in place, so no extra tap is needed between scan and bean.
///
/// The pick-list entry (`BeanEntryScreen`, M2-T22) is pushed from either screen: from the
/// scanner's "Describe the bean instead" without a barcode, from the lookup's fallback or its
/// Reject with the scanned barcode. The scanner stops its camera while the entry covers it.
/// With a shelf, "No barcode? Pick the roaster" (M7-T27) stands beside the scanner's describe entry once the server
/// offers the pick flow, and pushes it (`RoasterCountryListScreen`).
struct ScanFlowView: View {
    let client: APIClient
    let vocabulary: VocabularyStore
    let language: VocabularyLanguage
    /// Called after the pick-list entry was opened. This view pushes the entry itself, so the
    /// caller does not need to do anything here.
    var onPickListEntry: @MainActor () -> Void = {}
    /// Where a found, confirmed or created bean is put on the shelf (M2-T18); nil offers no
    /// "Add to Shelf".
    var shelf: ShelfAddContext? = nil
    @State private var lookup: LookupModel? = nil
    @State private var entry: BeanEntryModel? = nil
    /// Whether "No barcode? Pick the roaster" is offered (M7-T27): asked when the flow opens, never waited for.
    @State private var pickEntry = CataloguePickEntry()
    /// The pick flow (country, roaster, coffee) is pushed.
    @State private var isPicking = false
    /// The signed-in account, whose folder holds the entry's label photos (M2-T24).
    @Environment(AuthModel.self) private var auth: AuthModel?
    @Environment(\.coffeeDBProvider) private var coffeeDBProvider

    var body: some View {
        flow
            .navigationDestination(isPresented: isShowingEntry) {
                if let entry {
                    BeanEntryScreen(model: entry, vocabulary: vocabulary, language: language, shelf: shelf)
                }
            }
            .navigationDestination(isPresented: $isPicking) {
                if let pickFlow {
                    RoasterCountryListScreen(flow: pickFlow)
                }
            }
            // The check runs beside the scanner; nothing of the add flow waits for it (M7-T27). Once per opening of the
            // add flow: popping back to the scanner runs this task again, and it asks nothing (`checkOnce`).
            .task {
                await checkPickEntry()
            }
    }

    /// The pick flow needs a shelf to put the bag on (its confirm screen is the add flow's one).
    private var pickFlow: CataloguePickFlow? {
        guard let shelf else {
            return nil
        }
        var flow = CataloguePickFlow(client: client, shelf: shelf, vocabulary: vocabulary, language: language) { picks in
            makeEntry(barcode: nil, picks: picks)
        }
        flow.offersCountries = pickEntry.offersCountries
        flow.offersCurated = pickEntry.offersCurated
        return flow
    }

    private func checkPickEntry() async {
        guard let shelf else {
            await pickEntry.checkOnce(read: nil, session: nil)
            return
        }
        let client = self.client
        let read: CataloguePickEntry.Read = {
            try await client.listRoasterCountries()
        }
        // "No barcode? Pick the roaster" reads CoffeeDB, so it is for paid access only: without it the entry is hidden, with
        // no teaser and no request (ADR 0093 point 4; docs/08: no paid door in the logging flow).
        let isOpen = CoffeeDBAccess.level(of: await coffeeDBProvider?.current()) == .open
        // The curated makers are free (ADR 0069 point 3), so they are asked for everyone.
        let curated: CataloguePickEntry.ReadCurated = {
            try await client.listCuratedMakers()
        }
        await pickEntry.checkOnce(read: read, session: shelf.store.catalogueSession, isOpen: isOpen, curated: curated)
    }

    /// The pick flow's entry beside "Describe the coffee instead", once the server offers it.
    private var pickRoaster: (@MainActor () -> Void)? {
        guard pickEntry.isOffered, pickFlow != nil else {
            return nil
        }
        return {
            isPicking = true
        }
    }

    @ViewBuilder
    private var flow: some View {
        if let lookup {
            LookupScreen(model: lookup, vocabulary: vocabulary, language: language, onPickListEntry: {
                openEntry(barcode: lookup.barcode)
            }, shelf: shelf)
        } else {
            ScannerScreen(
                onScanned: { barcode in
                    lookup = LookupModel(
                        barcode: barcode,
                        client: client,
                        // Without a store nothing is known about the answers: held while the consent switch is on.
                        isLocalOnly: { shelf?.store.sharingMode().isLocalOnly ?? LawyerPreviewConsent.live.isOn },
                        onConsentRefused: { shelf?.store.noteConsentRefusal() }
                    )
                },
                onPickListEntry: {
                    openEntry(barcode: nil)
                },
                onPickRoaster: pickRoaster,
                pickRoasterTitle: pickEntry.offersCountries ? L10n.cataloguePickEntry : L10n.curatedPickEntry,
                pickRoasterHint: pickEntry.offersCountries ? L10n.cataloguePickEntryHint : L10n.curatedPickEntryHint
            )
        }
    }

    /// Whether the entry is pushed. Going back clears it, so the next opening starts afresh.
    private var isShowingEntry: Binding<Bool> {
        Binding(
            get: { entry != nil },
            set: { isShown in
                if !isShown {
                    // The saved-bean screen is gone: its label photos keep no files.
                    entry?.releaseLabelPhotos()
                    entry = nil
                }
            }
        )
    }

    private func openEntry(barcode: CanonicalBarcode?) {
        entry = makeEntry(barcode: barcode, picks: API.BeanAttributes())
        onPickListEntry()
    }

    /// The describe screen's model; from the pick flow (M7-T27) it starts with the picks already made.
    private func makeEntry(barcode: CanonicalBarcode?, picks: API.BeanAttributes) -> BeanEntryModel {
        let labelPhotos = auth.flatMap { auth in
            auth.accountID.map { LabelPhotoAccount.live(account: $0, session: auth.session) }
        }
        return BeanEntryModel(
            barcode: barcode, client: client, picks: picks, labelPhotos: labelPhotos, offlineStore: shelf?.store, previewSwitch: .live
        )
    }
}
