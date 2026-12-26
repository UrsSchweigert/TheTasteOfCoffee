import SwiftUI

/// What the screens of the pick flow share: the API, the shelf the bag goes on, the vocabulary, and how to
/// open the describe screen instead.
@MainActor
struct CataloguePickFlow {
    let client: APIClient
    let shelf: ShelfAddContext
    let vocabulary: VocabularyStore
    let language: VocabularyLanguage
    /// The describe screen's model, started with these picks ("Describe the coffee instead", which loses nothing).
    let makeEntry: @MainActor (API.BeanAttributes) -> BeanEntryModel
    /// Which sources the first screen lists (`CataloguePickEntry`).
    var offersCountries = true
    var offersCurated = false

    var store: AccountStore { shelf.store }
    var session: CatalogueSession { shelf.store.catalogueSession }
    /// The app's language, for the countries' names and their order.
    var locale: Locale { BeanEntryScreen.locale(for: language) }

    /// What the shared lists need, with picking on.
    var listContext: CatalogueListContext {
        CatalogueListContext(client: client, session: session, vocabulary: vocabulary, language: language, pick: self)
    }
}

/// What the country and roaster lists share between the pick flow and "Browse roasters" (ADR 0070 point 2.3):
/// the API, the session's held answers and the vocabulary. With `pick` the lists lead to coffees that can be picked and
/// end in "Describe the coffee instead"; without it they are read-only and a roaster opens its page.
@MainActor
struct CatalogueListContext {
    let client: APIClient
    let session: CatalogueSession
    let vocabulary: VocabularyStore
    let language: VocabularyLanguage
    /// The pick flow; nil for "Browse roasters", which picks, saves, stores and queues nothing.
    let pick: CataloguePickFlow?
    /// "Browse roasters" only: what "Add to shelf" on a coffee needs (ADR 0072 point 4). Browsing makes no
    /// request for it; the tap starts the pick flow's own steps. Nil: the roaster page offers no "Add to shelf".
    var addToShelf: CataloguePickFlow? = nil

    var locale: Locale { BeanEntryScreen.locale(for: language) }
    var isBrowsing: Bool { pick == nil }
    /// The session's coffee pictures (ADR 0072 point 2), loaded from our API only.
    var pictures: CataloguePictureLoader { session.pictures(reading: client) }
    /// The session's bag looks, for the bag at the top of the coffee page; nil shows the stock bag.
    var looks: NewTodayLooks? = nil

    /// "Browse roasters": read-only lists on the account's session.
    static func browsing(client: APIClient, store: AccountStore, vocabulary: VocabularyStore, language: VocabularyLanguage, addToShelf: CataloguePickFlow? = nil) -> CatalogueListContext {
        CatalogueListContext(
            client: client,
            session: store.catalogueSession,
            vocabulary: vocabulary,
            language: language,
            pick: nil,
            addToShelf: addToShelf,
            looks: store.catalogueSession.cardLooks(maker: .app(vision: store.packageVision))
        )
    }
}

// MARK: - Dense rows

extension View {
    /// The insets of a dense row: the system's side margin and 3 pt above and below (6 pt per row, because less was too
    /// tight), so a row is its content (at least 44 pt where it is a button) plus 6 pt.
    func denseRowInsets() -> some View {
        listRowInsets(EdgeInsets(top: 3, leading: 16, bottom: 3, trailing: 16))
    }

    /// A dense list: the plain style with thin dividers, no card boxes, and no minimum row height of its own,
    /// so a row is as high as its content (a button row is 44 pt by its own frame).
    func denseList() -> some View {
        listStyle(.plain)
            .environment(\.defaultMinListRowHeight, 1)
    }

    /// The letter above a group of countries: a small plate, as low as its text allows.
    func denseSectionLetter() -> some View {
        font(.footnote.weight(.semibold))
            .letterRowPlate()
    }
}

// MARK: - Countries

