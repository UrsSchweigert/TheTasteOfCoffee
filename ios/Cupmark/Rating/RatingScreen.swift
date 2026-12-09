import Combine
import SwiftUI

/// The rating of one brew (M2-T20, docs/04 F3).
///
/// - One row of beans per criterion (`BeanRatingControl`, M2-T140, ADR 0057), on the
///   vocabulary's scale (`RatingDraft.scale`: five beans, 1 to 5 in half steps from v6), with
///   the criterion's question from contracts/i18n. A criterion without a score shows "Not
///   rated"; a tap on a bean, a drag across the row or a VoiceOver swipe sets it. Save is
///   enabled only when every criterion has a score. A rating made on an older scale opens
///   converted and is stored again only when it is changed and saved (`RatingFormModel`).
/// - Intensity of each `intensity_dimensions` entry: optional, one of `intensity_levels`, as
///   a segmented control (a pushed list at accessibility text sizes).
/// - Flavour notes: optional, category then note, up to `flavour_notes.max_picks`; once that
///   many are picked the other notes are disabled.
/// - Buy again: optional, Yes or No as a segmented control with "Clear"; not set is not
///   sent.
/// - Photos: a "Photos" section for the saved brew (`BrewPhotosSection`, M2-T42b), on the
///   device only.
/// - Nothing is typed (invariant 1). Every list comes from the generated vocabulary.
/// - Save writes through `RatingFormModel` to `AccountStore`, which queues it in the outbox,
///   so it works offline.
struct RatingScreen: View {
    /// Where the screen was opened from.
    enum Mode: Sendable {
        /// In the brew sheet, straight after the brew was saved: "Later" closes the sheet.
        case afterBrew
        /// Pushed from the brew list: the back button leaves it.
        case later

        /// Whether a locked paid feature on the rating may open the paywall (M4-T22): never straight after
        /// a brew, which is the logging flow (docs/08); from the brew list it may.
        var paywallAccess: PaywallAccess {
            switch self {
            case .afterBrew:
                .notInLoggingFlow
            case .later:
                .allowed
            }
        }
    }

    @State private var model: RatingFormModel
    @State private var photos: BrewPhotosModel
    /// The card after a saved rating (M14-T17); nil while rating.
    @State private var result: RatingResult?
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    /// The delete confirmation is open (M2-T57).
    @State private var confirmingDelete = false
    /// The community numbers of the brew's bean (M4-T23): read from the server, kept for the session only.
    @State private var community = CommunityModel()
    @Environment(\.communityLoader) private var communityLoader
    @Environment(\.entitlementProvider) private var entitlementProvider
    let mode: Mode
    let vocabulary: VocabularyStore
    let language: VocabularyLanguage
    /// The store and the brew, for the private note row (M4-T20).
    private let noteStore: AccountStore
    private let brewLocalID: UUID
    @Environment(\.dismiss) private var dismiss
    @Environment(\.locale) private var locale
    @Environment(\.dynamicTypeSize) private var dynamicTypeSize
#if DEBUG
    /// Set by the UI-test harness for the `rating-at-note` launch; false in the app.
    @Environment(\.uiTestRatingStartsAtNote) private var uiTestStartsAtNote
#endif

    /// `repeatedFrom` is the brew a repeat copied (M2-T27), whose rating is offered when the
    /// bag and the bean have none earlier.
    init(
        store: AccountStore,
        brew localID: UUID,
        mode: Mode,
        repeatedFrom: UUID? = nil,
        vocabulary: VocabularyStore,
        language: VocabularyLanguage
    ) {
        var layers = true
#if DEBUG
        // The UI tests of the rows themselves keep all eight rows open (UITestKit.ratingRowsOpenArgument).
        layers = !ProcessInfo.processInfo.arguments.contains("-CupmarkUITestRatingRowsOpen")
#endif
        _model = State(initialValue: RatingFormModel(brew: localID, store: store, repeatedFrom: repeatedFrom, layers: layers))
        _photos = State(initialValue: BrewPhotosModel(brew: localID, store: store))
        self.mode = mode
        self.vocabulary = vocabulary
        self.language = language
        self.noteStore = store
        self.brewLocalID = localID
    }

    var body: some View {
        ScrollViewReader { proxy in
            form
#if DEBUG
                .task {
                    // A UI-test launch that starts at the note row (M4-T22): it sits below the bean rows, which a
                    // UI test's drags cannot reliably scroll past. Again after the rows above it may have settled
                    // (the photos, the note's own load), so a slow simulator ends there too.
                    guard uiTestStartsAtNote else {
                        return
                    }
                    for _ in 0..<3 {
                        try? await Task.sleep(for: .milliseconds(400))
                        proxy.scrollTo(NoteRowSection.anchor, anchor: .center)
                    }
                }
#endif
        }
    }

