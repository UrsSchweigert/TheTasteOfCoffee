import SwiftUI

// What the Home screen reads after its first draw: nearby, "New today", Community, the looks (M19-T70: moved out of
// `ShelfScreen.swift`, unchanged).

extension ShelfScreen {
    /// The nearby section, with the CoffeeDB side of its roaster strip (M7-T122).
    func startNearby() {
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
    func loadNewToday() async {
        guard let client = apiClient else {
            await newToday.load(read: nil)
            return
        }
        await newToday.load(read: { try await client.getCatalogueDaily() })
    }

    /// The best community coffees (M7-T127): asked only with paid access; nothing on the screen waits for it.
    func loadCommunityShelf() async {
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
    func preloadLooks(_ imageIDs: [String?]) async {
        guard let client = apiClient else {
            return
        }
        let pictures = store.catalogueSession.pictures(reading: client)
        let looks = store.catalogueSession.cardLooks(maker: .app(vision: store.packageVision))
        let read: NewTodayLooks.ReadPicture = { id in
            await pictures.data(for: id)
        }
        await withTaskGroup(of: Void.self) { group in
            for imageID in Set(imageIDs.compactMap { $0 }) {
                group.addTask {
                    await looks.load(imageID, read: read)
                }
            }
        }
        looks.flushPending()
    }

    /// "Highlight of the day" is in (M14-T48, M7-T146): the day's cards are shown at once, like any bag, with their name
    /// line on the stock bag and the look when it arrives. A card the server marked `look_unchecked` is only a candidate:
    /// its look is tried in the background and the card drops out when the look settles as unusable. The section is
    /// observable, so it fills and empties as looks settle; nothing waits for them.
    func loadHighlight() async {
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
    func highlightChanged() {
        let state = newToday.state
        let cards = newToday.cards
        let signature = ShelfScreenLogic.highlightSignature(state: "\(state)", cardIDs: cards.map(\.id), candidateCount: newToday.lookCandidates.count)
        guard screen.noteHighlight(signature: signature) else {
            return
        }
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
        screen.gate.report(.highlight, state == .unavailable ? .empty : .ready, value: signature.hashValue)
        if !cards.isEmpty {
            startHighlightTests(testingFirst: cards.filter(\.lookUnchecked).map(\.imageID))
        }
    }

    /// Tries the unchecked cards' looks, then, in idle time, the day's random candidates (M7-T146). Restarted when the Home
    /// comes back to the screen; the day's budget and the ids tried live in `HighlightDayLedger`.
    func startHighlightTests(testingFirst unchecked: [String?] = []) {
        let looks = store.catalogueSession.cardLooks(maker: .app(vision: store.packageVision))
        let tests = Task { @MainActor in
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
                isIdle: { screen.isOnScreen && scenePhase == .active }
            )
            await tester.run(newToday.lookCandidates)
        }
        screen.replaceHighlightTests(with: tests)
    }

    var highlightReporter: HighlightLookReporter {
        if let reports = screen.highlightReports {
            return reports
        }
        let reporter = HighlightLookReporter(ledger: highlightLedger, send: HighlightLookReporter.live(client: apiClient))
        screen.highlightReports = reporter
        return reporter
    }

    /// The community bags are in (M14-T48): the bags and their looks.
    func loadCommunity() async {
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
        screen.gate.report(.community, bags.isEmpty ? .empty : .ready, value: bags.map(\.id).hashValue)
    }

    /// The nearby section is in once its searches have answered (M14-T48); without strips (switched off, no
    /// permission) at once.
    func reportNearbyIfSettled() {
        if nearby.isSettled {
            screen.gate.report(.nearby, .ready)
        }
    }

    func checkExploreSection(again: Bool = false) async {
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
}