/// The first screen of the pick flow: the countries that have roasters at CoffeeDB, named and sorted for the
/// app's language, in sections by letter with an A to Z index (no search field, invariant 1). A tap opens the
/// country's roasters; the request names the server's `country_id` only.
struct RoasterCountryListScreen: View {
    let context: CatalogueListContext
    @State private var model: RoasterCountryListModel
    @State private var country: RoasterCountryRow?
    @State private var describing: BeanEntryModel?
    /// The world map above the list, once its outline has been read; without it the list stands alone.
    @State private var map: CountryMapShapes?
    /// The curated makers above the countries, in the pick flow only.
    @State private var curated: CataloguePageList<API.CuratedMaker>
    @State private var maker: API.CuratedMaker?
    /// The ids of the country rows on the screen now; the map colours those countries brightly.
    @State private var visibleCountryIDs: Set<String> = []
    @Environment(\.dynamicTypeSize) private var dynamicTypeSize

    /// The id of a letter's row, the target of the A to Z index.
    private static func letterID(_ letter: String) -> String {
        "letter-" + letter
    }

    init(flow: CataloguePickFlow) {
        self.init(context: flow.listContext)
    }

    init(context: CatalogueListContext) {
        self.context = context
        let client = context.client
        _model = State(initialValue: RoasterCountryListModel(
            read: { try await client.listRoasterCountries() },
            session: context.session,
            locale: context.locale
        ))
        _curated = State(initialValue: CataloguePageList(fetch: CuratedReads.makers(client: client)))
    }

    private var showsCountries: Bool {
        context.pick?.offersCountries ?? true
    }

    private var showsCurated: Bool {
        context.pick?.offersCurated ?? false
    }

    var body: some View {
        ScrollViewReader { proxy in
            List {
                if showsCurated {
                    CuratedMakerRows(list: curated, isAlone: !showsCountries, locale: context.locale) { picked in
                        maker = picked
                    }
                }
                if showsCountries {
                    content
                }
                if let flow = context.pick {
                    CataloguePickDescribeSection {
                        describing = flow.makeEntry(API.BeanAttributes())
                    }
                }
            }
            .denseList()
            .marbleScreen()
            .safeAreaInset(edge: .trailing, spacing: 0) {
                // At accessibility text sizes the letters would not fit; the letter rows remain.
                if showsCountries, !dynamicTypeSize.isAccessibilitySize, case .loaded(let sections) = model.phase {
                    CataloguePickIndex(letters: sections.map(\.letter)) { letter in
                        guard sections.contains(where: { section in section.letter == letter }) else {
                            return
                        }
                        withAnimation {
                            proxy.scrollTo(Self.letterID(letter), anchor: .top)
                        }
                    }
                }
            }
        }
        .navigationTitle(Text(context.isBrowsing ? L10n.homeExploreBrowse : showsCountries ? L10n.cataloguePickCountriesTitle : L10n.curatedPickTitle))
        .navigationBarTitleDisplayMode(.inline)
        .task {
            if showsCountries {
                await model.load()
            }
        }
        .task {
            if showsCurated {
                await curated.loadFirst()
            }
        }
        .task {
            if showsCountries {
                map = await CountryMapStore.shapes()
            }
        }
        .navigationDestination(item: $maker) { picked in
            if let flow = context.pick {
                CuratedCoffeeListScreen(flow: flow, maker: picked)
            }
        }
        .navigationDestination(item: $country) { row in
            RoasterListScreen(context: context, country: row)
        }
        .cataloguePickDescribe(flow: context.pick, entry: $describing)
    }