    private var form: some View {
        Form {
            brewSection
            if model.isReadOnly {
                Section {
                    Label {
                        Text(L10n.ratingReadOnly)
                    } icon: {
                        ThemeGlyph(Theme.Art.iconLock)
                            .accessibilityHidden(true)
                    }
                    .accessibilityIdentifier("rating-read-only")
                }
                .surfaceRow()
            }
            if model.showsLastRatingPill {
                lastRatingSection
            }
            Group {
                scoresSection
                intensitySection
                flavourNotesSection
                buyAgainSection
            }
            // A rating made with a newer vocabulary is shown, not changed.
            .disabled(model.isReadOnly)
            // Photos stay on the device and belong to the saved brew, so they can be added and
            // deleted even when the rating is read-only (M2-T42b).
            BrewPhotosSection(model: photos)
            // A private note of the brew (M4-T20, ADR 0044): on the device only, never sent.
            if model.failure != .notFound {
                // The rating straight after a brew is the logging flow: no paywall there (docs/08, M4-T22).
                NoteRowSection(store: noteStore, subject: .brew(brewLocalID), paywall: mode.paywallAccess)
            }
            if model.failure != .notFound {
                deleteSection
            }
            if let failure = model.failure {
                Section {
                    Label {
                        Text(RatingScreen.message(for: failure))
                    } icon: {
                        ThemeGlyph(Theme.Art.iconWarning)
                            .accessibilityHidden(true)
                    }
                    .accessibilityIdentifier("rating-error")
                }
                .surfaceRow()
            }
        }
        .bagTypeHierarchy()
        .marbleScreen()
        .brewPhotoPresentations(photos)
        .accessibilityHidden(result != nil)
        .overlay {
            if let result {
                RatingResultCard(
                    result: result,
                    community: community.state,
                    overallLabel: VocabularyLabels.label(for: Vocabulary.Criterion.overall, in: vocabulary, language: language),
                    close: { dismiss() }
                )
                .transition(RatingResultClosing.slides(reduceMotion: reduceMotion) ? .move(edge: .bottom).combined(with: .opacity) : .opacity)
            }
        }
        .alert(L10n.brewListDeleteConfirmTitle, isPresented: $confirmingDelete) {
            Button(L10n.commonCancel, role: .cancel) {}
            Button(role: .destructive) {
                deleteBrew()
            } label: {
                Text(L10n.brewListDeleteConfirm)
            }
            .accessibilityIdentifier("rating-delete-confirm")
        } message: {
            Text(L10n.brewListDeleteMessage)
        }
        .navigationTitle(Text(L10n.ratingTitle))
        .navigationBarTitleDisplayMode(.inline)
        .toolbar {
            ToolbarItem(placement: .cancellationAction) {
                if mode == .afterBrew, result == nil {
                    Button {
                        dismiss()
                    } label: {
                        Text(L10n.ratingLater)
                    }
                    .tint(Theme.accent)
                    .accessibilityIdentifier("rating-later")
                }
            }
            ToolbarItem(placement: .confirmationAction) {
                Button {
                    save()
                } label: {
                    Text(L10n.ratingSave)
                }
                .tint(Theme.accent)
                .disabled(!model.canSave || result != nil)
                .accessibilityIdentifier("rating-save")
            }
        }
        // Save at the thumb (M14-T5): a pill pinned above the home indicator. The bar's Save stays.
        .safeAreaInset(edge: .bottom, spacing: 0) {
            if result == nil {
                savePill
            }
        }
        .onReceive(NotificationCenter.default.publisher(for: AccountStore.didSaveNotification, object: model.store)) { _ in
            // A pull may have removed the brew meanwhile.
            model.refresh()
        }
        // The bean's community numbers (M4-T23): the ring on a bean row once its score is set (M2-T48's rule, in
        // `RatingFormModel.markers`). Offline or a failed read: nothing shows, the screen works as before.
        .task(id: model.beanServerID) {
            await loadCommunity()
        }
        // Again when the entitlement changes (a purchase), as on the shelf entry screen.
        .onReceive(NotificationCenter.default.publisher(for: ServerEntitlementProvider.didChangeNotification)) { _ in
            Task {
                await loadCommunity()
            }
        }
    }

    private func loadCommunity() async {
        await community.load(bean: model.beanServerID, loader: communityLoader, provider: entitlementProvider)
        model.setCommunityValues(community.state.values)
    }

