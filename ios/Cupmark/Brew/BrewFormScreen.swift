import Combine
import SwiftUI

/// Opens the brew form for a shelf entry, empty or as a repeat.
struct BrewRoute: Identifiable, Hashable {
    /// The shelf entry's local id.
    let shelfEntryLocalID: UUID
    /// What the new brew starts from.
    var start: BrewStart = .blank
    /// A brew "Same again" already saved: the sheet opens on its rating, not on the form.
    var saved: UsualBrew.Saved?

    var id: BrewRoute { self }
}

/// The brew form of a shelf entry (docs/04 F2), shown in a sheet.
///
/// - Method: a pick list, required. Dose, water or yield, temperature and normalised grind:
///   steppers whose bounds and steps come from `Vocabulary.Ranges` through `BrewNumberField`.
///   Temperature is a temperature in °C or `cold`, never both. Water type and milk: pick lists.
///   Nothing is typed (invariant 1), and everything but the method is optional.
/// - Only the fields the method allows are shown (the generated rules of vocabulary
///   v3 through `BrewFormModel.shows(_:)`); picking another method clears the others. The
///   grinder is a pick list with an A to Z index and the grinders of recent brews; the grind
///   setting is a stepper on the grinder's own scale and is hidden for a grinder without one.
/// - A machine method (fully automatic, pod machine; ADR 0071) shows two pick lists, strength and amount,
///   the wheels of the machine, in place of dose, water, grinder and grind. Their steps are the vocabulary's, in
///   its order; nothing is typed.
/// - Brew time: the brew timer (`BrewTimerRow`); Stop fills `brew_time_s`.
/// - The ratio and days since roast follow the values as they change.
/// - Save writes through `BrewFormModel` to `AccountStore`, which queues the create in the
///   outbox, so it works offline. In `BrewSheet` the rating of the new brew follows.
/// - A repeat opens prefilled and says what it was copied from; a toggle keeps the
///   values as a recipe, or replaces the recipe the form was started from.
/// - No section headers: the rows follow the order of a brew, in groups set apart by
///   spacing: what it starts from and the bag, the method, dose, water and ratio, the grinder and
///   grind, the water temperature and type, the timer, milk, keeping it as a recipe, Save. An
///   explanation icon sits in the row it explains.
struct BrewFormScreen: View {
    @State private var model: BrewFormModel
    let vocabulary: VocabularyStore
    let language: VocabularyLanguage
    /// Called after a save with the brew's local id, just before the sheet closes.
    let onSaved: @MainActor (UUID) -> Void
    /// Whether the screen closes itself after a save. `BrewSheet` keeps it open and shows the
    /// rating in its place instead.
    let dismissesOnSave: Bool
    @State private var numberSheet: BrewNumberSheetRoute?
    /// The method whose tutorial is open. Opening it saves and sends nothing.
    @State private var tutorialMethod: Vocabulary.Method?
    /// The plans, opened from "How to brew" of a paid tutorial by a free person.
    @State private var isShowingPaywall = false
    /// What the person may open: nil until read (the free tutorial still opens, every other one counts as locked).
    @State private var entitlement: Entitlement?
    /// The method whose tutorial is free for this person, worked out from the brews on the phone.
    @State private var freeTutorialMethod: Vocabulary.Method?
    /// "Help me brew": what the coach's status said (read only for paid or trial access), and the guide that is open.
    @State private var coachAvailability: CoachCardModel.Availability = .unknown
    @State private var guideLaunch: BrewGuideLaunch?
    @Environment(\.resolvedCoachService) private var coachService
    @Environment(\.entitlementProvider) private var entitlementProvider
    @Environment(\.subscriptionStore) private var subscriptionStore
    @Environment(\.dismiss) private var dismiss
    @Environment(\.locale) private var locale

