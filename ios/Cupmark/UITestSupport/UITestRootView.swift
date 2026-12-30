#if DEBUG
import SwiftUI

/// The window content of a UI-test launch (M2-T33, `UITestLaunch`): the requested screen,
/// made by `UITestHarness` once the view is on screen (on the main actor, like every model
/// the screens use).
struct UITestRootView: View {
    let launch: UITestLaunch
    let vocabulary: VocabularyLoadState
    @State private var harness: UITestHarness? = nil

    init(launch: UITestLaunch, vocabulary: VocabularyLoadState) {
        self.launch = launch
        self.vocabulary = vocabulary
    }

    var body: some View {
        Group {
            if let harness {
                harness.root
                    .overlay(alignment: .topLeading) {
                        if ProcessInfo.processInfo.arguments.contains(UITestFixtures.pictureRequestsArgument) {
                            UITestPictureRequestMarker()
                        }
                    }
                    .overlay(alignment: .topTrailing) {
                        if ProcessInfo.processInfo.arguments.contains(UITestFixtures.trafficArgument) {
                            UITestTrafficMarker()
                        }
                    }
            } else {
                ProgressView()
                    .accessibilityLabel(Text(L10n.shelfLoading))
            }
        }
        // M2-T72: dark in both system appearances, as the app (ADR 0040).
        .preferredColorScheme(.dark)
        // M2-T81: the app root's accent and control appearance, so the UI tests' screens look the same.
        .tint(Theme.accent)
        .onAppear {
            Theme.applyControlAppearanceOnce()
        }
        // M2-T54: with `-CupmarkUITestDisableAnimations` no SwiftUI animation runs either.
        .transaction { transaction in
            if launch.animationsDisabled {
                transaction.animation = nil
            }
        }
        .task {
            launch.forgetCachedEntitlement()
            launch.applyAnimationSetting()
            if harness == nil {
                harness = UITestHarness(launch: launch, vocabulary: vocabulary)
            }
        }
    }
}

/// The hidden marker that shows the stub's count of picture requests for a roaster's made-up coffees (M7-T148). It is one
/// point and refreshes while it is on screen, so the UI test reads the current count from its label.
struct UITestPictureRequestMarker: View {
    var body: some View {
        TimelineView(.periodic(from: .now, by: 0.2)) { _ in
            let count = String(UITestPictureRequests.manyCount)
            Text(verbatim: count)
                .font(.caption2)
                .frame(width: 1, height: 1)
                .clipped()
                .accessibilityLabel(Text(verbatim: count))
                .accessibilityIdentifier("ui-test-list-picture-requests")
        }
    }
}

/// The hidden marker of the stub's traffic (M19-T52): its label is "answered/begun" (`UITestTraffic.reading`). It changes
/// only when a request begins or ends (no timer), so it never keeps the app from being idle. Invisible, one point.
struct UITestTrafficMarker: View {
    @State private var reading = UITestTraffic.reading

    var body: some View {
        Text(verbatim: reading)
            .font(.caption2)
            .frame(width: 1, height: 1)
            .clipped()
            .accessibilityLabel(Text(verbatim: reading))
            .accessibilityIdentifier("ui-test-stub-traffic")
            .onReceive(NotificationCenter.default.publisher(for: UITestTraffic.changed)) { _ in
                reading = UITestTraffic.reading
            }
    }
}

/// Hosts a screen of the add-a-bag flow and shows a marker once the flow saved a bag, which on the real shelf closes
/// the flow (M2-T101). The UI test reads the marker (`ui-test-flow-saved`) and the screens that were shown before it.
struct UITestAddFlowHost<Content: View>: View {
    let content: (@escaping @MainActor (UUID) -> Void) -> Content
    @State private var savedBag: UUID? = nil

    init(@ViewBuilder content: @escaping (@escaping @MainActor (UUID) -> Void) -> Content) {
        self.content = content
    }

    var body: some View {
        content { id in
            savedBag = id
        }
        .overlay(alignment: .bottom) {
            if savedBag != nil {
                Image(systemName: "checkmark.circle.fill")
                    .padding(6)
                    .background(.regularMaterial)
                    .accessibilityLabel(Text(L10n.shelfEntrySave))
                    .accessibilityIdentifier("ui-test-flow-saved")
            }
        }
    }
}

