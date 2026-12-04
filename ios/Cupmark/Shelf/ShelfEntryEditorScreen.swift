import Combine
import SwiftUI

/// Adds a bag to the shelf, or shows and edits one (M2-T18, docs/04 F1 step 5).
///
/// - The order (M2-T118): the name (the largest text) with the score; for a stored bag one row of action buttons
///   (brew, repeat the last brew, finished, remove) and then the groups, of which "Information" (with the bean and
///   "Different Bean", M2-T130) and the characteristics (the bean's description) start open. The taste reference is a
///   card of its own directly under "Information". While adding there are no actions.
/// - Purchase date: a date picker, today by default. Roast date: optional, behind a toggle.
///   Bag size and price band: pick lists from the bundled vocabulary. Nothing but the bag's own name and maker is typed.
/// - The person's own name and maker for the bag (M2-T128, ADR 0058): a pencil next to the name of a stored bag; the
///   name is asked at the top while a bag without a catalogue name is added. The one text field is
///   `BagName/BagNameField`.
/// - A stored entry also offers another bean and removal. Both are off while brews on the device reference the
///   entry (D14, ADR 0012): greyed out, and a tap shows why (M2-T147); VoiceOver reads the reason on the button.
///   "Different Bean" also has the reason behind the info icon of its row.
/// - The bag's own characteristics (species, origin, process, roast level, variety; M2-T104,
///   ADR 0052) come below the actions and stay editable while brews exist.
/// - Save and removal write through `ShelfEntryEditorModel` to `AccountStore`, which queues
///   them in the outbox, so they work offline.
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
    @Environment(\.dynamicTypeSize) private var dynamicTypeSize
    @State private var confirmingDelete = false
    /// A tap on a greyed-out button shows why it is off (M2-T147): the removal, "Different Bean".
    @State private var explainingDelete = false
    @State private var explainingBeanChange = false
    /// A swipe to another bag was refused because of unsaved changes (M2-T144).
    @State private var explainingSwipe = false
    @State private var swipeClock = ShelfDragClock()
    /// The own name and maker are being edited (M2-T128).
    @State private var isNaming = false
    /// The list of other beans is pushed ("Different Bean").
    @State private var isChoosingBean = false
    /// The brew photos of this bag (M2-T118); nil while adding.
    @State private var photos: BagPhotosModel?
    /// The package photo left of the name (M2-T129): the own label photo, else the catalogue picture, else none; nil
    /// while adding.
    @State private var packagePhoto: BagPackagePhotoModel?
    /// The size of the screen, measured, for the package photo's size (a bag of the title screen's shelf).
    @State private var screenSize: CGSize = .zero
    /// The brew form of this entry, while open (M2-T19).
    @State private var brewing: BrewRoute?
    /// "Repeat Last Brew" and the recipes of a stored entry (M2-T27); nil while adding.
    @State private var repeats: BrewStartModel?
    /// "My brews of this coffee" starts closed (M2-T110); the summary row at the top opens it.
    @State private var averagesGroup = SectionCollapse()
    /// "Choose a different bean" on a stored bag without brews (M2-T110): the shelf removes this bag once the
    /// replacement is saved, and opens the scan flow. Nil where the screen has no shelf behind it.
    private let onChooseDifferentBean: (@MainActor (UUID) -> Void)?
    /// The community numbers of the bean (M4-T23): read from the server, kept for the session only.
    @State private var community = CommunityModel()
    @Environment(\.communityLoader) private var communityLoader
    @Environment(\.entitlementProvider) private var entitlementProvider

    init(
        store: AccountStore,
        mode: ShelfEntryEditorModel.Mode,
        vocabulary: VocabularyStore,
        language: VocabularyLanguage,
        isEmbedded: Bool = false,
        paging: BagPaging? = nil,
        onChooseDifferentBean: (@MainActor (UUID) -> Void)? = nil,
        onFinished: @escaping @MainActor (UUID?) -> Void = { _ in }
    ) {
        _model = State(initialValue: ShelfEntryEditorModel(mode: mode, store: store))
        if case .edit(let localID) = mode {
            _repeats = State(initialValue: BrewStartModel(shelfEntry: localID, store: store))
            _photos = State(initialValue: BagPhotosModel(shelfEntry: localID, store: store, vocabulary: vocabulary, language: language))
            _packagePhoto = State(initialValue: BagPackagePhotoModel(entryLocalID: localID, store: store))
        }
        self.vocabulary = vocabulary
        self.language = language
        self.onFinished = onFinished
        self.isEmbedded = isEmbedded
        self.paging = paging
        self.onChooseDifferentBean = onChooseDifferentBean
    }

    var body: some View {
        ScrollViewReader { proxy in
            form(scrollTo: proxy)
        }
    }

    private func form(scrollTo proxy: ScrollViewProxy) -> some View {
        Form {
            titleSection(scrollTo: proxy)
            // A bag without a catalogue name is named as it is added (M2-T128).
            if model.isAdding, model.needsName {
                BagNameSection(model: model)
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
                // What is known about the bag, then the bean's description: both open (M2-T118).
                ShelfEntryInformationSection(model: model, vocabulary: vocabulary, language: language) {
                    beanRow
                } brews: {
                    brewsLink(route)
                }
                // The taste reference (M2-T130): its own card under "Information", no header; nothing without a match.
                TasteReferenceSection(query: model.tasteReferenceQuery, vocabulary: vocabulary, language: language, showsRoastScale: false)
            }
            // The bag's own characteristics, editable with brews or without (M2-T104, ADR 0052).
            if model.canEditAttributes {
                ShelfEntryCharacteristicsSection(model: model, vocabulary: vocabulary, language: language, startsOpen: brewRoute != nil)
            }
            if brewRoute != nil {
                // The recipes, one tap from a brew once open (M2-T27).
                if let repeats {
                    BrewStartSection(model: repeats, vocabulary: vocabulary, language: language) { start in
                        brewing = start
                    }
                }
                // The user's own averages for this bag (M2-T44), with the reference's bands. The rows carry the bean's
                // community numbers when the server gave them (M4-T23).
                CoffeeAveragesSection(averages: model.averages.withCommunity(community.state.values), vocabulary: vocabulary, language: language, reference: model.tasteReference, expansion: $averagesGroup, community: community.state)
                if let photos {
                    BagPhotosSection(model: photos)
                }
            } else if model.hasBean {
                // A bag being added has no averages: the reference of the chosen bean stands on its own (M2-T97).
                TasteReferenceSection(query: model.tasteReferenceQuery, vocabulary: vocabulary, language: language, collapsible: true)
            }
            ShelfEntryDatesSection(model: model, showsDaysSinceRoast: brewRoute == nil)
            ShelfEntryBagSection(model: model, vocabulary: vocabulary, language: language)
            // The order on the shelf (M2-T78): a current bag with another current bag to move past.
            if brewRoute != nil, model.shelfPlace.isOffered {
                orderSection
            }
        }
        // The text inside the sections is smaller than their titles and the name (M2-T118).
        .font(BagTypeScale.text)
        .listSectionSpacing(.compact)
        .scrollDismissesKeyboard(.interactively)
        // A stored bag's colour on the shelf, faint, over the marble (M2-T145).
        .bagBackdrop(backdrop)
        .marbleScreen()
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
        .alert(L10n.shelfEntryDeleteConfirmTitle, isPresented: $confirmingDelete) {
            Button(L10n.commonCancel, role: .cancel) {}
            Button(role: .destructive) {
                delete()
            } label: {
                Text(L10n.shelfEntryDelete)
            }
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
            packagePhoto?.reload()
        }
        // A bag's own photo is written after the bag was saved, off the main actor (M2-T129).
        .onReceive(NotificationCenter.default.publisher(for: AccountStore.bagLabelPhotoDidChangeNotification, object: model.store)) { _ in
            packagePhoto?.reload(photoChanged: true)
        }
        .loadsPackagePhoto(brewRoute == nil ? nil : packagePhoto, size: BagPackagePhotoSize.bagSize(screen: screenSize))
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
        }
        // The bean's community numbers (M4-T23), for a stored bag only: asked of the server, kept for the session,
        // hidden while offline or on a failed read. Again when the entitlement changes (a purchase).
        .task(id: communityReadKey) {
            await loadCommunity()
        }
        .onReceive(NotificationCenter.default.publisher(for: ServerEntitlementProvider.didChangeNotification)) { _ in
            Task {
                await loadCommunity()
            }
        }
    }

    /// The tint of a stored bag's picture on the shelf; nil while adding (M2-T145).
    private var backdrop: BagTint? {
        guard case .edit(let localID) = model.mode else {
            return nil
        }
        return BagTint(art: HomeBagArt.name(for: localID))
    }

    /// The bean the community read is for; nil for a bag being added (no averages there, T24 shows the bean).
    private var communityReadKey: String? {
        brewRoute == nil ? nil : model.beanServerID
    }

    private func loadCommunity() async {
        guard communityReadKey != nil else {
            return
        }
        await community.load(bean: model.beanServerID, loader: communityLoader, provider: entitlementProvider)
    }

    // MARK: - Sections

    private func titleSection(scrollTo proxy: ScrollViewProxy) -> some View {
        // The very top: the name, the largest text, with the score under it (M2-T118). A tap on the score scrolls
        // to the dimension section below. A swipe on it turns to the neighbouring bag (M2-T144).
        Section {
            Group {
                if let paging, brewRoute != nil {
                    BagSwipeArea(
                        neighbours: paging.neighbours,
                        isBlocked: model.hasChanges,
                        clock: swipeClock,
                        onBlocked: { explainingSwipe = true },
                        onTurn: paging.turn
                    ) {
                        titleView(scrollTo: proxy)
                    } neighbour: { other in
                        BagTitlePreview(bag: other, store: model.store, vocabulary: vocabulary, language: language, photoSize: BagPackagePhotoSize.bagSize(screen: screenSize))
                    }
                    .listRowInsets(EdgeInsets())
                    .offReason(isShowing: $explainingSwipe, text: L10n.bagSwipeUnsaved, identifier: "bag-swipe-unsaved")
                } else {
                    titleView(scrollTo: proxy)
                }
            }
            .sheet(isPresented: $isNaming) {
                BagNameSheet(model: model)
            }
            // The Open Food Facts picture carries its attribution (ADR 0011); the own photo needs none.
            if brewRoute != nil, let shown = packagePhoto?.shown, !shown.isOwn {
                Text(L10n.openFoodFactsAttribution)
                    .font(.caption2)
                    .secondaryText()
                    .fixedSize(horizontal: false, vertical: true)
                    .accessibilityIdentifier("shelf-entry-package-photo-attribution")
            }
        }
        .surfaceRow()
    }

    private func titleView(scrollTo proxy: ScrollViewProxy) -> some View {
        BagTitleView(
            summary: model.titleSummary,
            vocabulary: vocabulary,
            language: language,
            isAwaitingName: model.isAwaitingName,
            onEdit: editNameAction,
            onPrevious: turnAction(paging?.neighbours.previous),
            onNext: turnAction(paging?.neighbours.next),
            identifier: "shelf-entry-bean"
        ) {
            // The package photo (M2-T129): own, else the catalogue's, else nothing.
            if brewRoute != nil, let packagePhoto {
                BagPackagePhotoView(model: packagePhoto, size: BagPackagePhotoSize.bagSize(screen: screenSize))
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
            }
        }
    }

    /// VoiceOver's "Previous bag" and "Next bag" (M2-T144): the same turn as the swipe, with the same refusal while
    /// changes are not saved. Nil where there is no such bag.
    private func turnAction(_ other: UUID?) -> (@MainActor () -> Void)? {
        guard let paging, let other, brewRoute != nil else {
            return nil
        }
        return {
            if model.hasChanges {
                explainingSwipe = true
            } else {
                paging.turn(other)
            }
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
    /// "Finished" writes at once, not with "Save" (M2-T68; the explanation is in the "Status" row of Information).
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
                // "Different Bean" next to the bean in "Information" (M2-T130).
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

    /// The accessibility value of the removal and of "Different Bean": empty while they can be used, else that
    /// they are off and why (M2-T147).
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

    /// The bean of the bag with "Different Bean" next to it (M2-T130; under it at the accessibility text sizes). Off
    /// while the bag has brews (D14): a tap on the greyed-out button shows why (M2-T147), and so does this row's icon.
    private var beanRow: some View {
        RowWithInfo(
            model.lockReason != nil ? InfoSpec(L10n.shelfEntryLockedReason, identifier: "shelf-entry-bean-locked-reason") : nil,
            subject: L10n.shelfEntryBeanHeader
        ) {
            let layout = dynamicTypeSize.isAccessibilitySize
                ? AnyLayout(VStackLayout(alignment: .leading, spacing: 8))
                : AnyLayout(HStackLayout(spacing: 8))
            layout {
                VStack(alignment: .leading, spacing: 2) {
                    Text(L10n.shelfEntryBeanHeader)
                    model.bean.nameText(vocabulary: vocabulary, language: language)
                        .secondaryText()
                        .fixedSize(horizontal: false, vertical: true)
                }
                .frame(maxWidth: .infinity, alignment: .leading)
                .accessibilityElement(children: .combine)
                .accessibilityIdentifier("shelf-entry-info-bean")
                Button {
                    if model.canChangeBean {
                        isChoosingBean = true
                    } else {
                        explainingBeanChange = true
                    }
                } label: {
                    Text(L10n.shelfEntryActionChangeBean)
                        .fontWeight(.semibold)
                        .foregroundStyle(model.canChangeBean ? Theme.accent : Theme.textSecondary)
                        .padding(.horizontal, 10)
                        .frame(minWidth: 44, minHeight: 44)
                        .overlay {
                            RoundedRectangle(cornerRadius: 12, style: .continuous)
                                .strokeBorder(Theme.accent.opacity(0.35), lineWidth: 1)
                        }
                        .contentShape(Rectangle())
                }
                .ownTapInSharedRow()
                .disabled(!model.canChangeBean && model.lockReason == nil)
                .offReason(isShowing: $explainingBeanChange, text: L10n.shelfEntryLockedReason, identifier: "shelf-entry-change-bean-reason")
                .accessibilityLabel(Text(L10n.shelfEntryChangeBean))
                .accessibilityValue(offValue)
                .accessibilityIdentifier("shelf-entry-change-bean")
            }
        }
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

    /// "Move up" and "Move down" (M2-T78, ADR 0041): the reliable way to change the order of the
    /// bags, besides the scene's drag and drop and accessibility actions. A button
    /// that cannot move (the first bag up, the last one down) is disabled and drawn in the secondary
    /// text colour; it writes at once, like the switch above.
    private var orderSection: some View {
        CollapsibleFormSection(title: L10n.shelfEntryOrderHeader, identifier: "form-order") {
            moveButton(L10n.homeBagMoveUp, systemImage: "arrow.up", offset: -1, isEnabled: model.shelfPlace.canMoveUp, identifier: "shelf-entry-move-up")
            moveButton(L10n.homeBagMoveDown, systemImage: "arrow.down", offset: 1, isEnabled: model.shelfPlace.canMoveDown, identifier: "shelf-entry-move-down")
        }
    }

    private func moveButton(_ title: LocalizedStringKey, systemImage: String, offset: Int, isEnabled: Bool, identifier: String) -> some View {
        Button {
            _ = model.moveOnShelf(by: offset)
        } label: {
            Label {
                Text(title)
                    .foregroundStyle(isEnabled ? Theme.textPrimary : Theme.textSecondary)
            } icon: {
                Image(systemName: systemImage)
                    .foregroundStyle(isEnabled ? Theme.accent : Theme.textSecondary)
            }
            .frame(maxWidth: .infinity, minHeight: 44, alignment: .leading)
            .contentShape(Rectangle())
        }
        .disabled(!isEnabled)
        .accessibilityHint(Text(L10n.shelfEntryOrderHint))
        .accessibilityIdentifier(identifier)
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
        }
    }
}

/// The beans on the device, to put a stored entry on another bean. Only reachable while the
/// entry has no brews (D14).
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
                // its "Describe the bean instead" with the pick lists. The old bag goes once the new one is saved.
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
            .surfaceRow()
        }
    }
}
