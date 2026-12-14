import Combine
import SwiftUI

/// Pushes a stored shelf entry's screen.
struct ShelfEntryRoute: Hashable {
    let localID: UUID
}

/// A bag made primary on its own screen (M14-T74): the bag, and the title screen's shelf as it was shown before, so the
/// move is animated from that order when the screen is back.
struct PrimaryHold {
    let bagID: UUID
    let rows: [ShelfRow]
}

/// The signed-in root (M2-T18): the shelf of `account`'s local store, once `SyncHost` has
/// opened it. A store that cannot be opened shows an error instead of an empty shelf.
struct ShelfRoot: View {
    let account: AccountID
    let vocabulary: VocabularyStore
    let language: VocabularyLanguage
    @Environment(SyncHost.self) private var sync: SyncHost?
    /// The nearby section's settings, position and search; the real ones unless a UI-test launch set others (M2-T73b).
    @Environment(\.nearbyServices) private var nearbyServices
    /// The account's provider, which `RootView` sets above the navigation stack (M4-T22); the shelf feeds the
    /// server one from its pulls. A UI-test launch's fixed provider is not fed.
    @Environment(\.entitlementProvider) private var entitlementProvider
    /// The StoreKit purchase layer (M4-T21): bound to the account by `CupmarkApp`; the shelf only asks it to send
    /// again once onboarding saved the profile.
    @Environment(\.subscriptionStore) private var subscriptions

    /// The pull found no profile (a new user): once onboarding's profile is saved, the entitlement is read again.
    @State private var awaitingProfile = false

    var body: some View {
        content
            // The entitlement comes from the pull's `GET /profile` (no second request), so the private notes know
            // whether they may be added or edited (M4-T20). It follows every completed pull.
            .task(id: sync?.lastPull) {
                feed(from: sync?.lastPull)
            }
            // A new user: the pull found no profile, onboarding creates it, and its trial starts then. When the
            // profile is saved, the entitlement is read once with the existing `GET /profile`.
            .onReceive(NotificationCenter.default.publisher(for: AccountStore.didSaveNotification)) { _ in
                refreshAfterOnboarding()
            }
    }

    /// The server provider to feed; nil for a UI-test launch's fixed one and without an API client.
    private func serverProvider() -> ServerEntitlementProvider? {
        entitlementProvider.underlyingProvider as? ServerEntitlementProvider
    }

    private func feed(from report: PullReport?) {
        guard let report, let server = serverProvider() else {
            return
        }
        // With the start of the pull's `GET /profile`, so an answer older than a subscription post's is ignored (M4-T21).
        if let entitlement = report.entitlement {
            server.record(entitlement, requestedAt: report.profileRequestedAt)
            awaitingProfile = false
        } else if !report.profileFound {
            server.record(.free, requestedAt: report.profileRequestedAt)
            awaitingProfile = true
        }
    }

    private func refreshAfterOnboarding() {
        guard awaitingProfile, let server = serverProvider(), let store = sync?.store,
              let profile = try? store.profile(), profile.syncState == .synced else {
            return
        }
        awaitingProfile = false
        Task {
            _ = await server.refresh()
            // A purchase made before the profile existed was refused (no profile); send it again now (M4-T21).
            await subscriptions?.retry()
        }
    }

    @ViewBuilder
    private var content: some View {
        if let sync {
            // `account` is observed; the store is set in the same step as it (SyncHost.switchTo).
            if sync.account == account {
                if let store = sync.store {
                    // Onboarding first while the account has no profile (M2-T29).
                    OnboardingGate(store: store, sync: sync) {
                        ShelfScreen(store: store, vocabulary: vocabulary, language: language, nearby: nearbyServices)
                            .environment(\.noteStore, store)
                            // The freshness reminders follow the open bags (M12-T26); phone only.
                            .freshnessReminderUpkeep(store: store)
                    }
                    .id(ObjectIdentifier(store))
                } else {
                    // A card on the marble (M2-T79): `ThemeMessageCard` is on the marble itself.
                    ThemeMessageCard(systemImage: "externaldrive.badge.exclamationmark", title: L10n.shelfStoreErrorTitle) {
                        Text(L10n.shelfStoreErrorMessage)
                    }
                }
            } else {
                ProgressView()
                    .accessibilityLabel(Text(L10n.shelfLoading))
            }
        } else {
            NotConfiguredView()
        }
    }
}

/// The shelf list (docs/04 F1 step 5), read from the local store, so it works offline. Each
/// row shows the bean, the roast date, days since roast and the brew count, and opens the
/// entry. "Scan a bag" starts the scan flow, which ends here after a shelf entry is saved.
/// A row at the top leads to the sync issues while there are any.
struct ShelfScreen: View {
    let store: AccountStore
    let vocabulary: VocabularyStore
    let language: VocabularyLanguage
    @State private var model: ShelfModel
    @State private var isScanning = false
    /// The bag that was just added by the scan flow (M2-T101): the shelf scene shows the particle burst for it,
    /// the announcement says so, and it clears itself once the effect is over.
    @State private var addedBag: BagBurst?
    /// A bag was made primary on its own screen (M14-T74): the title screen keeps the order it showed, so the bag can
    /// move to the first place when the screen is back. Nil otherwise.
    @State private var primaryHold: PrimaryHold?
    /// The shelf entry whose brew form is open (M2-T19).
    @State private var brewing: BrewRoute?
    /// The Open Food Facts hits of pending beans waiting for the user (M2-T25).
    @State private var pendingBeans: PendingBeansModel
    @State private var isConfirmingBeans = false
    /// Whether the questions were offered since the app was last opened; they are asked once
    /// each time the app comes to the foreground, not on every return to the shelf.
    @State private var askedForConfirmation = false
    /// Whether the shelf itself is on screen: false while a screen is pushed over it (an entry,
    /// the scan flow, the sync issues), whatever that screen presents. With no sheet of its own
    /// up, this is the gate for the questions.
    @State private var isOnScreen = false
    /// Gathers the store's save notifications into few reloads of this screen (M19-T15).
    @State private var reloadCoalescer = HomeReloadCoalescer()
    /// The title screen's carousel, Cup Shot and last photos (M2-T55).
    @State private var carousel = HomeCarouselModel()
    @State private var cupShot: CupShotModel
    /// "Your week" (M14-T20, ADR 0089): the person's own brews of the last seven days, read from the store.
    @State private var yourWeek: YourWeekModel
    /// The nearby roasters and coffee shops (M2-T73b): the strips above the bag sections.
    @State private var nearby: NearbyModel
    /// The trial banner's state (M4-T22, M4-T44, M4-T57); loaded here, on the list, because the banner itself is empty until it is.
    @State private var trialBanner = TrialBannerModel()
    /// The names Explore read in this session (M4-T25): kept for as long as the title screen (one per sign-in), never stored.
    @State private var exploreNames = ExploreNames()
    /// The row of sync issues is open.
    @State private var isShowingSyncIssues = false
    /// What of the roaster row shows (M7-T85, M7-T124): the globe follows the CoffeeDB lookup's answer.
    @State private var exploreSection = ExploreSectionModel()
    /// The day's three coffees of "New today" (M7-T102): held in memory for the life of the title screen, never stored.
    @State private var newToday = NewTodayModel.forScreen()
    /// What the Highlight last reported (its state and cards), so a report is made once per change (M14-T78).
    @State private var highlightSignature = ""
    /// The Highlight's reports of looks and its idle tests (M7-T146); the day's counts live in `UserDefaults`.
    @State private var highlightReports: HighlightLookReporter?
    @State private var highlightTests: Task<Void, Never>?
    private let highlightLedger = HighlightDayLedger()
    @State private var communityShelf = CommunityShelfModel()
    /// The loading gate (M14-T48): what a read fills in after the first draw is held back and appears in one step.
    @State private var gate = HomeLoadGate()
    /// The held group below the top has faded in (one animation, after the gate opened).
    @State private var groupRevealed = false
    /// The sections that came after the time limit and have faded into their own placeholder since.
    @State private var lateRevealed: Set<HomeHeldSection> = []
    @Environment(\.accessibilityReduceMotion) private var systemReduceMotion
    /// The welcome (M2-T124): made for the signed-in account when the screen first appears. It is offered once per
    /// account on this device (M14-T10); afterwards it is a row in Settings.
    @State private var welcome: WelcomeModel?
    @State private var isWelcoming = false
    @Environment(\.welcomeSetting) private var welcomeSetting
    /// "What's new" after an update (M7-T136): once per version, never on a first install, kept on this device only.
    @State private var whatsNew: WhatsNewModel?
    @State private var isShowingWhatsNew = false
    @Environment(\.whatsNewSetting) private var whatsNewSetting
    @Environment(\.entitlementProvider) private var entitlementProvider
    @Environment(\.offerPreview) private var offerPreview
    /// The root stack's path, to push the gallery from the photo section's header (M2-T59).
    @Environment(\.rootNavigationPath) private var rootPath
    @Environment(\.apiClient) private var apiClient
    @Environment(SyncHost.self) private var sync: SyncHost?
    @Environment(AuthModel.self) private var auth: AuthModel?
    @Environment(\.scenePhase) private var scenePhase
    /// The logo beside the app's name in the top row (M2-T123).

