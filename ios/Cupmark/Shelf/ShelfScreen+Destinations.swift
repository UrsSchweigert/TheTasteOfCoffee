import SwiftUI

// The Home screen's pushed screens (M19-T70: moved out of `ShelfScreen.swift`, unchanged).

extension ShelfScreen {
    /// "Browse roasters" and "More Artisans": read-only lists whose coffees can be added to the shelf (M7-T95, ADR
    /// 0072 point 4). The add path is the pick flow's own; once the bag is saved the whole browse stack closes to this
    /// screen, where the new bag shows with the same effect as after a scan.
    func browsingContext(client: APIClient) -> CatalogueListContext {
        let shelf = addFromPushedScreen
        let store = self.store
        let flow = CataloguePickFlow(client: client, shelf: shelf, vocabulary: vocabulary, language: language) { picks in
            let labelPhotos = auth.flatMap { auth in
                auth.accountID.map { LabelPhotoAccount.live(account: $0, session: auth.session) }
            }
            return BeanEntryModel(barcode: nil, client: client, picks: picks, labelPhotos: labelPhotos, offlineStore: store, previewSwitch: .live)
        }
        return CatalogueListContext.browsing(client: client, store: store, vocabulary: vocabulary, language: language, addToShelf: flow)
    }

    /// Adding a bag from a pushed screen: once it is saved the whole stack closes to this screen.
    private var addFromPushedScreen: ShelfAddContext {
        ShelfAddContext(store: store, onSaved: { localID in
            if var path = rootPath?.wrappedValue, !path.isEmpty {
                path.removeLast(path.count)
                rootPath?.wrappedValue = path
            }
            addedBag = BagBurst.starting(for: localID)
        })
    }

    /// The screens the title screen pushes: the sync issues, a bag, the lists, Explore, the nearby pages, the gallery and the scan flow.
    func destinations<Content: View>(on content: Content) -> some View {
        content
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
        // "Help me choose": scan 2 to 5 bags and rank them by the person's own ratings; nothing goes to the shelf.
        .navigationDestination(for: ShopRoute.self) { _ in
            ShopScreen(store: store, client: apiClient, coachService: coachService, vocabulary: vocabulary, language: language)
        }
        .navigationDestination(for: DealsRoute.self) { _ in
            DealsScreen(store: store, client: apiClient, home: deals, vocabulary: vocabulary, language: language) { result in
                switch result {
                case .added(let localID):
                    // Back to the title screen, where the new bag shows with the effect of a new bag.
                    addFromPushedScreen.onSaved(localID)
                case .opened(let localID):
                    rootPath?.wrappedValue.append(ShelfEntryRoute(localID: localID))
                }
            }
        }
        .navigationDestination(for: StatisticsRoute.self) { _ in
            StatisticsScreen(store: store, vocabulary: vocabulary, language: language)
        }
        // Explore and its bean page (M4-T25): read from the API only, nothing stored; the coffees come from the store.
        .navigationDestination(for: ExploreRoute.self) { _ in
            ExploreScreen(
                reader: apiClient,
                names: exploreNames,
                pictures: apiClient.map { client in store.catalogueSession.pictures(reading: client) },
                similar: .live(store: store, client: apiClient),
                lists: apiClient,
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
                    services: nearbyServices,
                    coffeeDBIsOpen: coffeeDB.isOpen,
                    showsTeaser: coffeeDB.showsRoasterTeaser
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
        .navigationDestination(for: EditorialListRoute.self) { route in
            EditorialListScreen(route: route, reader: apiClient, beans: apiClient, names: exploreNames, vocabulary: vocabulary, language: language)
        }
        .navigationDestination(for: ExploreBeanRoute.self) { route in
            ExploreBeanScreen(
                route: route,
                reader: apiClient,
                names: exploreNames,
                vocabulary: vocabulary,
                language: language,
                shelf: addFromPushedScreen
            )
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
    }
}
