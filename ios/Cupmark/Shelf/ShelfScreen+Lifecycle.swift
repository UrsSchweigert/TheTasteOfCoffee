import Combine
import SwiftUI

// The Home screen's lifecycle: the sheets, the tasks and the reactions to changes, the reveal of the held group, the
// primary hold and the offers (M19-T70: moved out of `ShelfScreen.swift`, unchanged).

extension ShelfScreen {
    /// The welcome, "What's new" and the beans' confirmation sheets, and what runs when the screen appears, changes or goes.
    func lifecycle<Content: View>(on content: Content) -> some View {
        content
        // The welcome first; the confirmation of pending beans waits until it is closed.
        .sheet(isPresented: $isWelcoming, onDismiss: {
            askForConfirmationIfDue()
            offerWhatsNewIfDue()
        }) {
            if let welcome {
                WelcomeScreen(model: welcome)
            }
        }
        .sheet(item: $openDealBag, onDismiss: {
            if isOpeningDeals {
                isOpeningDeals = false
                openDeals()
            }
            if let result = dealBagResult {
                dealBagResult = nil
                showDealBag(result)
            }
        }) { item in
            dealBagSheet(item)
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
            // The bags' looks ask CoffeeDB only while the person has paid access, from the first look on.
            connectBagLooks()
            // The store is read: the top of the screen may be drawn (M14-T48).
            screen.appeared(reload: { reloadHome() })
            registerUsualBrewShortcut()
            offerWelcomeIfDue()
            askForConfirmationIfDue()
            offerWhatsNewIfDue()
            decideDeals()
            // The nearby strips know the entitlement before they read the CoffeeDB lists.
            Task {
                await startNearby()
                reportNearbyIfSettled()
            }
        }
        // The free Explore rows are asked again each time the screen appears (M19-T14: a view modifier, not a loose `Task`).
        .task {
            await checkExploreSection(again: true)
        }
        .onDisappear {
            screen.disappeared()
            unregisterUsualBrewShortcut()
        }
        // The idle tests run only while the Home is the visible screen; back on it they go on (M7-T146).
        .onChange(of: screen.isOnScreen) { _, onScreen in
            if onScreen {
                // Back on the title screen: a failed read is tried again, at most once a minute.
                Task {
                    await loadShelfCommunity()
                }
            }
            if onScreen, !newToday.lookCandidates.isEmpty {
                startHighlightTests()
            }
        }
        // Saves are gathered (M19-T15): one reload per 300 ms burst, none while hidden.
        .onReceive(NotificationCenter.default.publisher(for: AccountStore.didSaveNotification, object: store)) { _ in
            screen.saved(reload: { reloadHome() })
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
            screen.gate.report(.lookup, .ready)
        }
        // The "Deals" row or shelf (ADR 0121, ADR 0122), only with the build switch on: which of the two is decided as
        // the screen appears, then the server is asked.
        .task(id: sync?.account) {
            decideDeals()
            await refreshDeals(isForeground: false)
        }
        // "New today" (M7-T102): one read per sign-in and day; the held answer is used when the screen is shown again.
        .task {
            await loadHighlight()
        }
        .task(id: sharingMode) {
            await loadCommunity()
        }
        // The trial banner reads the entitlement here (M4-T44, M4-T57), and again whenever the cached answer changes.
        // It is the cached answer (no request), so the top of the screen waits for it (M14-T48).
        .task {
            await trialBanner.reload(from: entitlementProvider)
            // The tag row's place is fixed from the first draw: the cached entitlement is known before the top is drawn.
            shelfCommunity.setPaid(await entitlementProvider?.current().canAddOrEditPaidContent() == true)
            screen.gate.report(.entitlement, .ready)
        }
        // "Help me choose" shows its row only while the coach says it is available (paid or trial access).
        .task {
            await loadShopEntry()
        }
        // One read of the shelf's community numbers per session; again only when the bags' beans or the paid flag change.
        .task(id: communityReadID) {
            await loadShelfCommunity()
        }
        // The panel of an open tag reads the bean's full page once and keeps it for the session.
        .task(id: shelfCommunity.openBeanID) {
            await loadCommunityPanel()
        }
        // The loading gate's time limit (M14-T48): what is not in by then appears in its own placeholder later.
        .task {
            try? await Task.sleep(for: HomeLoadGate.timeLimit)
            guard !Task.isCancelled else {
                return
            }
            screen.gate.timeOut()
        }
        .onChange(of: newToday.state) { _, _ in
            highlightChanged()
        }
        .onChange(of: newToday.cards) { _, _ in
            highlightChanged()
        }
        .onChange(of: screen.gate.isOpen) { _, isOpen in
            if isOpen {
                revealGroup()
            }
        }
        .onChange(of: screen.gate.shownSections) { _, shown in
            revealLate(shown)
        }
        .onChange(of: nearby.isSettled) { _, _ in
            reportNearbyIfSettled()
        }
        // A search that ends between two draws leaves `isSettled` true before and after; this count still moves.
        .onChange(of: nearby.settledCount) { _, _ in
            reportNearbyIfSettled()
        }
        .onReceive(NotificationCenter.default.publisher(for: ServerEntitlementProvider.didChangeNotification).receive(on: DispatchQueue.main)) { _ in
            Task {
                // CoffeeDB follows the entitlement: the lists, the highlight and the globe come or go.
                await coffeeDBAccessChanged()
                await trialBanner.reload(from: entitlementProvider)
                await loadShelfCommunity()
                // A purchase shows the community shelf; an ended entitlement clears it (M7-T127).
                await loadCommunity()
                // The welcome's first month follows the server's answer, also while it is open.
                await welcome?.reload(from: entitlementProvider)
                await loadShopEntry()
                // A lapse brings the deals back (ADR 0123).
                await refreshDeals(isForeground: false)
            }
        }
        .onChange(of: cupShot.outcome) { _, outcome in
            if outcome == .saved {
                AccessibilityNotification.Announcement(L10n.homeCupShotSaved()).post()
            }
        }
        .onChange(of: carousel.selectedPage) { _, _ in
            // A page turn closes the community panel.
            closeCommunityPanel()
            // Paging to another page makes the looks of its bags next (M14-T59).
            store.bagLookLibrary.prioritize(carousel.selectedPageBagIDs)
        }
        .onChange(of: scenePhase) { _, phase in
            // Days since roast move on with the calendar day.
            if phase == .active {
                if screen.isOnScreen {
                    decideDeals()
                }
                // A bag's look that could not be made or loaded gets another try (M2-T156).
                store.bagLookLibrary.retryFailed()
                reloadHome()
                askForConfirmationIfDue()
                Task {
                    await startNearby()
                    await checkExploreSection(again: true)
                    // Only a day that has passed asks again (the held answer is current until `next_change_at`).
                    await loadHighlight()
                    await loadCommunity()
                    await refreshDeals(isForeground: true)
                }
            } else if phase == .background {
                // The next opening asks again.
                screen.appWentToBackground()
                // The looks being made stop with the app; the next refresh (the return) carries them on (M14-T59).
                store.bagLookLibrary.pauseWork()
            }
        }
    }