    /// The position, the map search and the town cache, for the nearby section and "More Artisans" (M7-T88).
    private let nearbyServices: NearbyServices

    init(store: AccountStore, vocabulary: VocabularyStore, language: VocabularyLanguage, nearby services: NearbyServices? = nil) {
        let services = services ?? NearbyServices.live()
        self.nearbyServices = services
        _nearby = State(initialValue: NearbyModel(settings: services.settings, makeLocation: services.makeLocation, search: services.search))
        self.store = store
        self.vocabulary = vocabulary
        self.language = language
        _model = State(initialValue: ShelfModel(store: store))
        _pendingBeans = State(initialValue: PendingBeansModel(store: store))
        _cupShot = State(initialValue: CupShotModel(store: store, vocabulary: vocabulary, language: language, camera: ShelfScreen.brewShotCameraEnvironment()))
        _yourWeek = State(initialValue: YourWeekModel(store: store))
    }

    /// "Browse roasters" and "More Artisans": read-only lists whose coffees can be added to the shelf (M7-T95, ADR
    /// 0072 point 4). The add path is the pick flow's own; once the bag is saved the whole browse stack closes to this
    /// screen, where the new bag shows with the same effect as after a scan.
    private func browsingContext(client: APIClient) -> CatalogueListContext {
        let shelf = ShelfAddContext(store: store, onSaved: { localID in
            if var path = rootPath?.wrappedValue, !path.isEmpty {
                path.removeLast(path.count)
                rootPath?.wrappedValue = path
            }
            addedBag = BagBurst.starting(for: localID)
        })
        let store = self.store
        let flow = CataloguePickFlow(client: client, shelf: shelf, vocabulary: vocabulary, language: language) { picks in
            let labelPhotos = auth.flatMap { auth in
                auth.accountID.map { LabelPhotoAccount.live(account: $0, session: auth.session) }
            }
            return BeanEntryModel(barcode: nil, client: client, picks: picks, labelPhotos: labelPhotos, offlineStore: store)
        }
        return CatalogueListContext.browsing(client: client, store: store, vocabulary: vocabulary, language: language, addToShelf: flow)
    }

    /// The nearby section, with the CoffeeDB side of its roaster strip (M7-T122).
    private func startNearby() {
        nearby.catalogue = apiClient.map { client in
            NearbyRoasterDirectory.live(
                client: client,
                session: store.catalogueSession,
                locale: BeanEntryScreen.locale(for: language),
                townLocator: nearbyServices.townLocator
            )
        }
        nearby.screenAppeared()
    }

    /// Reads the day's coffees once per sign-in and day (M7-T102); a held answer makes no request.
    private func loadNewToday() async {
        guard let client = apiClient else {
            await newToday.load(read: nil)
            return
        }
        await newToday.load(read: { try await client.getCatalogueDaily() })
    }

    /// The best community coffees (M7-T127): asked only with paid access; nothing on the screen waits for it.
    private func loadCommunityShelf() async {
        await communityShelf.load(
            entitlement: await entitlementProvider?.current(),
            reader: apiClient,
            owned: ExploreCoffee.list(from: store, vocabulary: vocabulary, language: language),
            vocabulary: vocabulary,
            language: language
        )
    }

    /// The bag looks of the coffees of a held section (M7-T108), made before the section appears (M14-T48), so a bag
    /// does not change from the stock bag to its look once it is on screen. The same picture reads the bags make when
    /// they appear; the session holds them, so nothing is read twice. Bounded by the gate's time limit like the rest.
    private func preloadLooks(_ imageIDs: [String?]) async {
        guard let client = apiClient else {
            return
        }
        let pictures = store.catalogueSession.pictures(reading: client)
        let looks = store.catalogueSession.cardLooks(maker: .app(vision: store.packageVision))
        await withTaskGroup(of: Void.self) { group in
            for imageID in Set(imageIDs.compactMap { $0 }) {
                group.addTask { @MainActor in
                    await looks.load(imageID) { id in
                        await pictures.data(for: id)
                    }
                }
            }
        }
        looks.flushPending()
    }

    /// "Highlight of the day" is in (M14-T48, M7-T146): the day's cards are shown at once, like any bag, with their name
    /// line on the stock bag and the look when it arrives. A card the server marked `look_unchecked` is only a candidate:
    /// its look is tried in the background and the card drops out when the look settles as unusable. The section is
    /// observable, so it fills and empties as looks settle; nothing waits for them.
    private func loadHighlight() async {
        // The kept list is on the first frame; one shared load follows (also when the app comes back to the front: that
        // call waits for the load under way and makes no request of its own, M14-T78).
        if apiClient != nil {
            newToday.showKept()
            highlightChanged()
        }
        await loadNewToday()
        highlightChanged()
    }

