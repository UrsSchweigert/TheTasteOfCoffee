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
/// The shelf list (docs/04 F1 step 5), read from the local store, so it works offline. Each
/// row shows the bean, the roast date, days since roast and the brew count, and opens the
/// entry. "Scan a bag" starts the scan flow, which ends here after a shelf entry is saved.
/// A row at the top leads to the sync issues while there are any.
struct ShelfScreen: View {
    let store: AccountStore
    let vocabulary: VocabularyStore
    let language: VocabularyLanguage
    @State var model: ShelfModel
    @State var isScanning = false
    /// The bag that was just added by the scan flow (M2-T101): the shelf scene shows the particle burst for it,
    /// the announcement says so, and it clears itself once the effect is over.
    @State var addedBag: BagBurst?
    /// The shelf entry whose brew form is open (M2-T19).
    @State var brewing: BrewRoute?
    /// Names this screen as the owner of the shortcut handler (`UsualBrewCoordinator`).
    @State var usualBrewOwner = UUID()
    /// The Open Food Facts hits of pending beans waiting for the user (M2-T25).
    @State var pendingBeans: PendingBeansModel
    @State var isConfirmingBeans = false
    /// What the screen keeps between updates: the loading gate, the reload coalescer, whether the shelf is on screen
    /// (false while a screen is pushed over it, whatever that screen presents), whether the questions were offered since
    /// the app was last opened, the primary hold, the reveal of the held group and the Highlight's last report.
    @State var screen = ShelfScreenModel()
    /// The title screen's carousel, Cup Shot and last photos (M2-T55).
    @State var carousel = HomeCarouselModel()
    @State var cupShot: CupShotModel
    /// "Your week" (M14-T20, ADR 0089): the person's own brews of the last seven days, read from the store.
    @State var yourWeek: YourWeekModel
    /// The nearby roasters and coffee shops (M2-T73b): the strips above the bag sections.
    @State var nearby: NearbyModel
    /// The trial banner's state (M4-T22, M4-T44, M4-T57); loaded here, on the list, because the banner itself is empty until it is.
    @State var trialBanner = TrialBannerModel()
    /// The names Explore read in this session (M4-T25): kept for as long as the title screen (one per sign-in), never stored.
    @State var exploreNames = ExploreNames()
    /// The row of sync issues is open.
    @State var isShowingSyncIssues = false
    /// What of the roaster row shows (M7-T85, M7-T124): the globe follows the CoffeeDB lookup's answer.
    @State var exploreSection = ExploreSectionModel()
    /// The day's three coffees of "New today" (M7-T102): held in memory for the life of the title screen, never stored.
    @State var newToday = NewTodayModel.forScreen()
    /// Whether CoffeeDB may be asked for this person, and whether a locked teaser shows (ADR 0093 points 4 to 6).
    @State var coffeeDB = CoffeeDBAccess()
    /// The day's counts of the Highlight's looks live in `UserDefaults`.
    let highlightLedger = HighlightDayLedger()
    @State var communityShelf = CommunityShelfModel()
    /// Whether the "Deals" row shows, and the counter of shown and tapped deals (ADR 0121).
    @State var deals = DealsHomeModel()
    /// The bag whose detail the title screen shows, and whether "More deals" closed it.
    @State var openDealBag: DealShelfItem?
    @State var isOpeningDeals = false
    /// What "Add to Shelf" of the open bag ended with (ADR 0124): shown once its sheet has closed.
    @State var dealBagResult: DealBagAddResult?
    @Environment(\.openURL) var openURL
    @Environment(\.locale) var locale
    /// The row that opens "Help me choose": shown for paid or trial access while the coach is available.
    @State var shopEntry = ShopEntryModel()
    /// The community numbers under the shelf's bags and the open panel: in memory for the life of the title screen.
    @State var shelfCommunity = ShelfCommunityModel()
    @Environment(\.accessibilityReduceMotion) var systemReduceMotion
    /// Whether the app works with the community or on the phone only (ADR 0112 point 3).
    @Environment(\.sharingMode) var sharingMode
    /// The welcome (M2-T124): made for the signed-in account when the screen first appears. It is offered once per
    /// account on this device (M14-T10); afterwards it is a row in Settings.
    @State var welcome: WelcomeModel?
    @State var isWelcoming = false
    @Environment(\.welcomeSetting) var welcomeSetting
    /// "What's new" after an update (M7-T136): once per version, never on a first install, kept on this device only.
    @State var whatsNew: WhatsNewModel?
    @State var isShowingWhatsNew = false
    @Environment(\.whatsNewSetting) var whatsNewSetting
    @Environment(\.entitlementProvider) var entitlementProvider
    @Environment(\.coffeeDBProvider) var coffeeDBProvider
    /// The root stack's path, to push the gallery from the photo section's header (M2-T59).
    @Environment(\.rootNavigationPath) var rootPath
    @Environment(\.apiClient) var apiClient
    @Environment(\.resolvedCoachService) var coachService
    @Environment(SyncHost.self) var sync: SyncHost?
    @Environment(AuthModel.self) var auth: AuthModel?
    @Environment(\.scenePhase) var scenePhase
    /// The logo beside the app's name in the top row (M2-T123).

    /// The position, the map search and the town cache, for the nearby section and "More Artisans" (M7-T88).
    let nearbyServices: NearbyServices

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
                .onChange(of: screen.isOnScreen) { _, onScreen in
                    guard onScreen, screen.primaryHold != nil else {
                        return
                    }
                    Task {
                        await releasePrimaryHold(scroll)
                    }
                }
            }
        }
        // Off while a screen is pushed over the Home: its bags start no new looks (M14-T56).
        .environment(\.homeOnScreen, screen.isOnScreen)
    }

    /// The blocks the home screen shows now (M14-T13): with no bag and no brew, the invitation and "New today" only.
    /// A shelf that is not read yet, or could not be read, is never taken for an empty one.
    var blocks: [HomeBlock] {
        guard model.hasLoaded, !model.loadFailed else {
            return HomeBlocks.all
        }
        return HomeBlocks.list(bagCount: model.rows.count, brewCount: model.brewCount)
    }

    /// Whether a row stands above the scene: the sync issues, the pending beans or the trial banner.
    var hasRowAboveScene: Bool {
        let bannerShown: Bool
        switch trialBanner.state(today: API.CalendarDate.utcDay(of: Date())) {
        case .trial, .trialEnding:
            bannerShown = true
        case .hidden, .afterTrial:
            bannerShown = false
        }
        return ShelfScreenLogic.hasRowAboveScene(issueCount: model.issueCount, questionCount: model.questionCount, bannerShown: bannerShown)
    }

    func list(screenWidth: CGFloat, screenHeight: CGFloat) -> some View {
        let blocks = blocks
        let base = List {
            // The top (M14-T48): local values only, drawn once the store and the cached entitlement are in, so the
            // trial banner never pushes the scene down a moment later.
            if screen.gate.isTopReady {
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
        // M2-T64: the list's own first-section gap is replaced by one item gap, so the shelf stands clear of the top
        // row's bar; that row is reserved by the inset below, so nothing is ever under the gear at rest.
        .contentMargins(.top, HomeColumn.itemGap, for: .scrollContent)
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
        return lifecycle(on: destinations(on: base))
    }
}