    /// Row or shelf for this appearance (ADR 0122 point 7), from what the phone holds.
    func decideDeals() {
        // Offers switched off elsewhere (a pull): the kept list goes (ADR 0127).
        if OffersState(try? store.profile()) == .off {
            OfferCoffeesList.shared.forget()
        }
        deals.appear(
            isSignedIn: sync?.account != nil,
            isFirstRun: !model.hasLoaded || blocks.contains(.firstBagInvitation)
        )
    }

    func refreshDeals(isForeground: Bool) async {
        await deals.refresh(
            reader: apiClient,
            isSignedIn: sync?.account != nil,
            isPaid: await entitlementProvider?.current().canAddOrEditPaidContent() == true,
            isForeground: isForeground,
            pictures: deals.pictures(reader: apiClient, vision: store.packageVision)
        )
        await deals.sendEvents(client: apiClient)
    }

    /// Whether the rows of a held section are on screen (M14-T48): with the group, or, for a section that came after
    /// the time limit, once it has faded into its placeholder.
    func isRevealed(_ section: HomeHeldSection) -> Bool {
        screen.isRevealed(section)
    }

    var revealAnimation: Animation {
        HomeReveal.animation(reduceMotion: HomeReveal.reduceMotion(system: systemReduceMotion))
    }

    /// The group appears: its rows are built invisible in the gate's update and fade in one turn later, so the fade
    /// runs on views that are already there (a row that a list inserts does not take a transition of its own).
    func revealGroup() {
        let animation = revealAnimation
        Task { @MainActor in
            await screen.revealGroup(animation: animation)
        }
    }

    /// Late sections that have their data now fade into their placeholders, without moving anything else.
    func revealLate(_ shown: Set<HomeHeldSection>) {
        let animation = revealAnimation
        Task { @MainActor in
            await screen.revealLate(shown, animation: animation)
        }
    }