    init(
        store: AccountStore,
        shelfEntry localID: UUID,
        vocabulary: VocabularyStore,
        language: VocabularyLanguage,
        dismissesOnSave: Bool = true,
        onSaved: @escaping @MainActor (UUID) -> Void = { _ in }
    ) {
        self.init(
            model: BrewFormModel(shelfEntry: localID, store: store),
            vocabulary: vocabulary,
            language: language,
            dismissesOnSave: dismissesOnSave,
            onSaved: onSaved
        )
    }

    /// The form of `model`, which `BrewSheet`'s flow holds.
    init(
        model: BrewFormModel,
        vocabulary: VocabularyStore,
        language: VocabularyLanguage,
        dismissesOnSave: Bool = true,
        onSaved: @escaping @MainActor (UUID) -> Void = { _ in }
    ) {
        _model = State(initialValue: model)
        self.vocabulary = vocabulary
        self.language = language
        self.dismissesOnSave = dismissesOnSave
        self.onSaved = onSaved
    }

    var body: some View {
        Form {
            startSection
            methodSection
            // A group the method leaves empty is not there, so no empty gap stands between the others.
            if model.shows(.doseDg) || model.shows(.waterG) {
                amountsSection
            }
            if model.shows(.machineStrength) || model.shows(.machineAmount) {
                machineSection
            }
            if model.shows(.grinder) || model.grindSettingRange != nil || model.shows(.grindNormalised) {
                grindSection
            }
            if model.offersTemperatureChoice || model.shows(.waterType) {
                waterSection
            }
            if model.shows(.brewTimeS) {
                timerSection
            }
            if model.shows(.milk) {
                milkSection
            }
            recipeSection
            savePillSection
            if let failure = model.failure {
                Section {
                    Label {
                        Text(BrewFormScreen.message(for: failure))
                    } icon: {
                        ThemeGlyph(Theme.Icon.warning)
                            .accessibilityHidden(true)
                    }
                    .accessibilityIdentifier("brew-error")
                }
                .surfaceRow()
            }
        }
        .listSectionSpacing(.compact)
        .bagTypeHierarchy()
        // The drawer: the wood of the sheet shows through the form; the rows keep their cards.
        .drawerScreen()
        .sheet(item: $tutorialMethod) { method in
            if let content = TutorialContent(methodID: method.rawValue) {
                TutorialScreen(
                    content: content,
                    methodName: VocabularyLabels.label(for: method, in: vocabulary, language: language),
                    language: language
                )
            }
        }
        .sheet(isPresented: $isShowingPaywall) {
            PaywallSheet(store: subscriptionStore)
        }
        .sheet(item: $guideLaunch) { launch in
            BrewGuideScreen(launch: launch)
        }
        .task {
            entitlement = await entitlementProvider?.current() ?? .free
            await readCoachAvailability()
        }
        .task {
            freeTutorialMethod = TutorialAccess.freeMethod(brewMethodIDs: model.brewMethodIDs())
        }
        .sheet(item: $numberSheet) { route in
            BrewNumberSheet(
                field: route.field,
                title: route.title,
                start: model.sheetStart(for: route.field),
                chips: model.chipValues(for: route.field),
                onChange: { value in model.setValue(value, of: route.field) }
            )
        }
        .navigationTitle(Text(L10n.brewTitle))
        .navigationBarTitleDisplayMode(.inline)
        .toolbar {
            ToolbarItem(placement: .cancellationAction) {
                Button {
                    dismiss()
                } label: {
                    Text(L10n.brewCancel)
                }
                .tint(Theme.accent)
                .accessibilityIdentifier("brew-cancel")
            }
            .drawerBarButton()
            ToolbarItem(placement: .confirmationAction) {
                Button {
                    save()
                } label: {
                    Text(L10n.brewSave)
                }
                .tint(Theme.accent)
                .disabled(!model.canSave)
                .accessibilityIdentifier("brew-save")
            }
            .drawerBarButton()
        }
        .onReceive(NotificationCenter.default.publisher(for: AccountStore.didSaveNotification, object: model.store)) { _ in
            // A pull may have removed the entry or changed its roast date meanwhile.
            model.refresh()
        }
    }

