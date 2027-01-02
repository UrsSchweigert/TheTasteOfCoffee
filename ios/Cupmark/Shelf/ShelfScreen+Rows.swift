import SwiftUI

// The rows of the title screen: the top, the held group and the top row (M19-T70: moved out of `ShelfScreen.swift`, unchanged).

extension ShelfScreen {
    /// The rows above the held group: the notes and the trial banner, the shelf scene, Add Brew and "Your week".
    @ViewBuilder
    func topRows(blocks: [HomeBlock], screenWidth: CGFloat, screenHeight: CGFloat) -> some View {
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
                rows: screen.primaryHold?.rows ?? model.sceneRows,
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
                isInvitation: blocks.contains(.firstBagInvitation),
                // The community tag under each bag: the numbers of one read per session, a tap unfolds the panel.
                tagOf: { id in communityTag(for: id) },
                showsTags: showsCommunityTags,
                onTag: { beanID in toggleCommunityPanel(beanID) }
            )
            .homeColumnMarker("home-scene")
            .marbleRow(horizontal: HomeColumn.inset, top: HomeSceneLayout.carouselTop(rowAbove: hasRowAboveScene), bottom: 0)
            .id(Self.shelfScrollID)
        }
        communityPanelSection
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
    func lowerRows(blocks: [HomeBlock], screenWidth: CGFloat, screenHeight: CGFloat) -> some View {
        // Nearby roasters and coffee shops (M2-T73b): two strips of tiles between "Your week" and
        // "Highlight of the day", or one permission tile, or nothing when Settings hides it.
        if blocks.contains(.nearby) {
            NearbySection(
                model: nearby,
                lookup: exploreSection,
                vocabulary: vocabulary,
                language: language,
                isHeld: screen.gate.phase(of: .nearby) == .placeholder,
                lookupRevealed: screen.groupRevealed
            )
            .environment(\.homeRevealed, isRevealed(.nearby))
        }
        // "New today" (M7-T102, ADR 0073 point 5): up to three coffees of the day, under the nearby strips and above
        // the community; nothing at all while there are none.
        NewTodaySection(
            model: newToday,
            pictures: apiClient.map { client in store.catalogueSession.pictures(reading: client) },
            looks: store.catalogueSession.cardLooks(maker: .app(vision: store.packageVision)),
            phase: screen.gate.phase(of: .highlight),
            screenWidth: screenWidth,
            screenHeight: screenHeight,
            showsTeaser: coffeeDB.showsHighlightTeaser
        )
        .environment(\.homeRevealed, isRevealed(.highlight))
        // "Deals" (ADR 0121, ADR 0122): under "Highlight of the day", and in its place while that shows nothing.
        dealsSection(screenWidth: screenWidth, screenHeight: screenHeight)
        // "Community" (M7-T124): under "New today", above the rows to the Brew Shots and all bags.
        if blocks.contains(.community) {
            CommunitySection(
                shelf: communityShelf,
                pictures: apiClient.map { client in store.catalogueSession.pictures(reading: client) },
                looks: store.catalogueSession.cardLooks(maker: .app(vision: store.packageVision)),
                shelfPhase: screen.gate.phase(of: .community),
                shelfRevealed: isRevealed(.community),
                screenWidth: screenWidth,
                screenHeight: screenHeight
            )
            .environment(\.homeRevealed, screen.groupRevealed)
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
            .environment(\.homeRevealed, screen.groupRevealed)
        }
        // "Your collection" (M14-T40): one head over the two rows below, in one section so the head stands at the
        // same distance as the others and every row stands under a head.
        if blocks.contains(.brewShots) || blocks.contains(.allBags) {
            collectionRows(blocks: blocks)
                .environment(\.homeRevealed, screen.groupRevealed)
        }
    }

    /// The Deals row, or for a person with offers on the shelves of bags in its place.
    @ViewBuilder
    func dealsSection(screenWidth: CGFloat, screenHeight: CGFloat) -> some View {
        let slot = deals.slot
        if slot != .nothing {
            Section {
                switch slot {
                case .nothing:
                    EmptyView()
                case .row:
                    dealsRow
                        .homeRow(above: .block)
                case .loading(let shelves), .shelf(let shelves):
                    // A row each, so a shelf counts as shown only when it is on screen.
                    if let items = shelves.deals {
                        dealsShelf(.deals, items, screenWidth: screenWidth, screenHeight: screenHeight)
                            .opacity(items.isEmpty && slot != .loading(shelves) ? 0 : 1)
                            .homeRow(above: .block, horizontal: 0)
                    }
                    if let items = shelves.highlight {
                        dealsShelf(.roaster, items, screenWidth: screenWidth, screenHeight: screenHeight)
                            .opacity(items.isEmpty && slot != .loading(shelves) ? 0 : 1)
                            .homeRow(above: .block, horizontal: 0)
                    }
                case .rowInShelfSpace(let shelves):
                    // The hidden shelves keep the room, so nothing below moves; the row stands at its top.
                    if shelves.deals != nil {
                        hiddenShelf(.deals, screenWidth: screenWidth, screenHeight: screenHeight)
                            .overlay(alignment: .top) {
                                dealsRow.padding(.horizontal, HomeColumn.inset)
                            }
                            .homeRow(above: .block, horizontal: 0)
                    }
                    if shelves.highlight != nil {
                        hiddenShelf(.roaster, screenWidth: screenWidth, screenHeight: screenHeight)
                            .overlay(alignment: .top) {
                                if shelves.deals == nil {
                                    dealsRow.padding(.horizontal, HomeColumn.inset)
                                }
                            }
                            .homeRow(above: .block, horizontal: 0)
                    }
                }
            }
            .environment(\.homeRevealed, screen.groupRevealed)
        }
    }

    private var dealsRow: some View {
        DealsRow(action: openDeals)
    }

    private func hiddenShelf(_ kind: DealTitleShelf.Kind, screenWidth: CGFloat, screenHeight: CGFloat) -> some View {
        dealsShelf(kind, [], screenWidth: screenWidth, screenHeight: screenHeight)
            .hidden()
            .accessibilityHidden(true)
    }

    private func dealsShelf(
        _ kind: DealTitleShelf.Kind, _ items: [DealShelfItem], screenWidth: CGFloat, screenHeight: CGFloat
    ) -> some View {
        DealTitleShelf(
            kind: kind,
            items: items,
            columnWidth: screenWidth - 2 * HomeColumn.inset,
            screenHeight: screenHeight,
            pictures: deals.pictures(reader: apiClient, vision: store.packageVision),
            shown: { item in
                if let apiClient {
                    deals.batcher(client: apiClient).record(.shown, placement: item.deal.placementId)
                }
            },
            openBag: { openDealBag = $0 },
            openDeals: openDeals
        )
    }

    /// Opening the Deals list changes no offers answer (ADR 0123).
    func openDeals() {
        rootPath?.wrappedValue.append(DealsRoute())
    }

    /// "Your collection": the head, "Your Brew Shots" and "All bags".
    @ViewBuilder
    func collectionRows(blocks: [HomeBlock]) -> some View {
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
            if shopEntry.isShown, blocks.contains(.allBags) {
                HomeLinkRow(
                    title: L10n.shopEntryTitle,
                    icon: .scan,
                    identifier: "shelf-help-choose"
                ) {
                    rootPath?.wrappedValue.append(ShopRoute())
                }
                .accessibilityHint(Text(L10n.shopEntryHint))
            }
        }
    }

    /// The Add Brew pill, with the Brew Shot pill while a brew is recent.
    var addBrewSection: some View {
        Section {
            HomeActionsView(
                cupShot: cupShot,
                brewBag: brewBag,
                allBagsFinished: model.currentRows.isEmpty && !model.finishedRows.isEmpty,
                onAddBrew: { id in
                    // The existing brew sheet of a shelf entry (M2-T19), prefilled from the bag's last brew when it has
                    // one (M14-T2, ADR 0074 a): Add Brew, Save, last rating, Save is the repeat in 4 taps.
                    brewing = BrewRoute(shelfEntryLocalID: id, start: store.addBrewStart(forBag: id))
                },
                sameAgain: brewBag.map { bag in store.offersSameAgain(forBag: bag.id) } ?? false,
                onSameAgain: { id in
                    sameAgain(bag: id)
                }
            )
            // The scene and the pills are one block: the pills stand one item gap under the scene's controls.
            .homeRow(above: .item)
        }
    }

    /// The word after the name (M7-T129): Trial or Premium, from the entitlement the trial banner holds; nil on the
    /// free tier and when the day is unknown. Read in the body, so it follows `ServerEntitlementProvider.didChangeNotification`.
    var titleStatus: AppTitleStatus? {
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
    var titleRow: some View {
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
            // Takes no touches.
            .allowsHitTesting(false)
            .accessibilityElement(children: .ignore)
            .accessibilityLabel(Text(L10n.appTitle))
            .accessibilityValue(titleStatus?.label ?? "")
            .accessibilityAddTraits(.isHeader)
            .accessibilityIdentifier("shelf-title")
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
        // Keeps the name plate off the bar's lower edge.
        .padding(.bottom, HomeColumn.itemGap / 2)
        .padding(.horizontal, HomeColumn.inset)
        // A solid bar, as the other screens have, reaching up under the status bar: the page scrolls away under it.
        .background(Theme.listBackground)
        // VoiceOver finds this row first because it is the top inset; no sort priority is needed.
    }
}