    @ViewBuilder
    private var content: some View {
        switch model.phase {
        case .loading:
            CataloguePickLoadingSection()
        case .failed(let problem):
            CataloguePickProblemSection(message: CataloguePickTexts.listMessage(for: problem)) {
                Task {
                    await model.reload()
                }
            }
        case .loaded(let sections):
            let rows = sections.flatMap(\.rows)
            if let map, !rows.isEmpty {
                // The map scrolls away with the list. It is decorative: the rows below are the way for VoiceOver.
                Section {
                    CountryMapView(
                        shapes: map,
                        listed: CountryMapHighlight.listedCodes(rows),
                        onScreen: CountryMapHighlight.onScreenCodes(visibleIDs: visibleCountryIDs, rows: rows),
                        onSelect: { code in
                            country = CountryMapHighlight.row(forCode: code, in: rows)
                        }
                    )
                    .listRowBackground(Color.clear)
                    .listRowSeparator(.hidden)
                    .listRowInsets(EdgeInsets(top: 8, leading: 16, bottom: 4, trailing: 16))
                }
            }
            ForEach(sections) { section in
                Section {
                    // The letter is a small row of its own, not a section header: a plain list's header takes far more
                    // height than its text.
                    Text(verbatim: section.letter)
                        .denseSectionLetter()
                        .accessibilityAddTraits(.isHeader)
                        .listRowBackground(Color.clear)
                        .listRowSeparator(.hidden)
                        .listRowInsets(EdgeInsets(top: 6, leading: 16, bottom: 2, trailing: 16))
                        .id(Self.letterID(section.letter))
                    ForEach(section.rows) { row in
                        Button {
                            country = row
                        } label: {
                            PickListRowLabel(isSelected: false, isRegion: false) {
                                HStack(spacing: 10) {
                                    CountryFlagView(code: row.countryCode, countryID: row.countryID)
                                    Text(verbatim: row.name)
                                }
                            }
                            .frame(minHeight: 44)
                        }
                        .accessibilityIdentifier("catalogue-country-\(row.countryID)")
                        .denseRowInsets()
                        .id(row.id)
                        .onAppear {
                            visibleCountryIDs.insert(row.countryID)
                        }
                        .onDisappear {
                            visibleCountryIDs.remove(row.countryID)
                        }
                    }
                }
                .surfaceRow()
            }
            // The list is built from CoffeeDB: its credit once, under the list (the countries have no page of their own).
            if let url = SourceLicence.coffeeDB.url {
                Section {
                    CataloguePickCredit(url: url, hint: L10n.cataloguePickCountriesCreditHint, identifier: "catalogue-countries-credit")
                }
                .surfaceRow()
            }
        }
    }
}

// MARK: - Roasters

/// The roasters of one country, in the order the server gives (A to Z as CoffeeDB sorts them; the app does
/// not sort them again). Further pages are read only as the person scrolls to the end. Each roaster has its credit.
struct RoasterListScreen: View {
    let context: CatalogueListContext
    let country: RoasterCountryRow
    @State private var list: CataloguePageList<API.RoasterSummary>
    @State private var roaster: API.RoasterSummary?
    @State private var describing: BeanEntryModel?

    init(flow: CataloguePickFlow, country: RoasterCountryRow) {
        self.init(context: flow.listContext, country: country)
    }

    init(context: CatalogueListContext, country: RoasterCountryRow) {
        self.context = context
        self.country = country
        let client = context.client
        let fetch: CataloguePageList<API.RoasterSummary>.Fetch
        if let countryID = ResourceID(country.countryID) {
            fetch = CataloguePickReads.roasters(country: countryID, session: context.session) { id, cursor in
                try await client.listRoasters(countryID: id, cursor: cursor)
            }
        } else {
            fetch = { _ in throw APIError.invalidRequest }
        }
        _list = State(initialValue: CataloguePageList(fetch: fetch))
    }

    var body: some View {
        let sections = CataloguePickSections.indexedSections(list.items, name: \.name, locale: context.locale)
        ScrollViewReader { proxy in
            List {
                roasterRows(sections: sections)
            }
            .denseList()
            .marbleScreen()
            .cataloguePickRail(sections: sections, itemCount: list.items.count, proxy: proxy)
        }
        .navigationTitle(screenTitle)
        .navigationBarTitleDisplayMode(.inline)
        .task {
            await list.loadFirst()
        }
        .navigationDestination(item: $roaster) { summary in
            if let flow = context.pick {
                CatalogueCoffeeListScreen(flow: flow, country: country, roaster: summary)
            } else {
                CatalogueRoasterPageScreen(context: context, country: country, roaster: summary)
            }
        }
        .cataloguePickDescribe(flow: context.pick, entry: $describing)
    }

    @ViewBuilder
    private func roasterRows(sections: [CataloguePickSection<API.RoasterSummary>]?) -> some View {
        Group {
            CataloguePagedRows(list: list, emptyMessage: L10n.cataloguePickNoRoasters, sections: sections) { summary in
                CataloguePickRecordRow(
                    title: summary.name,
                    subtitle: summary.city,
                    spokenLabel: CatalogueRecord.roasterAccessibilityLabel(name: summary.name, city: summary.city),
                    creditURL: CatalogueRecord.creditURL(summary.coffeedbUrl),
                    creditHint: L10n.catalogueRoasterCreditHint,
                    identifier: "catalogue-roaster-\(summary.roasterId)",
                    isWorking: false,
                    source: .coffeeDB
                ) {
                    roaster = summary
                }
            }
            if let flow = context.pick {
                CataloguePickDescribeSection {
                    describing = flow.makeEntry(API.BeanAttributes())
                }
            }
        }
    }