    // MARK: - Sections

    /// What the brew starts from (a repeat or a recipe says so) and the bag it is on.
    private var startSection: some View {
        Section {
            if let note = startNote {
                Label {
                    Text(note)
                } icon: {
                    Image(systemName: "arrow.clockwise")
                        .accessibilityHidden(true)
                }
                .accessibilityIdentifier("brew-started-from")
            }
            bagRow
            if let days = model.daysSinceRoast {
                LabeledContent {
                    Text(days, format: .number)
                } label: {
                    Text(L10n.shelfDaysSinceRoast)
                }
                .accessibilityElement(children: .combine)
                .accessibilityIdentifier("brew-days-since-roast")
            }
        }
        .surfaceRow()
    }

    /// The bag the brew is on. With another bag on the shelf, tapping it opens the list of the
    /// current bags (`BrewBagChoiceScreen`): one tap on a card changes the bag and comes back here.
    /// With none, it is the plain summary as before. The identifier `brew-bean` stays on it.
    @ViewBuilder
    private var bagRow: some View {
        if model.canChangeBag {
            NavigationLink {
                BrewBagChoiceScreen(model: model, vocabulary: vocabulary, language: language)
            } label: {
                HStack(spacing: 12) {
                    BeanSummaryView(summary: model.bean, vocabulary: vocabulary, language: language)
                        .frame(maxWidth: .infinity, alignment: .leading)
                    Text(L10n.brewBagChange)
                        .font(.subheadline)
                        .accentText()
                }
                .frame(minHeight: 44)
            }
            .accessibilityLabel(Text(verbatim: L10n.brewBagChangeLabel(model.bean.title(vocabulary: vocabulary, language: language))))
            .accessibilityHint(Text(L10n.brewBagChangeHint))
            .accessibilityIdentifier("brew-bean")
        } else {
            BeanSummaryView(summary: model.bean, vocabulary: vocabulary, language: language)
                .accessibilityIdentifier("brew-bean")
        }
    }

    private var methodSection: some View {
        Section {
            Picker(selection: $model.method) {
                Text(L10n.brewMethodChoose)
                    .tag(Optional<Vocabulary.Method>.none)
                // The basic methods, then the advanced ones switched on in Settings, by the vocabulary's order; the
                // method the form opened with is always among them.
                ForEach(model.methodChoices) { method in
                    Text(verbatim: VocabularyLabels.label(for: method, in: vocabulary, language: language))
                        .tag(Optional<Vocabulary.Method>.some(method))
                }
            } label: {
                Text(L10n.brewMethod)
            }
            .accessibilityIdentifier("brew-method")
            // The tutorial of the chosen method: hidden for a method without one; it follows the method.
            // The first tutorial is free, the others are paid: the entry stays for every method; a locked one
            // shows a lock and opens the plans for a free person.
            if let method = model.method, TutorialContent(methodID: method.rawValue) != nil {
                let locked = TutorialAccess.isLocked(method, freeMethod: freeTutorialMethod, entitlement: entitlement)
                Button {
                    openTutorial(of: method)
                } label: {
                    HStack(spacing: 8) {
                        Text(L10n.howToButton)
                        if locked {
                            ThemeGlyph(Theme.Icon.lock)
                                .accessibilityHidden(true)
                        }
                    }
                    .frame(minHeight: 44, alignment: .leading)
                    .contentShape(Rectangle())
                }
                .accessibilityHint(Text(locked ? L10n.howToLockedHint : L10n.howToHint))
                .accessibilityIdentifier("brew-how-to")
                if offersGuide {
                    Button {
                        openGuide(of: method)
                    } label: {
                        Text(L10n.brewGuideButton)
                            .frame(minHeight: 44, alignment: .leading)
                            .contentShape(Rectangle())
                    }
                    .accessibilityHint(Text(L10n.brewGuideButtonHint))
                    .accessibilityIdentifier("brew-help")
                }
            }
        } footer: {
            Text(L10n.brewMethodFooter)
                .sectionNotePlate()
        }
        .surfaceRow()
    }

