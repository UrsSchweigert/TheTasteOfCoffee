import Combine
import SwiftUI

/// Adds a bag to the shelf, or shows and edits one (M2-T18, docs/04 F1 step 5).
///
/// - The order (M2-T118): the name (the largest text) with the score; for a stored bag one row of action buttons
///   (brew, repeat the last brew, finished, remove), the criteria diagram once three criteria have a value (M2-T198)
///   and then the groups, of which "Information" and the characteristics (the coffee's description) start open. The taste reference is a
///   card of its own directly under "Information". While adding there are no actions.
/// - Purchase date: a date picker, today by default. Roast date: optional, behind a toggle.
///   Bag size and price band: pick lists from the bundled vocabulary. Nothing but the bag's own name and maker is typed.
/// - The person's own name and maker for the bag (M2-T128, ADR 0058): a pencil next to the name of a stored bag; the
///   name is asked at the top while a bag without a catalogue name is added. The one text field is
///   `BagName/BagNameField`.
/// - The own photo of a stored bag (M2-T166, M2-T189): "Add Photo", or the menu "Retake Photo" and "Remove Photo", is a
///   small button on the bag graphic in the top box (`BagOwnPhotoButton`); "Information" says only what needs saying about
///   it (`BagOwnPhotoRows`). It stays on the device.
/// - A stored entry also offers removal. The removal is off while brews on the device reference the
///   entry (ADR 0012): greyed out, and a tap shows why (M2-T147); VoiceOver reads the reason on the button. There is no
///   control to put the bag on another coffee any more (owner, 2026-12-07, M2-T189).
/// - The bag's own characteristics (species, origin, process, roast level, variety; M2-T104,
///   ADR 0052) come below the actions and stay editable while brews exist.
/// - A stored bag has no "Save" (M2-T168, ADR 0068): every change (dates, size, price, characteristics, another
///   coffee, finished, photo, name, order) is written as it is made, so leaving the screen or swiping to the next bag
///   loses nothing. Only a bag being added has "Save", and nothing is created before it.
/// - Writes go through `ShelfEntryEditorModel` to `AccountStore`, which queues them in the outbox, so they work
///   offline.
struct ShelfEntryEditorScreen: View {
    @State var model: ShelfEntryEditorModel
    let vocabulary: VocabularyStore
    let language: VocabularyLanguage
    /// Called after a save with the entry's local id, and after a removal with nil, just
    /// before the screen dismisses itself.
    let onFinished: @MainActor (UUID?) -> Void
    /// True where the screen is the one confirm screen of the add flow, pushed in place (M2-T101) and not
    /// presented in a sheet: no "Cancel" (the back button leaves), and a save does not dismiss, because the
    /// caller closes the flow itself in `onFinished`.
    let isEmbedded: Bool
    /// The neighbouring bags and how to turn to them (M2-T144); nil where the screen shows one bag only.
    let paging: BagPaging?
    /// Told before a bag is made primary (M14-T74), so the Home screen keeps its order until it is shown again.
    let onMakingPrimary: @MainActor (UUID) -> Void
    @Environment(\.dismiss) var dismiss
    @Environment(\.apiClient) var apiClient
    @Environment(\.locale) var locale
    @State var confirmingDelete = false
    /// A tap on the greyed-out removal shows why it is off (M2-T147).
    @State var explainingDelete = false
    /// "Move brews" is open (ADR 0104): its screens are pushed over this one and close together.
    @State var isMovingBrews = false
    /// The line after a move, with "Show bag"; nil once it has gone.
    @State var moved: MoveResult?
    /// The feedback screen of "Report a problem with this entry" is open (ADR 0069 point 9).
    @State var isReportingEntry = false
    @Environment(\.rootNavigationPath) var rootPath
    @State var swipeClock = ShelfDragClock()
    /// The own name and maker are being edited (M2-T128).
    @State var isNaming = false
    /// The brew photos of this bag (M2-T118); nil while adding.
    @State var photos: BagPhotosModel?
    /// Takes, replaces and removes the own photo of a stored bag (M2-T166); nil while adding.
    @State var ownPhoto: BagOwnPhotoModel?
    @Environment(\.bagPhotoCamera) var bagPhotoCamera
    @Environment(\.scenePhase) var scenePhase
#if DEBUG
    @Environment(\.uiTestBagCapture) var uiTestBagCapture
#endif
    /// The size of the screen, measured, for the package photo's size (a bag of the title screen's shelf).
    @State var screenSize: CGSize = .zero
    /// The brew form of this entry, while open (M2-T19).
    @State var brewing: BrewRoute?
    /// "Repeat Last Brew" and the recipes of a stored entry (M2-T27); nil while adding.
    @State var repeats: BrewStartModel?
    /// "My brews of this coffee" starts closed (M2-T110); the summary row at the top opens it.
    @State var averagesGroup = SectionCollapse()
    /// The method the chips of "My brews" chose (M2-T52): view state, shared with the diagram under the action bar
    /// (M2-T198). It resets when the screen is left.
    @State var averagesChoice: CoffeeAveragesChoice = .all
    /// The community numbers of the bean (M4-T23): read from the server, kept for the session only.
    @State var community = CommunityModel()
    /// The roaster of a bean from a catalogue coffee, read when the screen shows it (M7-T16); never stored.
    @State var roasterReader = CatalogueRoasterReader()
    @Environment(\.communityLoader) var communityLoader
    @Environment(\.sharingMode) var sharingMode
    @Environment(\.entitlementProvider) var entitlementProvider
    @Environment(\.coffeeDBProvider) var coffeeDBProvider
    /// The shop's name and maker of a bag added from a deal (ADR 0124); nil for every other add.
    @Environment(\.dealBagFill) var dealBagFill
    /// "Buy again" of a stored bag (ADR 0127).
    @State var bagOffer = BagOfferModel()
    /// The offers answer as the store holds it, read when the screen appears and on each save.
    @State var offersState = OffersState.off
    @Environment(SyncHost.self) var sync: SyncHost?
    @Environment(\.openURL) var openURL