    /// The country's name (the system's or the server's), verbatim.
    private var screenTitle: Text {
        Text(verbatim: country.name)
    }
}

// MARK: - Coffees

/// The coffees of one roaster, A to Z within each page as the server gives them, read page by page as the
/// person scrolls. The list holds offered coffees only (ADR 0070 point 1). Each row shows the coffee's picture when it has one (ADR 0072 point 2). A tap leads to the one confirm screen.
struct CatalogueCoffeeListScreen: View {
    let flow: CataloguePickFlow
    let country: RoasterCountryRow
    let roaster: API.RoasterSummary
    @State private var list: CataloguePageList<API.CatalogueCoffee>
    @State private var choice: CatalogueCoffeeChoice
    @State private var describing: BeanEntryModel?
    /// The ids of the coffees used for a bag, newest first; the list shows those it offers.
    @State private var recentIDs: [String] = []

    init(flow: CataloguePickFlow, country: RoasterCountryRow, roaster: API.RoasterSummary) {
        self.flow = flow
        self.country = country
        self.roaster = roaster
        let client = flow.client
        let fetch: CataloguePageList<API.CatalogueCoffee>.Fetch
        if let roasterID = ResourceID(roaster.roasterId) {
            fetch = CataloguePickReads.coffees(roaster: roasterID, session: flow.session) { id, cursor in
                try await client.listRoasterCoffees(id, cursor: cursor)
            }
        } else {
            fetch = { _ in throw APIError.invalidRequest }
        }
        _list = State(initialValue: CataloguePageList(fetch: fetch))
        _choice = State(initialValue: CatalogueCoffeeChoice(store: flow.store, reads: CatalogueCoffeeReads(client: client)))
    }

    var body: some View {
        let sections = CataloguePickSections.indexedSections(list.items, name: \.name, locale: flow.locale)
        let recents = CataloguePickSections.recents(among: list.items, recentIDs: recentIDs)
        ScrollViewReader { proxy in
            List {
                if let failure = choice.failure {
                    CataloguePickProblemSection(message: CataloguePickTexts.coffeeMessage(for: failure.problem)) {
                        Task {
                            await choice.choose(failure.coffee)
                        }
                    }
                }
                if !recents.isEmpty {
                    Section {
                        Text(L10n.cataloguePickRecent)
                            .denseSectionLetter()
                            .accessibilityAddTraits(.isHeader)
                            .accessibilityIdentifier("catalogue-coffee-recent-heading")
                            .listRowBackground(Color.clear)
                            .listRowSeparator(.hidden)
                            .listRowInsets(EdgeInsets(top: 6, leading: 16, bottom: 2, trailing: 16))
                        ForEach(recents) { coffee in
                            coffeeRow(coffee, identifier: "catalogue-coffee-recent-\(coffee.catalogueCoffeeId)")
                                .denseRowInsets()
                        }
                    }
                    .surfaceRow()
                }
                CataloguePagedRows(list: list, emptyMessage: L10n.cataloguePickNoCoffees, sections: sections) { coffee in
                    coffeeRow(coffee, identifier: "catalogue-coffee-\(coffee.catalogueCoffeeId)")
                }
                CataloguePickDescribeSection {
                    // A coffee that failed to open keeps what the list said about it.
                    describing = flow.makeEntry(choice.failure?.coffee.prefillAttributes ?? API.BeanAttributes())
                }
            }
            .denseList()
            .marbleScreen()
            .cataloguePickRail(sections: sections, itemCount: list.items.count, proxy: proxy)
        }
        .navigationTitle(screenTitle)
        .navigationBarTitleDisplayMode(.inline)
        .task {
            await list.loadFirst()
        }
        .onAppear {
            // The coffees used for a bag, from the local store; read again when the screen comes back.
            recentIDs = flow.store.recentCatalogueCoffeeIDs()
        }
        .navigationDestination(item: $choice.destination) { destination in
            CatalogueCoffeeDestinationView(flow: flow, destination: destination, roaster: roaster, countryCode: country.countryCode)
        }
        .cataloguePickDescribe(flow: flow, entry: $describing)
    }