    /// "Help me brew" shows only for paid or trial access while the coach's status says available (ADR 0078 addendum of
    /// 2026-12-20). A free person, a coach that is not available and a failed status read show nothing, never an error.
    private var offersGuide: Bool {
        guard entitlement?.canAddOrEditPaidContent() == true, case .available = coachAvailability else {
            return false
        }
        return model.draft.parameters != nil
    }

    /// Reads the coach's status once, for paid or trial access only; a free person's phone asks nothing.
    private func readCoachAvailability() async {
        guard entitlement?.canAddOrEditPaidContent() == true, let coachService else {
            coachAvailability = .unavailable
            return
        }
        do {
            let status = try await coachService.coachStatus()
            coachAvailability = status.available
                ? .available(creditsLeft: status.creditsLeftThisMonth, allowance: status.creditsAllowanceThisMonth)
                : .unavailable
        } catch {
            coachAvailability = .unavailable
        }
    }

    /// Opens the guide of the chosen method. Opening it saves and sends nothing; the coach is asked only inside it.
    private func openGuide(of method: Vocabulary.Method) {
        guard let content = TutorialContent(methodID: method.rawValue), let parameters = model.draft.parameters else {
            return
        }
        guideLaunch = BrewGuideLaunch(
            guide: BrewGuideModel(
                content: content,
                method: method,
                language: language,
                parameters: parameters,
                vocabularyVersion: model.draft.vocabularyVersion,
                availability: coachAvailability,
                service: coachService,
                gate: .stored(in: model.store),
                gap: BrewGuideModel.launchGap
            ),
            tutorial: TutorialModel(content: content, language: language),
            methodName: VocabularyLabels.label(for: method, in: vocabulary, language: language)
        )
    }

    /// Opens the tutorial when it opens for this person, else the plans. The entitlement is read again if it is not known
    /// yet, so a quick tap never shows the plans to a subscriber.
    private func openTutorial(of method: Vocabulary.Method) {
        if TutorialAccess.opens(method, freeMethod: freeTutorialMethod, entitlement: entitlement) {
            tutorialMethod = method
            return
        }
        Task {
            let current = await entitlementProvider?.current() ?? .free
            entitlement = current
            if TutorialAccess.opens(method, freeMethod: freeTutorialMethod, entitlement: current) {
                tutorialMethod = method
            } else {
                isShowingPaywall = true
            }
        }
    }

    private var amountsSection: some View {
        Section {
            if model.shows(.doseDg) {
                stepperRow(.dose, title: L10n.brewDose, clearLabel: L10n.brewDoseClear, identifier: "brew-dose")
            }
            if model.shows(.waterG) {
                // Espresso weighs what is in the cup.
                let isCup = model.isWaterInTheCup
                stepperRow(.water, title: isCup ? L10n.brewWaterCup : L10n.brewWater, clearLabel: isCup ? L10n.brewWaterCupClear : L10n.brewWaterClear, identifier: "brew-water")
            }
            if model.shows(.doseDg) && model.shows(.waterG) {
                ratioRow
            }
        }
        .surfaceRow()
    }

    /// The two wheels of a machine method: strength, then amount, each a pick list of the vocabulary's steps
    /// in their `order`, with "Not set". VoiceOver reads the title and the step's name.
    private var machineSection: some View {
        Section {
            if model.shows(.machineStrength) {
                MachineWheelPicker(title: L10n.brewMachineStrength, selection: $model.machineStrength, vocabulary: vocabulary, language: language)
                    .accessibilityIdentifier("brew-machine-strength")
            }
            if model.shows(.machineAmount) {
                MachineWheelPicker(title: L10n.brewMachineAmount, selection: $model.machineAmount, vocabulary: vocabulary, language: language)
                    .accessibilityIdentifier("brew-machine-amount")
            }
        }
        .surfaceRow()
    }