    /// The two states of the community numbers without a number, above the bean rows: "not enough ratings yet", and
    /// the locked line, a button to the paywall from the brew list and nothing straight after a brew (the logging
    /// flow, `Mode.paywallAccess`).
    @ViewBuilder
    private var communityLine: some View {
        switch community.state {
        case .notEnoughRatings:
            Text(L10n.coffeeAveragesCommunityNotEnough)
                .font(.footnote)
                .secondaryText()
                .frame(maxWidth: .infinity, alignment: .leading)
                .accessibilityIdentifier("rating-community-not-enough")
        case .locked:
            // Straight after a brew (the logging flow) nothing is shown: no purchase prompt, not even plain text.
            if mode.paywallAccess == .allowed {
                UpgradeEntry(text: L10n.coffeeAveragesCommunityUpgrade, access: .allowed, identifier: "rating-community-upgrade")
            }
        case .hidden, .numbers:
            EmptyView()
        }
    }

    // MARK: - Sections

    /// The score header card (M2-T56b): the overall score as a large number on the bean scale (it
    /// follows the bean row below, "Not rated" until it has one; VoiceOver "3.5 of 5"), then the
    /// bean, the method and the time. The row reads the draft only; the beans, their markers and
    /// the saving are the criteria rows'.
    private var scoreHeader: some View {
        let criterion = Vocabulary.Criterion.overall
        let label = VocabularyLabels.label(for: criterion, in: vocabulary, language: language)
        let layout = dynamicTypeSize.isAccessibilitySize
            ? AnyLayout(VStackLayout(alignment: .leading, spacing: 4))
            : AnyLayout(HStackLayout(alignment: .firstTextBaseline, spacing: 12))
        return layout {
            Text(verbatim: label)
                .font(.headline)
                .foregroundStyle(Theme.textPrimary)
                .fixedSize(horizontal: false, vertical: true)
            if !dynamicTypeSize.isAccessibilitySize {
                Spacer(minLength: 0)
            }
            // The card is as high as the large number from the start (M14-T35): "Not rated" is smaller, and the
            // first tap on the overall beans would make the card grow and push the rows below it down.
            ZStack(alignment: dynamicTypeSize.isAccessibilitySize ? .leading : .trailing) {
                Text(verbatim: RatingScreen.widestScoreText(locale: locale))
                    .font(Theme.titleFont(.largeTitle))
                    .monospacedDigit()
                    .hidden()
                if let text = model.scoreText(for: criterion, locale: locale) {
                    Text(verbatim: text)
                        .font(Theme.titleFont(.largeTitle))
                        .monospacedDigit()
                        .accentText()
                } else {
                    Text(verbatim: L10n.beanRatingNotRated())
                        .font(.title3)
                        .secondaryText()
                }
            }
        }
        .frame(maxWidth: .infinity, minHeight: 44, alignment: .leading)
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(Text(verbatim: label))
        .accessibilityValue(scoreHeaderValue(for: criterion))
        .accessibilityIdentifier("rating-header-score")
    }

    /// A score as the header writes it, for the room the header keeps: the top of the shown scale, one decimal.
    static func widestScoreText(locale: Locale) -> String {
        RatingScale.shownScale.maximum.formatted(StatisticsRules.meanStyle().locale(locale))
    }

    private func scoreHeaderValue(for criterion: Vocabulary.Criterion) -> Text {
        if let text = model.spokenScoreText(for: criterion, locale: locale) {
            return Text(verbatim: text)
        }
        return Text(verbatim: L10n.beanRatingNotRated())
    }

    private var brewSection: some View {
        Section {
            if model.overallLeads {
                // No Overall score when the screen opened (M7-T138): the control itself is the first thing in the first
                // section and keeps its place for the life of the screen. Once it has a value the score header
                // comes in above it, so the row is never moved under a finger or away from VoiceOver focus.
                if model.showsScoreHeaderAboveOverall {
                    scoreHeader
                }
                beanRow(for: .overall)
            } else {
                scoreHeader
            }
            BeanSummaryView(summary: model.bean, vocabulary: vocabulary, language: language)
                .accessibilityIdentifier("rating-bean")
            if let method = model.method {
                LabeledContent {
                    Text(verbatim: VocabularyLabels.label(for: method, in: vocabulary, language: language))
                } label: {
                    Text(L10n.brewMethod)
                }
                .accessibilityElement(children: .combine)
            }
            if let brewedAt = model.brewedAt {
                LabeledContent {
                    Text(brewedAt, format: DisplayDate.dayAndTime)
                } label: {
                    Text(L10n.ratingBrewedAt)
                }
                .accessibilityElement(children: .combine)
            }
        } header: {
            ThemeBeanFormHeader(title: L10n.ratingBrewHeader)
        }
        .surfaceRow()
    }

    private var lastRatingSection: some View {
        Section {
            // The icon is beside the button it explains, in its row (M2-T114).
            HStack(spacing: 4) {
                Button {
                    model.useLastRating()
                } label: {
                    // The dark pill with the arrow-back symbol (the art set has no such picture, M2-T79c).
                    ThemePillLabel(kind: .dark, systemImage: "arrow.uturn.backward", title: lastRatingTitle)
                }
                .buttonStyle(.titlePill(.dark))
                .accessibilityIdentifier("rating-use-last")
                InfoButton(L10n.ratingUseLastFooter, identifier: "info-rating-use-last-footer", subject: L10n.ratingUseLast)
            }
        }
        .themePillRow()
    }