    /// The Highlight's state or cards changed (the kept list, the answer, a failure): tell the gate and start the looks'
    /// tests. Once per change; the section is never reported as empty while a load runs or a calm line is shown.
    private func highlightChanged() {
        let state = newToday.state
        let cards = newToday.cards
        let signature = "\(state)|" + cards.map(\.id).joined(separator: ",") + "|\(newToday.lookCandidates.count)"
        guard signature != highlightSignature else {
            return
        }
        highlightSignature = signature
        let looks = store.catalogueSession.cardLooks(maker: .app(vision: store.packageVision))
        let reporter = highlightReporter
        for card in cards {
            if let imageID = card.imageID {
                reporter.know(imageID: imageID, coffeeID: card.id)
            }
        }
        looks.onSettled = { imageID, good in
            reporter.settled(imageID: imageID, good: good)
        }
        gate.report(.highlight, state == .unavailable ? .empty : .ready, value: signature.hashValue)
        if !cards.isEmpty {
            startHighlightTests(testingFirst: cards.filter(\.lookUnchecked).map(\.imageID))
        }
    }

    /// Tries the unchecked cards' looks, then, in idle time, the day's random candidates (M7-T146). Restarted when the Home
    /// comes back to the screen; the day's budget and the ids tried live in `HighlightDayLedger`.
    private func startHighlightTests(testingFirst unchecked: [String?] = []) {
        highlightTests?.cancel()
        let looks = store.catalogueSession.cardLooks(maker: .app(vision: store.packageVision))
        highlightTests = Task { @MainActor in
            await preloadLooks(unchecked)
            // After the shown cards: wait (at most 20 s) until their looks have settled.
            var waited = 0
            while waited < 20, !Task.isCancelled, !looks.visible(newToday.cards).allSatisfy({ looks.isSettled($0.imageID) }) {
                try? await Task.sleep(for: .seconds(1))
                waited += 1
            }
            guard !Task.isCancelled, let client = apiClient else {
                return
            }
            let pictures = store.catalogueSession.pictures(reading: client)
            let tester = HighlightIdleTester(
                ledger: highlightLedger,
                reporter: highlightReporter,
                looks: looks,
                read: { id in await pictures.data(for: id) },
                isIdle: { isOnScreen && scenePhase == .active }
            )
            await tester.run(newToday.lookCandidates)
        }
    }

    private var highlightReporter: HighlightLookReporter {
        if let highlightReports {
            return highlightReports
        }
        let reporter = HighlightLookReporter(ledger: highlightLedger, send: HighlightLookReporter.live(client: apiClient))
        highlightReports = reporter
        return reporter
    }

    /// The community bags are in (M14-T48): the bags and their looks.
    private func loadCommunity() async {
        await loadCommunityShelf()
        let bags = communityShelf.bags
        // The looks are made behind the bags, which show their pop-in as each one is ready (M14-T60); the section is
        // in with its bags and does not wait for the pictures (M14-T76).
        let imageIDs = bags.map(\.imageID)
        Task { @MainActor in
            await preloadLooks(imageIDs)
        }
        guard !Task.isCancelled else {
            return
        }
        gate.report(.community, bags.isEmpty ? .empty : .ready, value: bags.map(\.id).hashValue)
    }

    /// The nearby section is in once its searches have answered (M14-T48); without strips (switched off, no
    /// permission) at once.
    private func reportNearbyIfSettled() {
        if nearby.isSettled {
            gate.report(.nearby, .ready)
        }
    }

    /// Whether the rows of a held section are on screen (M14-T48): with the group, or, for a section that came after
    /// the time limit, once it has faded into its placeholder.
    private func isRevealed(_ section: HomeHeldSection) -> Bool {
        groupRevealed && (!gate.isLate(section) || lateRevealed.contains(section))
    }

    private var revealAnimation: Animation {
        HomeReveal.animation(reduceMotion: HomeReveal.reduceMotion(system: systemReduceMotion))
    }

    /// The group appears: its rows are built invisible in the gate's update and fade in one turn later, so the fade
    /// runs on views that are already there (a row that a list inserts does not take a transition of its own).
    private func revealGroup() {
        Task { @MainActor in
            try? await Task.sleep(for: .milliseconds(30))
            withAnimation(revealAnimation) {
                groupRevealed = true
            }
        }
    }

    /// Late sections that have their data now fade into their placeholders, without moving anything else.
    private func revealLate(_ shown: Set<HomeHeldSection>) {
        let due = shown.intersection(gate.lateSections).subtracting(lateRevealed)
        guard !due.isEmpty else {
            return
        }
        Task { @MainActor in
            try? await Task.sleep(for: .milliseconds(30))
            withAnimation(revealAnimation) {
                lateRevealed.formUnion(due)
            }
        }
    }

    private func checkExploreSection(again: Bool = false) async {
        guard let client = apiClient else {
            await exploreSection.check(read: nil, session: nil)
            return
        }
        let read: CataloguePickEntry.Read = {
            try await client.listRoasterCountries()
        }
        if again {
            // After a check that got no answer (M7-T85): once per return to the title screen or to the foreground.
            await exploreSection.checkAgainIfUnanswered(read: read, session: store.catalogueSession)
        } else {
            await exploreSection.check(read: read, session: store.catalogueSession)
        }
    }

    /// After a bag was added (M2-T101): once the flow has closed, VoiceOver is told "Bag added, <name>" (the focus
    /// moves to the tile in the carousel), then the effect's state is dropped when the particles are over.
    private func finishAddedBagEffect() async {
        guard let added = addedBag else {
            return
        }
        // The scan flow's close animation, and the store's save has reached the scene.
        try? await Task.sleep(for: .milliseconds(Int(BagBurst.scrollDelay * 1000)))
        guard !Task.isCancelled else {
            // Not announced twice when the task restarts (the shelf left and shown again).
            if addedBag == added {
                addedBag = nil
            }
            return
        }
        if let row = model.sceneRows.first(where: { $0.id == added.bagID }) {
            let name = row.bean.title(vocabulary: vocabulary, language: language)
            AccessibilityNotification.Announcement(L10n.homeBagAdded(name)).post()
        }
        // The first sleep was `scrollDelay`; the state goes at `endsAfterSave` counted from the save (M14-T64).
        try? await Task.sleep(for: .seconds(BagBurst.endsAfterSave - BagBurst.scrollDelay))
        if addedBag == added {
            addedBag = nil
        }
    }

    var body: some View {
        // The screen's size: the shelf scene is drawn at its row's width and never taller than a
        // fifth of the screen's height (`HomeSceneLayout`). The safe areas are added back, so it is
        // the whole screen's height.
        GeometryReader { proxy in
            ScrollViewReader { scroll in
                list(
                    screenWidth: proxy.size.width,
                    screenHeight: proxy.size.height + proxy.safeAreaInsets.top + proxy.safeAreaInsets.bottom
                )
                // A bag was added: the shelf is scrolled into view, then the burst starts (M14-T64).
                .onChange(of: addedBag) { _, added in
                    guard added != nil else {
                        return
                    }
                    Task {
                        await scrollToShelf(scroll)
                    }
                }
                // Back on the title screen after a bag was made primary (M14-T74).
                .onChange(of: isOnScreen) { _, onScreen in
                    guard onScreen, primaryHold != nil else {
                        return
                    }
                    Task {
                        await releasePrimaryHold(scroll)
                    }
                }
            }
        }
        // Off while a screen is pushed over the Home: its bags start no new looks (M14-T56).
        .environment(\.homeOnScreen, isOnScreen)
    }

