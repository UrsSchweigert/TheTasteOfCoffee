import Foundation
import Observation

/// Pushes "Roasters near me" (M7-T88, ADR 0070 point 3).
struct NearMeRoute: Hashable {}

/// One roaster of the near-me screen. `distanceMeters` is the distance from the person to the roaster's town centre; it is
/// nil for a roaster whose town was not recognised. The position itself is never part of a row.
struct NearMeRow: Identifiable, Hashable, Sendable {
    let roaster: API.RoasterSummary
    let country: RoasterCountryRow
    /// The town as shown: the roaster's own text from CoffeeDB when it has one, else the matched place's name.
    let city: String?
    let distanceMeters: Double?

    var id: String { roaster.roasterId }
}

/// What one country read gave: the country and every roaster read (to the end of the list, or to the cap).
struct NearMeCountryRead: Sendable {
    let country: RoasterCountryRow
    let roasters: [API.RoasterSummary]
    /// The read stopped with a further page still pending (the page limit), so the list may be incomplete.
    var isCut = false
}

/// What the loaded screen shows (ADR 0070 point 3.7).
struct NearMeContent: Equatable, Sendable {
    /// Matched roasters within the chosen distance (50 or 100 km), nearest first.
    let within: [NearMeRow]
    /// The own country's roasters whose town did not match or that have none, A to Z.
    let unrecognised: [NearMeRow]
    /// A country's list was cut at the server's 1,000-result cap.
    let isIncomplete: Bool
}

/// One town to place: the roaster's own town text and its country code. Nothing about the person.
struct TownQuery: Equatable, Sendable {
    let countryCode: String
    let city: String
}

/// Places a town the city table does not know (M7-T106, ADR 0070 addendum): the phone's map service gets the town text
/// and the country, never the position. Nil when it cannot (no network, no answer).
protocol TownLocating: Sendable {
    func coordinate(of town: TownQuery) async -> NearbyCoordinate?
    /// True when the answer is already on the phone, so asking costs no request to Apple.
    func isCached(_ town: TownQuery) -> Bool
}

extension TownLocating {
    func isCached(_ town: TownQuery) -> Bool { false }
}

/// The pure rules of "Roasters near me": which countries to read, how to arrange them and how to write the distance.
enum NearMeRules {
    /// CoffeeDB lists stop at 1,000 results; a list that reached it may be incomplete (ADR 0070 point 3.4).
    static let listCap = 1000
    /// A page holds at most 200 (the `/roasters` limit, `APIClient.roasterLimitRange`).
    static let pageSize = 200
    /// Under this a roaster is "in or near" its town.
    static let nearMeters = 5000.0

    /// The listed countries within `radiusMeters` of `position`, in the order the server listed them. The table gives the
    /// codes; `GET /roaster_countries` decides which of them can be read.
    static func countriesToRead(listed: [RoasterCountryRow], table: CityTable, position: NearbyCoordinate, radiusMeters: Double) -> [RoasterCountryRow] {
        let codes = Set(table.countryCodes(near: position, radiusMeters: radiusMeters))
        return listed.filter { row in codes.contains(row.countryCode.uppercased()) }
    }

