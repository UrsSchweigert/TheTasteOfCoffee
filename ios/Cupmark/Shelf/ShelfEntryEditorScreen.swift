import Combine
import SwiftUI

/// Adds a bag to the shelf, or shows and edits one (M2-T18, docs/04 F1 step 5).
///
/// - Purchase date: a date picker, today by default. Roast date: optional, behind a toggle.
///   Bag size and price band: pick lists from the bundled vocabulary. Nothing is typed.
/// - A stored entry also offers another bean and removal. Both are disabled while brews on
///   the device reference the entry, with the reason below them (D14, ADR 0012).
/// - Save and removal write through `ShelfEntryEditorModel` to `AccountStore`, which queues
///   them in the outbox, so they work offline.
struct ShelfEntryEditorScreen: View {
    @State private var model: ShelfEntryEditorModel
    let vocabulary: VocabularyStore
    let language: VocabularyLanguage
    /// Called after a save with the entry's local id, and after a removal with nil, just
    /// before the screen dismisses itself.
    let onFinished: @MainActor (UUID?) -> Void
    @Environment(\.dismiss) private var dismiss
    @State private var confirmingDelete = false
    /// The brew form of this entry, while open (M2-T19).
    @State private var brewing: BrewRoute?
    /// "Repeat Last Brew" and the recipes of a stored entry (M2-T27); nil while adding.
    @State private var repeats: BrewStartModel?