/// The simulator has no camera, so the label photo step is hidden there. With the launch argument
/// `-CupmarkUITestLabelCamera` the describe screen offers it, for layout tests only: the capture button must not be
/// tapped, there is no camera to open.
struct UITestLabelPhotoCameraEnvironment: LabelPhotoCameraEnvironment {
    static let argument = "-CupmarkUITestLabelCamera"
    /// With this one too, the describe screen starts with a made-up photo attached (M2-T125), for the layout of the
    /// attached card.
    static let attachedArgument = UITestFixtures.labelPhotoArgument

    /// Attaches a plain portrait picture to `draft` when the launch asks for it.
    @MainActor
    static func attachForLaunch(to draft: LabelPhotoDraft) {
        guard ProcessInfo.processInfo.arguments.contains(attachedArgument),
              let context = CGContext(
                data: nil, width: 900, height: 1200, bitsPerComponent: 8, bytesPerRow: 0,
                space: CGColorSpaceCreateDeviceRGB(), bitmapInfo: CGImageAlphaInfo.noneSkipLast.rawValue
              )
        else { return }
        context.setFillColor(red: 0.6, green: 0.45, blue: 0.3, alpha: 1)
        context.fill(CGRect(x: 0, y: 0, width: 900, height: 1200))
        guard let image = context.makeImage() else { return }
        Task {
            await draft.attach(LabelPhotoCapture(image: image, orientation: .up))
        }
    }

    func availability() -> LabelPhotoCameraAvailability {
        .available
    }

    static func forLaunch() -> any LabelPhotoCameraEnvironment {
        if ProcessInfo.processInfo.arguments.contains(argument) {
            return UITestLabelPhotoCameraEnvironment()
        }
        return LiveLabelPhotoCameraEnvironment()
    }
}

/// Builds the screen of a UI-test launch from the fixtures (`UITestFixtures`), the stub API
/// (`UITestAPI`) and the fake sign-in (`UITestAuth`). The screens are the app's own views with
/// their own models:
/// - sign-in, onboarding and the shelf go through `RootView`, `AuthGate`, `SyncHost`,
///   `ShelfRoot` and `OnboardingGate`, as at app start. The sync engine never sends: its
///   account check says no, and the outbox is empty anyway;
/// - every other screen is shown on its own in a navigation stack, on a seeded store, so a
///   test needs no taps to reach it.
@MainActor
final class UITestHarness {
    private let launch: UITestLaunch
    /// The names Explore read in this launch (M4-T25), shared by the list and the bean page.
    private let exploreNames = ExploreNames()
    private let vocabulary: VocabularyLoadState
    private let client: APIClient?
    private let config: StageConfig?
    private let auth: AuthModel?
    private let sync: SyncHost?
    /// The store of a screen shown on its own; nil for the `RootView` screens, whose store
    /// `SyncHost` opens.
    private let seeded: UITestFixtures.Seeded?
    private let lookup: LookupModel?
    private let beanEntry: BeanEntryModel?
    private let recipes: BrewStartModel?
    /// The fixed position and search of the nearby section (M2-T73b).
    private let nearby: NearbyServices
    /// The stand-in for StoreKit (M4-T22): fixture plans, no purchase.
    private let subscriptions = UITestSubscriptionStore()
    /// The welcome's setting of the launch, made once (a reset empties the suite only at the start) (M2-T124).
    private let welcomeSetting = UITestWelcome.setting()