    /// Arranges what was read. Matching runs only inside a roaster's own country. `ownCountryCode` is the country of the
    /// place nearest to the position: only its roasters can be "not recognised".
    static func arrange(reads: [NearMeCountryRead], table: CityTable, position: NearbyCoordinate, ownCountryCode: String?, radiusMeters: Double, resolved: [String: NearbyCoordinate] = [:]) -> NearMeContent {
        var within: [NearMeRow] = []
        var unrecognised: [NearMeRow] = []
        var incomplete = false
        for read in reads {
            let code = read.country.countryCode.uppercased()
            if read.isCut || read.roasters.count >= listCap {
                incomplete = true
            }
            let matcher = RoasterCityMatcher(places: table.places(inCountry: code))
            let isOwn = code == ownCountryCode?.uppercased()
            for roaster in read.roasters {
                let own = shownCity(roaster.city)
                var place: CityPlace?
                if own != nil {
                    place = matcher.match(roaster.city ?? "")
                }
                var coordinate = place?.coordinate
                if coordinate == nil, let own {
                    // A town the table cannot place, found by the phone's map service (M7-T106).
                    coordinate = resolved[townKey(countryCode: code, city: own)]
                }
                guard let coordinate else {
                    if isOwn {
                        unrecognised.append(NearMeRow(roaster: roaster, country: read.country, city: own, distanceMeters: nil))
                    }
                    continue
                }
                let meters = NearbyRules.distance(from: position, to: coordinate)
                if meters <= radiusMeters {
                    within.append(NearMeRow(roaster: roaster, country: read.country, city: own ?? place?.name, distanceMeters: meters))
                }
            }
        }
        within.sort { left, right in
            let leftMeters = left.distanceMeters ?? 0
            let rightMeters = right.distanceMeters ?? 0
            if leftMeters != rightMeters {
                return leftMeters < rightMeters
            }
            return alphabetical(left, right)
        }
        unrecognised.sort { left, right in alphabetical(left, right) }
        return NearMeContent(within: within, unrecognised: unrecognised, isIncomplete: incomplete)
    }

    /// The most towns asked of the map service in one run: a small number, so a long list of unknown towns costs neither
    /// time nor Apple's rate limit.
    static let townLookupCap = 20

    /// The key of a town in the answers of the map service: the country code and the normalised town text.
    static func townKey(countryCode: String, city: String) -> String {
        countryCode.uppercased() + "|" + RoasterCityMatcher.tableKey(city)
    }

    /// The towns the table cannot place, each once: the roaster's own town text and its country code, nothing else. The
    /// own country's towns come first. At most `townLookupCap` towns that would really go to Apple: a town `isCached` says is
    /// already answered is always kept and does not count, so towns past the first 20 are not locked out once those are cached.
    static func unplaced(reads: [NearMeCountryRead], table: CityTable, ownCountryCode: String?, isCached: (TownQuery) -> Bool = { _ in false }) -> [TownQuery] {
        var own: [TownQuery] = []
        var other: [TownQuery] = []
        var seen = Set<String>()
        for read in reads {
            let code = read.country.countryCode.uppercased()
            let matcher = RoasterCityMatcher(places: table.places(inCountry: code))
            for roaster in read.roasters {
                guard let city = shownCity(roaster.city), matcher.match(city) == nil else { continue }
                let key = townKey(countryCode: code, city: city)
                guard seen.insert(key).inserted else { continue }
                let query = TownQuery(countryCode: code, city: city)
                if code == ownCountryCode?.uppercased() {
                    own.append(query)
                } else {
                    other.append(query)
                }
            }
        }
        var result: [TownQuery] = []
        var asked = 0
        for query in own + other {
            if isCached(query) {
                result.append(query)
            } else if asked < townLookupCap {
                asked += 1
                result.append(query)
            }
        }
        return result
    }

    private static func alphabetical(_ left: NearMeRow, _ right: NearMeRow) -> Bool {
        let leftName = NearbyRules.normalizedName(left.roaster.name)
        let rightName = NearbyRules.normalizedName(right.roaster.name)
        if leftName != rightName {
            return leftName < rightName
        }
        return left.id < right.id
    }

    /// The roaster's town text without surrounding white space; nil when it has none.
    static func shownCity(_ city: String?) -> String? {
        guard let trimmed = city?.trimmingCharacters(in: .whitespacesAndNewlines), !trimmed.isEmpty else {
            return nil
        }
        return trimmed
    }

    // MARK: - Text