    private func coffeeRow(_ coffee: API.CatalogueCoffee, identifier: String) -> some View {
        let labels = CatalogueBrowse.attributeLabels(coffee.prefillAttributes, vocabulary: flow.vocabulary, language: flow.language)
        return CataloguePickRecordRow(
            title: coffee.name,
            subtitle: CatalogueBrowse.secondLine(labels),
            spokenLabel: CatalogueBrowse.line([coffee.name] + labels),
            creditURL: CatalogueRecord.creditURL(coffee.coffeedbUrl),
            creditHint: L10n.catalogueCoffeeCreditHint,
            identifier: identifier,
            isWorking: choice.pending == coffee.catalogueCoffeeId,
            picture: CataloguePictureSpec(imageID: coffee.imageId, loader: flow.listContext.pictures)
        ) {
            Task {
                await choice.choose(coffee)
            }
        }
        .disabled(choice.pending != nil)
    }

    /// The roaster's name, CoffeeDB text, verbatim.
    private var screenTitle: Text {
        Text(verbatim: roaster.name)
    }
}

/// Where a picked coffee leads: its own confirm screen, or the bag screen of the bean it already has.
struct CatalogueCoffeeDestinationView: View {
    let flow: CataloguePickFlow
    let destination: CatalogueCoffeeDestination
    let roaster: API.RoasterSummary
    let countryCode: String

    var body: some View {
        switch destination {
        case .newBean(let coffee):
            CatalogueCoffeeConfirmScreen(flow: flow, coffee: coffee, roaster: roaster, countryCode: countryCode)
        case .existingBean(let bean):
            bagScreen(.add(bean))
        case .storedBean(let localID):
            bagScreen(.addStored(localID))
        }
    }

    private func bagScreen(_ mode: ShelfEntryEditorModel.Mode) -> some View {
        ShelfEntryEditorScreen(
            store: flow.store,
            mode: mode,
            vocabulary: flow.vocabulary,
            language: flow.language,
            isEmbedded: true,
            onFinished: { [flow] localID in
                if let localID {
                    flow.shelf.onSaved(localID)
                }
            }
        )
    }
}

// MARK: - Shared parts

/// The rows of a paged list: its items, a row that reads the next page when it comes into view, the problem of a
/// failed page with "Try Again", or one sentence for an empty list.
struct CataloguePagedRows<Item: Identifiable & Sendable, Row: View>: View where Item.ID == String {
    let list: CataloguePageList<Item>
    let emptyMessage: LocalizedStringKey
    /// The items split by index letter, each section under a small letter row the rail jumps to; nil keeps
    /// the plain list in the order the list read it.
    var sections: [CataloguePickSection<Item>]? = nil
    @ViewBuilder let row: (Item) -> Row

    var body: some View {
        if let problem = list.problem {
            CataloguePickProblemSection(message: CataloguePickTexts.listMessage(for: problem)) {
                Task {
                    await list.retry()
                }
            }
        }
        if !list.items.isEmpty, let sections {
            ForEach(sections) { section in
                Section {
                    CataloguePickLetterRow(letter: section.letter)
                        .id(CataloguePickSections.anchorID(section.letter))
                    ForEach(section.items) { item in
                        row(item)
                            .denseRowInsets()
                    }
                    if section.id == sections.last?.id, list.hasMore, list.problem == nil {
                        loadingMoreRow
                    }
                }
                .surfaceRow()
            }
        } else if !list.items.isEmpty {
            Section {
                ForEach(list.items) { item in
                    row(item)
                        .denseRowInsets()
                }
                if list.hasMore, list.problem == nil {
                    loadingMoreRow
                }
            }
            .surfaceRow()
        } else if list.isEmpty {
            Section {
                Text(emptyMessage)
                    .accessibilityIdentifier("catalogue-pick-empty")
            }
            .surfaceRow()
        } else if list.problem == nil {
            CataloguePickLoadingSection()
        }
    }