    init(launch: UITestLaunch, vocabulary: VocabularyLoadState) {
        self.launch = launch
        self.vocabulary = vocabulary
        // The session of the launch: the API client uses it as its token provider only when the launch is the
        // expired session, so a refused refresh reaches `AuthModel` through the real chain.
        UITestSharing.forgetMarker()
        let session = UITestAuth.session(signedInAs: launch.screen == .signIn ? nil : UITestFixtures.account)
        let tokens: (any TokenProvider)? = UITestRootMode.sessionExpired
            ? AccountTokenProvider(session: session, account: UITestFixtures.account)
            : nil
        let client = UITestAPI.makeClient(tokenProvider: tokens)
        self.client = client
        let config = UITestAuth.stageConfig()
        self.config = config
        self.nearby = NearbyServices.uiTest(launch.nearby)
        let barcode = CanonicalBarcode(UITestFixtures.barcode)
        switch launch.screen {
        case .signIn, .onboarding, .shelf:
            let withProfile = launch.screen == .shelf
            auth = config.map { UITestAuth.model(config: $0, session: session) }
            sync = client.map { client in
                SyncHost(
                    // The fixture's store, or an empty one for the first-run home screen (M14-T13).
                    makeStore: { _ in
                        let store = try UITestFixtures.shelfStore(withProfile: withProfile)
                        // What a pull would have learned about sharing, for the launches that ask for it.
                        UITestSharing.seed(store, entitlement: launch.entitlement)
                        // The answers the launch names (`-CupmarkUITestSharingAnswers`), as for the screens shown on their own.
                        UITestLawyerPreview.seedAnswers(store)
                        return store
                    },
                    // The engine sends nothing, unless the launch has the stubbed network of the sharing flow: then the
                    // outbox and the pull run against the stub (`UITestSharingNetwork`).
                    makeEngine: { _, store in
                        SyncEngine(store: store, client: client, isCurrentAccount: { UITestSharingNetwork.isOn() })
                    },
                    makePuller: { _, store in
                        UITestSharingNetwork.isOn() ? Puller(store: store, client: client, isCurrentAccount: { true }) : nil
                    },
                    labelPhotos: LabelPhotoFolders(root: FileManager.default.temporaryDirectory.appending(path: "CupmarkUITestLabelPhotos")),
                    brewPhotos: nil
                )
            }
            seeded = nil
            lookup = nil
            beanEntry = nil
            recipes = nil
        case .notConfigured, .scannerFallback, .lookupResult, .beanEntry, .beanDetail, .brewForm, .timer, .rating, .ratingLater, .noteRowLater, .noteRowAfterBrew, .ratingAtNote, .recipes, .statistics, .settings, .beanRating, .explore:
            auth = nil
            sync = nil
            let seeded = try? UITestFixtures.seed(withProfile: true)
            self.seeded = seeded
            if let seeded {
                UITestSharing.seed(seeded.store, entitlement: launch.entitlement)
                UITestLawyerPreview.seedAnswers(seeded.store)
            }
            if let barcode, let client {
                let model = LookupModel(barcode: barcode, client: client)
                if ProcessInfo.processInfo.arguments.contains(UITestFixtures.openFoodFactsHitArgument) {
                    // The confirm screen with a bean picked so far (M2-T92).
                    model.picks = API.BeanAttributes(
                        process: Vocabulary.Process.allCases.first,
                        roastLevel: Vocabulary.RoastLevel.allCases.last,
                        species: Vocabulary.Species.allCases.first
                    )
                }
                lookup = model
            } else {
                lookup = nil
            }
            beanEntry = client.map { client in BeanEntryModel(barcode: barcode, client: client, offlineStore: seeded?.store) }
            if let beanEntry {
                UITestLabelPhotoCameraEnvironment.attachForLaunch(to: beanEntry.labelPhoto)
            }
            recipes = seeded.map { seeded in BrewStartModel(shelfEntry: seeded.shelfEntry, store: seeded.store) }
        }
    }

    @ViewBuilder
    var root: some View {
        switch launch.screen {
        case .notConfigured:
            RootView(state: vocabulary, stage: .notConfigured(.missing(.stage)))
        case .signIn, .onboarding, .shelf:
            if UITestDeals.isOn() {
                // "Open shop" shows the address it would open; nothing leaves the app.
                UITestOpenedURL { signedInRoot }
            } else {
                signedInRoot
            }
        case .scannerFallback, .lookupResult, .beanEntry, .beanDetail, .brewForm, .timer, .rating, .ratingLater, .noteRowLater, .noteRowAfterBrew, .ratingAtNote, .recipes, .statistics, .settings, .beanRating, .explore:
            if case .loaded(let store, let language) = vocabulary, let seeded, let client {
                screen(seeded: seeded, client: client, vocabulary: store, language: language)
                    .environment(\.apiClient, client)
                    // The fixed entitlement of the launch, so the private notes row is testable (M4-T20).
                    .environment(\.entitlementProvider, launch.entitlementProvider)
                    .environment(\.coffeeDBProviderOverride, launch.coffeeDBProvider)
                    // The community loader of the stub client, for the screens shown on their own (M4-T23); a launch
                    // through `RootView` gets the app's own, made above the stack.
                    .environment(\.communityLoader, CommunityLoader(reader: client, mode: { seeded.store.sharingMode() }))
                    // The account's sharing mode, which `RootView` sets for the launches that go through it.
                    .environment(\.sharingMode, seeded.store.sharingMode())
                    // A fixed store with fixture plans, so the paywall and the Settings row are testable (M4-T22).
                    .environment(\.subscriptionStore, subscriptions)
                    // The system photo picker cannot be driven here: a fixture photo stands in (M2-T42b).
                    .environment(\.uiTestBrewPhotoPicker, UITestBrewPhotoPicker())
                    // The explainer video row of Settings, when the launch gives an address (M2-T124).
                    .environment(\.explainerVideoURL, UITestWelcome.videoURL())
            } else {
                RootView(state: vocabulary, stage: .notConfigured(.missing(.stage)))
            }
        }
    }