    /// The offer says where its rating comes from (ADR 0026, Addendum M2-T27).
    private var lastRatingTitle: LocalizedStringKey {
        switch model.lastRatingSource {
        case .sameBean:
            return L10n.ratingUseLastSameBean
        case .repeatedBrew:
            return L10n.ratingUseLastRepeatedBrew
        case .sameBag, .none:
            return L10n.ratingUseLast
        }
    }

    /// One criterion's bean row. Overall is first and large while the other seven are folded (M14-T18) and while it
    /// leads the screen (M7-T138).
    private func beanRow(for criterion: Vocabulary.Criterion) -> some View {
        RatingBeanRow(
            title: VocabularyLabels.label(for: criterion, in: vocabulary, language: language),
            question: question(for: criterion),
            rules: BeanRatingRules(scale: RatingDraft.scale),
            value: scoreBinding(for: criterion),
            markers: model.markers(for: criterion),
            markerIdentifier: "rating-marker-\(criterion.rawValue)",
            rowIdentifier: "rating-score-\(criterion.rawValue)",
            reference: model.referenceLine(for: criterion),
            referenceIdentifier: "rating-reference-\(criterion.rawValue)",
            reservedMarkers: model.markersOnceScored(for: criterion),
            reservedReference: model.referenceLineOnceScored(for: criterion)
        )
        .font((model.usesFold || model.overallLeads) && criterion == .overall ? .title3.weight(.semibold) : nil)
    }

    private var scoresSection: some View {
        Section {
            // Above the bean rows, so it is read before the first one is set.
            communityLine
            ForEach(model.scoresSectionCriteria) { criterion in
                beanRow(for: criterion)
            }
            if model.showsFold {
                foldRow
            }
            // While the rating can be changed the row stays, down to 0 (M14-T35): the tap that scores the last
            // criterion does not take a row away and move what is below.
            if !model.draft.isComplete || !model.isReadOnly {
                LabeledContent {
                    Text(model.draft.missingCriteria.count, format: .number)
                } label: {
                    Text(L10n.ratingScoresMissing)
                }
                .accessibilityElement(children: .combine)
                .accessibilityIdentifier("rating-scores-missing")
            }
        } header: {
            ThemeBeanFormHeader(title: L10n.ratingScoresHeader, info: InfoSpec(L10n.ratingScoresFooter, identifier: "info-rating-scores-footer"))
        }
        .surfaceRow()
    }

    /// "Same as last time: change" (M14-T18, ADR 0080): the seven other scores are the bag's last rating's; a tap opens
    /// their rows with those values.
    private var foldRow: some View {
        Button {
            withAnimation {
                model.openFold()
            }
        } label: {
            HStack(spacing: 8) {
                Text(L10n.ratingFold)
                    .foregroundStyle(Theme.textPrimary)
                    .multilineTextAlignment(.leading)
                Spacer(minLength: 0)
                Image(systemName: "chevron.down")
                    .foregroundStyle(Theme.accent)
                    .accessibilityHidden(true)
            }
            .minimumTapTarget()
        }
        .buttonStyle(.borderless)
        .accessibilityHint(Text(L10n.ratingFoldHint))
        .accessibilityIdentifier("rating-fold")
    }

    private var intensitySection: some View {
        Section {
            ForEach(Vocabulary.IntensityDimension.allCases) { dimension in
                IntensityPicker(
                    title: VocabularyLabels.label(for: dimension, in: vocabulary, language: language),
                    selection: intensityBinding(for: dimension),
                    vocabulary: vocabulary,
                    language: language
                )
                .accessibilityIdentifier("rating-intensity-\(dimension.rawValue)")
            }
        } header: {
            ThemeBeanFormHeader(title: L10n.ratingIntensityHeader)
        } footer: {
            Text(L10n.ratingIntensityFooter)
                .sectionNotePlate()
        }
        .surfaceRow()
    }