    /// "12 km" or, in a locale with miles (the US and the UK system), "7 mi": whole units, as the row says "about".
    static func wholeDistanceText(meters: Double, locale: Locale) -> String {
        let formatter = NumberFormatter()
        formatter.locale = locale
        formatter.numberStyle = .decimal
        formatter.maximumFractionDigits = 0
        let nonBreaking = "\u{00A0}"
        if locale.measurementSystem == .metric {
            let value = (max(meters, 0) / 1000).rounded()
            return (formatter.string(from: NSNumber(value: value)) ?? String(Int(value))) + nonBreaking + "km"
        }
        let value = (max(meters, 0) / 1609.344).rounded()
        return (formatter.string(from: NSNumber(value: value)) ?? String(Int(value))) + nonBreaking + "mi"
    }

    /// The same for VoiceOver, with the unit spelled out ("12 kilometres").
    static func spokenDistanceText(meters: Double, locale: Locale) -> String {
        let formatter = MeasurementFormatter()
        formatter.locale = locale
        formatter.unitStyle = .long
        formatter.unitOptions = .providedUnit
        formatter.numberFormatter.maximumFractionDigits = 0
        if locale.measurementSystem == .metric {
            return formatter.string(from: Measurement(value: (max(meters, 0) / 1000).rounded(), unit: UnitLength.kilometers))
        }
        return formatter.string(from: Measurement(value: (max(meters, 0) / 1609.344).rounded(), unit: UnitLength.miles))
    }

    /// "<city>, about 12 km", or "In or near <city>" under 5 km.
    static func line(city: String, meters: Double, locale: Locale, bundle: Bundle = .main) -> String {
        if meters < nearMeters {
            return L10n.nearMeRowClose(city, bundle: bundle)
        }
        return L10n.nearMeRowDistance(city, wholeDistanceText(meters: meters, locale: locale), bundle: bundle)
    }

    /// "CoffeeDB lists no roaster within 50 km of you." for the distance as the vocabulary writes it.
    static func noneText(_ distance: String, bundle: Bundle = .main) -> String {
        L10n.nearMeNone(distance, bundle: bundle)
    }

    /// What VoiceOver reads: "<name>, <city>, about 12 kilometres", or "<name>, in or near <city>" under 5 km.
    static func spokenLabel(name: String, city: String, meters: Double, locale: Locale, bundle: Bundle = .main) -> String {
        if meters < nearMeters {
            return L10n.nearMeRowSpokenClose(name, city, bundle: bundle)
        }
        return L10n.nearMeRowSpoken(name, city, spokenDistanceText(meters: meters, locale: locale), bundle: bundle)
    }
}

/// The model of the screen: one position when it opens, then the lists of the countries around it, then the display model.
/// Everything is held in memory for the screen; nothing is written to disk, nothing is read in the background or ahead, and
/// the position never leaves this object (the requests carry only a `country_id`, a `limit` and a `cursor`).
@MainActor
@Observable
final class RoastersNearMeModel {
    enum Problem: Equatable, Sendable {
        /// No position could be taken.
        case position
        /// A list could not be read.
        case lists(CataloguePickProblem)
    }

    enum Phase: Equatable, Sendable {
        /// The position is not allowed: the prompt (not determined) or one sentence and the Settings button (denied).
        case needsPermission(NearbyAuthorization)
        case locating
        case loading
        case loaded(NearMeContent)
        case failed(Problem)
        /// The city table cannot be read, or the lookup is off: near me is not available.
        case unavailable
    }

    /// `GET /roasters?country_id=&cursor=&limit=200`, one page.
    typealias RoasterRead = @MainActor (ResourceID, String?) async throws -> API.RoasterPage
    typealias CountryRead = @MainActor () async throws -> API.RoasterCountryList

    private(set) var phase: Phase = .locating

