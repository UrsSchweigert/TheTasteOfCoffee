import Foundation
import Observation
import OSLog

/// Pushes "More Artisans" (ADR 0070 point 3).
struct NearMeRoute: Hashable {}

/// One CoffeeDB roaster of "More Artisans" or of the home strip. `distanceMeters` is the distance from the person to the
/// nearest matched Apple pin, else to the roaster's town centre; it is nil for a roaster whose town was not
/// recognised. The position itself is never part of a row.
struct NearMeRow: Identifiable, Hashable, Sendable {
    let roaster: API.RoasterSummary
    let country: RoasterCountryRow
    /// The town as shown: the roaster's own text from CoffeeDB when it has one, else the matched place's name.
    let city: String?
    let distanceMeters: Double?
    /// The Apple Maps places that are this roaster, nearest first: in memory only, used for the distance and to
    /// keep a private note of such a place reachable.
    var places: [NearbyPlace] = []

    var id: String { roaster.roasterId }
    var name: String { roaster.name }
    /// The distance is to a shop's pin, not to the town centre.
    var isPinned: Bool { !places.isEmpty }
}

/// What the screen says when one of its two sources gave nothing.
enum NearMeNote: Equatable, Sendable {
    case catalogueOff
    case catalogueFailed
    case appleFailed
}

/// The line under the cafés switch.
enum NearMeCafeNote: Equatable, Sendable {
    /// The café search failed (no connection, the map service refused or asked to slow down); the next switch on tries again.
    case failed
    /// The café search answered, but no café is within the distance.
    case noneFound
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
    /// CoffeeDB roasters and Apple Maps places within the chosen distance, mixed, nearest first.
    let within: [NearbyRoasterEntry]
    /// The own country's roasters whose town did not match or that have none, A to Z.
    let unrecognised: [NearMeRow]
    /// A country's list was cut at the server's 1,000-result cap.
    let isIncomplete: Bool
    var note: NearMeNote? = nil

    /// The same content with coffee houses mixed in, nearest first like the rest.
    func adding(_ cafes: [NearbyRoasterEntry]) -> NearMeContent {
        guard !cafes.isEmpty else { return self }
        return NearMeContent(within: (within + cafes).sorted(by: NearbyRoasterEntry.isBefore), unrecognised: unrecognised, isIncomplete: isIncomplete, note: note)
    }
}

/// One town to place: the roaster's own town text and its country code. Nothing about the person.
struct TownQuery: Equatable, Sendable {
    let countryCode: String
    let city: String
}

/// Places a town the city table does not know (ADR 0070 addendum): the phone's map service gets the town text
/// and the country, never the position. Nil when it cannot (no network, no answer).
protocol TownLocating: Sendable {
    func coordinate(of town: TownQuery) async -> NearbyCoordinate?
    /// True when the answer is already on the phone, so asking costs no request to Apple.
    func isCached(_ town: TownQuery) -> Bool
}

extension TownLocating {
    func isCached(_ town: TownQuery) -> Bool { false }
}