    init(
        store: AccountStore,
        mode: ShelfEntryEditorModel.Mode,
        answered: API.Bean? = nil,
        vocabulary: VocabularyStore,
        language: VocabularyLanguage,
        isEmbedded: Bool = false,
        paging: BagPaging? = nil,
        onMakingPrimary: @escaping @MainActor (UUID) -> Void = { _ in },
        onFinished: @escaping @MainActor (UUID?) -> Void = { _ in }
    ) {
        _model = State(initialValue: ShelfEntryEditorModel(mode: mode, store: store, answered: answered))
        if case .edit(let localID) = mode {
            _repeats = State(initialValue: BrewStartModel(shelfEntry: localID, store: store))
            _photos = State(initialValue: BagPhotosModel(shelfEntry: localID, store: store, vocabulary: vocabulary, language: language))
            _ownPhoto = State(initialValue: BagOwnPhotoModel(entryLocalID: localID, store: store))
        }
        self.vocabulary = vocabulary
        self.language = language
        self.onFinished = onFinished
        self.isEmbedded = isEmbedded
        self.paging = paging
        self.onMakingPrimary = onMakingPrimary
    }

    var body: some View {
        ownMarble(
            ScrollViewReader { proxy in
                form(scrollTo: proxy)
            }
        )
    }

    /// A page of `BagScreen` has no marble of its own: that one stays still behind the turn (M2-T159).
    @ViewBuilder
    func ownMarble(_ content: some View) -> some View {
        if paging == nil {
            content.marbleScreen()
        } else {
            content
        }
    }