    /// The blocks the home screen shows now (M14-T13): with no bag and no brew, the invitation and "New today" only.
    /// A shelf that is not read yet, or could not be read, is never taken for an empty one.
    private var blocks: [HomeBlock] {
        guard model.hasLoaded, !model.loadFailed else {
            return HomeBlocks.all
        }
        return HomeBlocks.list(bagCount: model.rows.count, brewCount: model.brewCount)
    }

    /// Whether a row stands above the scene: the sync issues, the pending beans or the trial banner.
    private var hasRowAboveScene: Bool {
        if model.issueCount > 0 || model.questionCount > 0 {
            return true
        }
        switch trialBanner.state(today: API.CalendarDate.utcDay(of: Date())) {
        case .trial, .trialEnding:
            return true
        case .hidden, .afterTrial:
            return false
        }
    }

    private func list(screenWidth: CGFloat, screenHeight: CGFloat) -> some View {
        let blocks = blocks
        return List {
            // The top (M14-T48): local values only, drawn once the store and the cached entitlement are in, so the
            // trial banner never pushes the scene down a moment later.
            if gate.isTopReady {
                topRows(blocks: blocks, screenWidth: screenWidth, screenHeight: screenHeight)
            }
            // Everything below is the held group (M14-T48): each section filled in by a read keeps a placeholder of
            // its final height until it is in, and the group appears at once.
            lowerRows(blocks: blocks, screenWidth: screenWidth, screenHeight: screenHeight)
        }
        // Explicit: the top margin below is a margin of the inset grouped style (it has no effect on a
        // plain list with headers on iOS 17/18), so the style must not depend on what `automatic` resolves to.
        .listStyle(.insetGrouped)
        .listSectionSpacing(.custom(0))
        // The title screen's one column (M14-T40): the list adds no side margin, every row places itself at
        // `HomeColumn.inset` (a tile strip at 0, with its own content margin).
        .contentMargins(.horizontal, 0, for: .scrollContent)
        // A bag that is marked finished or put back changes group at once, with no row animation (M2-T68); a bag that
        // is removed goes and the cards below move up (M2-T112).
        .animatesRemovals(whenRemoved: model.removals.removedLast, value: model.rows)
        // M2-T64: takes the list's own first-section gap away (the scene starts right under the gear's
        // row); the gear's 44 pt row is reserved by the inset below, so nothing is ever under the gear.
        .contentMargins(.top, 0, for: .scrollContent)
        // Rows carry their gap above only (M14-T45): the end of the list gets one block gap.
        .contentMargins(.bottom, HomeColumn.blockGap, for: .scrollContent)
        .safeAreaInset(edge: .top, spacing: 0) {
            titleRow
        }
        .marbleBackground()
        // No navigation bar on the title screen (M2-T60): a drawn title is impossible by construction.
        // The navigation title stays only as the back button label of the screens pushed from here.
        .navigationTitle(Text(L10n.appTitle))
        .toolbar(.hidden, for: .navigationBar)
        // The Brew Shot's checklist (M14-T34): with several brews in the last 20 minutes, which of them the photo
        // is for, before the camera. The camera opens once the sheet has gone.
        .sheet(isPresented: $cupShot.isSelecting, onDismiss: {
            cupShot.selectionClosed()
        }) {
            CupShotSelectionSheet(cupShot: cupShot)
        }
        // The Brew Shot's camera (M2-T42b's flow: the system camera, then the encoder and the store); the photo
        // goes to the brews the model holds.
        .fullScreenCover(isPresented: $cupShot.isCapturing) {
            brewShotCamera
                .ignoresSafeArea()
        }
        .sheet(item: $brewing) { route in
            // The brew form, then the rating of the new brew (M2-T20).
            BrewSheet(store: store, route: route, vocabulary: vocabulary, language: language)
        }
        .navigationDestination(isPresented: $isShowingSyncIssues) {
            SyncIssuesScreen(store: store, vocabulary: vocabulary, language: language)
        }
        .navigationDestination(for: ShelfEntryRoute.self) { route in
            // One screen for the bag, which a swipe on its title turns to the neighbouring one (M2-T144).
            BagScreen(store: store, bag: route.localID, vocabulary: vocabulary, language: language, onMakingPrimary: holdHomeOrder)
        }
        // The brew list of a shelf entry and the rating a brew opens (M2-T40), at the root too.
        .brewNavigationDestinations(store: store, vocabulary: vocabulary, language: language)
        .navigationDestination(for: AllBagsRoute.self) { _ in
            AllBagsScreen(store: store, vocabulary: vocabulary, language: language)
        }
        .navigationDestination(for: StatisticsRoute.self) { _ in
            StatisticsScreen(store: store, vocabulary: vocabulary, language: language)
        }
        // Explore and its bean page (M4-T25): read from the API only, nothing stored; the coffees come from the store.
        .navigationDestination(for: ExploreRoute.self) { _ in
            ExploreScreen(
                coffees: ExploreCoffee.list(from: store, vocabulary: vocabulary, language: language),
                reader: apiClient,
                names: exploreNames,
                vocabulary: vocabulary,
                language: language
            )
        }
        // "Browse roasters" (M7-T86): the pick flow's lists, read-only; nothing is picked, saved or queued.
        .navigationDestination(for: BrowseRoastersRoute.self) { _ in
            if let apiClient {
                RoasterCountryListScreen(context: browsingContext(client: apiClient))
            }
        }
        // The CoffeeDB page of a roaster tile of the home strip (M7-T122).
        .navigationDestination(for: NearbyRoasterRoute.self) { route in
            if let apiClient {
                CatalogueRoasterPageScreen(context: browsingContext(client: apiClient), country: route.row.country, roaster: route.row.roaster)
            }
        }
        // "More Artisans" (M7-T88): one position on the phone, the lists of the countries around it, nothing stored.
        .navigationDestination(for: NearMeRoute.self) { _ in
            if let apiClient {
                RoastersNearMeScreen(
                    context: browsingContext(client: apiClient),
                    services: nearbyServices
                )
                .environment(\.noteStore, store)
            }
        }
        // The coffee page of a "New today" card (M7-T102): the day's answer is its value, so it makes no request; its
        // "Add to shelf" is the pick flow's own and ends back here with the bag on the shelf.
        .navigationDestination(for: NewTodayRoute.self) { route in
            if let apiClient, let item = newToday.item(coffeeID: route.coffeeID) {
                let context = browsingContext(client: apiClient)
                CatalogueCoffeePageScreen(
                    coffee: item.coffee,
                    roaster: item.roaster,
                    context: CatalogueCoffeePageContext(
                        vocabulary: vocabulary,
                        language: language,
                        countryCode: NewTodayModel.countryCode,
                        addToShelf: context.addToShelf,
                        pictures: context.pictures,
                        looks: context.looks,
                        description: CatalogueDescriptionSource.live(client: apiClient, session: store.catalogueSession),
                        // The stock bag of the card that was tapped, so the page starts with the same bag.
                        bagArt: newToday.cards.first { card in card.id == route.coffeeID }?.artName
                    )
                )
            } else {
                // The day ended while the card was open, or the answer is gone: one line instead of an empty page.
                NewTodayGoneScreen()
            }
        }
        .navigationDestination(for: ExploreBeanRoute.self) { route in
            ExploreBeanScreen(route: route, reader: apiClient, names: exploreNames, vocabulary: vocabulary, language: language)
        }
        .navigationDestination(for: SettingsRoute.self) { _ in
            SettingsScreen(account: sync?.account, store: store, nearby: nearby.settings, vocabulary: vocabulary, language: language)
        }
        // The gallery and the viewer of a brew photo (M2-T43, M2-T43b), value routes registered here
        // at the stack root. The gallery must not be pushed with `isPresented`: a screen pushed that
        // way cannot push value links of its own (the gallery's cells would do nothing).
        .navigationDestination(for: BrewPhotoGalleryRoute.self) { _ in
            BrewPhotoGalleryScreen(store: store, vocabulary: vocabulary, language: language)
        }
        .navigationDestination(for: BrewPhotoRoute.self) { route in
            BrewPhotoViewerScreen(store: store, photo: route.photoLocalID, vocabulary: vocabulary, language: language)
        }
        .navigationDestination(isPresented: $isScanning) {
            if let apiClient {
                ScanFlowView(
                    client: apiClient,
                    vocabulary: vocabulary,
                    language: language,
                    shelf: ShelfAddContext(store: store, onSaved: { localID in
                        // Back to the shelf, where the new entry is listed, with the effect for it (M2-T101).
                        addedBag = BagBurst.starting(for: localID)
                        isScanning = false
                    })
                )
            } else {
                NotConfiguredView()
            }
        }
        // The welcome first; the confirmation of pending beans waits until it is closed.
        .sheet(isPresented: $isWelcoming, onDismiss: {
            askForConfirmationIfDue()
            offerWhatsNewIfDue()
        }) {
            if let welcome {
                WelcomeScreen(model: welcome)
            }
        }
        .sheet(isPresented: $isShowingWhatsNew) {
            WhatsNewSheet(lines: whatsNew?.lines ?? [], onHide: { whatsNewModel().hideForThisVersion() })
        }
        .sheet(isPresented: $isConfirmingBeans, onDismiss: {
            model.reload()
            offerWhatsNewIfDue()
        }) {
            NavigationStack {
                PendingBeansScreen(model: pendingBeans, vocabulary: vocabulary, language: language)
            }
        }
        .onAppear {
            isOnScreen = true
            reloadCoalescer.reload = { reloadHome() }
            reloadCoalescer.show(force: true)
            // The store is read: the top of the screen may be drawn (M14-T48).
            gate.report(.store, .ready)
            offerWelcomeIfDue()
            askForConfirmationIfDue()
            offerWhatsNewIfDue()
            startNearby()
            reportNearbyIfSettled()
        }
        // The free Explore rows are asked again each time the screen appears (M19-T14: a view modifier, not a loose `Task`).
        .task {
            await checkExploreSection(again: true)
        }
        .onDisappear {
            isOnScreen = false
            reloadCoalescer.hide()
        }
        // The idle tests run only while the Home is the visible screen; back on it they go on (M7-T146).
        .onChange(of: isOnScreen) { _, onScreen in
            if onScreen, !newToday.lookCandidates.isEmpty {
                startHighlightTests()
            }
        }
        // Saves are gathered (M19-T15): one reload per 300 ms burst, none while hidden, none for outbox-only saves.
        .onReceive(NotificationCenter.default.publisher(for: AccountStore.didSaveNotification, object: store)) { note in
            reloadCoalescer.reload = { reloadHome() }
            reloadCoalescer.saved(outboxOnly: note.userInfo?[AccountStore.outboxOnlyKey] as? Bool ?? false)
        }
        // A bag's own photo is written after the bag was saved (M2-T129): its look follows (M2-T156).
        .onReceive(NotificationCenter.default.publisher(for: AccountStore.bagLabelPhotoDidChangeNotification, object: store)) { _ in
            refreshLooks()
        }
        .task(id: addedBag) {
            await finishAddedBagEffect()
        }
        // The free Explore rows follow `GET /roaster_countries` (M7-T85); the held group waits for the answer at most
        // until the gate's time limit (M14-T48), then the globe fills in by itself.
        .task {
            await checkExploreSection()
            gate.report(.lookup, .ready)
        }
        // "New today" (M7-T102): one read per sign-in and day; the held answer is used when the screen is shown again.
        .task {
            await loadHighlight()
        }
        .task {
            await loadCommunity()
        }
        // The trial banner reads the entitlement here (M4-T44, M4-T57), and again whenever the cached answer changes.
        // It is the cached answer (no request), so the top of the screen waits for it (M14-T48).
        .task {
            await trialBanner.reload(from: entitlementProvider)
            gate.report(.entitlement, .ready)
        }
        // The loading gate's time limit (M14-T48): what is not in by then appears in its own placeholder later.
        .task {
            try? await Task.sleep(for: HomeLoadGate.timeLimit)
            guard !Task.isCancelled else {
                return
            }
            gate.timeOut()
        }
        .onChange(of: newToday.state) { _, _ in
            highlightChanged()
        }
        .onChange(of: newToday.cards) { _, _ in
            highlightChanged()
        }
        .onChange(of: gate.isOpen) { _, isOpen in
            if isOpen {
                revealGroup()
            }
        }
        .onChange(of: gate.shownSections) { _, shown in
            revealLate(shown)
        }
        .onChange(of: nearby.isSettled) { _, _ in
            reportNearbyIfSettled()
        }
        .onReceive(NotificationCenter.default.publisher(for: ServerEntitlementProvider.didChangeNotification).receive(on: DispatchQueue.main)) { _ in
            Task {
                await trialBanner.reload(from: entitlementProvider)
                // A purchase shows the community shelf; an ended entitlement clears it (M7-T127).
                await loadCommunity()
                // The welcome's first month follows the server's answer, also while it is open.
                await welcome?.reload(from: entitlementProvider)
            }
        }
        .onChange(of: cupShot.outcome) { _, outcome in
            if outcome == .saved {
                AccessibilityNotification.Announcement(L10n.homeCupShotSaved()).post()
            }
        }
        .onChange(of: carousel.selectedPage) { _, _ in
            // Paging to another page makes the looks of its bags next (M14-T59).
            store.bagLookLibrary.prioritize(carousel.selectedPageBagIDs)
        }
        .onChange(of: scenePhase) { _, phase in
            // Days since roast move on with the calendar day.
            if phase == .active {
                // A bag's look that could not be made or loaded gets another try (M2-T156).
                store.bagLookLibrary.retryFailed()
                reloadHome()
                askForConfirmationIfDue()
                startNearby()
                Task {
                    await checkExploreSection(again: true)
                    // Only a day that has passed asks again (the held answer is current until `next_change_at`).
                    await loadHighlight()
                    await loadCommunity()
                }
            } else if phase == .background {
                // The next opening asks again.
                askedForConfirmation = false
                // The looks being made stop with the app; the next refresh (the return) carries them on (M14-T59).
                store.bagLookLibrary.pauseWork()
            }
        }
    }

