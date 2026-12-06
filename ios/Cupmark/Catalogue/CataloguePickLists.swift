import Foundation
import Observation

// The lists of the pick flow (M7-T27, ADR 0067 points 1, 2 and 5, ADR 0053 point 7): the countries that have roasters,
// a country's roasters and a roaster's coffees, read from our API as the person opens them. They are server data, not
// vocabulary, and CoffeeDB text: held in memory for the session (`CatalogueSession`, at most 24 hours), never stored,
// sent or logged, and shown with `Text(verbatim:)` only.

/// Why a list of the pick flow shows no (more) items.
enum CataloguePickProblem: Equatable, Sendable {
    /// The list could not be read now: no network, a timeout, 429, 503 or another failure. Trying again may help.
    case unreachable
    /// The server says the list is not there any more: the lookup was switched off (`not_available`, 404) or the server
    /// no longer knows the roaster or the coffee (404).
    case unavailable

    /// The problem a failed request stands for.
    init(_ error: any Error) {
        if case .notFound? = error as? APIError {
            self = .unavailable
        } else {
            self = .unreachable
        }
    }
}

// MARK: - Countries

/// One country of the pick flow: the server's `country_id` (the only thing a request names) and the name shown.
struct RoasterCountryRow: Hashable, Identifiable, Sendable {
    let countryID: String
    /// The device's localised name of the region (from `country_code`), else the server's English `label`.
    let name: String
    /// The two-letter code, for the roaster record's country line only; never sent.
    let countryCode: String

    var id: String { countryID }
}

/// A section of the country list under one index letter, for the A to Z index.
struct RoasterCountrySection: Hashable, Identifiable, Sendable {
    let letter: String
    var rows: [RoasterCountryRow]

    var id: String { letter }
}

enum RoasterCountryRows {
    /// The countries of the answer, named in `locale`, sorted for it (case and diacritics ignored, the id breaking
    /// ties) and split by index letter. A country whose id is not a valid `Id` is left out: no request could name it.
    static func sections(_ list: API.RoasterCountryList, locale: Locale) -> [RoasterCountrySection] {
        let rows = list.items.compactMap { item in row(item, locale: locale) }
        let sorted = rows.sorted { lhs, rhs in precedes(lhs, rhs, locale: locale) }
        var sections: [RoasterCountrySection] = []
        for row in sorted {
            let letter = PickListSections.indexLetter(for: row.name, locale: locale)
            if let index = sections.firstIndex(where: { section in section.letter == letter }) {
                sections[index].rows.append(row)
            } else {
                sections.append(RoasterCountrySection(letter: letter, rows: [row]))
            }
        }
        return sections
    }

    static func row(_ item: API.RoasterCountry, locale: Locale) -> RoasterCountryRow? {
        guard ResourceID(item.countryId) != nil else {
            return nil
        }
        let localised = CatalogueRecord.countryName(code: item.countryCode, locale: locale)
        return RoasterCountryRow(countryID: item.countryId, name: localised ?? item.label, countryCode: item.countryCode)
    }

    static func precedes(_ lhs: RoasterCountryRow, _ rhs: RoasterCountryRow, locale: Locale) -> Bool {
        let order = lhs.name.compare(rhs.name, options: [.caseInsensitive, .diacriticInsensitive], range: nil, locale: locale)
        if order == .orderedSame {
            return lhs.countryID < rhs.countryID
        }
        return order == .orderedAscending
    }
}

/// The country list: the answer the entry's check held for the session, else one `GET /roaster_countries`.
@MainActor
@Observable
final class RoasterCountryListModel {
    enum Phase: Equatable, Sendable {
        case loading
        case loaded([RoasterCountrySection])
        case failed(CataloguePickProblem)
    }

    typealias Read = @MainActor () async throws -> API.RoasterCountryList

    private(set) var phase: Phase = .loading
    private let read: Read
    private let session: CatalogueSession
    private let locale: Locale

