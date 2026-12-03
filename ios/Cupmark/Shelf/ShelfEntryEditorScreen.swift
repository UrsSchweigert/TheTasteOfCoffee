import Combine
import SwiftUI

/// Adds a bag to the shelf, or shows and edits one (M2-T18, docs/04 F1 step 5).
///
/// - Purchase date: a date picker, today by default. Roast date: optional, behind a toggle.
///   Bag size and price band: pick lists from the bundled vocabulary. Nothing is typed.
/// - A stored entry also offers another bean and removal. Both are disabled while brews on
///   the device reference the entry, with the reason below them (D14, ADR 0012).
/// - The bag's own characteristics (species, origin, process, roast level, variety; M2-T104,
///   ADR 0052) come below the bean picker and stay editable while brews exist.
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
    @Environment(\.dismiss) private var dismiss
    @State private var confirmingDelete = false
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
        onChooseDifferentBean: (@MainActor (UUID) -> Void)? = nil,
        onFinished: @escaping @MainActor (UUID?) -> Void = { _ in }
    ) {
        _model = State(initialValue: ShelfEntryEditorModel(mode: mode, store: store))
        if case .edit(let localID) = mode {
            _repeats = State(initialValue: BrewStartModel(shelfEntry: localID, store: store))
        }
        self.vocabulary = vocabulary
        self.language = language
        self.onFinished = onFinished
        self.isEmbedded = isEmbedded
        self.onChooseDifferentBean = onChooseDifferentBean
    }

    var body: some View {
        ScrollViewReader { proxy in
            form(scrollTo: proxy)
        }
    }

    private func form(scrollTo proxy: ScrollViewProxy) -> some View {
        Form {
            // The very top of a stored entry, a card (M2-T56b): the days since roast and "Overall
            // 7.4, rated brews 3" (M2-T48); a tap scrolls to the dimension section below.
            if brewRoute != nil {
                CoffeeSummaryRow(averages: model.averages, product: model.productAverage, daysSinceRoast: model.daysSinceRoast) {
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
            if let route = brewRoute {
                // "Brew" is the amber pill of the title screen with its brew picture (M2-T79c); the
                // list of brews is a card row under it.
                Section {
                    Button {
                        brewing = route
                    } label: {
                        ThemePillLabel(kind: .amber, icon: Theme.Art.iconAddBrew, title: L10n.brewStart)
                    }
                    .buttonStyle(.titlePill(.amber))
                    .accessibilityIdentifier("shelf-entry-brew")
                }
                .themePillRow()
                Section {
                    // The brews of this bag, to rate one later (M2-T20).
                    // A value link, resolved at the stack root (M2-T40).
                    NavigationLink(value: BrewListRoute(shelfEntryLocalID: route.shelfEntryLocalID)) {
                        Label {
                            Text(L10n.brewListTitle)
                                .foregroundStyle(Theme.textPrimary)
                        } icon: {
                            // Explicit, not the inherited tint (M2-T81): the icon is an accent value on the card.
                            ThemeGlyph(Theme.Art.iconList)
                                .foregroundStyle(Theme.accent)
                                .accessibilityHidden(true)
                        }
                        .minimumTapTarget()
                    }
                    .accessibilityIdentifier("shelf-entry-brews")
                }
                .surfaceRow()
                // One tap from a repeat of the last brew or a recipe (M2-T27).
                if let repeats {
                    BrewStartSection(model: repeats, vocabulary: vocabulary, language: language) { start in
                        brewing = start
                    }
                }
            }
            // The bean and its characteristics first, then what is known about it: the reference and the
            // averages come below the bean (M2-T101, the layout half of M2-T96).
            beanSection
            // The bag's own characteristics, below the bean picker, editable with brews or without
            // (M2-T104, ADR 0052); the reference below follows them.
            if model.canEditAttributes {
                ShelfEntryCharacteristicsSection(model: model, vocabulary: vocabulary, language: language)
            }
            // The user's own averages for this bag (M2-T44).
            if brewRoute != nil {
                // The rows carry the bean's community numbers when the server gave them (M4-T23).
                CoffeeAveragesSection(averages: model.averages.withCommunity(community.state.values), vocabulary: vocabulary, language: language, reference: model.tasteReference, unavailableSpecies: model.tasteReferenceUnavailableSpecies, expansion: $averagesGroup, community: community.state)
            } else if model.hasBean {
                // A bag being added has no averages: the reference of the chosen bean stands on its own (M2-T97).
                TasteReferenceSection(query: model.tasteReferenceQuery, vocabulary: vocabulary, language: language, collapsible: true)
            }
            if model.canSetFinished {
                finishedSection
            }
            // A stored bag shows the days since the roast in the card at the top (M2-T56b).
            ShelfEntryDatesSection(model: model, showsDaysSinceRoast: brewRoute == nil)
            ShelfEntryBagSection(model: model, vocabulary: vocabulary, language: language)
            // The order on the shelf (M2-T78): a current bag with another current bag to move past.
            if brewRoute != nil, model.shelfPlace.isOffered {
                orderSection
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
        }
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
        .sheet(item: $brewing) { route in
            // The brew form, then the rating of the new brew (M2-T20).
            BrewSheet(store: model.store, route: route, vocabulary: vocabulary, language: language)
        }
        .onReceive(NotificationCenter.default.publisher(for: AccountStore.didSaveNotification, object: model.store)) { _ in
            // A pull or the engine may have added a brew or set a flag meanwhile.
            model.refresh()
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

    private var beanSection: some View {
        Section {
            // The bean first: it stays open, because it says what was found (a wrong scan is seen here, M2-T110).
            BeanSummaryView(summary: model.bean, vocabulary: vocabulary, language: language)
                .accessibilityIdentifier("shelf-entry-bean")
            // The two ways out of a wrong scan, in plain sight and not behind a gesture (M2-T110). A bag with
            // brews keeps the rule of D14: both are off and the reason is below.
            if !model.isAdding {
                NavigationLink {
                    ShelfBeanChoiceList(model: model, vocabulary: vocabulary, language: language, onChooseDifferentBean: onChooseDifferentBean)
                } label: {
                    Text(L10n.shelfEntryChangeBean)
                        .minimumTapTarget()
                }
                .disabled(!model.canChangeBean)
                .accessibilityIdentifier("shelf-entry-change-bean")
                Button(role: .destructive) {
                    confirmingDelete = true
                } label: {
                    Text(L10n.shelfEntryDelete)
                        .minimumTapTarget()
                }
                .disabled(!model.canDelete)
                .accessibilityIdentifier("shelf-entry-delete")
            }
        } header: {
            // Why the two actions are off: the info icon holds the text, in the header plate next to the bean glyph
            // (M2-T109; M2-T116: it sat alone in a row at the end of the card).
            ThemeBeanFormHeader(
                title: L10n.shelfEntryBeanHeader,
                singleLine: true,
                info: !model.isAdding && model.lockReason != nil ? InfoSpec(L10n.shelfEntryLockedReason, identifier: "shelf-entry-locked-reason") : nil
            )
        }
        .surfaceRow()
    }

    /// The switch "Finished" (M2-T68): a stored bag only. It writes at once, not with "Save"
    /// (the footer says what it does), and has a 44 pt row like every switch of the form.
    private var finishedSection: some View {
        Section {
            Toggle(isOn: isFinished) {
                Text(L10n.shelfEntryFinished)
            }
            .tint(Theme.accent)
            .frame(minHeight: 44)
            .accessibilityIdentifier("shelf-entry-finished")
        } header: {
            // A small header line carries the icon (M2-T116: it was alone in a row below the switch).
            ThemeBeanFormHeader(title: L10n.shelfEntryFinishedHeader, info: InfoSpec(L10n.shelfEntryFinishedFooter, identifier: "info-shelf-entry-finished-footer"))
        }
        .surfaceRow()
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

    private var isFinished: Binding<Bool> {
        Binding(
            get: { model.isFinished },
            set: { isOn in model.setFinished(isOn) }
        )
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