    init(
        store: AccountStore,
        mode: ShelfEntryEditorModel.Mode,
        vocabulary: VocabularyStore,
        language: VocabularyLanguage,
        onFinished: @escaping @MainActor (UUID?) -> Void = { _ in }
    ) {
        _model = State(initialValue: ShelfEntryEditorModel(mode: mode, store: store))
        if case .edit(let localID) = mode {
            _repeats = State(initialValue: BrewStartModel(shelfEntry: localID, store: store))
        }
        self.vocabulary = vocabulary
        self.language = language
        self.onFinished = onFinished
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
                    withAnimation {
                        proxy.scrollTo(CoffeeAveragesSection.anchor, anchor: .top)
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
            // The user's own averages for this bag (M2-T44).
            if brewRoute != nil {
                CoffeeAveragesSection(averages: model.averages, vocabulary: vocabulary, language: language, reference: model.tasteReference, unavailableSpecies: model.tasteReferenceUnavailableSpecies)
            } else if model.hasBean {
                // A bag being added has no averages: the reference of the chosen bean stands on its own (M2-T97).
                TasteReferenceSection(query: model.tasteReferenceQuery, vocabulary: vocabulary, language: language)
            }
            beanSection
            if model.canSetFinished {
                finishedSection
            }
            datesSection
            bagSection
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
            if !model.isAdding {
                deleteSection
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
                if model.isAdding {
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
        .confirmationDialog(L10n.shelfEntryDeleteConfirmTitle, isPresented: $confirmingDelete, titleVisibility: .visible) {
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
    }

    // MARK: - Sections

    private var beanSection: some View {
        Section {
            BeanSummaryView(summary: model.bean, vocabulary: vocabulary, language: language)
                .accessibilityIdentifier("shelf-entry-bean")
            if !model.isAdding {
                NavigationLink {
                    ShelfBeanChoiceList(model: model, vocabulary: vocabulary, language: language)
                } label: {
                    Text(L10n.shelfEntryChangeBean)
                }
                .disabled(!model.canChangeBean)
                .accessibilityIdentifier("shelf-entry-change-bean")
            }
        } header: {
            ThemeBeanFormHeader(title: L10n.shelfEntryBeanHeader)
        } footer: {
            if model.lockReason != nil {
                Text(L10n.shelfEntryLockedReason)
                    .accessibilityIdentifier("shelf-entry-locked-reason")
                    .sectionNotePlate()
            }
        }
        .surfaceRow()
    }

    private var datesSection: some View {
        Section {
            DatePicker(selection: purchaseDate, in: ...model.latestDate, displayedComponents: .date) {
                Text(L10n.shelfPurchaseDate)
            }
            // The opened calendar takes the accent, not the system blue (M2-T81).
            .tint(Theme.accent)
            .accessibilityIdentifier("shelf-entry-purchase-date")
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
                // A stored entry shows the days in the card at the top (M2-T56b).
                if brewRoute == nil, let days = model.daysSinceRoast {
                    LabeledContent {
                        Text(days, format: .number)
                    } label: {
                        Text(L10n.shelfDaysSinceRoast)
                    }
                    .accessibilityElement(children: .combine)
                }
            }
        } header: {
            ThemeBeanFormHeader(title: L10n.shelfEntryDatesHeader)
        }
        .surfaceRow()
    }

    private var bagSection: some View {
        Section {
            OptionalVocabularyPicker(title: L10n.shelfEntryBagSize, selection: $model.draft.bagSize, vocabulary: vocabulary, language: language)
                .accessibilityIdentifier("shelf-entry-bag-size")
            OptionalVocabularyPicker(title: L10n.shelfEntryPriceBand, selection: $model.draft.priceBand, vocabulary: vocabulary, language: language)
                .accessibilityIdentifier("shelf-entry-price-band")
        } header: {
            ThemeBeanFormHeader(title: L10n.shelfEntryBagHeader)
        } footer: {
            if model.isAdding {
                Text(L10n.shelfEntryOfflineNote)
                    .sectionNotePlate()
            }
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
        } footer: {
            Text(L10n.shelfEntryFinishedFooter)
                .sectionNotePlate()
        }
        .surfaceRow()
    }

    /// "Move up" and "Move down" (M2-T78, ADR 0041): the reliable way to change the order of the
    /// bags, besides the scene's drag and drop and accessibility actions. A button
    /// that cannot move (the first bag up, the last one down) is disabled and drawn in the secondary
    /// text colour; it writes at once, like the switch above.
    private var orderSection: some View {
        Section {
            moveButton(L10n.homeBagMoveUp, systemImage: "arrow.up", offset: -1, isEnabled: model.shelfPlace.canMoveUp, identifier: "shelf-entry-move-up")
            moveButton(L10n.homeBagMoveDown, systemImage: "arrow.down", offset: 1, isEnabled: model.shelfPlace.canMoveDown, identifier: "shelf-entry-move-down")
        } header: {
            ThemeBeanFormHeader(title: L10n.shelfEntryOrderHeader)
        }
        .surfaceRow()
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

    private var deleteSection: some View {
        Section {
            Button(role: .destructive) {
                confirmingDelete = true
            } label: {
                Text(L10n.shelfEntryDelete)
            }
            .disabled(!model.canDelete)
            .accessibilityIdentifier("shelf-entry-delete")
        } footer: {
            if model.lockReason != nil {
                Text(L10n.shelfEntryLockedReason)
                    .sectionNotePlate()
            }
        }
        .surfaceRow()
    }

    // MARK: - Bindings and actions

    /// The brew form of a stored entry that still exists; nil while adding (M2-T19).
    private var brewRoute: BrewRoute? {
        guard case .edit(let localID) = model.mode, model.failure != .notFound, !model.didDelete else {
            return nil
        }
        return BrewRoute(shelfEntryLocalID: localID)
    }

    private var purchaseDate: Binding<Date> {
        Binding(
            get: { model.purchaseDateValue },
            set: { date in model.setPurchaseDate(date) }
        )
    }

    private var isFinished: Binding<Bool> {
        Binding(
            get: { model.isFinished },
            set: { isOn in model.setFinished(isOn) }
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

    private func save() {
        guard let localID = model.save() else {
            return
        }
        onFinished(localID)
        dismiss()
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
    @Environment(\.dismiss) private var dismiss
    @State private var choices: [ShelfBeanChoice] = []

    var body: some View {
        List(choices) { choice in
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
        .marbleScreen()
        .navigationTitle(Text(L10n.shelfEntryChooseBeanTitle))
        .navigationBarTitleDisplayMode(.inline)
        .onAppear {
            choices = model.beanChoices()
        }
    }
}
