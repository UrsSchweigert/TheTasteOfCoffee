import Combine
import SwiftUI

/// The rating of one brew (M2-T20, docs/04 F3).
///
/// - One slider per criterion, on the vocabulary's scale (`Vocabulary.Ranges.scale`, 1 to 10
///   in half steps), with the criterion's question from contracts/i18n. A criterion without a
///   score shows "Not set"; touching its slider sets it. Save is enabled only when every
///   criterion has a score.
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
        _model = State(initialValue: RatingFormModel(brew: localID, store: store, repeatedFrom: repeatedFrom))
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
                    // A UI-test launch that starts at the note row (M4-T22): it sits below the sliders, which a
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
            if model.offersLastRating {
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
                if mode == .afterBrew {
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
                .disabled(!model.canSave)
                .accessibilityIdentifier("rating-save")
            }
        }
        .onReceive(NotificationCenter.default.publisher(for: AccountStore.didSaveNotification, object: model.store)) { _ in
            // A pull may have removed the brew meanwhile.
            model.refresh()
        }
        // The bean's community numbers (M4-T23): the ring under a slider once its score is set (M2-T48's rule, in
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

    /// The two states of the community numbers without a number, above the sliders: "not enough ratings yet", and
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

    /// The score header card (M2-T56b): the overall score as a large number (it follows the slider
    /// below, "Not set" until it has one), then the bean, the method and the time. The row reads the
    /// draft only; the slider, its markers and the saving are the criteria rows' and unchanged.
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
            if let text = model.scoreText(for: criterion, locale: locale) {
                Text(verbatim: text)
                    .font(Theme.titleFont(.largeTitle))
                    .monospacedDigit()
                    .accentText()
            } else {
                Text(L10n.lookupPickNotSet)
                    .font(.title3)
                    .secondaryText()
            }
        }
        .frame(maxWidth: .infinity, minHeight: 44, alignment: .leading)
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(Text(verbatim: label))
        .accessibilityValue(scoreHeaderValue(for: criterion))
        .accessibilityIdentifier("rating-header-score")
    }

    private func scoreHeaderValue(for criterion: Vocabulary.Criterion) -> Text {
        if let text = model.spokenScoreText(for: criterion, locale: locale) {
            return Text(verbatim: text)
        }
        return Text(L10n.lookupPickNotSet)
    }

    private var brewSection: some View {
        Section {
            scoreHeader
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

    private var scoresSection: some View {
        Section {
            // Above the sliders, so it is read before the first one is moved.
            communityLine
            ForEach(Vocabulary.Criterion.allCases) { criterion in
                RatingScoreRow(
                    title: VocabularyLabels.label(for: criterion, in: vocabulary, language: language),
                    question: question(for: criterion),
                    valueText: model.scoreText(for: criterion, locale: locale),
                    spokenValueText: model.spokenScoreText(for: criterion, locale: locale),
                    markers: model.markers(for: criterion),
                    markerIdentifier: "rating-marker-\(criterion.rawValue)",
                    sliderIdentifier: "rating-score-\(criterion.rawValue)",
                    value: scoreBinding(for: criterion),
                    onBegin: { model.beginSliding(criterion) }
                )
            }
            if !model.draft.isComplete {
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

    private var flavourNotesSection: some View {
        Section {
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

    private func scoreBinding(for criterion: Vocabulary.Criterion) -> Binding<Double> {
        Binding(
            get: { model.sliderValue(for: criterion) },
            set: { value in model.setSliderValue(value, for: criterion) }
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

    // MARK: - Actions

    private func save() {
        if model.save() {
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

/// One criterion: its label, its score (or "Not set"), its question and a slider on the
/// vocabulary's scale and step. VoiceOver reads the label and the score on its scale
/// ("Aroma, 7.5 of 10", M2-T33), adjusts by one step with swipes up and down (the slider's
/// adjustable action), and gives the question as the hint. At accessibility text sizes the
/// label and the score stack.
struct RatingScoreRow: View {
    let title: String
    let question: String?
    let valueText: String?
    /// VoiceOver's value, "7.5 of 10"; `valueText` when nil.
    var spokenValueText: String? = nil
    /// The average markers (M2-T48), nil until the score is set and while there is nothing
    /// to show. They never change the slider's value or behaviour.
    var markers: SliderMarkers? = nil
    /// The accessibility identifier of the marker's label.
    var markerIdentifier = "rating-marker"
    /// On the slider only: an identifier on the whole row would also replace the markers' own.
    var sliderIdentifier = "rating-score"
    @Binding var value: Double
    /// Called when the slider is touched, before it moves.
    let onBegin: @MainActor () -> Void
    @Environment(\.dynamicTypeSize) private var dynamicTypeSize
    @Environment(\.locale) private var locale

    private var bounds: ClosedRange<Double> {
        RatingDraft.scale.minimum...RatingDraft.scale.maximum
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            let layout = dynamicTypeSize.isAccessibilitySize
                ? AnyLayout(VStackLayout(alignment: .leading, spacing: 4))
                : AnyLayout(HStackLayout(spacing: 8))
            layout {
                Text(verbatim: title)
                    .font(.headline)
                if !dynamicTypeSize.isAccessibilitySize {
                    Spacer(minLength: 0)
                }
                if let valueText {
                    Text(verbatim: valueText)
                        .font(.headline)
                        .monospacedDigit()
                        .accentText()
                } else {
                    Text(L10n.lookupPickNotSet)
                        .secondaryText()
                }
            }
            .accessibilityHidden(true)
            if let question {
                Text(verbatim: question)
                    .font(.subheadline)
                    .secondaryText()
                    .accessibilityHidden(true)
            }
            Slider(
                value: $value,
                in: bounds,
                step: RatingDraft.scale.multipleOf,
                label: {
                    Text(verbatim: title)
                },
                onEditingChanged: { editing in
                    if editing {
                        onBegin()
                    }
                }
            )
            .tint(Theme.accent)
            .opacity(valueText == nil ? 0.5 : 1)
            // The marker is drawn over the bottom edge of the slider and takes no touch, so
            // the slider keeps its value, its adjustable action and its hit area.
            .overlay(alignment: .bottom) {
                if let markers {
                    SliderMarkerTrack(markers: markers)
                        .offset(y: 7)
                        .allowsHitTesting(false)
                        .accessibilityHidden(true)
                }
            }
            .padding(.bottom, markers == nil ? 0 : 8)
            // A slider keeps a 44-point target (pinned by a static test, M2-T56b). The frame comes
            // after the marker overlay and its padding, so the marker stays where it was.
            .frame(minHeight: 44)
            .accessibilityLabel(Text(verbatim: title))
            .accessibilityValue(accessibilityValue)
            .accessibilityHint(Text(verbatim: question ?? title))
            .accessibilityIdentifier(sliderIdentifier)
            if let markers {
                markerLabels(markers)
            }
        }
        .padding(.vertical, 4)
    }

    /// The numbers of the markers, under the slider at every text size so they never push the
    /// score off the row. Each is its own accessibility element, "Your average for this
    /// coffee, 7.5 of 10", present only while the marker is (after the score is set).
    @ViewBuilder
    private func markerLabels(_ markers: SliderMarkers) -> some View {
        VStack(alignment: .leading, spacing: 2) {
            if let own = markers.own {
                let mean = own.formatted(StatisticsRules.meanStyle().locale(locale))
                HStack(alignment: .firstTextBaseline, spacing: 6) {
                    DiamondShape()
                        .fill(Theme.averageMarker)
                        .frame(width: 8, height: 8)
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
                .accessibilityIdentifier(markerIdentifier)
            }
            if let community = markers.community {
                let text = L10n.coffeeAveragesCommunity(
                    mean: community.mean.formatted(StatisticsRules.meanStyle().locale(locale)),
                    raters: community.raters.formatted(.number.locale(locale))
                )
                HStack(alignment: .firstTextBaseline, spacing: 6) {
                    Circle()
                        .stroke(Theme.averageMarker, lineWidth: 2)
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
                .accessibilityIdentifier("\(markerIdentifier)-community")
            }
        }
    }

    private var accessibilityValue: Text {
        if let text = spokenValueText ?? valueText {
            return Text(verbatim: text)
        }
        return Text(L10n.lookupPickNotSet)
    }
}

/// A diamond, the shape of the user's average marker (a circle is the thumb's).
struct DiamondShape: Shape {
    func path(in rect: CGRect) -> Path {
        var path = Path()
        path.move(to: CGPoint(x: rect.midX, y: rect.minY))
        path.addLine(to: CGPoint(x: rect.maxX, y: rect.midY))
        path.addLine(to: CGPoint(x: rect.midX, y: rect.maxY))
        path.addLine(to: CGPoint(x: rect.minX, y: rect.midY))
        path.closeSubpath()
        return path
    }
}

/// The markers on a slider's scale: a diamond at the user's average and, while there is one,
/// a ring at the community's. Drawn with shapes in `Theme.averageMarker`, under the track so
/// it does not hide the thumb; the numbers are in the labels under the slider. The thumb of
/// a system slider is inset from the ends of the track, so the positions are too.
struct SliderMarkerTrack: View {
    let markers: SliderMarkers
    /// Half the width of the system slider's thumb, in points.
    private static let inset: CGFloat = 14

    var body: some View {
        GeometryReader { proxy in
            let width = max(0, proxy.size.width - 2 * Self.inset)
            ZStack(alignment: .topLeading) {
                if let own = markers.own {
                    DiamondShape()
                        .fill(Theme.averageMarker)
                        .frame(width: 10, height: 10)
                        .position(x: Self.inset + width * SliderMarkers.fraction(of: own), y: 5)
                }
                if let community = markers.community {
                    Circle()
                        .stroke(Theme.averageMarker, lineWidth: 2)
                        .frame(width: 10, height: 10)
                        .position(x: Self.inset + width * SliderMarkers.fraction(of: community.mean), y: 5)
                }
            }
        }
        .frame(height: 10)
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