    /// "Your usual notes" (M14-T16): the person's most-picked notes as chips, one tap each, above the link to the
    /// category list. A chip toggles its note; once five are picked the others are disabled, as in the lists.
    @ViewBuilder
    private var usualNotesRow: some View {
        if !model.usualNotes.isEmpty {
            VStack(alignment: .leading, spacing: 8) {
                Text(L10n.ratingNotesUsual)
                    .font(.footnote)
                    .secondaryText()
                    .accessibilityAddTraits(.isHeader)
                    .accessibilityIdentifier("rating-usual-notes-title")
                ThemeChipFlow(spacing: ThemeBlockMetrics.chipSpacing) {
                    ForEach(model.usualNotes) { note in
                        ThemeChipButton(isSelected: model.draft.isPicked(note)) {
                            model.toggle(note)
                        } label: {
                            Text(verbatim: VocabularyLabels.label(for: note, in: vocabulary, language: language))
                        }
                        .disabled(!model.draft.canToggle(note))
                        .opacity(model.draft.canToggle(note) ? 1 : 0.5)
                        .accessibilityHint(Text(model.draft.isPicked(note) ? L10n.ratingNoteRemoveHint : L10n.ratingNotesUsualHint))
                        .accessibilityIdentifier("rating-usual-note")
                    }
                }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            .padding(.vertical, 4)
        }
    }

    private var flavourNotesSection: some View {
        Section {
            usualNotesRow
            NavigationLink {
                FlavourCategoryList(model: model, vocabulary: vocabulary, language: language)
            } label: {
                LabeledContent {
                    Text(model.draft.flavourNotes.count, format: .number)
                } label: {
                    Text(L10n.ratingNotesChoose)
                }
            }
            .accessibilityIdentifier("rating-notes")
            ForEach(model.draft.flavourNotes) { note in
                Button {
                    model.toggle(note)
                } label: {
                    HStack {
                        Text(verbatim: VocabularyLabels.label(for: note, in: vocabulary, language: language))
                        Spacer()
                        ThemeGlyph(Theme.Art.iconClear)
                            .secondaryText()
                            .accessibilityHidden(true)
                    }
                    .contentShape(Rectangle())
                }
                .tint(Theme.accent)
                .accessibilityHint(Text(L10n.ratingNoteRemoveHint))
                .accessibilityIdentifier("rating-picked-note")
            }
        } header: {
            ThemeBeanFormHeader(title: L10n.ratingNotesHeader)
        } footer: {
            Text(L10n.ratingNotesFooter)
                .sectionNotePlate()
        }
        .surfaceRow()
    }

    private var buyAgainSection: some View {
        Section {
            BuyAgainPicker(selection: $model.draft.buyAgain)
                .accessibilityIdentifier("rating-buy-again")
        } footer: {
            Text(L10n.brewOfflineNote)
                .sectionNotePlate()
        }
        .surfaceRow()
    }

    /// A visible delete button for the brew (M2-T57); it asks first. Works on a read-only
    /// rating too: the brew is the user's to remove.
    private var deleteSection: some View {
        Section {
            Button(role: .destructive) {
                confirmingDelete = true
            } label: {
                Label {
                    Text(L10n.brewListDelete)
                } icon: {
                    ThemeGlyph(Theme.Art.iconTrash)
                        .accessibilityHidden(true)
                }
                .frame(minHeight: 44)
            }
            .accessibilityIdentifier("rating-delete")
        }
        .surfaceRow()
    }

    // MARK: - Bindings and texts

    /// A criterion's score for its bean row: nil while it has none. The row only ever sets a value.
    private func scoreBinding(for criterion: Vocabulary.Criterion) -> Binding<Double?> {
        Binding(
            get: { model.draft.score(for: criterion) },
            set: { value in
                if let value {
                    model.setScore(value, for: criterion)
                }
            }
        )
    }

    private func intensityBinding(for dimension: Vocabulary.IntensityDimension) -> Binding<Vocabulary.IntensityLevel?> {
        Binding(
            get: { model.draft.intensity(for: dimension) },
            set: { level in model.draft.setIntensity(level, for: dimension) }
        )
    }

    /// The criterion's question from contracts/i18n, nil if the bundle lacks it.
    private func question(for criterion: Vocabulary.Criterion) -> String? {
        try? vocabulary.question(namespace: Vocabulary.Criterion.namespace, id: criterion.rawValue, language: language)
    }

    // MARK: - Save at the thumb (M14-T5)

    /// Save as a pill at the bottom of the screen, as on the brew form (`brew-save-pill`), but pinned: the rating is
    /// long, and the thumb is at the bottom. The same action and the same enabling as the bar's Save (`rating-save`,
    /// `RatingFormModel.canSave`). While criteria have no score it says how many ("3 still to score"), next to
    /// "Save" and under it at accessibility text sizes. It sits in the bottom safe-area inset, so the home indicator
    /// never covers it and the form scrolls clear of it.
    private var savePill: some View {
        let remaining = model.isReadOnly ? nil : RatingSavePill.remainingText(missing: model.draft.missingCriteria.count)
        return Button {
            save()
        } label: {
            // The pill keeps the room of the count's line also when nothing is missing (M14-T35): one height from
            // the first tap to the last.
            RatingSavePillLabel(remaining: remaining, reserved: model.isReadOnly ? nil : RatingSavePill.remainingText(missing: 2))
        }
        .buttonStyle(.titlePill(.amber))
        .disabled(!model.canSave)
        .accessibilityLabel(savePillLabel(missing: model.isReadOnly ? 0 : model.draft.missingCriteria.count))
        // Voice Control: "Tap Save" also while the count is part of the label.
        .accessibilityInputLabels([Text(L10n.ratingSave)])
        .accessibilityIdentifier("rating-save-pill")
        .padding(.horizontal, 16)
        .padding(.vertical, 8)
        .background(.regularMaterial)
    }

    /// "Save", or "Save, 3 still to score" (M14-T5).
    private func savePillLabel(missing: Int) -> Text {
        if let label = RatingSavePill.accessibilityLabel(missing: missing) {
            return Text(verbatim: label)
        }
        return Text(L10n.ratingSave)
    }

    // MARK: - Actions

    /// A written rating shows its short card, which then leaves the screen (M14-T17); saving with nothing to write
    /// leaves at once.
    private func save() {
        let hadChanges = !model.wasRated || model.hasChanges
        guard model.save() else {
            return
        }
        if hadChanges, let saved = RatingResult.of(brew: brewLocalID, store: noteStore) {
            withAnimation {
                result = saved
            }
        } else {
            dismiss()
        }
    }

    /// Removes the brew and leaves the screen: back to the brew list, or the brew sheet closes.
    private func deleteBrew() {
        if model.deleteBrew() {
            dismiss()
        }
    }

    static func message(for failure: RatingFormModel.Failure) -> LocalizedStringKey {
        switch failure {
        case .notFound: L10n.ratingNotFound
        case .incomplete: L10n.ratingIncomplete
        case .saveFailed: L10n.brewSaveFailed
        case .deleteFailed: L10n.brewListDeleteFailed
        }
    }
}

/// One criterion (M2-T140): its row of beans (`BeanRatingControl`: the label, the score or "Not
/// rated", the question, and the beans on the vocabulary's scale) and, once the score is set,
/// the numbers of its markers. VoiceOver reads the row as one adjustable element, "Aroma, 3.5 of
/// 5", with the question as its hint, and swipes up and down by a half step. The markers (a thin
/// bar for the user's own average, a ring for the community's) are drawn on the row and never
/// change the value.
struct RatingBeanRow: View {
    let title: String
    let question: String?
    let rules: BeanRatingRules
    @Binding var value: Double?
    /// The average markers (M2-T48), nil until the score is set and while there is nothing
    /// to show.
    var markers: RatingMarkers? = nil
    /// The accessibility identifier of the marker's label.
    var markerIdentifier = "rating-marker"
    /// On the row of beans only: an identifier on the whole row would also replace the markers' own.
    var rowIdentifier = "rating-score"
    /// The cupping reference as text (M2-T141), nil until the score is set and where there is none.
    var reference: RatingReferenceLine? = nil
    var referenceIdentifier = "rating-reference"
    /// The markers and the reference the row gets once its score is set (M14-T35). Before that their lines are
    /// laid out but not drawn and not read out (no number shows, so nothing anchors the rating): the row has its
    /// final height from the start, and the first tap on its beans moves nothing below it.
    var reservedMarkers: RatingMarkers? = nil
    var reservedReference: RatingReferenceLine? = nil
    @Environment(\.locale) private var locale

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            BeanRatingControl(
                title: title,
                rules: rules,
                value: $value,
                ownAverage: markers?.own,
                communityMean: markers?.community?.mean,
                identifier: rowIdentifier,
                question: question
            )
            if let markers {
                markerLabels(markers, identified: true)
            } else if value == nil, let reservedMarkers {
                markerLabels(reservedMarkers, identified: false)
                    .hidden()
                    .accessibilityHidden(true)
            }
            if let reference {
                referenceLabel(reference, identified: true)
            } else if value == nil, let reservedReference {
                referenceLabel(reservedReference, identified: false)
                    .hidden()
                    .accessibilityHidden(true)
            }
        }
        .padding(.vertical, 4)
    }

    /// The cupping reference (M2-T141): text only, labelled as the cuppers' reference, never as community or raters;
    /// VoiceOver reads it with the scale.
    private func referenceLabel(_ reference: RatingReferenceLine, identified: Bool) -> some View {
        Text(verbatim: reference.text(locale: locale))
            .font(.footnote)
            .monospacedDigit()
            .secondaryText()
            .fixedSize(horizontal: false, vertical: true)
            .frame(maxWidth: .infinity, alignment: .leading)
            .accessibilityLabel(Text(verbatim: reference.spoken(locale: locale)))
            .accessibilityIdentifier(identified ? referenceIdentifier : "")
    }

    /// The numbers of the markers, under the beans at every text size so they never push the
    /// score off the row. Each is its own accessibility element, "Your average for this coffee,
    /// 3.5 of 5", present only while the marker is (after the score is set). Each starts with
    /// the shape of its marker on the row.
    @ViewBuilder
    private func markerLabels(_ markers: RatingMarkers, identified: Bool) -> some View {
        VStack(alignment: .leading, spacing: 2) {
            if let own = markers.own {
                let mean = own.formatted(StatisticsRules.meanStyle().locale(locale))
                HStack(alignment: .firstTextBaseline, spacing: 6) {
                    Capsule()
                        .fill(Theme.averageMarker)
                        .frame(width: 3, height: 10)
                        .accessibilityHidden(true)
                    Text(verbatim: L10n.ratingMarkerOwn(mean))
                        .font(.footnote)
                        .monospacedDigit()
                        .foregroundStyle(Theme.averageMarker)
                        .fixedSize(horizontal: false, vertical: true)
                }
                .accessibilityElement(children: .ignore)
                .accessibilityLabel(Text(verbatim: L10n.ratingMarkerOwnSpoken(
                    AccessibilityValue.ofScale(mean, maximum: RatingScale.shownScale.maximum, locale: locale)
                )))
                .accessibilityIdentifier(identified ? markerIdentifier : "")
            }
            if let community = markers.community {
                let text = L10n.coffeeAveragesCommunity(
                    mean: community.mean.formatted(StatisticsRules.meanStyle().locale(locale)),
                    raters: community.raters.formatted(.number.locale(locale))
                )
                HStack(alignment: .firstTextBaseline, spacing: 6) {
                    Circle()
                        .stroke(Theme.textPrimary, lineWidth: 2)
                        .frame(width: 8, height: 8)
                        .accessibilityHidden(true)
                    Text(verbatim: text)
                        .font(.footnote)
                        .monospacedDigit()
                        .foregroundStyle(Theme.averageMarker)
                        .fixedSize(horizontal: false, vertical: true)
                }
                .accessibilityElement(children: .ignore)
                .accessibilityLabel(Text(verbatim: CommunitySpoken.text(community, locale: locale)))
                .accessibilityIdentifier(identified ? "\(markerIdentifier)-community" : "")
            }
        }
    }
}