    private var ratioRow: some View {
        Group {
            LabeledContent {
                if let ratio = model.ratioText(locale: locale) {
                    Text(verbatim: ratio)
                        .monospacedDigit()
                } else {
                    Text(L10n.brewRatioMissing)
                        .secondaryText()
                }
            } label: {
                Text(L10n.brewRatio)
            }
            .accessibilityElement(children: .ignore)
            .accessibilityLabel(Text(L10n.brewRatioAccessibility))
            .accessibilityValue(ratioAccessibilityValue)
            .accessibilityIdentifier("brew-ratio")
        }
    }

    private var timerSection: some View {
        Section {
            BrewTimerRow(
                timer: model.timer,
                brewTimeS: model.draft.brewTimeS,
                onStart: { model.startTimer() },
                onStop: { model.stopTimer(locale: locale) },
                onReset: { model.resetTimer() },
                info: InfoSpec(L10n.brewTimerFooter, identifier: "info-brew-timer-footer")
            )
        }
        // The timer is a card: its own roomy row on `Surface`.
        .cardRow()
        .listRowInsets(EdgeInsets(top: 16, leading: 20, bottom: 16, trailing: 20))
    }

    /// Save as a pill at the end of the form. The bar's Save stays as the always-visible
    /// way to save (`brew-save`); this is the same action, `brew-save-pill`, with the same enabling.
    private var savePillSection: some View {
        Section {
            Button {
                save()
            } label: {
                ThemePillLabel(kind: .amber, title: L10n.brewSave)
            }
            .buttonStyle(.titlePill(.amber))
            .disabled(!model.canSave)
            .accessibilityIdentifier("brew-save-pill")
        }
        .themePillRow()
    }

    private var grindSection: some View {
        Section {
            if model.shows(.grinder) {
                grinderRow
            }
            if let range = model.grindSettingRange {
                grindSettingRow(range)
            }
            if model.shows(.grindNormalised) {
                stepperRow(.grind, title: L10n.brewGrind, clearLabel: L10n.brewGrindClear, identifier: "brew-grind")
            }
        }
        .surfaceRow()
    }

    private var waterSection: some View {
        Section {
            // The choices are those of the method: a temperature in °C, `cold` (cold brew), both
            // or neither (moka pot, cezve). With nothing to choose, the picker is not shown.
            if model.offersTemperatureChoice {
                Picker(selection: $model.temperatureChoice) {
                    ForEach(model.temperatureChoices, id: \.self) { choice in
                        temperatureLabel(choice)
                            .tag(choice)
                    }
                } label: {
                    Text(L10n.brewTemperature)
                }
                .accessibilityIdentifier("brew-temperature-choice")
            }
            if model.shows(.waterTempC) && model.temperatureChoice == .celsius {
                stepperRow(.temperature, title: L10n.brewTemperatureValue, clearLabel: L10n.brewTemperatureClear, identifier: "brew-temperature")
            }
            if model.shows(.waterType) {
                OptionalVocabularyPicker(title: L10n.brewWaterType, selection: $model.draft.waterType, vocabulary: vocabulary, language: language)
                    .accessibilityIdentifier("brew-water-type")
            }
        }
        .surfaceRow()
    }

    private var milkSection: some View {
        Section {
            OptionalVocabularyPicker(title: L10n.brewMilk, selection: $model.draft.milk, vocabulary: vocabulary, language: language)
                .accessibilityIdentifier("brew-milk")
        }
        .surfaceRow()
    }