    /// The rows above the held group: the notes and the trial banner, the shelf scene, Add Brew and "Your week".
    @ViewBuilder
    private func topRows(blocks: [HomeBlock], screenWidth: CGFloat, screenHeight: CGFloat) -> some View {
        if model.issueCount > 0 {
            Section {
                HomeNavigationRow(
                    title: L10n.syncIssuesTitle,
                    icon: .art(.cloudIssue),
                    value: model.issueCount.formatted(.number),
                    identifier: "shelf-sync-issues"
                ) {
                    isShowingSyncIssues = true
                }
                .homeRow(above: .block)
            }
        }
        if model.questionCount > 0 {
            Section {
                HomeNavigationRow(
                    title: L10n.pendingBeansRow,
                    icon: .symbol("questionmark.circle"),
                    value: model.questionCount.formatted(.number),
                    identifier: "shelf-pending-beans"
                ) {
                    isConfirmingBeans = true
                }
                .homeRow(above: .block)
            }
        }
        // The days left of the free month, and near its end the choice (M4-T22); nothing for most users.
        TrialBannerSection(model: trialBanner)
        // The title screen (M2-T55, M2-T59): the shelf carousel with the scan tile first, the two
        // pill buttons, the bags as cards, the last photos, and the cup shots; the finished bags are a subsection of "Your bags" (M2-T173).
        // The logo with the app's name and the gear for Settings are the row in the top safe-area
        // inset (there is no navigation bar on this screen); Statistics is a row in Settings; the
        // inset is reserved, so the shelf starts below it.
        Section {
            HomeCarouselView(
                model: carousel,
                // While a bag is made primary on its screen, the order it showed (M14-T74).
                rows: primaryHold?.rows ?? model.sceneRows,
                vocabulary: vocabulary,
                language: language,
                screenHeight: screenHeight,
                fallbackWidth: screenWidth,
                onScan: { isScanning = true },
                // The order of the bags (M2-T78): written at once; the store's save reloads the scene.
                onMove: { id, offset in _ = model.moveBag(id, by: offset) },
                // "Set as primary" in a tile's menu (M2-T123): first in the order, used by Add Brew; the
                // carousel then goes to the first page (M2-T153).
                onMakeDefault: { id in model.makeDefault(id) == .moved },
                // The tile is a button; the entry route is registered at the stack root.
                onOpen: { id in rootPath?.wrappedValue.append(ShelfEntryRoute(localID: id)) },
                burst: addedBag,
                // The bags that look like their package (M2-T156), made once per photo and only drawn here.
                lookOf: { [library = store.bagLookLibrary] id in library.look(of: id) },
                // The whole picture of a catalogue bag whose look has no front (M7-T161).
                photoOf: { [library = store.bagLookLibrary] id in library.photo(of: id) },
                // The ghost while a look is made, then the label pops in (M14-T60).
                popInOf: { [library = store.bagLookLibrary] id in library.popIn(of: id, marker: "home-bag") },
                // First run (M14-T13): the tile is the one large invitation, "Add your first bag".
                isInvitation: blocks.contains(.firstBagInvitation)
            )
            .homeColumnMarker("home-scene")
            .marbleRow(horizontal: HomeColumn.inset, top: HomeSceneLayout.carouselTop(rowAbove: hasRowAboveScene), bottom: 0)
            .id(Self.shelfScrollID)
        }
        if blocks.contains(.addBrew) {
            addBrewSection
        }
        // "Your week" (M14-T20, ADR 0089): the person's own numbers, one tap to Statistics.
        if blocks.contains(.yourWeek) {
            YourWeekSection(model: yourWeek, vocabulary: vocabulary, language: language)
        }
    }

