import SwiftUI

/// What the screens of the pick flow share (M7-T27): the API, the shelf the bag goes on, the vocabulary, and how to
/// open the describe screen instead.
@MainActor
struct CataloguePickFlow {
    let client: APIClient
    let shelf: ShelfAddContext
    let vocabulary: VocabularyStore
    let language: VocabularyLanguage
    /// The describe screen's model, started with these picks ("Describe the coffee instead", which loses nothing).
    let makeEntry: @MainActor (API.BeanAttributes) -> BeanEntryModel

    var store: AccountStore { shelf.store }
    var session: CatalogueSession { shelf.store.catalogueSession }
    /// The app's language, for the countries' names and their order.
    var locale: Locale { BeanEntryScreen.locale(for: language) }
}

// MARK: - Countries

/// The first screen of the pick flow (M7-T27): the countries that have roasters at CoffeeDB, named and sorted for the
/// app's language, in sections by letter with an A to Z index (no search field, invariant 1). A tap opens the
/// country's roasters; the request names the server's `country_id` only.
struct RoasterCountryListScreen: View {
    let flow: CataloguePickFlow
    @State private var model: RoasterCountryListModel
    @State private var country: RoasterCountryRow?
    @State private var describing: BeanEntryModel?
    @Environment(\.dynamicTypeSize) private var dynamicTypeSize

    init(flow: CataloguePickFlow) {
        self.flow = flow
        let client = flow.client
        _model = State(initialValue: RoasterCountryListModel(
            read: { try await client.listRoasterCountries() },
            session: flow.session,
            locale: flow.locale
        ))
    }

