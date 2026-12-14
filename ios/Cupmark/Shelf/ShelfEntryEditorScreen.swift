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
    /// Told before a bag is made primary (M14-T74), so the Home screen keeps its order until it is shown again.
    private let onMakingPrimary: @MainActor (UUID) -> Void
    @Environment(\.dismiss) private var dismiss
    @Environment(\.apiClient) private var apiClient
    @Environment(\.locale) private var locale
    @State private var confirmingDelete = false
    /// A tap on the greyed-out removal shows why it is off (M2-T147).
    @State private var explainingDelete = false
    @State private var swipeClock = ShelfDragClock()
    /// The own name and maker are being edited (M2-T128).
    @State private var isNaming = false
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
    /// The method the chips of "My brews" chose (M2-T52): view state, shared with the diagram under the action bar
    /// (M2-T198). It resets when the screen is left.
    @State private var averagesChoice: CoffeeAveragesChoice = .all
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
        onMakingPrimary: @escaping @MainActor (UUID) -> Void = { _ in },
        onFinished: @escaping @MainActor (UUID?) -> Void = { _ in }
    ) {
        _model = State(initialValue: ShelfEntryEditorModel(mode: mode, store: store))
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
                // The criteria diagram, first under the action bar and in no group (M2-T198); nothing with fewer
                // than three criteria with a value.
                CoffeeDiagramSection(averages: shownAverages, choice: averagesChoice, vocabulary: vocabulary, language: language, reference: model.tasteReference)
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
                        ThemeGlyph(Theme.Icon.warning)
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
                CoffeeAveragesSection(averages: shownAverages, vocabulary: vocabulary, language: language, reference: model.tasteReference, expansion: $averagesGroup, community: community.state, choice: $averagesChoice)
                // A rated catalogue coffee shares a rating card image (M12-T25): the catalogue's name and maker and the
                // person's own means, never an own name, a note or a photo.
                if let card = ratingCard {
                    Section {
                        ShareImageButton(
                            title: L10n.bagShareRating,
                            previewTitle: L10n.shareRatingTitle,
                            identifier: "bag-share-rating",
                            key: card
                        ) { [locale] in
                            ShareImageRenderer.image(of: RatingCardImageView(card: card, locale: locale), locale: locale)
                        }
                    }
                    .surfaceRow()
                }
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
            BagOwnPhotoButton(model: ownPhoto, allowsTap: { swipeClock.allowsTap }) {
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

    /// The whole picture of a catalogue bag whose look has no front (M7-T161); nil for any other bag.
    private var graphicPhoto: CGImage? {
        guard case .edit(let localID) = model.mode else {
            return nil
        }
        return model.store.bagLookLibrary.photo(of: localID)
    }

    /// The pop-in of the top box's bag (M14-T60); still while adding.
    private var graphicPopIn: BagPopInSource {
        guard case .edit(let localID) = model.mode else {
            return .still
        }
        return model.store.bagLookLibrary.popIn(of: localID)
    }

    /// What the top box draws (M2-T177); nil while adding.
    private var graphicChoice: BagGraphicChoice? {
        guard case .edit(let localID) = model.mode else {
            return nil
        }
        return BagGraphicChoice.choose(look: model.store.bagLookLibrary.look(of: localID), localID: localID)
    }

    /// The bag's own averages with the bean's community numbers on the rows the server gave them (M4-T23): what the
    /// diagram and "My brews" both show.
    private var shownAverages: CoffeeAverages {
        model.averages.withCommunity(community.state.values)
    }

    /// The rating card of this bag (M12-T25): nil unless it is a catalogue coffee with a rated brew.
    private var ratingCard: RatingCard? {
        RatingCard.make(
            summary: model.titleSummary.withCatalogueRoaster(shownRoaster?.name),
            averages: model.averages,
            labels: ShareCardLabels(vocabulary: vocabulary, language: language)
        )
    }

    /// The score the shelf writes on this bag (`HomeBagScore`): the bag's own mean overall, nil without a rated brew.
    private var bagScore: String? {
        guard let mean = model.averages.summaryOverall else {
            return nil
        }
        return HomeBagScore.text(OverallAverage(mean: mean, ratedBrews: model.averages.ratedBrews), locale: locale)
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
                // No accessibility modifier on the stack: one there gives the button the frame of the whole graphic, and a
                // tap in its middle misses the badge. The button carries its own (the name is read before it).
                // The button stands on the bag's top leading corner, a little outside it (owner, 2026-12-08): the name and
                // the score are written on the bag as on the shelf, and the button covers neither (the score is at the
                // top trailing corner of a front, the name below).
                ZStack(alignment: .topLeading) {
                    BagGraphicView(
                        choice: graphic,
                        layout: BagPackagePhotoSize.layout(screen: wholeScreen),
                        title: model.titleSummary.title(vocabulary: vocabulary, language: language),
                        score: bagScore,
                        photo: graphicPhoto,
                        popIn: graphicPopIn
                    )
                    .overlay(alignment: .bottomLeading) {
                        // UI tests only: which label the bag is drawn with.
                        BagFigureMarker(choice: graphic, hasText: true, prefix: "shelf-entry-bag")
                    }
                    ownPhotoButton
                        .offset(x: -BagOwnPhotoButton.cornerOverhang, y: -BagOwnPhotoButton.cornerOverhang)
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
                // The Home keeps its order until this screen is closed, so its tile can move there (M14-T74).
                if case .edit(let entryID) = model.mode {
                    onMakingPrimary(entryID)
                }
                if model.makePrimary() == .moved {
                    // The button turns into the label: say so, so VoiceOver's focus does not drop silently.
                    AccessibilityNotification.Announcement(L10n.shelfEntryPrimaryText).post()
                }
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
            Text(verbatim: L10n.shelfEntryPrimaryText)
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
                    BagActionTile(icon: .art(Theme.Icon.addBrew), title: L10n.shelfEntryActionBrew, isPrimary: true)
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
                        BagActionTile(icon: .system("arrow.clockwise"), title: L10n.shelfEntryActionRepeat)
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
                // The way out of a wrong scan, in plain sight and not behind a gesture (M2-T110).
                Button(role: .destructive) {
                    if model.canDelete {
                        confirmingDelete = true
                    } else {
                        explainingDelete = true
                    }
                } label: {
                    BagActionTile(icon: .art(Theme.Icon.trash), title: L10n.shelfEntryActionRemove, isDestructive: true, isOff: isDeleteLocked)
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
                    // The row family's caramel, not the inherited tint (M2-T81, M14-T42).
                    ThemeIcon(.art(.list), family: .row)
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
