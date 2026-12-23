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

    @State var model: RatingFormModel
    @State var photos: BrewPhotosModel
    /// The card after a saved rating (M14-T17); nil while rating.
    @State var result: RatingResult?
    @Environment(\.accessibilityReduceMotion) var reduceMotion
    /// The delete confirmation is open (M2-T57).
    @State var confirmingDelete = false
    /// "Move to another bag" is open (ADR 0104): the list of bags is pushed over this screen.
    @State var isMovingBrew = false
    /// A tap on the greyed-out move shows why it is off.
    @State var explainingMove = false
    /// The flow of the move that is open; made when "Move to another bag" is tapped.
    @State var moveFlow: MoveBrewsFlow?
    /// The line after a move, with "Show bag"; nil once it has gone.
    @State var moved: MoveResult?
    @Environment(\.rootNavigationPath) var rootPath
    /// The community numbers of the brew's bean (M4-T23): read from the server, kept for the session only.
    @State var community = CommunityModel()
    @Environment(\.communityLoader) var communityLoader
    @Environment(\.sharingMode) var sharingMode
    @Environment(\.entitlementProvider) var entitlementProvider
    @Environment(\.resolvedCoachService) var coachService
    /// The "Next time" card of a brew that is already rated, with "Explain this".
    @State var nextTime: RatedBrewNextTimeModel
    let mode: Mode
    let vocabulary: VocabularyStore
    let language: VocabularyLanguage
    /// The store and the brew, for the private note row (M4-T20).
    let noteStore: AccountStore
    let brewLocalID: UUID
    @Environment(\.dismiss) var dismiss
    @Environment(\.locale) var locale
    @Environment(\.dynamicTypeSize) var dynamicTypeSize
#if DEBUG
    /// Set by the UI-test harness for the `rating-at-note` launch; false in the app.
    @Environment(\.uiTestRatingStartsAtNote) var uiTestStartsAtNote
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
        _nextTime = State(initialValue: RatedBrewNextTimeModel(brew: localID, store: store))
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

    var form: some View {
        Form {
            brewSection
            if model.isReadOnly {
                Section {
                    Label {
                        Text(L10n.ratingReadOnly)
                    } icon: {
                        ThemeGlyph(Theme.Icon.lock)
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
            if nextTime.showsCard, result == nil {
                RatedBrewNextTimeSection(model: nextTime)
            }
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
                        ThemeGlyph(Theme.Icon.warning)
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
                    store: noteStore,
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
        .navigationDestination(isPresented: $isMovingBrew) {
            if let moveFlow {
                MoveTargetsScreen(flow: moveFlow, vocabulary: vocabulary, language: language) { result in
                    isMovingBrew = false
                    moved = result
                }
            }
        }
        .moveToast($moved) { bagID in
            rootPath?.wrappedValue.append(ShelfEntryRoute(localID: bagID))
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
        .task(id: "\(model.beanServerID ?? "")#\(sharingMode)") {
            await loadCommunity()
        }
        // The "Next time" card of a rated brew, once the entitlement is known. A brew still to rate has none; the short
        // card after saving shows it then.
        .task {
            guard model.wasRated, !model.isReadOnly else {
                return
            }
            let entitlement = await entitlementProvider?.current() ?? .free
            await nextTime.load(entitlement: entitlement, service: coachService)
        }
        .onDisappear { nextTime.stop() }
        // Again when the entitlement changes (a purchase), as on the shelf entry screen.
        .onReceive(NotificationCenter.default.publisher(for: ServerEntitlementProvider.didChangeNotification)) { _ in
            Task {
                await loadCommunity()
            }
        }
    }

    func loadCommunity() async {
        await community.load(bean: model.beanServerID, loader: communityLoader, provider: entitlementProvider)
        model.setCommunityValues(community.state.values)
    }

    /// The two states of the community numbers without a number, above the bean rows: "not enough ratings yet", and
    /// the locked line, a button to the paywall from the brew list and nothing straight after a brew (the logging
    /// flow, `Mode.paywallAccess`).
    @ViewBuilder
    var communityLine: some View {
        switch community.state {
        case .notEnoughRatings:
            NotEnoughRatersLine(ownRating: model.draft.score(for: .overall), identifier: "rating-community-not-enough")
        case .locked:
            // Straight after a brew (the logging flow) nothing is shown: no purchase prompt, not even plain text.
            if mode.paywallAccess == .allowed {
                UpgradeEntry(text: L10n.coffeeAveragesCommunityUpgrade, access: .allowed, identifier: "rating-community-upgrade")
            }
        case .hidden, .numbers, .localOnly:
            EmptyView()
        }
    }

    // MARK: - Bindings and texts

    /// A criterion's score for its bean row: nil while it has none. The row only ever sets a value.
    func scoreBinding(for criterion: Vocabulary.Criterion) -> Binding<Double?> {
        Binding(
            get: { model.draft.score(for: criterion) },
            set: { value in
                if let value {
                    model.setScore(value, for: criterion)
                }
            }
        )
    }

    func intensityBinding(for dimension: Vocabulary.IntensityDimension) -> Binding<Vocabulary.IntensityLevel?> {
        Binding(
            get: { model.draft.intensity(for: dimension) },
            set: { level in model.draft.setIntensity(level, for: dimension) }
        )
    }

    /// The criterion's question from contracts/i18n, nil if the bundle lacks it.
    func question(for criterion: Vocabulary.Criterion) -> String? {
        try? vocabulary.question(namespace: Vocabulary.Criterion.namespace, id: criterion.rawValue, language: language)
    }

    // MARK: - Actions

    /// A written rating shows its short card, which then leaves the screen (M14-T17); saving with nothing to write
    /// leaves at once.
    func save() {
        let hadChanges = !model.wasRated || model.hasChanges
        let saved = model.save()
        switch RatingSaveOutcome.after(saved: saved, hadChanges: hadChanges, result: { RatingResult.of(brew: brewLocalID, store: noteStore) }) {
        case .stay:
            return
        case .show(let card):
            withAnimation {
                result = card
            }
        case .leave:
            dismiss()
        }
    }

    /// Removes the brew and leaves the screen: back to the brew list, or the brew sheet closes.
    func deleteBrew() {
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