    /// The held group (M14-T48): the nearby strips with the roaster row, "Highlight of the day", "Community" and the
    /// collection rows.
    @ViewBuilder
    private func lowerRows(blocks: [HomeBlock], screenWidth: CGFloat, screenHeight: CGFloat) -> some View {
        // Nearby roasters and coffee shops (M2-T73b): two strips of tiles between "Your week" and
        // "Highlight of the day", or one permission tile, or nothing when Settings hides it.
        if blocks.contains(.nearby) {
            NearbySection(
                model: nearby,
                lookup: exploreSection,
                vocabulary: vocabulary,
                language: language,
                isHeld: gate.phase(of: .nearby) == .placeholder,
                lookupRevealed: groupRevealed
            )
            .environment(\.homeRevealed, isRevealed(.nearby))
        }
        // "New today" (M7-T102, ADR 0073 point 5): up to three coffees of the day, under the nearby strips and above
        // the community; nothing at all while there are none.
        NewTodaySection(
            model: newToday,
            pictures: apiClient.map { client in store.catalogueSession.pictures(reading: client) },
            looks: store.catalogueSession.cardLooks(maker: .app(vision: store.packageVision)),
            phase: gate.phase(of: .highlight),
            screenWidth: screenWidth,
            screenHeight: screenHeight
        )
        .environment(\.homeRevealed, isRevealed(.highlight))
        // "Community" (M7-T124): under "New today", above the rows to the Brew Shots and all bags.
        if blocks.contains(.community) {
            CommunitySection(
                shelf: communityShelf,
                pictures: apiClient.map { client in store.catalogueSession.pictures(reading: client) },
                looks: store.catalogueSession.cardLooks(maker: .app(vision: store.packageVision)),
                shelfPhase: gate.phase(of: .community),
                shelfRevealed: isRevealed(.community),
                screenWidth: screenWidth,
                screenHeight: screenHeight
            )
            .environment(\.homeRevealed, groupRevealed)
        }
        // The Brew Shots and the full list of bags are one tap behind a row each (M14-T20, ADR 0089); a shelf that
        // could not be read says so here, since the list of bags is no longer on this screen.
        if model.loadFailed {
            Section {
                Text(L10n.shelfStoreErrorTitle)
                    .secondaryText()
                    .padding(HomeColumn.contentPadding)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .homeRowPlate()
                    .homeRow(above: .block)
            }
            .environment(\.homeRevealed, groupRevealed)
        }
        // "Your collection" (M14-T40): one head over the two rows below, in one section so the head stands at the
        // same distance as the others and every row stands under a head.
        if blocks.contains(.brewShots) || blocks.contains(.allBags) {
            collectionRows(blocks: blocks)
                .environment(\.homeRevealed, groupRevealed)
        }
    }