    var body: some View {
        ScrollViewReader { proxy in
            List {
                content
                CataloguePickDescribeSection {
                    describing = flow.makeEntry(API.BeanAttributes())
                }
            }
            .marbleScreen()
            .safeAreaInset(edge: .trailing, spacing: 0) {
                // At accessibility text sizes the letters would not fit; the section headers remain.
                if !dynamicTypeSize.isAccessibilitySize, case .loaded(let sections) = model.phase {
                    CataloguePickIndex(letters: sections.map(\.letter)) { letter in
                        guard let first = sections.first(where: { section in section.letter == letter })?.rows.first else {
                            return
                        }
                        withAnimation {
                            proxy.scrollTo(first.id, anchor: .top)
                        }
                    }
                }
            }
        }
        .navigationTitle(Text(L10n.cataloguePickCountriesTitle))
        .navigationBarTitleDisplayMode(.inline)
        .task {
            await model.load()
        }
        .navigationDestination(item: $country) { row in
            RoasterListScreen(flow: flow, country: row)
        }
        .cataloguePickDescribe(flow: flow, entry: $describing)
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
            ForEach(sections) { section in
                Section {
                    ForEach(section.rows) { row in
                        Button {
                            country = row
                        } label: {
                            PickListRowLabel(isSelected: false, isRegion: false) {
                                Text(verbatim: row.name)
                            }
                            .frame(minHeight: 44)
                        }
                        .accessibilityIdentifier("catalogue-country-\(row.countryID)")
                        .id(row.id)
                    }
                } header: {
                    Text(verbatim: section.letter)
                        .sectionNotePlate()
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

/// The roasters of one country (M7-T27), in the order the server gives (A to Z as CoffeeDB sorts them; the app does
/// not sort them again). Further pages are read only as the person scrolls to the end. Each roaster has its credit.
struct RoasterListScreen: View {
    let flow: CataloguePickFlow
    let country: RoasterCountryRow
    @State private var list: CataloguePageList<API.RoasterSummary>
    @State private var roaster: API.RoasterSummary?
    @State private var describing: BeanEntryModel?

    init(flow: CataloguePickFlow, country: RoasterCountryRow) {
        self.flow = flow
        self.country = country
        let client = flow.client
        let fetch: CataloguePageList<API.RoasterSummary>.Fetch
        if let countryID = ResourceID(country.countryID) {
            fetch = CataloguePickReads.roasters(country: countryID, session: flow.session) { id, cursor in
                try await client.listRoasters(countryID: id, cursor: cursor)
            }
        } else {
            fetch = { _ in throw APIError.invalidRequest }
        }
        _list = State(initialValue: CataloguePageList(fetch: fetch))
    }

    var body: some View {
        List {
            CataloguePagedRows(list: list, emptyMessage: L10n.cataloguePickNoRoasters) { summary in
                CataloguePickRecordRow(
                    title: summary.name,
                    subtitle: summary.city,
                    tag: nil,
                    creditURL: CatalogueRecord.creditURL(summary.coffeedbUrl),
                    creditHint: L10n.catalogueRoasterCreditHint,
                    identifier: "catalogue-roaster-\(summary.roasterId)",
                    isWorking: false
                ) {
                    roaster = summary
                }
            }
            CataloguePickDescribeSection {
                describing = flow.makeEntry(API.BeanAttributes())
            }
        }
        .marbleScreen()
        .navigationTitle(screenTitle)
        .navigationBarTitleDisplayMode(.inline)
        .task {
            await list.loadFirst()
        }
        .navigationDestination(item: $roaster) { summary in
            CatalogueCoffeeListScreen(flow: flow, country: country, roaster: summary)
        }
        .cataloguePickDescribe(flow: flow, entry: $describing)
    }

    /// The country's name (the system's or the server's), verbatim.
    private var screenTitle: Text {
        Text(verbatim: country.name)
    }
}

// MARK: - Coffees

/// The coffees of one roaster (M7-T27), A to Z within each page as the server gives them, read page by page as the
/// person scrolls. A coffee the roaster no longer offers carries a tag and can still be picked (the bag may be an older
/// one). No picture (ADR 0067, addendum of 2026-12-05). A tap leads to the one confirm screen.
struct CatalogueCoffeeListScreen: View {
    let flow: CataloguePickFlow
    let country: RoasterCountryRow
    let roaster: API.RoasterSummary
    @State private var list: CataloguePageList<API.CatalogueCoffee>
    @State private var choice: CatalogueCoffeeChoice
    @State private var describing: BeanEntryModel?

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
        List {
            if let failure = choice.failure {
                CataloguePickProblemSection(message: CataloguePickTexts.coffeeMessage(for: failure.problem)) {
                    Task {
                        await choice.choose(failure.coffee)
                    }
                }
            }
            CataloguePagedRows(list: list, emptyMessage: L10n.cataloguePickNoCoffees) { coffee in
                CataloguePickRecordRow(
                    title: coffee.name,
                    subtitle: nil,
                    tag: coffee.available ? nil : L10n.cataloguePickNotOffered,
                    creditURL: CatalogueRecord.creditURL(coffee.coffeedbUrl),
                    creditHint: L10n.catalogueCoffeeCreditHint,
                    identifier: "catalogue-coffee-\(coffee.catalogueCoffeeId)",
                    isWorking: choice.pending == coffee.catalogueCoffeeId
                ) {
                    Task {
                        await choice.choose(coffee)
                    }
                }
                .disabled(choice.pending != nil)
            }
            CataloguePickDescribeSection {
                // A coffee that failed to open keeps what the list said about it.
                describing = flow.makeEntry(choice.failure?.coffee.prefillAttributes ?? API.BeanAttributes())
            }
        }
        .marbleScreen()
        .navigationTitle(screenTitle)
        .navigationBarTitleDisplayMode(.inline)
        .task {
            await list.loadFirst()
        }
        .navigationDestination(item: $choice.destination) { destination in
            CatalogueCoffeeDestinationView(flow: flow, destination: destination, roaster: roaster, countryCode: country.countryCode)
        }
        .cataloguePickDescribe(flow: flow, entry: $describing)
    }

    /// The roaster's name, CoffeeDB text, verbatim.
    private var screenTitle: Text {
        Text(verbatim: roaster.name)
    }
}

/// Where a picked coffee leads: its own confirm screen, or the bag screen of the bean it already has (M2-T101).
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
            replacing: flow.shelf.replacing,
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
private struct CataloguePagedRows<Item: Identifiable & Sendable, Row: View>: View where Item.ID == String {
    let list: CataloguePageList<Item>
    let emptyMessage: LocalizedStringKey
    @ViewBuilder let row: (Item) -> Row

    var body: some View {
        if let problem = list.problem {
            CataloguePickProblemSection(message: CataloguePickTexts.listMessage(for: problem)) {
                Task {
                    await list.retry()
                }
            }
        }
        if !list.items.isEmpty {
            Section {
                ForEach(list.items) { item in
                    row(item)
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

/// One roaster or coffee of a list: its name (CoffeeDB text, verbatim), an optional line under it, an optional tag,
/// and its credit "Data by coffeeDB" as a link of its own. Both targets are at least 44 points high.
private struct CataloguePickRecordRow: View {
    let title: String
    let subtitle: String?
    let tag: LocalizedStringKey?
    let creditURL: URL?
    let creditHint: LocalizedStringKey
    let identifier: String
    let isWorking: Bool
    let onPick: @MainActor () -> Void

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            Button {
                onPick()
            } label: {
                HStack(spacing: 8) {
                    texts
                    Spacer(minLength: 8)
                    if isWorking {
                        ProgressView()
                    } else {
                        Image(systemName: "chevron.forward")
                            .font(.footnote.weight(.semibold))
                            .secondaryText()
                            .accessibilityHidden(true)
                    }
                }
                .frame(maxWidth: .infinity, alignment: .leading)
                .minimumTapTarget()
            }
            .buttonStyle(.borderless)
            .accessibilityIdentifier(identifier)
            if let creditURL {
                CataloguePickCredit(url: creditURL, hint: creditHint, identifier: "\(identifier)-credit")
            }
        }
    }

    private var texts: some View {
        VStack(alignment: .leading, spacing: 2) {
            Text(verbatim: title)
                .foregroundStyle(Theme.textPrimary)
                .fixedSize(horizontal: false, vertical: true)
            if let subtitle {
                Text(verbatim: subtitle)
                    .font(.footnote)
                    .secondaryText()
                    .fixedSize(horizontal: false, vertical: true)
            }
            if let tag {
                Text(tag)
                    .font(.caption.weight(.semibold))
                    .secondaryText()
                    .padding(.horizontal, 6)
                    .padding(.vertical, 2)
                    .overlay {
                        Capsule().strokeBorder(Theme.textSecondary, lineWidth: 1)
                    }
            }
        }
    }
}

/// "Data by coffeeDB", linked to the record's page; Safari opens it only on a tap.
private struct CataloguePickCredit: View {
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

/// A list that is being read.
private struct CataloguePickLoadingSection: View {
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
private struct CataloguePickProblemSection: View {
    let message: LocalizedStringKey
    let onRetry: @MainActor () -> Void

    var body: some View {
        Section {
            Label {
                Text(message)
            } icon: {
                ThemeGlyph(Theme.Art.iconCloudSlash)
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
private struct CataloguePickDescribeSection: View {
    let onDescribe: @MainActor () -> Void

    var body: some View {
        Section {
            Button {
                onDescribe()
            } label: {
                Label {
                    Text(L10n.scannerPickListEntry)
                } icon: {
                    ThemeGlyph(Theme.Art.iconList)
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

/// The A to Z index beside the country list: one button per letter. Hidden from VoiceOver, which reads the section
/// headers as headings instead.
private struct CataloguePickIndex: View {
    let letters: [String]
    let onLetter: @MainActor (String) -> Void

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
            }
        }
        .padding(.horizontal, 2)
        .padding(.vertical, 6)
        .marblePlate(cornerRadius: 10)
        .frame(maxHeight: .infinity)
        .accessibilityHidden(true)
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
    func cataloguePickDescribe(flow: CataloguePickFlow, entry: Binding<BeanEntryModel?>) -> some View {
        navigationDestination(isPresented: Binding(
            get: { entry.wrappedValue != nil },
            set: { isShown in
                if !isShown {
                    entry.wrappedValue?.releaseLabelPhotos()
                    entry.wrappedValue = nil
                }
            }
        )) {
            if let model = entry.wrappedValue {
                BeanEntryScreen(model: model, vocabulary: flow.vocabulary, language: flow.language, shelf: flow.shelf)
            }
        }
    }
}