    /// Keeps the values as a recipe on save: a new recipe, or the recipe the form was
    /// started from, replaced. A recipe has no name, so there is nothing else to set. The explanation
    /// is beside the switch.
    private var recipeSection: some View {
        let title = model.replacesStartedRecipe ? L10n.brewRecipeUpdate : L10n.brewRecipeSave
        return Section {
            RowWithInfo(model.valuesAreAnotherRecipe ? nil : InfoSpec(L10n.recipeFooter, identifier: "info-recipe-footer"), subject: title) {
                Toggle(isOn: $model.keepsAsRecipe) {
                    Text(title)
                }
                .tint(Theme.accent)
                .disabled(model.savedBrewID != nil)
                .accessibilityIdentifier("brew-keep-recipe")
            }
        } footer: {
            VStack(spacing: 8) {
                if model.valuesAreAnotherRecipe {
                    // Keeping them keeps that recipe; two equal recipes are never made (ADR 0028).
                    Text(L10n.brewRecipeAlreadyKept)
                        .accessibilityIdentifier("brew-recipe-already-kept")
                        .sectionNotePlate()
                }
                Text(L10n.brewOfflineNote)
                    .sectionNotePlate()
            }
        }
        .surfaceRow()
    }

    /// What a repeat was copied from, nil for an empty form.
    private var startNote: LocalizedStringKey? {
        switch model.startedFrom {
        case .blank:
            return nil
        case .lastBrew, .ownLastBrew:
            return L10n.brewStartedFromLastBrew
        case .recipe:
            return L10n.brewStartedFromRecipe
        }
    }

    // MARK: - Rows

    /// The grinder: a pushed list with an A to Z index and "Recent", no search field. Includes
    /// `pre_ground` and the grinders without a scale; the labels are the contract's.
    private var grinderRow: some View {
        IndexedPickListRow(
            title: L10n.brewGrinder,
            selection: $model.grinder,
            vocabulary: vocabulary,
            language: language,
            sections: { [vocabulary, language] in
                PickListSections.alphabetical(Vocabulary.Grinder.self, locale: BeanEntryScreen.locale(for: language)) { grinder in
                    VocabularyLabels.label(for: grinder, in: vocabulary, language: language)
                }
            },
            recents: model.recentGrinders
        )
        .accessibilityIdentifier("brew-grinder")
    }

    /// The grind setting on the grinder's own scale (range and step from the vocabulary). Only
    /// shown for a grinder with a scale.
    private func grindSettingRow(_ range: VocabularyRange) -> some View {
        BrewStepperRow(
            title: L10n.brewGrindSetting,
            clearLabel: L10n.brewGrindSettingClear,
            valueText: model.grindSettingText(locale: locale),
            spokenValueText: model.spokenGrindSettingText(locale: locale),
            onIncrement: { model.incrementGrindSetting() },
            onDecrement: { model.decrementGrindSetting() },
            onClear: { model.clearGrindSetting() }
        )
        .accessibilityIdentifier("brew-grind-setting")
    }

    private func stepperRow(
        _ field: BrewNumberField,
        title: LocalizedStringKey,
        clearLabel: LocalizedStringKey,
        identifier: String
    ) -> some View {
        BrewStepperRow(
            title: title,
            clearLabel: clearLabel,
            valueText: model.valueText(of: field, locale: locale),
            spokenValueText: model.spokenValueText(of: field, locale: locale),
            onIncrement: { model.increment(field) },
            onDecrement: { model.decrement(field) },
            onClear: { model.clear(field) },
            onChoose: { numberSheet = BrewNumberSheetRoute(field: field, title: title) }
        )
        .accessibilityIdentifier(identifier)
    }

    @ViewBuilder
    private func temperatureLabel(_ choice: BrewDraft.TemperatureChoice) -> some View {
        switch choice {
        case .notSet:
            Text(L10n.lookupPickNotSet)
        case .celsius:
            Text(L10n.brewTemperatureHeated)
        case .special(let special):
            Text(verbatim: VocabularyLabels.label(for: special, in: vocabulary, language: language))
        }
    }

    private var ratioAccessibilityValue: Text {
        if let number = model.ratioNumberText(locale: locale) {
            return Text(verbatim: number)
        }
        return Text(L10n.brewRatioMissing)
    }

    // MARK: - Actions

    private func save() {
        guard let localID = model.save() else {
            return
        }
        onSaved(localID)
        if dismissesOnSave {
            dismiss()
        }
    }