    /// Read when it scrolls into view: the next page, never ahead of the person.
    private var loadingMoreRow: some View {
        ProgressView()
            .frame(maxWidth: .infinity, minHeight: 44)
            .accessibilityLabel(Text(L10n.cataloguePickLoadingMore))
            .onAppear {
                Task {
                    await list.loadMore()
                }
            }
    }
}

/// What a row needs to show a coffee's picture: its `image_id` (nil: the tile) and the session's loader.
struct CataloguePictureSpec {
    let imageID: String?
    let loader: CataloguePictureLoader?
}

/// One roaster or coffee of a list, as a dense row: its name (CoffeeDB text, verbatim) on one line, an optional
/// small second line under it, an optional small picture (40 pt) to the left, and its credit "Data by coffeeDB" as a small
/// link of its own at the trailing edge (two short lines), so the row is as high as its button, at least 44 pt. At
/// accessibility text sizes the credit stands under the button instead, full width. No card box; the list's thin dividers
/// separate the rows. The button and the credit keep their identifiers and their 44 pt targets.
struct CataloguePickRecordRow: View {
    let title: String
    let subtitle: String?
    /// What VoiceOver reads instead of the title and subtitle, when they read better as one sentence.
    let spokenLabel: String?
    let creditURL: URL?
    let creditHint: LocalizedStringKey
    let identifier: String
    let isWorking: Bool
    /// The coffee's picture, left of the text; nil for roasters and countries. Decoration only: the whole row
    /// stays the one tap.
    var picture: CataloguePictureSpec? = nil
    /// The source mark left of the text: coffeeDB's logo mark for a roaster from coffeeDB, the roaster
    /// icon for an Apple Maps place; nil for rows that have a picture or no source to tell. Decoration only.
    var source: CatalogueRowSource? = nil
    let onPick: @MainActor () -> Void
    @Environment(\.dynamicTypeSize) private var dynamicTypeSize

    var body: some View {
        if dynamicTypeSize.isAccessibilitySize {
            VStack(alignment: .leading, spacing: 0) {
                pickButton
                if let creditURL {
                    CataloguePickCredit(url: creditURL, hint: creditHint, identifier: "\(identifier)-credit")
                }
            }
        } else {
            HStack(alignment: .center, spacing: 8) {
                pickButton
                if let creditURL {
                    CatalogueCompactCredit(url: creditURL, hint: creditHint, identifier: "\(identifier)-credit")
                }
            }
        }
    }

    private var pickButton: some View {
        Button {
            onPick()
        } label: {
            HStack(spacing: 8) {
                if let picture {
                    CataloguePictureView(imageID: picture.imageID, loader: picture.loader, style: .tile)
                } else if let source {
                    CatalogueRowSourceMark(source: source)
                }
                texts
                Spacer(minLength: 4)
                if isWorking {
                    ProgressView()
                }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            .minimumTapTarget()
        }
        .buttonStyle(.borderless)
        .accessibilityLabel(Text(verbatim: spokenLabel ?? title))
        .accessibilityIdentifier(identifier)
    }

    private var texts: some View {
        // A button label centres wrapped text by default: leading alignment keeps every line on the same edge.
        VStack(alignment: .leading, spacing: 0) {
            Text(verbatim: title)
                .foregroundStyle(Theme.textPrimary)
                .multilineTextAlignment(.leading)
                .fixedSize(horizontal: false, vertical: true)
                .frame(maxWidth: .infinity, alignment: .leading)
            if let subtitle {
                Text(verbatim: subtitle)
                    .font(.footnote)
                    .secondaryText()
                    .multilineTextAlignment(.leading)
                    .fixedSize(horizontal: false, vertical: true)
                    .frame(maxWidth: .infinity, alignment: .leading)
            }
        }
    }
}

/// "Data by coffeeDB", linked to the record's page; Safari opens it only on a tap.
struct CataloguePickCredit: View {
    let url: URL
    let hint: LocalizedStringKey
    let identifier: String

