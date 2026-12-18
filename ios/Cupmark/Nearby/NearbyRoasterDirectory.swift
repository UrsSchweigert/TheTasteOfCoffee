import Foundation

/// What a read of the CoffeeDB roasters around a position gave.
struct NearbyDirectoryRead: Sendable {
    let reads: [NearMeCountryRead]
    let table: CityTable
    /// The country of the place nearest to the position.
    let ownCountryCode: String?
}

/// The CoffeeDB roasters of the countries around a position, for the home strip and "More Artisans" (M7-T122, ADR 0070
/// addendum of 2026-12-08 point 5). A country's list is held in the account's `CatalogueSession`, in memory, shared by the
/// two, and read once per session. The requests carry a `country_id`, a `limit` and a `cursor`, nothing of the position.
@MainActor
struct NearbyRoasterDirectory {
    /// `GET /roasters?country_id=&cursor=&limit=200`, one page.
    typealias RoasterRead = @MainActor (ResourceID, String?) async throws -> API.RoasterPage
    typealias CountryRead = @MainActor () async throws -> API.RoasterCountryList

    let session: CatalogueSession
    let locale: Locale
    let readCountries: CountryRead
    let readRoasters: RoasterRead
    var tables: CityTableStore = .shared
    var townLocator: TownLocating?
    /// False for a person without paid access (ADR 0093 point 4): the directory reads nothing and gives nothing, so
    /// only Apple Maps places are listed.
    var isOpen = true

    /// The directory of the app's API client.
    static func live(client: APIClient, session: CatalogueSession, locale: Locale, townLocator: TownLocating?) -> NearbyRoasterDirectory {
        NearbyRoasterDirectory(
            session: session,
            locale: locale,
            readCountries: { try await client.listRoasterCountries() },
            readRoasters: { id, cursor in
                try await client.listRoasters(countryID: id, cursor: cursor, limit: NearMeRules.pageSize)
            },
            townLocator: townLocator
        )
    }

    /// The lists of every listed country with a place within `radiusMeters`; nil when the lookup is off or the city table
    /// cannot be read. Throws when a list cannot be read.
    func read(around position: NearbyCoordinate, radiusMeters: Double) async throws -> NearbyDirectoryRead? {
        guard isOpen, let table = await tables.table() else {
            return nil
        }
        let listed = try await countryList()
        guard CataloguePickEntry.offers(listed) else {
            return nil
        }
        let rows = listed.items.compactMap { item in RoasterCountryRows.row(item, locale: locale) }
        let (near, own) = await Task.detached(priority: .userInitiated) {
            (NearMeRules.countriesToRead(listed: rows, table: table, position: position, radiusMeters: radiusMeters),
             table.nearestCountryCode(to: position))
        }.value
        var reads: [NearMeCountryRead] = []
        for country in near {
            try Task.checkCancellation()
            reads.append(try await roasters(of: country))
        }
        return NearbyDirectoryRead(reads: reads, table: table, ownCountryCode: own)
    }

    /// The towns the table cannot place go to the phone's map service one by one (only town text and country code), at
    /// most `NearMeRules.townLookupCap` that are not cached yet.
    func resolveTowns(reads: [NearMeCountryRead], table: CityTable, ownCountryCode: String?) async -> [String: NearbyCoordinate] {
        guard let townLocator else { return [:] }
        let queries = await Task.detached(priority: .userInitiated) {
            NearMeRules.unplaced(reads: reads, table: table, ownCountryCode: ownCountryCode, isCached: { townLocator.isCached($0) })
        }.value
        var resolved: [String: NearbyCoordinate] = [:]
        for query in queries {
            if Task.isCancelled { break }
            if let found = await townLocator.coordinate(of: query) {
                resolved[NearMeRules.townKey(countryCode: query.countryCode, city: query.city)] = found
            }
        }
        return resolved
    }

    /// The session's answer when it holds one, else one `GET /roaster_countries`.
    private func countryList() async throws -> API.RoasterCountryList {
        if let held = session.roasterCountries, CataloguePickEntry.offers(held) {
            return held
        }
        let list = try await readCountries()
        if CataloguePickEntry.offers(list) {
            session.hold(list)
        }
        return list
    }

    /// One country's roasters to the end of the list, page by page, but not past the cap.
    private func roasters(of country: RoasterCountryRow) async throws -> NearMeCountryRead {
        if let held = session.nearbyRoasters(country: country.countryID) {
            return NearMeCountryRead(country: country, roasters: held.items, isCut: held.isCut)
        }
        guard let id = ResourceID(country.countryID) else {
            return NearMeCountryRead(country: country, roasters: [])
        }
        var items: [API.RoasterSummary] = []
        var isCut = false
        var known = Set<String>()
        var readCursors = Set<String>()
        var cursor: String?
        let maximumPages = NearMeRules.listCap / NearMeRules.pageSize + 2
        for pageNumber in 0..<maximumPages {
            let page = try await readRoasters(id, cursor)
            for item in page.items where known.insert(item.roasterId).inserted {
                items.append(item)
            }
            guard let next = page.nextCursor, !readCursors.contains(next), next != cursor, items.count < NearMeRules.listCap else {
                break
            }
            readCursors.insert(next)
            cursor = next
            if pageNumber == maximumPages - 1 {
                isCut = true
            }
        }
        session.hold(nearbyRoasters: items, isCut: isCut, country: country.countryID)
        return NearMeCountryRead(country: country, roasters: items, isCut: isCut)
    }
}