    @ViewBuilder
    private var signedInRoot: some View {
        if let config, let auth, let sync {
            RootView(state: vocabulary, stage: .configured(config))
                .environment(auth)
                .environment(\.apiClient, client)
                .environment(\.nearbyServices, nearby)
                // The bag screen's camera (M2-T166): the device's answer unless the launch asks otherwise.
                .environment(\.bagPhotoCamera, UITestBagCamera.forLaunch())
                .environment(\.uiTestBagCapture, UITestBagCamera.forLaunch()?.answer == .available)
                // Where the app makes the account's provider, not at the top: the screens get it only
                // through the app's own injection, so a pushed screen that misses it fails a UI test (M4-T22).
                .environment(\.entitlementProviderOverride, launch.entitlementProvider)
                // Whether CoffeeDB may be asked: a paid person's, except in the locked pick mode (ADR 0093).
                .environment(\.coffeeDBProviderOverride, launch.coffeeDBProvider)
                .environment(\.subscriptionStore, subscriptions)
                // The welcome only for the UI tests that ask for it (M2-T124).
                .environment(\.welcomeSetting, welcomeSetting)
                // "What's new" only for the UI tests that ask for it (M7-T136).
                .environment(\.whatsNewSetting, UITestWhatsNew.setting())
                .environment(\.explainerVideoURL, UITestWelcome.videoURL())
                .environment(sync)
                .syncHost(sync, auth: auth)
        } else {
            NotConfiguredView()
        }
    }