    func form(scrollTo proxy: ScrollViewProxy) -> some View {
        sections(scrollTo: proxy)
        // The text inside the sections is smaller than their titles and the name (M2-T118).
        .font(BagTypeScale.text)
        .listSectionSpacing(.compact)
        .scrollDismissesKeyboard(.interactively)
        // The cards are a darker shade of the backdrop (M7-T130).
        .seeThroughCards()
        // A soft blur of the bag graphic as it sits on the shelf: the look, else the stock art; never the photo (M2-T177).
        .bagBackdrop(graphicChoice)
        .navigationTitle(Text(model.isAdding ? L10n.shelfEntryAddTitle : L10n.shelfEntryEditTitle))
        .navigationBarTitleDisplayMode(.inline)
        .toolbar {
            ToolbarItem(placement: .cancellationAction) {
                if model.isAdding, !isEmbedded {
                    Button {
                        dismiss()
                    } label: {
                        Text(L10n.shelfEntryCancel)
                    }
                    .tint(Theme.accent)
                    .accessibilityIdentifier("shelf-entry-cancel")
                }
            }
            // Only while adding (M2-T168): a stored bag writes each change at once.
            if model.isAdding {
                ToolbarItem(placement: .confirmationAction) {
                    Button {
                        save()
                    } label: {
                        Text(L10n.shelfEntrySave)
                    }
                    .tint(Theme.accent)
                    .disabled(!model.canSave)
                    .accessibilityIdentifier("shelf-entry-save")
                }
            }
        }
        .alert(L10n.shelfEntryDeleteConfirmTitle, isPresented: $confirmingDelete) {
            Button(L10n.commonCancel, role: .cancel) {}
            Button(role: .destructive) {
                delete()
            } label: {
                Text(L10n.shelfEntryDelete)
            }
        }
        // "Move brews" (ADR 0104): the brews to move, then the bag to move them to; both close when the move is done.
        .navigationDestination(isPresented: $isMovingBrews) {
            if case .edit(let localID) = model.mode {
                MoveBrewsScreen(store: model.store, bag: localID, vocabulary: vocabulary, language: language) { result in
                    isMovingBrews = false
                    moved = result
                }
            }
        }
        // "Report a problem with this entry" of a curated coffee (ADR 0069 point 9).
        .navigationDestination(isPresented: $isReportingEntry) {
            FeedbackDestination(vocabulary: vocabulary, language: language, reportsEntry: true)
        }
        .moveToast($moved) { bagID in
            rootPath?.wrappedValue.append(ShelfEntryRoute(localID: bagID))
        }
        .sheet(item: $brewing) { route in
            // The brew form, then the rating of the new brew (M2-T20).
            BrewSheet(store: model.store, route: route, vocabulary: vocabulary, language: language)
        }
        .onReceive(NotificationCenter.default.publisher(for: AccountStore.didSaveNotification, object: model.store)) { _ in
            // A pull or the engine may have added a brew or set a flag meanwhile.
            model.refresh()
            repeats?.reload()
            photos?.reload()
            ownPhoto?.reload()
            refreshLook()
            readOffersState()
        }
        // A bag's own photo is written after the bag was saved, off the main actor (M2-T129), and taken or removed
        // on its screen (M2-T166).
        .onReceive(NotificationCenter.default.publisher(for: AccountStore.bagLabelPhotoDidChangeNotification, object: model.store)) { _ in
            ownPhoto?.reload()
            refreshLook()
        }
        .presentsBagOwnPhoto(ownPhoto)
        // Camera access may have been changed in Settings meanwhile.
        .onChange(of: scenePhase) { _, phase in
            if phase == .active {
                readCamera()
            }
        }
        .onChange(of: ownPhoto?.isCapturing) { _, isCapturing in
            // The system may have asked for access while the camera was up.
            if isCapturing == false {
                readCamera()
            }
        }
        .onGeometryChange(for: CGSize.self) { proxy in
            // The whole screen, as the title screen measures it for its shelf.
            CGSize(
                width: proxy.size.width + proxy.safeAreaInsets.leading + proxy.safeAreaInsets.trailing,
                height: proxy.size.height + proxy.safeAreaInsets.top + proxy.safeAreaInsets.bottom
            )
        } action: { measured in
            screenSize = measured
        }
        .onAppear {
            // A bag added from a deal takes the shop's name and maker where the coffee has none (ADR 0124).
            model.applyDealFill(dealBagFill)
            // The action row and the photos group are there before their own group is opened.
            repeats?.reload()
            photos?.reload()
            readCamera()
            refreshLook()
            readOffersState()
        }
        .task(id: bagOfferKey) {
            guard !model.isAdding else {
                return
            }
            await bagOffer.load(barcode: bagBarcode, state: offersState, isSignedIn: sync?.account != nil, reader: apiClient)
        }
        // The bean's community numbers (M4-T23), for a stored bag only: asked of the server, kept for the session,
        // hidden while offline or on a failed read. Again when the entitlement changes (a purchase).
        .task(id: "\(communityReadKey ?? "")#\(sharingMode)") {
            await loadCommunity()
        }
        // The roaster of a bean from a catalogue coffee, read when shown (M7-T16): once per showing at most, only this
        // bean, never in a loop; nothing without a catalogue coffee.
        .task(id: model.catalogue.readBeanID) {
            await showRoaster()
        }
        .onReceive(NotificationCenter.default.publisher(for: ServerEntitlementProvider.didChangeNotification)) { _ in
            Task {
                await loadCommunity()
                // A purchase brings the roaster back, an ended subscription takes it away.
                await showRoaster()
            }
        }
    }

    // MARK: - Bindings and actions

    func readOffersState() {
        offersState = OffersState(try? model.store.profile())
    }

    /// The barcode of a stored bag's coffee; nil while adding.
    var bagBarcode: String? {
        guard case .edit(let localID) = model.mode else {
            return nil
        }
        return (try? model.store.shelfEntry(localID: localID))?.bean?.barcode
    }

    private var bagOfferKey: String {
        "\(bagBarcode ?? "")#\(offersState)#\(sync?.account != nil)"
    }

    /// The brew form of a stored entry that still exists; nil while adding (M2-T19).
    var brewRoute: BrewRoute? {
        guard case .edit(let localID) = model.mode, model.failure != .notFound, !model.didDelete else {
            return nil
        }
        return BrewRoute(shelfEntryLocalID: localID)
    }

    func save() {
        guard let localID = model.save() else {
            return
        }
        let finish = ShelfEntryEditorFinish.afterSave(localID, isEmbedded: isEmbedded)
        onFinished(finish.reported)
        if finish.dismisses {
            dismiss()
        }
    }

    func delete() {
        guard model.delete() else {
            return
        }
        let finish = ShelfEntryEditorFinish.afterDelete
        onFinished(finish.reported)
        if finish.dismisses {
            dismiss()
        }
    }

    static func message(for failure: ShelfEntryEditorModel.Failure) -> LocalizedStringKey {
        switch failure {
        case .notFound: L10n.shelfEntryNotFound
        case .hasBrews: L10n.shelfEntryLockedReason
        case .saveFailed: L10n.shelfEntrySaveFailed
        case .needsPurchaseDate: L10n.shelfEntryNeedsPurchaseDate
        }
    }
}