    /// After a bag was added (M2-T101): once the flow has closed, VoiceOver is told "Bag added, <name>" (the focus
    /// moves to the tile in the carousel), then the effect's state is dropped when the particles are over.
    func finishAddedBagEffect() async {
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

    /// Reads the store again for everything the title screen shows: the bags, the carousel's
    /// tiles, the brews and the camera for the Cup Shot, and the last photos.
    func reloadHome() {
        model.reload()
        // The scene follows the user's order of the bags (M2-T78); its first bag is the default. While a bag is made
        // primary on its screen the order is held (M14-T74): it moves when the Home screen is back.
        if screen.primaryHold == nil {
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
    func scrollToShelf(_ scroll: ScrollViewProxy) async {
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
    func holdHomeOrder(_ bagID: UUID) {
        screen.holdOrder(bagID: bagID, rows: model.sceneRows)
    }

    /// The title screen is shown again after a bag was made primary (M14-T74): the shelf is scrolled into view, then the
    /// carousel goes to the bag and its tile moves into the first place. Under Reduce Motion nothing is animated and the
    /// move is at once. Without a move (the write failed, or the bag was first already) only the held order is released.
    func releasePrimaryHold(_ scroll: ScrollViewProxy) async {
        guard let hold = screen.primaryHold else {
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
        screen.releaseHold()
        if moved {
            carousel.showPrimary(hold.bagID)
        }
        carousel.update(bagIDs: model.sceneRows.map(\.id))
    }

    /// Reads or makes the looks of the shelf's bags (M2-T156), off the main actor; nothing for a photo already done.
    func refreshLooks() {
        // The bags on the visible page first (M14-T59).
        store.bagLookLibrary.refresh(model.sceneRows.map(\.id), client: apiClient, first: carousel.selectedPageBagIDs)
    }

    /// The bag "Add Brew" is for: the one the carousel is on, or the default bag, the first of the
    /// user's order, while the scan tile is (M2-T78), with its name for the button's hint.
    var brewBag: (id: UUID, title: String)? {
        guard let id = carousel.brewTargetBagID, let row = model.sceneRows.first(where: { $0.id == id }) else {
            return nil
        }
        return (id, row.bean.title(vocabulary: vocabulary, language: language))
    }

    /// The state that decides whether an offer may open now.
    var offerGate: HomeOfferGate {
        HomeOfferGate(
            isOnScreen: screen.isOnScreen,
            isWelcoming: isWelcoming,
            isConfirmingBeans: isConfirmingBeans,
            isShowingWhatsNew: isShowingWhatsNew,
            isBrewing: brewing != nil,
            isScanning: isScanning,
            isCapturing: cupShot.isCapturing,
            isSelecting: cupShot.isSelecting
        )
    }

    /// Opens the welcome (M2-T124) once for the account on this device (M14-T10, ADR 0074 d); later starts do not, and
    /// Settings has a row for it. Only on the bare title screen, as the confirmation below: never over a brew, the
    /// scanner, a pushed screen or another sheet (it is not counted as seen while one of them is in front). The title
    /// screen exists only after onboarding (`OnboardingGate`). The app has no deep links.
    func offerWelcomeIfDue() {
        guard offerGate.mayOfferWelcome(hasAccount: sync?.account != nil), let account = sync?.account else {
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

    func whatsNewModel() -> WhatsNewModel {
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
    func offerWhatsNewIfDue() {
        guard offerGate.mayOfferWhatsNew(hasAccount: sync?.account != nil),
              whatsNewModel().offerIfDue(isFirstInstall: false) else {
            return
        }
        isShowingWhatsNew = true
    }

    /// Opens the confirmation of pending beans' Open Food Facts hits once per opening of the
    /// app, if there are any (M2-T25).
    func askForConfirmationIfDue() {
        // Only on the bare shelf: not over its own brew sheet, and not while any pushed screen
        // (and whatever sheet that screen shows) covers it.
        guard offerGate.mayAskForConfirmation(alreadyAsked: screen.askedForConfirmation) else {
            return
        }
        pendingBeans.reload()
        if pendingBeans.current != nil {
            screen.markAsked()
            isConfirmingBeans = true
        }
    }

    private func dealBagSheet(_ item: DealShelfItem) -> some View {
        DealBagDetail(
            item: item,
            pictures: deals.pictures(reader: apiClient, vision: store.packageVision),
            locale: locale,
            onMore: {
                isOpeningDeals = true
                openDealBag = nil
            },
            add: apiClient.map { client in
                DealBagAdd(
                    context: DealAddContext(store: store, client: client, vocabulary: vocabulary, language: language),
                    finish: { result in
                        dealBagResult = result
                        openDealBag = nil
                    }
                )
            },
            onOpen: {
                if let apiClient, let url = deals.tappedProduct(item, baseURL: apiClient.baseURL, client: apiClient) {
                    openURL(url)
                }
            }
        )
    }

    /// After the sheet of a deal's bag closed (ADR 0124): a bag just added shows with the effect of a new bag, "On your
    /// shelf" opens the bag.
    func showDealBag(_ result: DealBagAddResult) {
        switch result {
        case .added(let localID):
            addedBag = BagBurst.starting(for: localID)
        case .opened(let localID):
            rootPath?.wrappedValue.append(ShelfEntryRoute(localID: localID))
        }
    }
}