    private let makeLocation: @MainActor () -> NearbyLocationProviding
    private var location: NearbyLocationProviding?
    private let tables: CityTableStore
    private let readCountries: CountryRead
    private let readRoasters: RoasterRead
    private let townLocator: TownLocating?
    private var isResolving = false
    private let session: CatalogueSession
    private let locale: Locale
    private var task: Task<Void, Never>?
    private var arrangeTask: Task<Void, Never>?
    private var lastTable: CityTable?
    /// The distance on (M7-T105): 50 km, the standard, or 100 km. The lists are always read for the larger one, so a switch
    /// arranges what is held again and reads nothing.
    private(set) var distance: Vocabulary.RoasterRadius
    /// What the last read gave, kept in memory for the screen so a switch of the distance needs no new read.
    private var held: (reads: [NearMeCountryRead], position: NearbyCoordinate, ownCountryCode: String?, resolved: [String: NearbyCoordinate])?

    init(
        makeLocation: @escaping @MainActor () -> NearbyLocationProviding,
        tables: CityTableStore = .shared,
        session: CatalogueSession,
        locale: Locale,
        distance: Vocabulary.RoasterRadius = Vocabulary.RoasterRadius.nearMeDefault,
        readCountries: @escaping CountryRead,
        readRoasters: @escaping RoasterRead,
        townLocator: TownLocating? = nil
    ) {
        self.townLocator = townLocator
        self.distance = distance
        self.makeLocation = makeLocation
        self.tables = tables
        self.session = session
        self.locale = locale
        self.readCountries = readCountries
        self.readRoasters = readRoasters
    }

    /// The screen opened: takes the position (the system prompt first when it is not determined) and reads the lists.
    func open() {
        // A result that was read stays when the screen comes back (a roaster page closed): no new position, no new reads.
        switch phase {
        case .loaded, .failed(.lists), .unavailable:
            return
        default:
            break
        }
        let provider = location ?? makeLocation()
        if location == nil {
            location = provider
            provider.onAuthorizationChange = { [weak self] _ in
                self?.start()
            }
        }
        start()
    }

    /// The screen went away: a run still going is cancelled; a finished result is kept for when it comes back.
    func stop() {
        guard task != nil, phase == .locating || phase == .loading || isResolving else {
            return
        }
        task?.cancel()
        task = nil
    }

    /// The button of the permission state: the prompt while not determined; the Settings link is the view's.
    func requestAuthorization() {
        location?.requestWhenInUseAuthorization()
    }

    /// The one-tap switch between the two distances: arranges what is held again for the new one (no new position, no new
    /// read). Before anything is held it only keeps the choice for the run that is going.
    func select(distance newDistance: Vocabulary.RoasterRadius) {
        guard newDistance != distance else {
            return
        }
        distance = newDistance
        guard let held, case .loaded = phase else {
            return
        }
        let table = lastTable
        let radius = Double(newDistance.meters)
        arrangeTask?.cancel()
        arrangeTask = Task { [weak self] in
            guard let table else { return }
            let content = await Task.detached(priority: .userInitiated) {
                NearMeRules.arrange(reads: held.reads, table: table, position: held.position, ownCountryCode: held.ownCountryCode, radiusMeters: radius, resolved: held.resolved)
            }.value
            guard let self, !Task.isCancelled, self.distance == newDistance else { return }
            self.phase = .loaded(content)
        }
    }

    /// "Try Again".
    func retry() {
        start()
    }

    private func start() {
        guard let location else {
            return
        }
        let authorization = location.authorization
        if authorization != .allowed {
            stop()
            phase = .needsPermission(authorization)
            if authorization == .notDetermined {
                location.requestWhenInUseAuthorization()
            }
            return
        }
        // A run already going keeps going: an authorisation change that arrives twice does not read twice.
        if task != nil, phase == .locating || phase == .loading {
            return
        }
        task?.cancel()
        phase = .locating
        task = Task { [weak self] in
            await self?.run(location)
        }
    }