    init(read: @escaping Read, session: CatalogueSession, locale: Locale) {
        self.read = read
        self.session = session
        self.locale = locale
    }

    /// Shows the held answer at once, or reads it.
    func load() async {
        if case .loaded = phase {
            return
        }
        if let held = session.roasterCountries, CataloguePickEntry.offers(held) {
            phase = .loaded(RoasterCountryRows.sections(held, locale: locale))
            return
        }
        await reload()
    }

    /// Reads the list again ("Try Again").
    func reload() async {
        phase = .loading
        do {
            let list = try await read()
            guard CataloguePickEntry.offers(list) else {
                // Switched off meanwhile: the held lists go too.
                session.dropPickLists()
                phase = .failed(.unavailable)
                return
            }
            session.hold(list)
            phase = .loaded(RoasterCountryRows.sections(list, locale: locale))
        } catch {
            phase = Task.isCancelled ? .loading : .failed(CataloguePickProblem(error))
        }
    }
}

// MARK: - Paged lists (roasters, coffees)

/// One page of a list of the pick flow, as the server answered it.
struct CataloguePickPage<Item: Sendable>: Sendable {
    let items: [Item]
    let nextCursor: String?
}

/// A list of the pick flow that the server pages with cursors: the roasters of a country (in the order the server
/// gives, A to Z as CoffeeDB sorts them) and the coffees of a roaster (A to Z within each page). The first page is read
/// when the screen opens; each further page only when the person scrolls to the end of the list (`loadMore()`), never
/// ahead and never to collect the whole list (ADR 0067 point 2).
///
/// - A failed page says why (`problem`) and keeps every item already shown; "Try Again" asks for the same page.
/// - A page the session holds (at most 24 hours old) is used without a request.
/// - An item already listed is not listed again; a cursor already read ends the list, so a server that repeats one
///   cannot make an endless loop.
@MainActor
@Observable
final class CataloguePageList<Item: Identifiable & Sendable> where Item.ID == String {
    /// Reads one page: the cursor, nil for the first page.
    typealias Fetch = @MainActor (String?) async throws -> CataloguePickPage<Item>

    private(set) var items: [Item] = []
    /// True while a page is being read.
    private(set) var isLoading = false
    /// Why the last read failed; nil after a successful one.
    private(set) var problem: CataloguePickProblem?
    /// The cursor of the next page; nil when the list is complete (or nothing was read yet).
    private(set) var nextCursor: String?
    /// True once the first page was answered.
    private(set) var hasFirstPage = false

    private var readCursors: Set<String> = []
    private let fetch: Fetch

    init(fetch: @escaping Fetch) {
        self.fetch = fetch
    }

    /// Whether the list has a further page to read when the person reaches its end.
    var hasMore: Bool {
        hasFirstPage && nextCursor != nil
    }

    /// The first page answered with no item and no further page: the list is empty.
    var isEmpty: Bool {
        hasFirstPage && items.isEmpty && nextCursor == nil
    }

    /// Reads the first page, once.
    func loadFirst() async {
        guard !hasFirstPage, !isLoading else {
            return
        }
        await read(cursor: nil)
    }

    /// Reads the next page, when there is one and nothing is being read or has failed.
    func loadMore() async {
        guard hasMore, !isLoading, problem == nil else {
            return
        }
        await read(cursor: nextCursor)
    }

    /// Asks again for the page that failed.
    func retry() async {
        guard !isLoading else {
            return
        }
        problem = nil
        await read(cursor: hasFirstPage ? nextCursor : nil)
    }

    /// How many pages in a row may come back without an item before the list stops and offers "Try Again". The server's
    /// bounded read-on can end a page short, even empty, with a cursor (ADR 0070 point 1.3); one more page is read then,
    /// but never without end.
    static var maxEmptyPagesInARow: Int { 10 }