    static func message(for failure: BrewFormModel.Failure) -> LocalizedStringKey {
        switch failure {
        case .notFound: L10n.brewNotFound
        case .saveFailed: L10n.brewSaveFailed
        case .startNotFound: L10n.brewStartNotFound
        }
    }
}

/// One numeric field of the brew form: a stepper with the value (or "Not set"), and a button
/// that clears a set value. The first tap on a field that is not set turns it on. VoiceOver
/// reads the title and the value ("Dose, 18.0 g"; a value without a unit on its scale,
/// "Grind, 4.5 of 10") and adjusts with swipes up and down (the stepper's adjustable
/// action). At accessibility text sizes the title and the value stack. The clear button is at
/// least 44 by 44 points.
struct BrewStepperRow: View {
    let title: LocalizedStringKey
    let clearLabel: LocalizedStringKey
    let valueText: String?
    /// VoiceOver's value; `valueText` when nil.
    var spokenValueText: String? = nil
    let onIncrement: @MainActor () -> Void
    let onDecrement: @MainActor () -> Void
    let onClear: @MainActor () -> Void
    /// Opens the number sheet: a tap on the title or the value, and a VoiceOver action. Nil: no sheet.
    var onChoose: (@MainActor () -> Void)? = nil
    @Environment(\.dynamicTypeSize) private var dynamicTypeSize

    var body: some View {
        HStack(spacing: 12) {
            Stepper {
                let layout = dynamicTypeSize.isAccessibilitySize
                    ? AnyLayout(VStackLayout(alignment: .leading, spacing: 4))
                    : AnyLayout(HStackLayout(spacing: 8))
                layout {
                    Text(title)
                    if !dynamicTypeSize.isAccessibilitySize {
                        Spacer(minLength: 0)
                    }
                    valueView
                }
                .contentShape(Rectangle())
                .onTapGesture {
                    onChoose?()
                }
            } onIncrement: {
                onIncrement()
            } onDecrement: {
                onDecrement()
            }
            .accessibilityLabel(Text(title))
            .accessibilityValue(accessibilityValue)
            .accessibilityActions {
                if let onChoose {
                    Button(L10n.brewNumberChoose) {
                        onChoose()
                    }
                }
            }
            if valueText != nil {
                Button {
                    onClear()
                } label: {
                    ThemeGlyph(Theme.Icon.clear)
                        .secondaryText()
                        .minimumTapTarget()
                }
                .buttonStyle(.borderless)
                .accessibilityLabel(Text(clearLabel))
            }
        }
    }

    /// The value as a pill (`BrewValuePill`); plain text where the row opens no sheet.
    @ViewBuilder
    private var valueView: some View {
        if onChoose != nil {
            BrewValuePill {
                valueContent
            }
        } else {
            valueContent
        }
    }

    @ViewBuilder
    private var valueContent: some View {
        if let valueText {
            Text(verbatim: valueText)
                .monospacedDigit()
                .foregroundStyle(Theme.textPrimary)
        } else {
            Text(L10n.lookupPickNotSet)
                .secondaryText()
        }
    }

    private var accessibilityValue: Text {
        if let text = spokenValueText ?? valueText {
            return Text(verbatim: text)
        }
        return Text(L10n.lookupPickNotSet)
    }
}

/// One wheel of a machine method (ADR 0071): a pick list of the wheel's steps in the vocabulary's `order`, or
/// "Not set". Closed values only; the labels are the contract's.
struct MachineWheelPicker<Step: MachineWheelStep>: View {
    let title: LocalizedStringKey
    @Binding var selection: Step?
    let vocabulary: VocabularyStore
    let language: VocabularyLanguage

    var body: some View {
        Picker(selection: $selection) {
            Text(L10n.lookupPickNotSet)
                .tag(Optional<Step>.none)
            ForEach(Step.steps) { step in
                Text(verbatim: VocabularyLabels.label(for: step, in: vocabulary, language: language))
                    .tag(Optional<Step>.some(step))
            }
        } label: {
            Text(title)
        }
    }
}