/// The intensity of one dimension: a segmented control of the vocabulary's levels, nothing
/// selected until one is picked, and "Clear" to set it back. At accessibility text sizes the
/// segments would be cut off, so it becomes a pushed list with "Not set" instead.
struct IntensityPicker: View {
    let title: String
    @Binding var selection: Vocabulary.IntensityLevel?
    let vocabulary: VocabularyStore
    let language: VocabularyLanguage
    @Environment(\.dynamicTypeSize) private var dynamicTypeSize

    var body: some View {
        if dynamicTypeSize.isAccessibilitySize {
            Picker(selection: $selection) {
                Text(L10n.lookupPickNotSet)
                    .tag(Optional<Vocabulary.IntensityLevel>.none)
                ForEach(Vocabulary.IntensityLevel.allCases) { level in
                    Text(verbatim: VocabularyLabels.label(for: level, in: vocabulary, language: language))
                        .tag(Optional<Vocabulary.IntensityLevel>.some(level))
                }
            } label: {
                Text(verbatim: title)
            }
            .pickerStyle(.navigationLink)
        } else {
            VStack(alignment: .leading, spacing: 8) {
                HStack {
                    Text(verbatim: title)
                    Spacer()
                    if selection != nil {
                        Button {
                            selection = nil
                        } label: {
                            Text(L10n.beanEntryClear)
                                .minimumTapTarget()
                        }
                        .buttonStyle(.borderless)
                        .tint(Theme.accent)
                        .accessibilityLabel(Text(L10n.ratingIntensityClear))
                        .accessibilityValue(Text(verbatim: title))
                    }
                }
                Picker(selection: $selection) {
                    ForEach(Vocabulary.IntensityLevel.allCases) { level in
                        Text(verbatim: VocabularyLabels.label(for: level, in: vocabulary, language: language))
                            .tag(Optional<Vocabulary.IntensityLevel>.some(level))
                    }
                } label: {
                    Text(verbatim: title)
                }
                .pickerStyle(.segmented)
                .labelsHidden()
                .accessibilityLabel(Text(verbatim: title))
            }
            .padding(.vertical, 4)
        }
    }
}