    var body: some View {
        Link(destination: url) {
            Text(L10n.catalogueCredit)
                .font(.footnote)
                .accentText()
                .frame(maxWidth: .infinity, minHeight: 44, alignment: .leading)
                .contentShape(Rectangle())
        }
        .buttonStyle(.borderless)
        .accessibilityHint(Text(hint))
        .accessibilityIdentifier(identifier)
    }
}

/// "Data by coffeeDB" as a small link in a dense row: the full credit words on one line of footnote text
/// (ADR 0072 point 7: the text CoffeeDB asks for, unshortened), at the trailing edge of a roaster or pick row, or beside
/// the name and labels of the coffee row (`isInline`, in a 44 pt high column of its own above the capsule buttons, so its
/// target never overlaps theirs). The target is 44 pt high. Safari opens the record's page only on a tap.
struct CatalogueCompactCredit: View {
    let url: URL
    let hint: LocalizedStringKey
    let identifier: String
    var isInline = false

    var body: some View {
        Link(destination: url) {
            label
        }
        .buttonStyle(.borderless)
        .accessibilityHint(Text(hint))
        .accessibilityIdentifier(identifier)
    }

    private var label: some View {
        Text(L10n.catalogueCredit)
            .font(.footnote)
            .accentText()
            .lineLimit(1)
            .fixedSize()
            .padding(.horizontal, 4)
            .frame(minHeight: 44, alignment: isInline ? .bottom : .center)
            .contentShape(Rectangle())
    }
}

/// A list that is being read.
struct CataloguePickLoadingSection: View {
    var body: some View {
        Section {
            ProgressView {
                Text(L10n.cataloguePickLoading)
            }
            .frame(maxWidth: .infinity, minHeight: 44)
        }
        .surfaceRow()
    }
}

/// A list or a coffee that could not be read: one sentence and "Try Again". The describe section follows on every
/// screen of the flow, and what was listed stays.
struct CataloguePickProblemSection: View {
    let message: LocalizedStringKey
    let onRetry: @MainActor () -> Void

    var body: some View {
        Section {
            Label {
                Text(message)
            } icon: {
                ThemeGlyph(Theme.Icon.cloudSlash)
                    .accessibilityHidden(true)
            }
            .accessibilityIdentifier("catalogue-pick-problem")
            Button {
                onRetry()
            } label: {
                Text(L10n.lookupRetry)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .minimumTapTarget()
            }
            .buttonStyle(.borderless)
            .tint(Theme.accent)
            .accessibilityIdentifier("catalogue-pick-retry")
        }
        .surfaceRow()
    }
}

/// "Describe the coffee instead", at the end of every list of the flow.
struct CataloguePickDescribeSection: View {
    let onDescribe: @MainActor () -> Void

    var body: some View {
        Section {
            Button {
                onDescribe()
            } label: {
                Label {
                    Text(L10n.scannerPickListEntry)
                } icon: {
                    ThemeGlyph(Theme.Icon.list)
                        .accessibilityHidden(true)
                }
                .frame(maxWidth: .infinity, alignment: .leading)
                .minimumTapTarget()
            }
            .buttonStyle(.borderless)
            .tint(Theme.accent)
            .accessibilityIdentifier("catalogue-pick-describe")
        }
        .surfaceRow()
    }
}

/// The A to Z index beside a list: one button per letter (the rail). VoiceOver reaches the sections by the letter
/// headings (rotor) and the rail as one labelled group of letter buttons.
struct CataloguePickIndex: View {
    let letters: [String]
    let onLetter: @MainActor (String) -> Void
    /// The height of the column of letters, for the drag; the letter under the finger is the one at its share of it.
    @State private var columnHeight: CGFloat = 0
    @State private var draggedLetter: String?