    /// "Your collection": the head, "Your Brew Shots" and "All bags".
    @ViewBuilder
    private func collectionRows(blocks: [HomeBlock]) -> some View {
        Section {
            HomeSectionHead(title: L10n.homeCollectionHeader, identifier: "home-collection-header")
                .homeRow(above: .block)
            if blocks.contains(.brewShots) {
                HomeLinkRow(
                    title: L10n.homePhotosHeader,
                    icon: .cupShot,
                    identifier: "shelf-photo-gallery"
                ) {
                    rootPath?.wrappedValue.append(BrewPhotoGalleryRoute())
                }
            }
            if blocks.contains(.allBags) {
                HomeLinkRow(
                    title: L10n.homeAllBags,
                    icon: .bean,
                    identifier: "shelf-all-bags"
                ) {
                    rootPath?.wrappedValue.append(AllBagsRoute())
                }
            }
        }
    }

    /// The Add Brew pill, with the Brew Shot pill while a brew is recent.
    private var addBrewSection: some View {
        Section {
            HomeActionsView(cupShot: cupShot, brewBag: brewBag, allBagsFinished: model.currentRows.isEmpty && !model.finishedRows.isEmpty) { id in
                // The existing brew sheet of a shelf entry (M2-T19), prefilled from the bag's last brew when it has
                // one (M14-T2, ADR 0074 a): Add Brew, Save, last rating, Save is the repeat in 4 taps.
                brewing = BrewRoute(shelfEntryLocalID: id, start: store.addBrewStart(forBag: id))
            }
            // The scene and the pills are one block: the pills stand one item gap under the scene's controls.
            .homeRow(above: .item)
        }
    }

    /// The word after the name (M7-T129): Trial or Premium, from the entitlement the trial banner holds; nil on the
    /// free tier and when the day is unknown. Read in the body, so it follows `ServerEntitlementProvider.didChangeNotification`.
    private var titleStatus: AppTitleStatus? {
        guard let today = API.CalendarDate.utcDay(of: Date()) else {
            return nil
        }
        return AppTitleStatus(entitlement: trialBanner.entitlement.asOf(today))
    }

    /// The top row (M2-T60), a reserved row of at least 44 pt in the top safe-area inset (M2-T64: the list and
    /// the shelf start below it). Left (M2-T123, M14-T51, M7-T129): the bean, the handwritten signature for the
    /// app's name and, after it, the status word (Trial or Premium; nothing on the free tier), on an espresso plate;
    /// one heading for VoiceOver, which finds the screen's title first, labelled with the name and valued with the
    /// word; it takes no touches. Right: Settings, a
    /// gear (M2-T59): a value link, the screen is made when it opens. Statistics is a row in Settings. The
    /// picture takes no touches; the link has the label and the 44-point target. Both plates are the one of
    /// the headers (the marble's veins would make cream hard to see): opaque with Reduce Transparency.
    private var titleRow: some View {
        HStack(spacing: 8) {
            HStack(spacing: 6) {
                ThemeIcon(.brand(.appBean), family: .brand)
                BrandSignatureView(height: 30, maximum: 40, relativeTo: .title3)
                if let status = titleStatus {
                    Text(status.label)
                        .font(.caption.weight(.semibold))
                        .foregroundStyle(Theme.cream)
                        .lineLimit(1)
                        .minimumScaleFactor(0.8)
                        .dynamicTypeSize(...DynamicTypeSize.accessibility1)
                        .transition(.opacity)
                }
            }
            .padding(.horizontal, 12)
            .padding(.vertical, 5)
            .frame(minHeight: 40)
            .animation(systemReduceMotion ? nil : .easeInOut(duration: 0.2), value: titleStatus)
            .marblePlate(cornerRadius: HomeColumn.cornerRadius)
            // Takes no touches, except in a build that is not an App Store build, where a triple tap is the hidden
            // offer preview (M2-T175, removed by M2-T176).
            .allowsHitTesting(offerPreview?.isAvailable ?? false)
            .accessibilityElement(children: .ignore)
            .accessibilityLabel(Text(L10n.appTitle))
            .accessibilityValue(titleStatus?.label ?? "")
            .accessibilityAddTraits(.isHeader)
            .accessibilityIdentifier("shelf-title")
            .offerPreviewSwitch()
            Spacer(minLength: 0)
            NavigationLink(value: SettingsRoute()) {
                ThemeIcon(.art(.settings), family: .plate(.gear))
                    .marblePlate(cornerRadius: 20) // home-column-exception: the gear is a circle
                    .overlay {
                        Circle().strokeBorder(Theme.cream.opacity(0.35), lineWidth: 1)
                    }
                    .minimumTapTarget()
            }
            .buttonStyle(.plain)
            .accessibilityLabel(Text(L10n.settingsTitle))
            .accessibilityShowsLargeContentViewer {
                Text(L10n.settingsTitle)
            }
            .accessibilityIdentifier("shelf-settings")
        }
        .frame(minHeight: HomeSceneLayout.gearRowHeight)
        .padding(.horizontal, HomeColumn.inset)
        // VoiceOver finds this row first because it is the top inset; no sort priority is needed.
    }

    /// Reads the store again for everything the title screen shows: the bags, the carousel's
    /// tiles, the brews and the camera for the Cup Shot, and the last photos.
    private func reloadHome() {
        model.reload()
        // The scene follows the user's order of the bags (M2-T78); its first bag is the default. While a bag is made
        // primary on its screen the order is held (M14-T74): it moves when the Home screen is back.
        if primaryHold == nil {
            carousel.update(bagIDs: model.sceneRows.map(\.id))
        }
        cupShot.reload()
        yourWeek.reload()
        refreshLooks()
    }

    /// The id of the title screen's carousel row, the place the Home screen scrolls back to after a bag was added (M14-T64).
    static let shelfScrollID = "home-shelf-scene"

    /// After a bag was added (M14-T64): once the add flow has closed, the Home screen scrolls back to the shelf so the new
    /// bag is on screen. The burst starts after this (`BagBurst.afterScroll`). Under Reduce Motion the scroll is not
    /// animated. The carousel itself already shows the bag's page (`HomeCarouselView`).
    private func scrollToShelf(_ scroll: ScrollViewProxy) async {
        try? await Task.sleep(for: .milliseconds(Int(BagBurst.scrollDelay * 1000)))
        guard !Task.isCancelled else {
            return
        }
        if systemReduceMotion {
            scroll.scrollTo(Self.shelfScrollID, anchor: .top)
        } else {
            withAnimation(.easeInOut(duration: BagBurst.scrollDuration)) {
                scroll.scrollTo(Self.shelfScrollID, anchor: .top)
            }
        }
    }