/// Buy again (F3): not set, yes or no. A segmented Yes and No, nothing selected until one is
/// picked, and "Clear" to set it back to not set; a pushed list with "Not set" at
/// accessibility text sizes, like `IntensityPicker`. Not set is not sent.
struct BuyAgainPicker: View {
    @Binding var selection: Bool?
    @Environment(\.dynamicTypeSize) private var dynamicTypeSize

    var body: some View {
        if dynamicTypeSize.isAccessibilitySize {
            Picker(selection: $selection) {
                Text(L10n.lookupPickNotSet)
                    .tag(Optional<Bool>.none)
                Text(L10n.ratingBuyAgainYes)
                    .tag(Optional<Bool>.some(true))
                Text(L10n.ratingBuyAgainNo)
                    .tag(Optional<Bool>.some(false))
            } label: {
                Text(L10n.ratingBuyAgain)
            }
            .pickerStyle(.navigationLink)
        } else {
            VStack(alignment: .leading, spacing: 8) {
                HStack {
                    Text(L10n.ratingBuyAgain)
                    Spacer()
                    if selection != nil {
                        Button {
                            selection = nil
                        } label: {
                            Text(L10n.beanEntryClear)
                                .minimumTapTarget()
                        }
                        .buttonStyle(.borderless)
                        .tint(Theme.accent)
                        .accessibilityLabel(Text(L10n.ratingBuyAgainClear))
                    }
                }
                Picker(selection: $selection) {
                    Text(L10n.ratingBuyAgainYes)
                        .tag(Optional<Bool>.some(true))
                    Text(L10n.ratingBuyAgainNo)
                        .tag(Optional<Bool>.some(false))
                } label: {
                    Text(L10n.ratingBuyAgain)
                }
                .pickerStyle(.segmented)
                .labelsHidden()
                .accessibilityLabel(Text(L10n.ratingBuyAgain))
            }
            .padding(.vertical, 4)
        }
    }
}