/// The pure rules of "More Artisans": which countries to read, how to arrange them and how to write the distance.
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

    /// Arranges what was read and mixes in the Apple Maps places. Matching runs only inside a roaster's own
    /// country. `ownCountryCode` is the country of the place nearest to the position: only its roasters can be
    /// "not recognised". Every Apple place that is a CoffeeDB roaster is dropped; the CoffeeDB entry takes its distance
    /// from the nearest such pin.
    static func arrange(reads: [NearMeCountryRead], table: CityTable, position: NearbyCoordinate, ownCountryCode: String?, radiusMeters: Double, resolved: [String: NearbyCoordinate] = [:], apple: [NearbyPlace] = [], limit: Int? = nil) -> NearMeContent {
        var within: [NearbyRoasterEntry] = []
        var unrecognised: [NearMeRow] = []
        var incomplete = false
        var matched = Set<String>()
        let byName = Dictionary(grouping: apple, by: { RoasterMatching.nameKey($0.name) })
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
                    // A town the table cannot place, found by the phone's map service.
                    coordinate = resolved[townKey(countryCode: code, city: own)]
                }
                let key = RoasterMatching.nameKey(roaster.name)
                var pins: [NearbyPlace] = []
                if !key.isEmpty, let sameName = byName[key] {
                    pins = sameName
                        .filter { RoasterMatching.isSameTown(place: $0, town: own, townPlace: place, centre: coordinate, matcher: matcher) }
                        .sorted { ($0.distanceMeters, $0.id) < ($1.distanceMeters, $1.id) }
                }
                for pin in pins {
                    matched.insert(pin.id)
                }
                guard let meters = pins.first?.distanceMeters ?? coordinate.map({ NearbyRules.distance(from: position, to: $0) }) else {
                    if isOwn {
                        unrecognised.append(NearMeRow(roaster: roaster, country: read.country, city: own, distanceMeters: nil))
                    }
                    continue
                }
                if meters <= radiusMeters {
                    within.append(.catalogue(NearMeRow(roaster: roaster, country: read.country, city: own ?? place?.name, distanceMeters: meters, places: pins)))
                }
            }
        }
        let others = apple.filter { !matched.contains($0.id) }
        within += NearbyRules.arranged(others, radiusMeters: Int(radiusMeters), limit: Int.max).map(NearbyRoasterEntry.apple)
        within.sort(by: NearbyRoasterEntry.isBefore)
        if let limit {
            within = Array(within.prefix(max(limit, 0)))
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

/// The model of the screen: one position when it opens, then the lists of the countries around it and the Apple Maps
/// searches, then the display model. Everything is held in memory for the screen (the country lists for the session);
/// nothing is written to disk, nothing is read in the background or ahead, and the position never reaches our server (its
/// requests carry only a `country_id`, a `limit` and a `cursor`). It goes to Apple for the map search only.
@MainActor
@Observable
final class RoastersNearMeModel {
    enum Problem: Equatable, Sendable {
        /// No position could be taken.
        case position
        /// A list could not be read and Apple Maps gave nothing either.
        case lists(CataloguePickProblem)
        /// Apple Maps could not be searched and CoffeeDB is not available.
        case search
    }

    enum Phase: Equatable, Sendable {
        /// The position is not allowed: the prompt (not determined) or one sentence and the Settings button (denied).
        case needsPermission(NearbyAuthorization)
        case locating
        case loading
        case loaded(NearMeContent)
        case failed(Problem)
        /// Without an Apple Maps search only: the city table cannot be read, or the lookup is off.
        case unavailable
    }

    /// What the CoffeeDB side of one run gave.
    private enum Catalogue {
        case read(reads: [NearMeCountryRead], table: CityTable, ownCountryCode: String?)
        case off
        case failed(CataloguePickProblem)
    }

    typealias RoasterRead = NearbyRoasterDirectory.RoasterRead
    typealias CountryRead = NearbyRoasterDirectory.CountryRead

    private(set) var phase: Phase = .locating

    private let makeLocation: @MainActor () -> NearbyLocationProviding
    private var location: NearbyLocationProviding?
    private let directory: NearbyRoasterDirectory
    /// False without paid access: CoffeeDB is not asked and the list says nothing about it (ADR 0093 point 4).
    private let coffeeDBIsOpen: Bool
    private let search: NearbyPlaceSearching?
    private var isResolving = false
    private var task: Task<Void, Never>?
    private var arrangeTask: Task<Void, Never>?
    /// The distance on: 50 km, the standard, or 100 km. The CoffeeDB lists are always read for the larger one.
    private(set) var distance: Vocabulary.RoasterRadius
    /// What the last run gave, kept in memory for the screen so a switch of the distance reads no list again.
    private var held: (catalogue: Catalogue, position: NearbyCoordinate, resolved: [String: NearbyCoordinate])?
    /// The Apple Maps search of each radius, in metres: each is made at most once per opening.
    private var appleSearches: [Int: Task<[NearbyPlace]?, Never>] = [:]
    /// The coffee house search, made only once cafés are switched on. One search serves both distances: Apple
    /// answers a points-of-interest request with the nearest cafés only, within at most 2 km. A search that
    /// failed is not kept, so switching cafés off and on again asks once more; one that answered is kept for
    /// the opening.
    private var cafeSearchTask: Task<Result<[NearbyPlace], Error>, Never>?
    /// Whether the list also shows coffee houses. Off by default (the list is otherwise too long); kept
    /// in memory for the screen only, like the sort.
    private(set) var includesCafes = false
    /// The line under the cafés switch: the café search failed, or it found none within the distance. Nil while
    /// cafés are off, while they are searched and when some are listed.
    private(set) var cafeNote: NearMeCafeNote?
    /// Counts the arrangings: only the newest one may write the phase, so an older one that finishes later (the run's own,
    /// after the towns were placed) never puts back a list without the cafés.
    private var showGeneration = 0

    init(
        makeLocation: @escaping @MainActor () -> NearbyLocationProviding,
        tables: CityTableStore = .shared,
        session: CatalogueSession,
        locale: Locale,
        distance: Vocabulary.RoasterRadius = Vocabulary.RoasterRadius.nearMeDefault,
        readCountries: @escaping CountryRead,
        readRoasters: @escaping RoasterRead,
        townLocator: TownLocating? = nil,
        search: NearbyPlaceSearching? = nil,
        coffeeDBIsOpen: Bool = true
    ) {
        self.directory = NearbyRoasterDirectory(
            session: session,
            locale: locale,
            readCountries: readCountries,
            readRoasters: readRoasters,
            tables: tables,
            townLocator: townLocator,
            isOpen: coffeeDBIsOpen
        )
        self.search = search
        self.coffeeDBIsOpen = coffeeDBIsOpen
        self.distance = distance
        self.makeLocation = makeLocation
    }

    /// The screen opened: takes the position (the system prompt first when it is not determined) and reads the lists.
    func open() {
        // A result that was read stays when the screen comes back (a roaster page closed): no new position, no new reads.
        switch phase {
        case .loaded, .failed(.lists), .failed(.search), .unavailable:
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

    /// The one-tap switch between the two distances: arranges what is held again for the new one (no new position, no list
    /// read; an Apple Maps search not made yet is made once). Before anything is held it only keeps the choice.
    func select(distance newDistance: Vocabulary.RoasterRadius) {
        guard newDistance != distance else {
            return
        }
        distance = newDistance
        guard held != nil, case .loaded = phase else {
            return
        }
        arrangeTask?.cancel()
        arrangeTask = Task { [weak self] in
            await self?.show()
        }
    }

    /// The filter's switch for coffee houses: on adds them to the list (searching once when they were not asked yet), off
    /// takes them out again. No new position and no list is read.
    func setIncludesCafes(_ on: Bool) {
        guard on != includesCafes else {
            return
        }
        includesCafes = on
        cafeNote = nil
        guard held != nil, case .loaded = phase else {
            return
        }
        arrangeTask?.cancel()
        arrangeTask = Task { [weak self] in
            await self?.show()
        }
    }

    /// "Try Again".
    func retry() {
        appleSearches = [:]
        cafeSearchTask = nil
        cafeNote = nil
        start()
    }

    private func start() {
        guard let location else {
            return
        }
        let authorization = location.authorization
        if authorization != .allowed {
            stop()
            // The prompt is the button's (`requestAuthorization()`), never the screen's own (ADR 0074 (e)).
            phase = .needsPermission(authorization)
            return
        }
        // A run already going keeps going: an authorisation change that arrives twice does not read twice.
        if task != nil, phase == .locating || phase == .loading {
            return
        }
        task?.cancel()
        phase = .locating
        held = nil
        // An arranging still going belongs to the old run: it must not write over the new one.
        showGeneration += 1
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
        // Apple's searches start beside the lists.
        for radius in radii(for: distance) {
            _ = appleSearch(radius, around: position)
        }
        let catalogue = await readCatalogue(around: position)
        if Task.isCancelled { return }
        held = (catalogue, position, [:])
        await show()
        guard !Task.isCancelled, case .read(let reads, let table, let own) = catalogue, case .loaded = phase else { return }
        isResolving = true
        defer { isResolving = false }
        let resolved = await directory.resolveTowns(reads: reads, table: table, ownCountryCode: own)
        guard !resolved.isEmpty, !Task.isCancelled else { return }
        held = (catalogue, position, resolved)
        await show()
    }

    private func readCatalogue(around position: NearbyCoordinate) async -> Catalogue {
        // The lists are read for the larger distance whichever is on; the arranging uses the one on.
        do {
            guard let result = try await directory.read(around: position, radiusMeters: Double(NearbyRules.roasterListRadiusMeters)) else {
                return .off
            }
            return .read(reads: result.reads, table: result.table, ownCountryCode: result.ownCountryCode)
        } catch {
            return .failed(CataloguePickProblem(error))
        }
    }

    /// The searches a distance needs: its own radius, and for the larger one the smaller too, so near places are not
    /// pushed out by Apple's cap on results.
    private func radii(for distance: Vocabulary.RoasterRadius) -> [Int] {
        Vocabulary.RoasterRadius.nearMeChoices.map(\.meters).filter { $0 <= distance.meters }.sorted()
    }

    private func appleSearch(_ radius: Int, around position: NearbyCoordinate) -> Task<[NearbyPlace]?, Never>? {
        guard let search else { return nil }
        if let made = appleSearches[radius] {
            return made
        }
        let made = Task { () -> [NearbyPlace]? in
            try? await search.search(kind: .roaster, around: position, radiusMeters: radius)
        }
        appleSearches[radius] = made
        return made
    }

    /// The café search of this opening: the one already made (going or answered), else a new one. Asked with the larger
    /// distance; the map search keeps it within Apple's maximum for such a request.
    private func cafeSearch(around position: NearbyCoordinate) -> Task<Result<[NearbyPlace], Error>, Never>? {
        guard let search else { return nil }
        if let made = cafeSearchTask {
            return made
        }
        let radius = Vocabulary.RoasterRadius.nearMeChoices.map(\.meters).max() ?? distance.meters
        RoastersNearMeModel.logger.info("Café search started.")
        let made = Task { () -> Result<[NearbyPlace], Error> in
            do {
                return .success(try await search.search(kind: .coffeeShop, around: position, radiusMeters: radius))
            } catch {
                return .failure(error)
            }
        }
        cafeSearchTask = made
        return made
    }

    /// What the café search gave for the list: the cafés within the distance on (not a place the roaster search found
    /// too) and the line for under the switch.
    private struct CafeOutcome {
        var places: [NearbyPlace] = []
        var note: NearMeCafeNote?
    }

    /// The coffee houses to add to the list: within the distance on, not a place the roaster search found too. A failed
    /// search is never swallowed: it is dropped (so the next switch asks again) and named by the note.
    private func cafes(around position: NearbyCoordinate, distance shown: Vocabulary.RoasterRadius, excluding roasterPlaces: [NearbyPlace]) async -> CafeOutcome {
        guard includesCafes, let task = cafeSearch(around: position) else { return CafeOutcome() }
        switch await task.value {
        case .success(let places):
            let roasterIDs = Set(roasterPlaces.map(\.id))
            let kept = NearbyRules.arranged(places.filter { !roasterIDs.contains($0.id) }, radiusMeters: shown.meters, limit: Int.max)
            RoastersNearMeModel.logger.info("Café search answered: \(places.count, privacy: .public) found, \(kept.count, privacy: .public) listed.")
            return CafeOutcome(places: kept, note: kept.isEmpty ? .noneFound : nil)
        case .failure(let error):
            if cafeSearchTask == task {
                cafeSearchTask = nil
            }
            RoastersNearMeModel.logger.error("Café search failed: \(RoastersNearMeModel.outcomeWord(error), privacy: .public).")
            return CafeOutcome(note: .failed)
        }
    }

    /// One word for a failed search, for the log only (no place, no position).
    nonisolated static func outcomeWord(_ error: Error) -> String {
        switch error {
        case NearbySearchError.failure(.offline): return "offline"
        case NearbySearchError.failure(.throttled): return "throttled"
        case NearbySearchError.failure(.unavailable): return "unavailable"
        case is CancellationError: return "cancelled"
        default: return "other"
        }
    }

    nonisolated static let logger = Logger(subsystem: "Cupmark", category: "NearMe")

    /// Arranges what is held for the distance on now. Only the newest arranging writes the phase.
    /// Whether an arranging may still write: not cancelled, the distance unchanged and no newer arranging started.
    private func isCurrent(_ generation: Int, _ shown: Vocabulary.RoasterRadius) -> Bool {
        !Task.isCancelled && distance == shown && generation == showGeneration
    }

    private func show() async {
        guard let held else { return }
        showGeneration += 1
        let generation = showGeneration
        let shown = distance
        var places: [NearbyPlace] = []
        var seen = Set<String>()
        var succeeded = 0
        var failed = 0
        for radius in radii(for: shown) {
            guard let search = appleSearch(radius, around: held.position) else { continue }
            guard let found = await search.value else {
                failed += 1
                continue
            }
            succeeded += 1
            places += found.filter { seen.insert($0.id).inserted }
        }
        if !isCurrent(generation, shown) { return }
        let appleOK = succeeded > 0
        let cafeOutcome = await cafes(around: held.position, distance: shown, excluding: places)
        if !isCurrent(generation, shown) { return }
        let cafeEntries = cafeOutcome.places.map(NearbyRoasterEntry.apple)
        let radius = Double(shown.meters)
        let position = held.position
        let resolved = held.resolved
        var content: NearMeContent
        switch held.catalogue {
        case .read(let reads, let table, let own):
            content = await Task.detached(priority: .userInitiated) { [places] in
                NearMeRules.arrange(reads: reads, table: table, position: position, ownCountryCode: own, radiusMeters: radius, resolved: resolved, apple: places)
            }.value
            content.note = failed > 0 ? .appleFailed : nil
            content = content.adding(cafeEntries)
        case .off:
            guard appleOK else {
                phase = search == nil ? .unavailable : .failed(.search)
                return
            }
            content = NearMeContent(within: NearbyRules.arranged(places, radiusMeters: shown.meters, limit: Int.max).map(NearbyRoasterEntry.apple), unrecognised: [], isIncomplete: false, note: coffeeDBIsOpen ? .catalogueOff : nil).adding(cafeEntries)
        case .failed(let problem):
            guard appleOK else {
                phase = .failed(.lists(problem))
                return
            }
            content = NearMeContent(within: NearbyRules.arranged(places, radiusMeters: shown.meters, limit: Int.max).map(NearbyRoasterEntry.apple), unrecognised: [], isIncomplete: false, note: .catalogueFailed).adding(cafeEntries)
        }
        if !isCurrent(generation, shown) { return }
        cafeNote = includesCafes ? cafeOutcome.note : nil
        phase = .loaded(content)
    }
}
