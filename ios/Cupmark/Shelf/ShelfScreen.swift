import Combine
import SwiftUI

/// Pushes a stored shelf entry's screen.
struct ShelfEntryRoute: Hashable {
    let localID: UUID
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
    /// The title screen's carousel, Cup Shot and last photos (M2-T55).
    @State private var carousel = HomeCarouselModel()
    @State private var cupShot: CupShotModel
    @State private var recentPhotos: RecentPhotosModel
    /// The bag groups start collapsed at every launch of the title screen (M2-T82); not stored, not synced.
    @State private var bagsGroup = SectionCollapse()
    @State private var finishedGroup = SectionCollapse()
    /// The nearby roasters and coffee shops (M2-T73b): the strips above the bag sections.
    @State private var nearby: NearbyModel
    /// The trial banner's state (M4-T22, M4-T44); loaded here, on the list, because the banner itself is empty until it is.
    @State private var trialBanner = TrialBannerModel()
    /// The names Explore read in this session (M4-T25): kept for as long as the title screen (one per sign-in), never stored.
    @State private var exploreNames = ExploreNames()
    /// What of the roaster row shows (M7-T85, M7-T124): the globe follows the CoffeeDB lookup's answer.
    @State private var exploreSection = ExploreSectionModel()
    /// The day's three coffees of "New today" (M7-T102): held in memory for the life of the title screen, never stored.
    @State private var newToday = NewTodayModel()
    @State private var communityShelf = CommunityShelfModel()
    /// The welcome (M2-T124): made for the signed-in account when the screen first appears. It is offered once per
    /// account on this device (M14-T10); afterwards it is a row in Settings.
    @State private var welcome: WelcomeModel?
    @State private var isWelcoming = false
    @Environment(\.welcomeSetting) private var welcomeSetting
    @Environment(\.entitlementProvider) private var entitlementProvider
    @Environment(\.offerPreview) private var offerPreview
    /// The root stack's path, to push the gallery from the photo section's header (M2-T59).
    @Environment(\.rootNavigationPath) private var rootPath
    @Environment(\.apiClient) private var apiClient
    @Environment(SyncHost.self) private var sync: SyncHost?
    @Environment(AuthModel.self) private var auth: AuthModel?
    @Environment(\.scenePhase) private var scenePhase
    @Environment(\.dynamicTypeSize) private var dynamicTypeSize
    /// The logo beside the app's name in the top row (M2-T123).
    @ScaledMetric(relativeTo: .title3) private var scaledLogoSide: CGFloat = 24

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
        _recentPhotos = State(initialValue: RecentPhotosModel(store: store, vocabulary: vocabulary, language: language))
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
        try? await Task.sleep(for: .milliseconds(700))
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
        try? await Task.sleep(for: .seconds(BagBurst.duration + 0.5))
        if addedBag == added {
            addedBag = nil
        }
    }

    var body: some View {
        // The screen's size: the shelf scene is drawn at its row's width and never taller than a
        // fifth of the screen's height (`HomeSceneLayout`). The safe areas are added back, so it is
        // the whole screen's height.
        GeometryReader { proxy in
            list(
                screenWidth: proxy.size.width,
                screenHeight: proxy.size.height + proxy.safeAreaInsets.top + proxy.safeAreaInsets.bottom
            )
        }
    }

    /// The blocks the home screen shows now (M14-T13): with no bag and no brew, the invitation and "New today" only.
    /// A shelf that is not read yet, or could not be read, is never taken for an empty one.
    private var blocks: [HomeBlock] {
        guard model.hasLoaded, !model.loadFailed else {
            return HomeBlocks.all
        }
        return HomeBlocks.list(bagCount: model.rows.count, brewCount: model.brewCount)
    }

    private func list(screenWidth: CGFloat, screenHeight: CGFloat) -> some View {
        let blocks = blocks
        return List {
            if model.issueCount > 0 {
                Section {
                    NavigationLink {
                        SyncIssuesScreen(store: store, vocabulary: vocabulary, language: language)
                    } label: {
                        LabeledContent {
                            Text(model.issueCount, format: .number)
                        } label: {
                            Label {
                                Text(L10n.syncIssuesTitle)
                            } icon: {
                                ThemeGlyph(Theme.Art.iconCloudIssue)
                                    .accessibilityHidden(true)
                            }
                        }
                    }
                    .accessibilityIdentifier("shelf-sync-issues")
                }
                .surfaceRow()
            }
            if model.questionCount > 0 {
                Section {
                    Button {
                        isConfirmingBeans = true
                    } label: {
                        LabeledContent {
                            Text(model.questionCount, format: .number)
                        } label: {
                            Label {
                                Text(L10n.pendingBeansRow)
                            } icon: {
                                Image(systemName: "questionmark.circle")
                                    .accessibilityHidden(true)
                            }
                        }
                    }
                    .accessibilityIdentifier("shelf-pending-beans")
                }
                .surfaceRow()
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
                    rows: model.sceneRows,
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
                    looks: store.bagLookLibrary.looks,
                    // First run (M14-T13): the tile is the one large invitation, "Add your first bag".
                    isInvitation: blocks.contains(.firstBagInvitation)
                )
                .marbleRow(horizontal: 0, top: HomeSceneLayout.carouselTopInset)
            }
            if blocks.contains(.addBrew) {
                addBrewSection
            }
            // Nearby roasters and coffee shops (M2-T73b): two strips of tiles between the pills and the bag
            // section ("Your bags"), or one permission tile, or nothing when Settings hides it.
            if blocks.contains(.nearby) {
                NearbySection(model: nearby, lookup: exploreSection, vocabulary: vocabulary, language: language)
            }
            // "New today" (M7-T102, ADR 0073 point 5): up to three coffees of the day, under the nearby strips and above
            // the community; nothing at all while there are none.
            NewTodaySection(
                model: newToday,
                pictures: apiClient.map { client in store.catalogueSession.pictures(reading: client) },
                looks: store.catalogueSession.cardLooks(maker: .app(vision: store.packageVision))
            )
            // "Community" (M7-T124): under "New today", above "Your bags".
            if blocks.contains(.community) {
                CommunitySection(
                    shelf: communityShelf,
                    pictures: apiClient.map { client in store.catalogueSession.pictures(reading: client) },
                    looks: store.catalogueSession.cardLooks(maker: .app(vision: store.packageVision))
                )
            }
            // "Your bags" (M2-T82): a header button that shows or hides the current bags; collapsed by default.
            // The empty and error notes below are not part of the group: they are always shown.
            if blocks.contains(.yourBags) {
                yourBagsSections
            }
            if blocks.contains(.brewShots) {
                photoSection(screenWidth: screenWidth)
            }
        }
        // Explicit: the top margin below is a margin of the inset grouped style (it has no effect on a
        // plain list with headers on iOS 17/18), so the style must not depend on what `automatic` resolves to.
        .listStyle(.insetGrouped)
        .listSectionSpacing(.compact)
        // A bag that is marked finished or put back changes group at once, with no row animation (M2-T68); a bag that
        // is removed goes and the cards below move up (M2-T112).
        .animatesRemovals(whenRemoved: model.removals.removedLast, value: model.rows)
        // M2-T64: takes the list's own first-section gap away (the scene starts right under the gear's
        // row); the gear's 44 pt row is reserved by the inset below, so nothing is ever under the gear.
        .contentMargins(.top, 0, for: .scrollContent)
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
        .navigationDestination(for: ShelfEntryRoute.self) { route in
            // One screen for the bag, which a swipe on its title turns to the neighbouring one (M2-T144).
            BagScreen(store: store, bag: route.localID, vocabulary: vocabulary, language: language)
        }
        // The brew list of a shelf entry and the rating a brew opens (M2-T40), at the root too.
        .brewNavigationDestinations(store: store, vocabulary: vocabulary, language: language)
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
        }) {
            if let welcome {
                WelcomeScreen(model: welcome)
            }
        }
        .sheet(isPresented: $isConfirmingBeans, onDismiss: {
            model.reload()
        }) {
            NavigationStack {
                PendingBeansScreen(model: pendingBeans, vocabulary: vocabulary, language: language)
            }
        }
        .onAppear {
            isOnScreen = true
            reloadHome()
            offerWelcomeIfDue()
            askForConfirmationIfDue()
            startNearby()
            Task {
                await checkExploreSection(again: true)
            }
        }
        .onDisappear {
            isOnScreen = false
        }
        .onReceive(NotificationCenter.default.publisher(for: AccountStore.didSaveNotification, object: store)) { _ in
            reloadHome()
        }
        // A bag's own photo is written after the bag was saved (M2-T129): its look follows (M2-T156).
        .onReceive(NotificationCenter.default.publisher(for: AccountStore.bagLabelPhotoDidChangeNotification, object: store)) { _ in
            refreshLooks()
        }
        .task(id: addedBag) {
            await finishAddedBagEffect()
        }
        // The free Explore rows follow `GET /roaster_countries` (M7-T85); nothing on the screen waits for it.
        .task {
            await checkExploreSection()
        }
        // "New today" (M7-T102): one read per sign-in and day; the held answer is used when the screen is shown again.
        .task {
            await loadNewToday()
        }
        .task {
            await loadCommunityShelf()
        }
        // The trial banner reads the entitlement here (M4-T44), and again whenever the cached answer changes.
        .task {
            await trialBanner.reload(from: entitlementProvider)
        }
        .onReceive(NotificationCenter.default.publisher(for: ServerEntitlementProvider.didChangeNotification).receive(on: DispatchQueue.main)) { _ in
            Task {
                await trialBanner.reload(from: entitlementProvider)
                // A purchase shows the community shelf; an ended entitlement clears it (M7-T127).
                await loadCommunityShelf()
                // The welcome's first month follows the server's answer, also while it is open.
                await welcome?.reload(from: entitlementProvider)
            }
        }
        .onChange(of: cupShot.outcome) { _, outcome in
            if outcome == .saved {
                AccessibilityNotification.Announcement(L10n.homeCupShotSaved()).post()
            }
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
                    await loadNewToday()
                    await loadCommunityShelf()
                }
            } else if phase == .background {
                // The next opening asks again.
                askedForConfirmation = false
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
            .marbleRow(horizontal: 0)
        }
    }

    /// "Your bags": the header, then the note of a shelf that could not be read or is empty, or the bags' cards with
    /// the finished sub-group while the group is open.
    @ViewBuilder
    private var yourBagsSections: some View {
        Section {
            CollapsibleSectionHeader(
                title: L10n.shelfHeader,
                isExpanded: bagsGroup.isExpanded,
                icon: Theme.Art.iconBeanAmber,
                identifier: "shelf-bags-header"
            ) {
                bagsGroup.toggle()
            }
            .marbleRow(horizontal: 0)
        }
        if model.loadFailed {
            Section {
                Text(L10n.shelfStoreErrorTitle)
                    .secondaryText()
            }
            .cardRow()
        } else if model.rows.isEmpty {
            Section {
                Text(L10n.shelfEmpty)
                    .secondaryText()
            }
            .cardRow()
        } else {
            if bagsGroup.isExpanded {
                ForEach(model.currentRows) { row in
                    Section {
                        bagRow(row)
                    }
                    .cardRow()
                }
                finishedSubsection
            }
        }
    }

    /// The top row (M2-T60), a reserved row of at least 44 pt in the top safe-area inset (M2-T64: the list and
    /// the shelf start below it). Left (M2-T123): the logo and the word "Cupmark" on an espresso plate, one
    /// heading for VoiceOver, which finds the screen's title first; it takes no touches. Right: Settings, a
    /// gear (M2-T59): a value link, the screen is made when it opens. Statistics is a row in Settings. The
    /// picture takes no touches; the link has the label and the 44-point target. Both plates are the one of
    /// the headers (the marble's veins would make cream hard to see): opaque with Reduce Transparency.
    private var titleRow: some View {
        HStack(spacing: 8) {
            HStack(spacing: 6) {
                Image(decorative: Theme.Art.iconAppBean)
                    .resizable()
                    .scaledToFit()
                    .frame(width: min(scaledLogoSide, 40), height: min(scaledLogoSide, 40))
                    .clipShape(RoundedRectangle(cornerRadius: min(scaledLogoSide, 40) * 0.22, style: .continuous))
                    .allowsHitTesting(false)
                Text(L10n.appTitle)
                    .font(.title3.weight(.semibold))
                    .foregroundStyle(Theme.textPrimary)
                    .lineLimit(1)
                    .minimumScaleFactor(0.6)
            }
            .padding(.horizontal, 12)
            .frame(minHeight: 40)
            .marblePlate(cornerRadius: 20)
            // Takes no touches, except in a build that is not an App Store build, where a triple tap is the hidden
            // offer preview (M2-T175, removed by M2-T176).
            .allowsHitTesting(offerPreview?.isAvailable ?? false)
            .accessibilityElement(children: .ignore)
            .accessibilityLabel(Text(L10n.appTitle))
            .accessibilityAddTraits(.isHeader)
            .accessibilityIdentifier("shelf-title")
            .offerPreviewSwitch()
            Spacer(minLength: 0)
            NavigationLink(value: SettingsRoute()) {
                Image(decorative: Theme.Art.iconSettings)
                    .resizable()
                    .scaledToFit()
                    .frame(width: 26, height: 26)
                    .allowsHitTesting(false)
                    .frame(width: 40, height: 40)
                    .marblePlate(cornerRadius: 20)
                    .overlay {
                        Circle().strokeBorder(Theme.cream.opacity(0.35), lineWidth: 1)
                    }
                    .minimumTapTarget()
            }
            .buttonStyle(.plain)
            .accessibilityLabel(Text(L10n.settingsTitle))
            .accessibilityIdentifier("shelf-settings")
        }
        .frame(minHeight: HomeSceneLayout.gearRowHeight)
        .padding(.horizontal, 16)
        // VoiceOver finds this row first because it is the top inset; no sort priority is needed.
    }

    /// The finished (used up) bags (M2-T68), a subsection of "Your bags" (M2-T173; M2-T90 had them at the bottom of the
    /// list): after the last current bag a lighter sub-header with the count, collapsed by default, then the dimmed
    /// cards with the same score, chevron and navigation. Only while a bag is finished.
    @ViewBuilder
    private var finishedSubsection: some View {
        if !model.finishedRows.isEmpty {
            Section {
                FinishedSubheader(count: model.finishedRows.count, isExpanded: finishedGroup.isExpanded) {
                    finishedGroup.toggle()
                }
            }
            .cardRow()
            if finishedGroup.isExpanded {
                ForEach(model.finishedRows) { row in
                    Section {
                        bagRow(row)
                    }
                    .cardRow()
                }
            }
        }
    }

    /// One bag as a card: the link to its screen, the Repeat icon and the swipe actions. A current bag has "Add Brew"
    /// and "Repeat last brew" on the leading edge (M2-T19, M2-T27); every bag has "Mark as finished" or
    /// "Put back on the shelf" on the trailing edge (M2-T68): a plain tinted button, not destructive, so
    /// without a confirmation, and it needs no full swipe.
    ///
    /// The Repeat icon at the row's end (M14-T12, review N9) is the visible twin of the "Repeat last brew" swipe:
    /// the same route, shown under the same rule (`ShelfRowActions.offersRepeat`), so a repeat from the list needs
    /// no hidden gesture. It is a button of its own in the row (44 points), the link keeps the rest.
    private func bagRow(_ row: ShelfRow) -> some View {
        let offersRepeat = ShelfRowActions.offersRepeat(isFinished: row.isFinished, canRepeatLastBrew: model.canRepeatLastBrew)
        return HStack(spacing: 4) {
            NavigationLink(value: ShelfEntryRoute(localID: row.id)) {
                ShelfRowView(row: row, vocabulary: vocabulary, language: language)
            }
            .accessibilityIdentifier(row.isFinished ? "shelf-finished-row" : "shelf-entry-row")
            if offersRepeat {
                Button {
                    brewing = BrewRoute(shelfEntryLocalID: row.id, start: .lastBrew)
                } label: {
                    Image(systemName: "arrow.clockwise")
                        .font(.body.weight(.semibold))
                        .foregroundStyle(Theme.accent)
                        .frame(minWidth: 44, minHeight: 44)
                        .contentShape(Rectangle())
                }
                .ownTapInSharedRow()
                .accessibilityLabel(Text(verbatim: L10n.shelfEntryActionRepeat))
                .accessibilityHint(Text(L10n.brewRepeatHint))
                .accessibilityIdentifier("shelf-row-repeat")
            }
        }
        .swipeActions(edge: .leading, allowsFullSwipe: !row.isFinished) {
            if !row.isFinished {
                // Adds a brew of this bag (M2-T19); VoiceOver lists it as an action.
                Button {
                    brewing = BrewRoute(shelfEntryLocalID: row.id)
                } label: {
                    Label {
                        Text(L10n.brewStart)
                    } icon: {
                        Image(systemName: "cup.and.saucer")
                    }
                }
                .tint(Theme.swipeAction)
                .accessibilityIdentifier("shelf-entry-brew")
                // Repeats the last brew on this bag, prefilled (M2-T27).
                if offersRepeat {
                    Button {
                        brewing = BrewRoute(shelfEntryLocalID: row.id, start: .lastBrew)
                    } label: {
                        Label {
                            Text(L10n.brewRepeatLast)
                        } icon: {
                            Image(systemName: "arrow.clockwise")
                        }
                    }
                    .tint(Theme.swipeActionSecondary)
                    .accessibilityIdentifier("shelf-entry-repeat")
                }
            }
        }
        .swipeActions(edge: .trailing, allowsFullSwipe: false) {
            Button {
                model.setFinished(!row.isFinished, rowID: row.id)
            } label: {
                Label {
                    Text(row.isFinished ? L10n.shelfFinishedPutBack : L10n.shelfFinishedMark)
                } icon: {
                    Image(systemName: row.isFinished ? "arrow.uturn.backward" : "checkmark.circle")
                }
            }
            .tint(Theme.swipeActionSecondary)
            .accessibilityIdentifier(row.isFinished ? "shelf-entry-put-back" : "shelf-entry-finish")
        }
    }

    /// The last photos under the bags (M2-T59, M2-T90): the header with the gallery link, then a grid of at
    /// most two rows of tiles with captions, or at most two photo rows at accessibility text sizes, or a note
    /// while there is no photo. Rows of the list, so nothing floats over the cards.
    @ViewBuilder
    private func photoSection(screenWidth: CGFloat) -> some View {
        Section {
            HomePhotosHeader {
                // A button in a header row, not a link (a link there would make the row the link):
                // it pushes the gallery's value route onto the root path.
                rootPath?.wrappedValue.append(BrewPhotoGalleryRoute())
            }
                .marbleRow(horizontal: 0)
        }
        if recentPhotos.tiles.isEmpty {
            Section {
                Text(L10n.homePhotosEmpty)
                    .secondaryText()
            }
            .cardRow()
        } else if dynamicTypeSize.isAccessibilitySize {
            // At most two rows (M2-T90): two photos here, one row each; the gallery has the rest.
            ForEach(Array(recentPhotos.tiles.prefix(HomeRecentPhotosLayout.accessibilityCapacity()))) { tile in
                Section {
                    HomeRecentPhotoRow(tile: tile)
                }
                .cardRow()
            }
        } else {
            Section {
                HomeRecentPhotosView(tiles: recentPhotos.tiles, fallbackWidth: screenWidth) { tile in
                    // A button that pushes the viewer's value route onto the root path, like the header's gallery button.
                    rootPath?.wrappedValue.append(BrewPhotoRoute(photoLocalID: tile.id))
                }
                    .marbleRow(horizontal: 0)
            }
        }
    }

    /// Reads the store again for everything the title screen shows: the bags, the carousel's
    /// tiles, the brews and the camera for the Cup Shot, and the last photos.
    private func reloadHome() {
        model.reload()
        // The scene follows the user's order of the bags (M2-T78); its first bag is the default.
        carousel.update(bagIDs: model.sceneRows.map(\.id))
        cupShot.reload()
        recentPhotos.reload()
        refreshLooks()
    }

    /// Reads or makes the looks of the shelf's bags (M2-T156), off the main actor; nothing for a photo already done.
    private func refreshLooks() {
        store.bagLookLibrary.refresh(model.sceneRows.map(\.id), client: apiClient)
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
        isWelcoming = true
        Task {
            await model.reload(from: entitlementProvider)
        }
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