/// The texts of the Save pill at the bottom of the rating (M14-T5). Pure, so they are tested without a view.
enum RatingSavePill {
    /// How many criteria still have no score, as the pill says it: "3 still to score", "1 still to score" (the two
    /// plural forms English and German have, each a catalogue key of its own), nil when none is missing. The number
    /// is in the device locale.
    static func remainingText(missing: Int, locale: Locale = .current, bundle: Bundle = .main) -> String? {
        if missing <= 0 {
            return nil
        }
        if missing == 1 {
            return L10n.ratingSaveRemainingOne(bundle: bundle)
        }
        return L10n.ratingSaveRemainingOther(missing.formatted(.number.locale(locale)), bundle: bundle)
    }

    /// What VoiceOver reads while criteria are missing: "Save, 3 still to score". Whole sentences of their own in the
    /// catalogue, so German has its lower case after the comma ("Speichern, noch 8 Kriterien ohne Punkte"). Nil when
    /// none is missing: the pill's title, "Save", is read.
    static func accessibilityLabel(missing: Int, locale: Locale = .current, bundle: Bundle = .main) -> String? {
        if missing <= 0 {
            return nil
        }
        if missing == 1 {
            return L10n.ratingSaveWithRemainingOne(bundle: bundle)
        }
        return L10n.ratingSaveWithRemainingOther(missing.formatted(.number.locale(locale)), bundle: bundle)
    }
}

/// The label of the rating's Save pill: "Save" and, while criteria are missing, how many, side by side; one under the
/// other at accessibility text sizes, so neither is cut. There the count's line keeps its room when nothing is
/// missing any more (`reserved`, drawn hidden), so the pill has one height all the way (M14-T35); side by side the
/// pill's height is the same with and without the count, and "Save" stays in the middle.
private struct RatingSavePillLabel: View {
    let remaining: String?
    /// A count's text of the usual length, for the room kept at accessibility sizes; nil keeps none.
    var reserved: String? = nil
    @Environment(\.dynamicTypeSize) private var dynamicTypeSize

    var body: some View {
        let stacked = dynamicTypeSize.isAccessibilitySize
        let layout = stacked
            ? AnyLayout(VStackLayout(spacing: 2))
            : AnyLayout(HStackLayout(alignment: .firstTextBaseline, spacing: 10))
        return layout {
            Text(L10n.ratingSave)
                .font(.headline)
                .foregroundStyle(TitlePillKind.amber.contentColour)
                .lineLimit(1)
                .minimumScaleFactor(TitlePillMetrics.minimumScaleFactor)
            if let remaining {
                countLine(remaining)
            } else if stacked, let reserved {
                countLine(reserved)
                    .hidden()
            }
        }
        .frame(maxWidth: .infinity)
    }

    /// One line at accessibility sizes (it shrinks instead of wrapping), so the pill's height does not depend on
    /// the number.
    private func countLine(_ text: String) -> some View {
        Text(verbatim: text)
            .font(.subheadline)
            .foregroundStyle(TitlePillKind.amber.contentColour)
            .multilineTextAlignment(.center)
            .lineLimit(dynamicTypeSize.isAccessibilitySize ? 1 : TitlePillMetrics.lineLimit)
            .minimumScaleFactor(TitlePillMetrics.minimumScaleFactor)
    }
}
