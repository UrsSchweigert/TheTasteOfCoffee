import Combine
import SwiftUI

/// Adds a bag to the shelf, or shows and edits one (M2-T18, docs/04 F1 step 5).
///
/// - The order (M2-T118): the name (the largest text) with the score; for a stored bag one row of action buttons
///   (brew, repeat the last brew, finished, remove) and then the groups, of which "Information" (with "Wrong coffee?"
///   at its bottom, M2-T148) and the characteristics (the coffee's description) start open. The taste reference is a
///   card of its own directly under "Information". While adding there are no actions.
/// - Purchase date: a date picker, today by default. Roast date: optional, behind a toggle.
///   Bag size and price band: pick lists from the bundled vocabulary. Nothing but the bag's own name and maker is typed.
/// - The person's own name and maker for the bag (M2-T128, ADR 0058): a pencil next to the name of a stored bag; the
///   name is asked at the top while a bag without a catalogue name is added. The one text field is
///   `BagName/BagNameField`.
/// - The own photo of a stored bag (M2-T166, M2-T189): "Add Photo", or the menu "Retake Photo" and "Remove Photo", is a
///   small button on the bag graphic in the top box (`BagOwnPhotoButton`); "Information" says only what needs saying about
///   it (`BagOwnPhotoRows`). It stays on the device.
/// - A stored entry also offers another coffee and removal. The removal is off while brews on the device reference the
///   entry (ADR 0012): greyed out, and a tap shows why (M2-T147); VoiceOver reads the reason on the button. Another
///   coffee works with brews too (ADR 0064, M2-T152): an alert first says how many brews and ratings move, with Cancel.
/// - The bag's own characteristics (species, origin, process, roast level, variety; M2-T104,
///   ADR 0052) come below the actions and stay editable while brews exist.
/// - A stored bag has no "Save" (M2-T168, ADR 0068): every change (dates, size, price, characteristics, another
///   coffee, finished, photo, name, order) is written as it is made, so leaving the screen or swiping to the next bag
///   loses nothing. Only a bag being added has "Save", and nothing is created before it.
/// - Writes go through `ShelfEntryEditorModel` to `AccountStore`, which queues them in the outbox, so they work
///   offline.
struct ShelfEntryEditorScreen: View {
    @State private var model: ShelfEntryEditorModel
    let vocabulary: VocabularyStore
    let language: VocabularyLanguage
    /// Called after a save with the entry's local id, and after a removal with nil, just
    /// before the screen dismisses itself.
    let onFinished: @MainActor (UUID?) -> Void
    /// True where the screen is the one confirm screen of the add flow, pushed in place (M2-T101) and not
    /// presented in a sheet: no "Cancel" (the back button leaves), and a save does not dismiss, because the
    /// caller closes the flow itself in `onFinished`.
    private let isEmbedded: Bool
    /// The neighbouring bags and how to turn to them (M2-T144); nil where the screen shows one bag only.
    private let paging: BagPaging?
    @Environment(\.dismiss) private var dismiss
    @Environment(\.apiClient) private var apiClient
    @State private var confirmingDelete = false
    /// A tap on the greyed-out removal shows why it is off (M2-T147).
    @State private var explainingDelete = false
    /// "Wrong coffee?" on a bag with brews asks first, naming what moves (ADR 0064 point 16).
    @State private var coffeeChange: CoffeeChangeMoves?
    @State private var swipeClock = ShelfDragClock()
    /// The own name and maker are being edited (M2-T128).
    @State private var isNaming = false
    /// The list of other coffees is pushed ("Wrong coffee?").
    @State private var isChoosingBean = false
    /// The brew photos of this bag (M2-T118); nil while adding.
    @State private var photos: BagPhotosModel?
    /// Takes, replaces and removes the own photo of a stored bag (M2-T166); nil while adding.
    @State private var ownPhoto: BagOwnPhotoModel?
    @Environment(\.bagPhotoCamera) private var bagPhotoCamera
    @Environment(\.scenePhase) private var scenePhase
#if DEBUG
    @Environment(\.uiTestBagCapture) private var uiTestBagCapture
#endif
    /// The size of the screen, measured, for the package photo's size (a bag of the title screen's shelf).
    @State private var screenSize: CGSize = .zero
    /// The brew form of this entry, while open (M2-T19).
    @State private var brewing: BrewRoute?
    /// "Repeat Last Brew" and the recipes of a stored entry (M2-T27); nil while adding.
    @State private var repeats: BrewStartModel?
    /// "My brews of this coffee" starts closed (M2-T110); the summary row at the top opens it.
    @State private var averagesGroup = SectionCollapse()
    /// "Scan or describe another coffee" (M2-T110): the shelf opens the scan flow, whose Save puts THIS bag on the new
    /// coffee (M2-T152). Nil where the screen has no shelf behind it.
    private let onChooseDifferentBean: (@MainActor (UUID) -> Void)?
    /// The community numbers of the bean (M4-T23): read from the server, kept for the session only.
    @State private var community = CommunityModel()
    /// The roaster of a bean from a catalogue coffee, read when the screen shows it (M7-T16); never stored.
    @State private var roasterReader = CatalogueRoasterReader()
    @Environment(\.communityLoader) private var communityLoader
    @Environment(\.entitlementProvider) private var entitlementProvider