    private func run(_ location: NearbyLocationProviding) async {
        let position: NearbyCoordinate
        do {
            position = try await location.currentCoordinate()
        } catch {
            if !Task.isCancelled {
                phase = .failed(.position)
            }
            return
        }
        if Task.isCancelled { return }
        phase = .loading
        guard let table = await tables.table() else {
            phase = .unavailable
            return
        }
        lastTable = table
        let listed: API.RoasterCountryList
        do {
            listed = try await countryList()
        } catch {
            if !Task.isCancelled {
                phase = .failed(.lists(CataloguePickProblem(error)))
            }
            return
        }
        guard CataloguePickEntry.offers(listed) else {
            phase = .unavailable
            return
        }
        let rows = listed.items.compactMap { item in RoasterCountryRows.row(item, locale: locale) }
        // The lists are read for the larger distance whichever is on; the arranging below uses the one on.
        let radius = Double(NearbyRules.roasterListRadiusMeters)
        let near = await Task.detached(priority: .userInitiated) {
            NearMeRules.countriesToRead(listed: rows, table: table, position: position, radiusMeters: radius)
        }.value
        var reads: [NearMeCountryRead] = []
        for country in near {
            if Task.isCancelled { return }
            do {
                let read = try await roasters(of: country)
                reads.append(NearMeCountryRead(country: country, roasters: read.items, isCut: read.isCut))
            } catch {
                if !Task.isCancelled {
                    phase = .failed(.lists(CataloguePickProblem(error)))
                }
                return
            }
        }
        let snapshot = reads
        let shown = Double(distance.meters)
        let (content, own) = await Task.detached(priority: .userInitiated) {
            let own = table.nearestCountryCode(to: position)
            let content = NearMeRules.arrange(reads: snapshot, table: table, position: position, ownCountryCode: own, radiusMeters: shown)
            return (content, own)
        }.value
        if Task.isCancelled { return }
        held = (snapshot, position, own, [:])
        // The distance may have been switched while the lists were read: arrange for the one on now.
        if Double(distance.meters) != shown {
            let latest = Double(distance.meters)
            let again = NearMeRules.arrange(reads: snapshot, table: table, position: position, ownCountryCode: own, radiusMeters: latest)
            phase = .loaded(again)
        } else {
            phase = .loaded(content)
        }
        await resolveTowns(reads: snapshot, table: table, position: position, ownCountryCode: own)
    }

    /// The towns the table cannot place go to the phone's map service one by one (only town text and country code); what it
    /// finds is arranged in at the end. Offline or without an answer, the roaster stays in the unrecognised group.
    private func resolveTowns(reads: [NearMeCountryRead], table: CityTable, position: NearbyCoordinate, ownCountryCode: String?) async {
        guard let townLocator else { return }
        let queries = await Task.detached(priority: .userInitiated) {
            NearMeRules.unplaced(reads: reads, table: table, ownCountryCode: ownCountryCode, isCached: { townLocator.isCached($0) })
        }.value
        guard !queries.isEmpty else { return }
        isResolving = true
        defer { isResolving = false }
        var resolved: [String: NearbyCoordinate] = [:]
        for query in queries {
            if Task.isCancelled { return }
            if let found = await townLocator.coordinate(of: query) {
                resolved[NearMeRules.townKey(countryCode: query.countryCode, city: query.city)] = found
            }
        }
        guard !resolved.isEmpty, !Task.isCancelled, case .loaded = phase else { return }
        held = (reads, position, ownCountryCode, resolved)
        let radius = Double(distance.meters)
        let content = await Task.detached(priority: .userInitiated) {
            NearMeRules.arrange(reads: reads, table: table, position: position, ownCountryCode: ownCountryCode, radiusMeters: radius, resolved: resolved)
        }.value
        guard !Task.isCancelled, Double(distance.meters) == radius else { return }
        phase = .loaded(content)
    }

    /// The session's answer when it holds one (the title screen's check), else one `GET /roaster_countries`.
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

    /// One country's roasters to the end of the list, page by page, but not past the cap. Held in memory by the caller only.
    private func roasters(of country: RoasterCountryRow) async throws -> (items: [API.RoasterSummary], isCut: Bool) {
        guard let id = ResourceID(country.countryID) else {
            return ([], false)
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
        return (items, isCut)
    }
}