    var body: some View {
        VStack(spacing: 2) {
            ForEach(letters, id: \.self) { letter in
                // Tap target: the index letters stay small, like the system's section index, so A to Z fit beside the
                // list; the rows themselves are full-height list rows.
                Button {
                    onLetter(letter)
                } label: {
                    Text(verbatim: letter)
                        .font(.caption2.weight(.semibold))
                        .foregroundStyle(Theme.cream)
                        .frame(minWidth: 20)
                }
                .buttonStyle(.borderless)
                .accessibilityLabel(Text(verbatim: letter))
                .accessibilityIdentifier("catalogue-index-\(letter)")
            }
        }
        .background {
            GeometryReader { proxy in
                // A measuring node with nothing to read: out of the accessibility tree.
                Color.clear
                    .accessibilityHidden(true)
                    .onAppear { columnHeight = proxy.size.height }
                    .onChange(of: proxy.size.height) { _, height in columnHeight = height }
            }
        }
        // A drag along the rail jumps to the letter under the finger, as the system's index does; a tap on a letter works as before.
        .simultaneousGesture(
            DragGesture(minimumDistance: 6)
                .onChanged { value in
                    guard columnHeight > 0, !letters.isEmpty else {
                        return
                    }
                    let share = min(max(value.location.y / columnHeight, 0), 0.999)
                    let letter = letters[Int(share * Double(letters.count))]
                    if letter != draggedLetter {
                        draggedLetter = letter
                        onLetter(letter)
                    }
                }
                .onEnded { _ in draggedLetter = nil }
        )
        .padding(.horizontal, 2)
        .padding(.vertical, 6)
        .marblePlate(cornerRadius: 10)
        .frame(maxHeight: .infinity)
        .accessibilityElement(children: .contain)
        .accessibilityLabel(Text(L10n.cataloguePickIndexLabel))
        .accessibilityIdentifier("catalogue-index")
    }
}

/// The small letter row that starts a section of a roaster or coffee list: a heading for VoiceOver, the target of the rail.
struct CataloguePickLetterRow: View {
    let letter: String

    var body: some View {
        Text(verbatim: letter)
            .denseSectionLetter()
            .accessibilityAddTraits(.isHeader)
            .listRowBackground(Color.clear)
            .listRowSeparator(.hidden)
            .listRowInsets(EdgeInsets(top: 6, leading: 16, bottom: 2, trailing: 16))
    }
}

extension View {
    /// The rail of letters at the trailing edge of a sectioned list: shown while the list has at least
    /// `CataloguePickSections.minimumItemsForIndex` items and two letters, and not at accessibility text sizes (the letter
    /// rows remain there). A tap on a letter scrolls to its section.
    func cataloguePickRail<Item: Identifiable & Sendable>(
        sections: [CataloguePickSection<Item>]?,
        itemCount: Int,
        proxy: ScrollViewProxy
    ) -> some View {
        modifier(CataloguePickRailModifier(letters: sections?.map(\.letter) ?? [], itemCount: itemCount, proxy: proxy))
    }
}

private struct CataloguePickRailModifier: ViewModifier {
    let letters: [String]
    let itemCount: Int
    let proxy: ScrollViewProxy
    @Environment(\.dynamicTypeSize) private var dynamicTypeSize

    func body(content: Content) -> some View {
        content.safeAreaInset(edge: .trailing, spacing: 0) {
            if !dynamicTypeSize.isAccessibilitySize, CataloguePickSections.showsIndex(itemCount: itemCount, letterCount: letters.count) {
                CataloguePickIndex(letters: letters) { letter in
                    withAnimation {
                        proxy.scrollTo(CataloguePickSections.anchorID(letter), anchor: .top)
                    }
                }
            }
        }
    }
}

/// The sentences of the pick flow's problems.
enum CataloguePickTexts {
    static func listMessage(for problem: CataloguePickProblem) -> LocalizedStringKey {
        switch problem {
        case .unreachable: L10n.cataloguePickListUnreachable
        case .unavailable: L10n.cataloguePickListUnavailable
        }
    }

    static func coffeeMessage(for problem: CataloguePickProblem) -> LocalizedStringKey {
        switch problem {
        case .unreachable: L10n.cataloguePickCoffeeUnreachable
        case .unavailable: L10n.cataloguePickCoffeeUnavailable
        }
    }
}

extension View {
    /// Pushes the describe screen while `entry` is set; going back clears it.
    /// Browsing (`flow` nil) has no describe screen, so nothing is pushed.
    func cataloguePickDescribe(flow: CataloguePickFlow?, entry: Binding<BeanEntryModel?>) -> some View {
        navigationDestination(isPresented: Binding(
            get: { entry.wrappedValue != nil },
            set: { isShown in
                if !isShown {
                    entry.wrappedValue?.releaseLabelPhotos()
                    entry.wrappedValue = nil
                }
            }
        )) {
            if let model = entry.wrappedValue, let flow {
                BeanEntryScreen(model: model, vocabulary: flow.vocabulary, language: flow.language, shelf: flow.shelf)
            }
        }
    }
}