    init(
        store: AccountStore,
        mode: ShelfEntryEditorModel.Mode,
        vocabulary: VocabularyStore,
        language: VocabularyLanguage,
        isEmbedded: Bool = false,
        paging: BagPaging? = nil,
        replacing: UUID? = nil,
        onChooseDifferentBean: (@MainActor (UUID) -> Void)? = nil,
        onFinished: @escaping @MainActor (UUID?) -> Void = { _ in }
    ) {
        _model = State(initialValue: ShelfEntryEditorModel(mode: mode, store: store, replacing: replacing))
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
        self.onChooseDifferentBean = onChooseDifferentBean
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
    private func ownMarble(_ content: some View) -> some View {
        if paging == nil {
            content.marbleScreen()
        } else {
            content
        }
    }

    private func form(scrollTo proxy: ScrollViewProxy) -> some View {
        Form {
            titleSection(scrollTo: proxy)
            // A bag without a catalogue name is named as it is added (M2-T128).
            if model.isAdding, model.needsName {
                BagNameSection(model: model)
            }
            // The coffee picked from CoffeeDB and its roaster, with the credits (M7-T16): on the confirm screen here.
            if brewRoute == nil {
                CatalogueRecordSection(record: catalogueRecord)
            }
            if let route = brewRoute {
                actionsSection(route)
            }
            if let issue = model.issue {
                Section {
                    VStack(alignment: .leading, spacing: 4) {
                        Text(SyncIssueTexts.title(for: issue))
                            .font(.headline)
                        Text(SyncIssueTexts.message(for: issue))
                            .font(.footnote)
                    }
                    .accessibilityElement(children: .combine)
                }
                .surfaceRow()
            }
            // Not while the screen closes after its own removal.
            if let failure = model.failure, !model.didDelete {
                Section {
                    Label {
                        Text(ShelfEntryEditorScreen.message(for: failure))
                    } icon: {
                        ThemeGlyph(Theme.Art.iconWarning)
                            .accessibilityHidden(true)
                    }
                    .accessibilityIdentifier("shelf-entry-error")
                }
                .surfaceRow()
            }
            if let route = brewRoute {
                // The order of a stored bag (M2-T180): "Information", the bag's characteristics ("Merkmale"), the catalogue
                // record, the recipes, the taste reference (the reference of the criteria, so directly above "My brews"),
                // "My brews", the photos, then "Details" below.
                ShelfEntryInformationSection(model: model, vocabulary: vocabulary, language: language) {
                    brewsLink(route)
                } photo: {
                    ownPhotoRows
                } wrongCoffee: {
                    wrongCoffeeButton
                }
                // The bag's own characteristics, editable with brews or without (M2-T104, ADR 0052).
                if model.canEditAttributes {
                    ShelfEntryCharacteristicsSection(model: model, vocabulary: vocabulary, language: language, startsOpen: true)
                }
                // The coffee picked from CoffeeDB and its roaster, with the credits (M7-T16).
                CatalogueRecordSection(record: catalogueRecord)
                // The recipes, one tap from a brew once open (M2-T27).
                if let repeats {
                    BrewStartSection(model: repeats, vocabulary: vocabulary, language: language) { start in
                        brewing = start
                    }
                }
                // The taste reference (M2-T130): its own card, no header, directly above "My brews"; nothing without a match.
                TasteReferenceSection(query: model.tasteReferenceQuery, vocabulary: vocabulary, language: language, showsRoastScale: false)
                // The user's own averages for this bag (M2-T44), with the reference's bands. The rows carry the bean's
                // community numbers when the server gave them (M4-T23).
                CoffeeAveragesSection(averages: model.averages.withCommunity(community.state.values), vocabulary: vocabulary, language: language, reference: model.tasteReference, expansion: $averagesGroup, community: community.state)
                // Always there and open, with no photos too (M2-T180).
                if let photos {
                    BagPhotosSection(model: photos)
                }
            } else {
                // The bag's own characteristics, editable with brews or without (M2-T104, ADR 0052).
                if model.canEditAttributes {
                    ShelfEntryCharacteristicsSection(model: model, vocabulary: vocabulary, language: language, startsOpen: false)
                }
                // The confirm screen of a coffee the catalogue has, after its characteristics and before the reference as on
                // the Open Food Facts confirm screen: the bean's community overall before the bag exists, for a user who may
                // read it, else the teaser (M4-T24, ADR 0046 point 3).
                if model.isConfirmingCatalogueBean {
                    CommunityConfirmSection(state: community.state)
                }
                if model.hasBean {
                    // A bag being added has no averages: the reference of the chosen bean stands on its own (M2-T97).
                    TasteReferenceSection(query: model.tasteReferenceQuery, vocabulary: vocabulary, language: language, collapsible: true)
                }
            }
            // A stored bag shows its dates once, in "Information" (M2-T179).
            if brewRoute == nil {
                ShelfEntryDatesSection(model: model, showsDaysSinceRoast: true)
            }
            ShelfEntryBagSection(model: model, vocabulary: vocabulary, language: language)
        }
        // The text inside the sections is smaller than their titles and the name (M2-T118).
        .font(BagTypeScale.text)
        .listSectionSpacing(.compact)
        .scrollDismissesKeyboard(.interactively)
        // The soft blur of the bag's package (M2-T156), else its colour on the shelf, faint (M2-T145).
        .bagBackdrop(backdrop, picture: backdropPicture)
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
        .alert(L10n.shelfEntryChangeCoffeeConfirmTitle, isPresented: isConfirmingCoffeeChange, presenting: coffeeChange) { _ in
            Button(L10n.commonCancel, role: .cancel) {}
            Button {
                isChoosingBean = true
            } label: {
                Text(L10n.shelfEntryChangeCoffeeConfirmContinue)
            }
        } message: { moves in
            Text(verbatim: L10n.shelfEntryChangeCoffeeConfirmMessage(brews: moves.brews.formatted(), ratings: moves.ratings.formatted()))
        }
        .navigationDestination(isPresented: $isChoosingBean) {
            ShelfBeanChoiceList(model: model, vocabulary: vocabulary, language: language, onChooseDifferentBean: onChooseDifferentBean)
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
            // The action row and the photos group are there before their own group is opened.
            repeats?.reload()
            photos?.reload()
            readCamera()
            refreshLook()
        }
        // The bean's community numbers (M4-T23), for a stored bag only: asked of the server, kept for the session,
        // hidden while offline or on a failed read. Again when the entitlement changes (a purchase).
        .task(id: communityReadKey) {
            await loadCommunity()
        }
        // The roaster of a bean from a catalogue coffee, read when shown (M7-T16): once per showing at most, only this
        // bean, never in a loop; nothing without a catalogue coffee.
        .task(id: model.catalogue.readBeanID) {
            await roasterReader.show(
                beanServerID: model.catalogue.readBeanID,
                isFromCatalogueCoffee: model.catalogue.isFromCatalogueCoffee,
                store: model.store,
                read: beanRead
            )
        }
        .onReceive(NotificationCenter.default.publisher(for: ServerEntitlementProvider.didChangeNotification)) { _ in
            Task {
                await loadCommunity()
            }
        }
    }

    /// What "Information" says about the own photo (M2-T166): only the notes, never the buttons (M2-T189).
    @ViewBuilder
    private var ownPhotoRows: some View {
        if let ownPhoto {
            BagOwnPhotoRows(model: ownPhoto)
        }
    }

    /// "Add Photo", or the menu "Retake Photo" and "Remove Photo", on the bag graphic (M2-T189).
    @ViewBuilder
    private var ownPhotoButton: some View {
        if let ownPhoto {
            BagOwnPhotoButton(model: ownPhoto) {
                takeOwnPhoto(ownPhoto)
            }
        }
    }

    private func takeOwnPhoto(_ ownPhoto: BagOwnPhotoModel) {
#if DEBUG
        // UI tests: the simulator has no camera to open.
        if uiTestBagCapture, let capture = UITestBagCamera.capture() {
            Task {
                await ownPhoto.attach(capture)
            }
            return
        }
#endif
        ownPhoto.isCapturing = true
    }

    private func readCamera() {
        ownPhoto?.refresh(camera: bagPhotoCamera ?? LiveLabelPhotoCameraEnvironment())
    }

    /// The size of the whole screen: `BagScreen`'s measure for its pages, so a page coming in has its layout from
    /// the start (M2-T159), else this screen's own.
    private var wholeScreen: CGSize {
        paging?.screen ?? screenSize
    }

    /// The tint of a stored bag's picture on the shelf; nil while adding (M2-T145).
    private var backdrop: BagTint? {
        guard case .edit(let localID) = model.mode else {
            return nil
        }
        return BagTint(art: HomeBagArt.name(for: localID))
    }

    /// The soft blur of a stored bag's package (M2-T156); nil while adding, without a photo and until it is made.
    private var backdropPicture: CGImage? {
        guard case .edit(let localID) = model.mode else {
            return nil
        }
        return model.store.bagLookLibrary.look(of: localID)?.backdrop
    }

    /// What the top box draws (M2-T177); nil while adding.
    private var graphicChoice: BagGraphicChoice? {
        guard case .edit(let localID) = model.mode else {
            return nil
        }
        return BagGraphicChoice.choose(look: model.store.bagLookLibrary.look(of: localID), localID: localID)
    }

    private func refreshLook() {
        guard case .edit(let localID) = model.mode else {
            return
        }
        model.store.bagLookLibrary.refresh([localID], client: apiClient)
    }

    /// The bean the community read is for: the stored bag's bean, or the catalogue bean of the confirm screen (M4-T24);
    /// nil for the other ways of adding a bag.
    private var communityReadKey: String? {
        if brewRoute != nil || model.isConfirmingCatalogueBean {
            return model.communityBeanID
        }
        return nil
    }

    /// `GET /beans/{bean_id}` of the app's client; nil without one (no stage configured).
    private var beanRead: CatalogueRoasterReader.Read? {
        guard let apiClient else {
            return nil
        }
        return { beanID in
            try await apiClient.getBean(beanID)
        }
    }

    /// The roaster to name: the one the server answered with the confirm screen's bean, else the one read now.
    private var shownRoaster: API.Roaster? {
        model.catalogue.answeredRoaster ?? roasterReader.roaster
    }

    /// The CoffeeDB parts of the screen's bean (M7-T16), in the app's language for the country's name.
    private var catalogueRecord: CatalogueRecord {
        model.catalogue.record(sessionRoaster: roasterReader.roaster, locale: BeanEntryScreen.locale(for: language))
    }

    private func loadCommunity() async {
        guard let bean = communityReadKey else {
            return
        }
        await community.load(bean: bean, loader: communityLoader, provider: entitlementProvider)
    }

    // MARK: - Sections

    private func titleSection(scrollTo proxy: ScrollViewProxy) -> some View {
        // The very top: the name, the largest text, with the score under it (M2-T118). A tap on the score scrolls
        // to the dimension section below. A swipe on it turns to the neighbouring bag (M2-T144).
        Section {
            Group {
                if let paging, brewRoute != nil {
                    BagSwipeArea(paging: paging, clock: swipeClock) {
                        titleView(scrollTo: proxy)
                    }
                    .listRowInsets(EdgeInsets())
                } else {
                    titleView(scrollTo: proxy)
                }
            }
            .sheet(isPresented: $isNaming) {
                BagNameSheet(model: model)
            }
        }
        .surfaceRow()
    }

    private func titleView(scrollTo proxy: ScrollViewProxy) -> some View {
        BagTitleView(
            summary: model.titleSummary.withCatalogueRoaster(shownRoaster?.name),
            vocabulary: vocabulary,
            language: language,
            isAwaitingName: model.isAwaitingName,
            onEdit: editNameAction,
            onPrevious: turnAction(paging?.neighbours.previous),
            onNext: turnAction(paging?.neighbours.next),
            identifier: "shelf-entry-bean"
        ) {
            // The bag graphic of the shelf (M2-T177): the look once made, else the stock art; never the photo taken.
            if brewRoute != nil, let graphic = graphicChoice {
                BagGraphicView(choice: graphic, size: BagPackagePhotoSize.bagSize(screen: wholeScreen))
                    .overlay(alignment: .bottomTrailing) {
                        ownPhotoButton
                    }
            }
        } details: {
            if brewRoute != nil {
                CoffeeSummaryRow(averages: model.averages, product: model.productAverage) {
                    // Not at the end of a swipe that started on the score (M2-T144).
                    guard swipeClock.allowsTap else {
                        return
                    }
                    // The group starts closed: open it, then scroll once its rows are there.
                    averagesGroup.expand()
                    Task { @MainActor in
                        try? await Task.sleep(for: .milliseconds(150))
                        withAnimation {
                            proxy.scrollTo(CoffeeAveragesSection.anchor, anchor: .top)
                        }
                    }
                }
                // The bean's community overall at once, under the bag's own score and before any rating (M4-T24),
                // for a user who may read it.
                CommunityOverallLine(state: community.state, identifier: "bag-community-overall")
                primaryControl
            }
        }
    }

    /// "Set as primary" under the maker line of the top box, or the label "Primary" for the first bag (M2-T178). Its tap
    /// is its own: it neither turns the page nor starts the swipe of the title area.
    @ViewBuilder
    private var primaryControl: some View {
        if model.canMakePrimary {
            Button {
                guard swipeClock.allowsTap else {
                    return
                }
                model.makePrimary()
            } label: {
                Text(L10n.homeBagMakeDefault)
                    .font(.footnote.weight(.semibold))
                    .foregroundStyle(Theme.accent)
                    .multilineTextAlignment(.leading)
                    .fixedSize(horizontal: false, vertical: true)
                    .frame(maxWidth: .infinity, alignment: .leading)
            }
            .buttonStyle(.borderless)
            .minimumTapTarget()
            .accessibilityHint(Text(L10n.shelfEntryMakePrimaryHint))
            .accessibilityIdentifier("shelf-entry-make-primary")
        } else if model.isPrimary {
            Text(L10n.shelfEntryPrimary)
                .font(.footnote.weight(.semibold))
                .foregroundStyle(Theme.textSecondary)
                .fixedSize(horizontal: false, vertical: true)
                .accessibilityIdentifier("shelf-entry-primary")
        }
    }

    /// VoiceOver's "Previous bag" and "Next bag" (M2-T144): the same turn as the swipe. Nil where there is no such bag.
    private func turnAction(_ other: UUID?) -> (@MainActor () -> Void)? {
        guard let paging, let other, brewRoute != nil else {
            return nil
        }
        return {
            paging.turn(other)
        }
    }

    /// The pencil next to the name of a stored bag; nil while adding (M2-T128).
    private var editNameAction: (@MainActor () -> Void)? {
        guard brewRoute != nil else {
            return nil
        }
        return {
            if swipeClock.allowsTap {
                isNaming = true
            }
        }
    }

    /// The one row of actions of a stored bag (M2-T118). Every button has its own tap (`.borderless`). While the bag
    /// has brews, the removal is off: greyed out, and a tap shows why instead of asking to remove (M2-T147).
    /// "Finished" writes at once, like every change of a stored bag (M2-T68, M2-T168).
    private func actionsSection(_ route: BrewRoute) -> some View {
        let isDeleteLocked = model.lockReason != nil
        return Section {
            BagActionRow(captions: actionCaptions) {
                Button {
                    brewing = route
                } label: {
                    BagActionTile(icon: .art(Theme.Art.iconAddBrew), title: L10n.shelfEntryActionBrew, isPrimary: true)
                        .minimumTapTarget()
                }
                .buttonStyle(.borderless)
                .accessibilityLabel(Text(L10n.brewStart))
                .accessibilityIdentifier("shelf-entry-brew")
                // One tap from a repeat of the last brew (M2-T27); only with one.
                if let repeats, repeats.lastBrew != nil {
                    Button {
                        brewing = repeats.route(.lastBrew)
                    } label: {
                        BagActionTile(icon: .art(Theme.Art.iconReset), title: L10n.shelfEntryActionRepeat)
                            .minimumTapTarget()
                    }
                    .buttonStyle(.borderless)
                    .accessibilityLabel(Text(L10n.brewRepeatLast))
                    .accessibilityHint(Text(L10n.brewRepeatHint))
                    .accessibilityIdentifier("shelf-entry-repeat-last")
                }
                if model.canSetFinished {
                    Button {
                        model.setFinished(!model.isFinished)
                    } label: {
                        BagActionTile(icon: .system(model.isFinished ? "checkmark.circle.fill" : "circle"), title: L10n.shelfEntryFinished, isSelected: model.isFinished)
                            .minimumTapTarget()
                    }
                    .buttonStyle(.borderless)
                    .accessibilityLabel(Text(L10n.shelfEntryFinished))
                    .accessibilityValue(Text(model.isFinished ? L10n.shelfEntryFinishedOn : L10n.shelfEntryFinishedOff))
                    .accessibilityAddTraits(.isToggle)
                    .accessibilityIdentifier("shelf-entry-finished")
                }
                // The ways out of a wrong scan, in plain sight and not behind a gesture (M2-T110): this one, and
                // "Wrong coffee?" at the bottom of "Information" (M2-T148).
                Button(role: .destructive) {
                    if model.canDelete {
                        confirmingDelete = true
                    } else {
                        explainingDelete = true
                    }
                } label: {
                    BagActionTile(icon: .art(Theme.Art.iconTrash), title: L10n.shelfEntryActionRemove, isDestructive: true, isOff: isDeleteLocked)
                        .minimumTapTarget()
                }
                .buttonStyle(.borderless)
                // Off for a reason, it stays tappable and says why (M2-T147).
                .disabled(!model.canDelete && !isDeleteLocked)
                .offReason(isShowing: $explainingDelete, text: L10n.shelfEntryLockedReason, identifier: "shelf-entry-delete-reason")
                .accessibilityLabel(Text(L10n.shelfEntryDelete))
                .accessibilityValue(offValue)
                .accessibilityIdentifier("shelf-entry-delete")
            }
            .listRowInsets(EdgeInsets(top: 8, leading: 8, bottom: 8, trailing: 8))
        }
        .surfaceRow()
    }

    /// The accessibility value of the removal: empty while it can be used, else that it is off and why (M2-T147).
    private var offValue: Text {
        model.lockReason == nil ? Text(verbatim: String()) : L10n.buttonOffValue(L10n.shelfEntryLockedReason)
    }

    /// The captions of the buttons the row shows now, under the same conditions as the buttons themselves.
    private var actionCaptions: [String] {
        var captions = [L10n.shelfEntryActionBrew]
        if let repeats, repeats.lastBrew != nil {
            captions.append(L10n.shelfEntryActionRepeat)
        }
        if model.canSetFinished {
            captions.append(L10n.shelfEntryFinished)
        }
        captions.append(L10n.shelfEntryActionRemove)
        return captions
    }

    /// "Wrong coffee?" at the bottom of "Information" (M2-T148): puts the bag on another coffee, with brews or without
    /// (ADR 0064, M2-T152). With brews an alert first says how many brews and ratings move (Cancel changes nothing);
    /// without, the choice opens at once.
    private var wrongCoffeeButton: some View {
        Button {
            guard model.canChangeBean else {
                return
            }
            if let moves = model.coffeeChangeMoves(), moves.brews > 0 {
                coffeeChange = moves
            } else {
                isChoosingBean = true
            }
        } label: {
            Text(L10n.shelfEntryActionChangeBean)
                .fontWeight(.semibold)
                .foregroundStyle(model.canChangeBean ? Theme.accent : Theme.textSecondary)
                .multilineTextAlignment(.leading)
                .fixedSize(horizontal: false, vertical: true)
                .frame(maxWidth: .infinity, minHeight: 44, alignment: .leading)
                .contentShape(Rectangle())
        }
        .buttonStyle(.borderless)
        .minimumTapTarget()
        .disabled(!model.canChangeBean)
        .accessibilityHint(Text(L10n.shelfEntryChangeBean))
        .accessibilityIdentifier("shelf-entry-change-bean")
    }

    /// The alert of a coffee change with brews is up.
    private var isConfirmingCoffeeChange: Binding<Bool> {
        Binding(
            get: { coffeeChange != nil },
            set: { isShown in
                if !isShown {
                    coffeeChange = nil
                }
            }
        )
    }

    /// The brews of this bag, to rate one later (M2-T20), with their number. A value link, resolved at the stack
    /// root (M2-T40).
    private func brewsLink(_ route: BrewRoute) -> some View {
        NavigationLink(value: BrewListRoute(shelfEntryLocalID: route.shelfEntryLocalID)) {
            LabeledContent {
                Text(model.brewCount, format: .number)
            } label: {
                Label {
                    Text(L10n.brewListTitle)
                        .foregroundStyle(Theme.textPrimary)
                } icon: {
                    // Explicit, not the inherited tint (M2-T81): the icon is an accent value on the card.
                    ThemeGlyph(Theme.Art.iconList)
                        .foregroundStyle(Theme.accent)
                        .accessibilityHidden(true)
                }
            }
            .minimumTapTarget()
        }
        .accessibilityIdentifier("shelf-entry-brews")
    }

    // MARK: - Bindings and actions

    /// The brew form of a stored entry that still exists; nil while adding (M2-T19).
    private var brewRoute: BrewRoute? {
        guard case .edit(let localID) = model.mode, model.failure != .notFound, !model.didDelete else {
            return nil
        }
        return BrewRoute(shelfEntryLocalID: localID)
    }

    private func save() {
        guard let localID = model.save() else {
            return
        }
        onFinished(localID)
        if !isEmbedded {
            dismiss()
        }
    }

    private func delete() {
        guard model.delete() else {
            return
        }
        onFinished(nil)
        dismiss()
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

/// The coffees on the device, to put a stored entry on another one, with brews or without (ADR 0064): a tap puts the bag
/// on it at once and goes back (M2-T168); "Scan or describe another coffee" puts the same bag on what the scan flow saves
/// (M2-T152).
struct ShelfBeanChoiceList: View {
    let model: ShelfEntryEditorModel
    let vocabulary: VocabularyStore
    let language: VocabularyLanguage
    /// Scans or describes another bean for this bag (M2-T110); nil offers only the beans on the device.
    var onChooseDifferentBean: (@MainActor (UUID) -> Void)? = nil
    @Environment(\.dismiss) private var dismiss
    @State private var choices: [ShelfBeanChoice] = []

    var body: some View {
        List {
            if let onChooseDifferentBean, case .edit(let entryID) = model.mode {
                // The beans on the device are only those already known; a new one comes from the scanner, or from
                // its "Describe the bean instead" with the pick lists. Its Save puts this bag on it (M2-T152).
                Section {
                    Button {
                        onChooseDifferentBean(entryID)
                    } label: {
                        Label {
                            Text(L10n.shelfEntryScanDifferent)
                        } icon: {
                            ThemeGlyph(Theme.Art.iconBeanAmber)
                                .accessibilityHidden(true)
                        }
                        .foregroundStyle(Theme.textPrimary)
                        .minimumTapTarget()
                    }
                    .accessibilityHint(Text(L10n.shelfEntryScanDifferentHint))
                    .accessibilityIdentifier("shelf-entry-replace-bean")
                } header: {
                    ThemeBeanFormHeader(title: L10n.shelfEntryScanDifferentHeader, info: InfoSpec(L10n.shelfEntryScanDifferentFooter, identifier: "info-shelf-entry-scan-different-footer"))
                }
                .surfaceRow()
            }
            ForEach(choices) { choice in
                choiceRow(choice)
            }
        }
        .bagTypeHierarchy()
        .marbleScreen()
        .navigationTitle(Text(L10n.shelfEntryChooseBeanTitle))
        .navigationBarTitleDisplayMode(.inline)
        .onAppear {
            choices = model.beanChoices()
        }
    }

    private func choiceRow(_ choice: ShelfBeanChoice) -> some View {
        Group {
            Button {
                model.chooseBean(choice)
                dismiss()
            } label: {
                HStack {
                    BeanSummaryView(summary: choice.summary, vocabulary: vocabulary, language: language)
                    Spacer()
                    if choice.id == model.beanLocalID {
                        Image(systemName: "checkmark")
                            .accentText()
                            .accessibilityHidden(true)
                    }
                }
                .contentShape(Rectangle())
            }
            .tint(Theme.textPrimary)
            .accessibilityAddTraits(choice.id == model.beanLocalID ? .isSelected : [])
            .accessibilityIdentifier("shelf-entry-bean-choice")
            .surfaceRow()
        }
    }
}