    @ViewBuilder
    private func screen(seeded: UITestFixtures.Seeded, client: APIClient, vocabulary: VocabularyStore, language: VocabularyLanguage) -> some View {
        let shelf = ShelfAddContext(store: seeded.store, onSaved: { _ in })
        switch launch.screen {
        case .scannerFallback:
            // The app's scan flow. The simulator cannot scan, so the scanner shows its fallback.
            // The host marks the save of a bag, which closes the flow on the real shelf (M2-T101).
            UITestAddFlowHost { onSaved in
                NavigationStack {
                    ScanFlowView(client: client, vocabulary: vocabulary, language: language, shelf: ShelfAddContext(store: seeded.store, onSaved: onSaved))
                }
            }
        case .lookupResult:
            if let lookup {
                UITestAddFlowHost { onSaved in
                    NavigationStack {
                        LookupScreen(model: lookup, vocabulary: vocabulary, language: language, onPickListEntry: {}, shelf: ShelfAddContext(store: seeded.store, onSaved: onSaved))
                    }
                }
            }
        case .beanEntry:
            if let beanEntry {
                NavigationStack {
                    BeanEntryScreen(model: beanEntry, vocabulary: vocabulary, language: language, shelf: shelf, camera: UITestLabelPhotoCameraEnvironment.forLaunch())
                }
            }
        case .beanDetail:
            NavigationStack {
                BeanDetailView(bean: UITestFixtures.beanDetailBean(), vocabulary: vocabulary, language: language, loadImage: { _ in nil })
            }
        case .brewForm:
            BrewSheet(store: seeded.store, route: BrewRoute(shelfEntryLocalID: seeded.shelfEntry), vocabulary: vocabulary, language: language)
        case .timer:
            BrewSheet(store: seeded.store, route: BrewRoute(shelfEntryLocalID: seeded.shelfEntry, start: .lastBrew), vocabulary: vocabulary, language: language)
        case .rating:
            NavigationStack {
                RatingScreen(store: seeded.store, brew: seeded.unratedBrew, mode: .afterBrew, vocabulary: vocabulary, language: language)
            }
        case .ratingLater:
            NavigationStack {
                RatingScreen(store: seeded.store, brew: seeded.unratedBrew, mode: .later, vocabulary: vocabulary, language: language)
            }
        case .ratingAtNote:
            NavigationStack {
                RatingScreen(store: seeded.store, brew: seeded.unratedBrew, mode: .afterBrew, vocabulary: vocabulary, language: language)
            }
            .environment(\.uiTestRatingStartsAtNote, true)
        case .noteRowLater, .noteRowAfterBrew:
            // The rating's note row on its own, with the paywall access the rating gives it in that mode (M4-T22).
            let mode: RatingScreen.Mode = launch.screen == .noteRowLater ? .later : .afterBrew
            NavigationStack {
                Form {
                    NoteRowSection(store: seeded.store, subject: .brew(seeded.unratedBrew), paywall: mode.paywallAccess)
                }
                .marbleScreen()
                .navigationTitle(Text(L10n.ratingTitle))
                .navigationBarTitleDisplayMode(.inline)
            }
        case .recipes:
            if let recipes {
                NavigationStack {
                    RecipeListScreen(model: recipes, vocabulary: vocabulary, language: language)
                }
            }
        case .statistics:
            NavigationStack {
                StatisticsScreen(
                    store: seeded.store,
                    vocabulary: vocabulary,
                    language: language,
                    setting: UITestFixtures.statisticsMethodSetting
                )
            }
        case .settings:
            UITestOpenedURL {
                NavigationStack {
                    // The photo backup setting is a throwaway suite, off at every launch, and the
                    // device's real photo folders are not touched.
                    SettingsScreen(
                        account: UITestFixtures.account,
                        store: seeded.store,
                        backup: UITestFixtures.photoBackupSetting,
                        folders: nil,
                        // Off unless the launch asks for it, so the photo backup switch stays where its UI test looks.
                        nearby: launch.nearby == nil ? nil : nearby.settings,
                        vocabulary: vocabulary,
                        language: language
                    )
                    // The Statistics row is a value link; the shelf registers this at its root.
                    .navigationDestination(for: StatisticsRoute.self) { _ in
                        StatisticsScreen(
                            store: seeded.store,
                            vocabulary: vocabulary,
                            language: language,
                            setting: UITestFixtures.statisticsMethodSetting
                        )
                    }
                }
            }
            .environment(\.appStoreReviewURL, UITestAppReview.url())
        case .explore:
            UITestExploreHost(opensBean: UITestLawyerPreview.opensExploreBean()) {
                exploreScreen(seeded: seeded, client: client, vocabulary: vocabulary, language: language)
            } bean: { route in
                ExploreBeanScreen(route: route, reader: client, names: self.exploreNames, vocabulary: vocabulary, language: language)
            } list: { route in
                EditorialListScreen(route: route, reader: client, beans: client, names: self.exploreNames, vocabulary: vocabulary, language: language)
            }
        case .beanRating:
            UITestBeanRatingScreen(vocabulary: vocabulary, language: language)
        case .signIn, .notConfigured, .onboarding, .shelf:
            EmptyView()
        }
    }

    private func exploreScreen(seeded: UITestFixtures.Seeded, client: APIClient, vocabulary: VocabularyStore, language: VocabularyLanguage) -> ExploreScreen {
        ExploreScreen(
            reader: client,
            names: exploreNames,
            lists: client,
            vocabulary: vocabulary,
            language: language
        )
    }
}

/// The Explore launch: its screen in a stack, and the bean page of the first fixture bean on top when the launch asks for
/// it (`UITestLawyerPreview.exploreBeanArgument`), so a test can look at the bean page without going through a ranking.
private struct UITestExploreHost<Root: View, Bean: View, Picks: View>: View {
    let opensBean: Bool
    @ViewBuilder let root: Root
    @ViewBuilder let bean: (ExploreBeanRoute) -> Bean
    @ViewBuilder let list: (EditorialListRoute) -> Picks
    @State private var path = NavigationPath()

    init(opensBean: Bool, @ViewBuilder root: () -> Root, @ViewBuilder bean: @escaping (ExploreBeanRoute) -> Bean, @ViewBuilder list: @escaping (EditorialListRoute) -> Picks) {
        self.opensBean = opensBean
        self.root = root()
        self.bean = bean
        self.list = list
        _path = State(initialValue: opensBean ? NavigationPath([ExploreBeanRoute(beanID: UITestFixtures.describedBeanID)]) : NavigationPath())
    }

    var body: some View {
        NavigationStack(path: $path) {
            root
                .navigationDestination(for: ExploreBeanRoute.self) { route in
                    bean(route)
                }
                .navigationDestination(for: EditorialListRoute.self) { route in
                    list(route)
                }
        }
    }
}
#endif