    /// A bag's screen is about to make it primary (M14-T74): the title screen's order is kept from now until it is shown
    /// again. The order it showed is the one the carousel animates from.
    private func holdHomeOrder(_ bagID: UUID) {
        guard primaryHold == nil else {
            return
        }
        primaryHold = PrimaryHold(bagID: bagID, rows: model.sceneRows)
    }

    /// The title screen is shown again after a bag was made primary (M14-T74): the shelf is scrolled into view, then the
    /// carousel goes to the bag and its tile moves into the first place. Under Reduce Motion nothing is animated and the
    /// move is at once. Without a move (the write failed, or the bag was first already) only the held order is released.
    private func releasePrimaryHold(_ scroll: ScrollViewProxy) async {
        guard let hold = primaryHold else {
            return
        }
        let moved = HomeCarouselModel.isMoved(bagID: hold.bagID, before: hold.rows.map(\.id), after: model.sceneRows.map(\.id))
        if moved {
            if systemReduceMotion {
                scroll.scrollTo(Self.shelfScrollID, anchor: .top)
            } else {
                withAnimation(.easeInOut(duration: BagBurst.scrollDuration)) {
                    scroll.scrollTo(Self.shelfScrollID, anchor: .top)
                }
                try? await Task.sleep(for: .seconds(BagBurst.scrollDuration))
            }
        }
        // Never cancelled: the hold must always be released, or the carousel would keep its old order.
        primaryHold = nil
        if moved {
            carousel.showPrimary(hold.bagID)
        }
        carousel.update(bagIDs: model.sceneRows.map(\.id))
    }

    /// Reads or makes the looks of the shelf's bags (M2-T156), off the main actor; nothing for a photo already done.
    private func refreshLooks() {
        // The bags on the visible page first (M14-T59).
        store.bagLookLibrary.refresh(model.sceneRows.map(\.id), client: apiClient, first: carousel.selectedPageBagIDs)
    }

    /// The bag "Add Brew" is for: the one the carousel is on, or the default bag, the first of the
    /// user's order, while the scan tile is (M2-T78), with its name for the button's hint.
    private var brewBag: (id: UUID, title: String)? {
        guard let id = carousel.brewTargetBagID, let row = model.sceneRows.first(where: { $0.id == id }) else {
            return nil
        }
        return (id, row.bean.title(vocabulary: vocabulary, language: language))
    }

    /// Opens the welcome (M2-T124) once for the account on this device (M14-T10, ADR 0074 d); later starts do not, and
    /// Settings has a row for it. Only on the bare title screen, as the confirmation below: never over a brew, the
    /// scanner, a pushed screen or another sheet (it is not counted as seen while one of them is in front). The title
    /// screen exists only after onboarding (`OnboardingGate`). The app has no deep links.
    private func offerWelcomeIfDue() {
        guard isOnScreen, !isWelcoming, !isConfirmingBeans, brewing == nil, !isScanning, !cupShot.isCapturing, !cupShot.isSelecting,
              let account = sync?.account else {
            return
        }
        let model = welcome ?? WelcomeModel(account: account, setting: welcomeSetting)
        welcome = model
        guard model.offerIfDue() else {
            return
        }
        // A person who sees the welcome is new on this device: a first install has nothing "new" to read (M7-T136).
        _ = whatsNewModel().offerIfDue(isFirstInstall: true)
        isWelcoming = true
        Task {
            await model.reload(from: entitlementProvider)
        }
    }

    private func whatsNewModel() -> WhatsNewModel {
        let model = whatsNew ?? WhatsNewModel(setting: whatsNewSetting)
        whatsNew = model
        return model
    }

    /// Opens "What's new" (M7-T136, M7-T143) once per start of a new build until it is hidden for the version; on the bare title screen only, like the welcome
    /// and the confirmation of pending beans: never over a brew, the scanner, a pushed screen or another sheet (it is not
    /// counted as shown while one of them is in front).
    ///
    /// Ordering on a first install (M7-T136): the welcome decides first. `onAppear` calls `offerWelcomeIfDue()` before this
    /// function, and a person who sees the welcome is recorded as "first install" there (`offerIfDue(isFirstInstall: true)`),
    /// so nothing "new" follows. This function never records a first install itself, so it must not run before the account
    /// is known (the welcome needs it): without an account the welcome cannot have decided, and a first install would be
    /// taken for an update. Hence the account guard.
    private func offerWhatsNewIfDue() {
        guard isOnScreen, sync?.account != nil, !isShowingWhatsNew, !isWelcoming, !isConfirmingBeans, brewing == nil, !isScanning, !cupShot.isCapturing, !cupShot.isSelecting,
              whatsNewModel().offerIfDue(isFirstInstall: false) else {
            return
        }
        isShowingWhatsNew = true
    }

    /// Opens the confirmation of pending beans' Open Food Facts hits once per opening of the
    /// app, if there are any (M2-T25).
    private func askForConfirmationIfDue() {
        // Only on the bare shelf: not over its own brew sheet, and not while any pushed screen
        // (and whatever sheet that screen shows) covers it.
        guard isOnScreen, !askedForConfirmation, !isConfirmingBeans, !isWelcoming, brewing == nil, !isScanning, !cupShot.isCapturing, !cupShot.isSelecting else {
            return
        }
        pendingBeans.reload()
        if pendingBeans.current != nil {
            askedForConfirmation = true
            isConfirmingBeans = true
        }
    }
}

/// Keeps one `ServerEntitlementProvider` for the signed-in account (M4-T20); `RootView` holds it (M4-T22).
@MainActor
final class EntitlementProviderCache {
    private var account: AccountID?
    private var provider: ServerEntitlementProvider?

    func provider(for account: AccountID, client: APIClient) -> ServerEntitlementProvider {
        if let provider, self.account == account {
            return provider
        }
        let made = ServerEntitlementProvider(account: account, client: client)
        self.account = account
        provider = made
        return made
    }
}

// MARK: - The Brew Shot's camera

extension ShelfScreen {
    /// The device's camera; a UI test can put a stand-in in its place (the simulator has no camera).
    @MainActor
    static func brewShotCameraEnvironment() -> any LabelPhotoCameraEnvironment {
        #if DEBUG
        if UITestBrewShotCamera.isOn {
            return UITestBrewShotCamera()
        }
        #endif
        return LiveLabelPhotoCameraEnvironment()
    }

    /// The camera of the Brew Shot; in a UI test with the stand-in, a plain screen with "Use Photo" that delivers
    /// the fixture's picture.
    @ViewBuilder
    var brewShotCamera: some View {
        #if DEBUG
        if UITestBrewShotCamera.isOn {
            UITestBrewShotCameraView(
                onCapture: { capture in
                    Task {
                        await cupShot.add(capture)
                    }
                },
                onCancel: {
                    cupShot.cancel()
                }
            )
        } else {
            liveBrewShotCamera
        }
        #else
        liveBrewShotCamera
        #endif
    }

    private var liveBrewShotCamera: some View {
        LabelPhotoCamera(
            onCapture: { capture in
                Task {
                    await cupShot.add(capture)
                }
            },
            onCancel: {
                cupShot.cancel()
            }
        )
    }
}