    private func read(cursor: String?) async {
        isLoading = true
        defer {
            isLoading = false
        }
        var cursor = cursor
        var emptyPages = 0
        while true {
            let page: CataloguePickPage<Item>
            do {
                page = try await fetch(cursor)
            } catch {
                if !Task.isCancelled {
                    problem = CataloguePickProblem(error)
                }
                return
            }
            problem = nil
            let added = take(page, after: cursor)
            // An empty page that carries a cursor means "read on", not "nothing on offer" (M7-T86): the next page is
            // read at once, since a list with no row has nothing that would scroll into view.
            guard added == 0, let next = nextCursor else {
                return
            }
            emptyPages += 1
            if emptyPages >= CataloguePageList.maxEmptyPagesInARow {
                problem = .unreachable
                return
            }
            if Task.isCancelled {
                return
            }
            cursor = next
        }
    }

    /// Takes a page into the list; returns how many new items it added.
    private func take(_ page: CataloguePickPage<Item>, after cursor: String?) -> Int {
        hasFirstPage = true
        if let cursor {
            readCursors.insert(cursor)
        }
        var known = Set(items.map(\.id))
        var added = 0
        for item in page.items where !known.contains(item.id) {
            items.append(item)
            known.insert(item.id)
            added += 1
        }
        if let next = page.nextCursor, !readCursors.contains(next), next != cursor {
            nextCursor = next
        } else {
            nextCursor = nil
        }
        return added
    }
}

extension API.RoasterSummary: Identifiable {
    var id: String { roasterId }
}

extension API.CatalogueCoffee: Identifiable {
    var id: String { catalogueCoffeeId }
}

/// The reads of the paged lists, through the session's held pages first (`CatalogueSession`).
@MainActor
enum CataloguePickReads {
    /// `GET /roasters?country_id=`, one page.
    typealias RoasterRead = @MainActor (ResourceID, String?) async throws -> API.RoasterPage
    /// `GET /roasters/{roaster_id}/coffees`, one page.
    typealias CoffeeRead = @MainActor (ResourceID, String?) async throws -> API.CatalogueCoffeePage

    static func roasters(country: ResourceID, session: CatalogueSession, read: @escaping RoasterRead) -> CataloguePageList<API.RoasterSummary>.Fetch {
        { cursor in
            if let held = session.roasterPage(country: country.rawValue, cursor: cursor) {
                return page(held.items, held.nextCursor)
            }
            do {
                let answer = try await read(country, cursor)
                session.hold(answer, country: country.rawValue, cursor: cursor)
                return page(answer.items, answer.nextCursor)
            } catch APIError.notFound {
                // Switched off, or the country is no longer known: nothing held is trusted any more (ADR 0067,
                // M7-T27 addendum), as for the coffees and the country list.
                session.dropPickLists()
                throw APIError.notFound
            }
        }
    }

    static func coffees(roaster: ResourceID, session: CatalogueSession, read: @escaping CoffeeRead) -> CataloguePageList<API.CatalogueCoffee>.Fetch {
        { cursor in
            if let held = session.coffeePage(roaster: roaster.rawValue, cursor: cursor) {
                return page(held.items, held.nextCursor)
            }
            do {
                let answer = try await read(roaster, cursor)
                session.hold(answer, roaster: roaster.rawValue, cursor: cursor)
                return page(answer.items, answer.nextCursor)
            } catch APIError.notFound {
                // Switched off, or the roaster is no longer known: nothing held is trusted any more.
                session.dropPickLists()
                throw APIError.notFound
            }
        }
    }

    /// The items whose ids a request can name (a malformed one could never be picked).
    private static func page<Item: Identifiable & Sendable>(_ items: [Item], _ next: String?) -> CataloguePickPage<Item> where Item.ID == String {
        CataloguePickPage(items: items.filter { item in ResourceID(item.id) != nil }, nextCursor: next)
    }
}
