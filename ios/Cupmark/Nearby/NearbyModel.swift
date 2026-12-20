import Foundation
import Observation

/// The state of the nearby section on the title screen (M2-T73b). Reads the choices, asks for the
/// position only after a tap on the tile's button (M14-T8), runs the two searches and holds the answer in memory for the screen only:
/// nothing is stored on disk, kept for the next launch or sent anywhere.
@MainActor
@Observable
final class NearbyModel {
    private(set) var section: NearbySectionState = .hidden
    private(set) var roasters: NearbyStripContent = .searching
    private(set) var coffeeShops: NearbyStripContent = .searching
    /// The tiles of the roaster strip: Apple Maps places and CoffeeDB roasters, mixed (M7-T122). `roasters` is the
    /// state of Apple's search alone.
    private(set) var roasterEntries: [NearbyRoasterEntry] = []
    /// A search is running (M14-T48): Apple's searches have not answered yet. The CoffeeDB read beside them does not
    /// count: its tiles join the strip when they come, and a slow read must not hold the strip back.
    private(set) var isSearching = false
    /// Counts the times a search ended. `isSearching` can go true and back to false between two draws of the
    /// title screen (a fast answer), so a view that watches only `isSettled` can miss the end; this number always moves.
    private(set) var settledCount = 0

    /// The CoffeeDB side of the roaster strip; nil without an API client. Set by the title screen before it appears.
    @ObservationIgnored var catalogue: NearbyRoasterDirectory?

    /// Whether the roaster strip is on the screen: not once a search worked and neither source has a roaster.
    var showsRoasters: Bool { section == .strips && (roasters.isShown || !roasterEntries.isEmpty) }
    /// Whether the coffee shop strip is on the screen: the same.
    var showsCoffeeShops: Bool { section == .strips && coffeeShops.isShown }
    /// Whether the nearby section shows anything: not when both strips are empty (M2-T89).
    var showsStrips: Bool { showsRoasters || showsCoffeeShops }
    /// Whether what the section shows is final for now (M14-T48): no search is running, or there are no strips.
    var isSettled: Bool { section != .strips || !isSearching }

    let settings: NearbySettingsModel
    @ObservationIgnored private let makeLocation: @MainActor () -> NearbyLocationProviding
    /// Made at the first `screenAppeared()`, never earlier: a `ShelfScreen` that is only built (the onboarding
    /// gate evaluates its content) must not make a `CLLocationManager`, whose creation reports the status and
    /// would show the prompt over onboarding.
    @ObservationIgnored private var locationProvider: NearbyLocationProviding?
    @ObservationIgnored private var hasAppeared = false
    @ObservationIgnored private let searcher: NearbyPlaceSearching
    @ObservationIgnored private let now: () -> Date
    @ObservationIgnored private var task: Task<Void, Never>?
    @ObservationIgnored private var catalogueTask: Task<Void, Never>?
    /// Apple's roaster results of the last search, without those the coffee shop strip has taken.
    @ObservationIgnored private var applePool: [NearbyPlace] = []
    /// CoffeeDB's answer for the last search.
    @ObservationIgnored private var directoryRead: (read: NearbyDirectoryRead, position: NearbyCoordinate, radius: Int, resolved: [String: NearbyCoordinate])?
    /// Where the CoffeeDB read of the running search is (M14-T48).
    @ObservationIgnored private var catalogueState = CatalogueState.none
    /// Apple's searches of the running search have answered.
    @ObservationIgnored private var appleAnswered = false
    /// Counts the searches: a task of an older search must not write into a newer one's state.
    @ObservationIgnored private var generation = 0
    @ObservationIgnored private let catalogueDeadline: Duration

    private enum CatalogueState {
        /// No CoffeeDB side (no client), or not asked yet.
        case none
        case pending
        case read
        case failed
    }
    /// What the strips on screen were searched with, to search again only when it changed or got old.
    @ObservationIgnored private var searched: (roaster: Vocabulary.RoasterRadius, shop: Vocabulary.CoffeeShopRadius, at: Date)?

    /// The CoffeeDB read of one search counts as failed after this; the strip is then Apple's alone.
    static let catalogueDeadline: Duration = .seconds(10)

    /// A search older than this is made again when the title screen comes back.
    static let refreshInterval: TimeInterval = 10 * 60

    init(
        settings: NearbySettingsModel,
        makeLocation: @escaping @MainActor () -> NearbyLocationProviding,
        search: NearbyPlaceSearching,
        now: @escaping () -> Date = Date.init,
        catalogueDeadline: Duration = NearbyModel.catalogueDeadline
    ) {
        self.catalogueDeadline = catalogueDeadline
        self.settings = settings
        self.makeLocation = makeLocation
        self.searcher = search
        self.now = now
    }

    private var location: NearbyLocationProviding {
        if let locationProvider {
            return locationProvider
        }
        let made = makeLocation()
        made.onAuthorizationChange = { [weak self] _ in
            guard let self, self.hasAppeared else { return }
            self.update()
        }
        locationProvider = made
        return made
    }

    /// The title screen is shown (or shown again): applies the choices and the known permission, and searches
    /// when the position is allowed. It never asks (M14-T8): the prompt is the button's.
    func screenAppeared() {
        hasAppeared = true
        update()
    }

    /// The permission tile's button, the only place the system prompt comes from (M14-T8): shown while the
    /// status is not determined; the Settings link is the view's, for a refusal. The flag records that the prompt
    /// was shown once.
    func requestAuthorization() {
        guard NearbySectionState.shouldAsk(isShown: settings.isShown, authorization: location.authorization, tapped: true) else {
            return
        }
        settings.hasAskedForLocation = true
        location.requestWhenInUseAuthorization()
    }

    func stop() {
        task?.cancel()
        task = nil
        catalogueTask?.cancel()
        catalogueTask = nil
        if isSearching { settledCount += 1 }
        isSearching = false
    }

    private func update() {
        // The known status only: nothing is asked and no position is read while it is not allowed.
        let authorization = location.authorization
        section = NearbySectionState.make(isShown: settings.isShown, authorization: authorization)
        guard section == .strips else {
            stop()
            searched = nil
            return
        }
        if let searched,
           searched.roaster == settings.roasterRadius,
           searched.shop == settings.coffeeShopRadius,
           now().timeIntervalSince(searched.at) < NearbyModel.refreshInterval {
            return
        }
        search()
    }

    private func search() {
        task?.cancel()
        catalogueTask?.cancel()
        applePool = []
        directoryRead = nil
        // The same choices searched again because the last search got old (M14-T48): the strips keep what they show
        // until the new answer is in, so the screen does not fall back to "searching" and jump. Other choices, or a
        // strip that failed, start from "searching" as before.
        let keepsShown = searched.map { last in
            last.roaster == settings.roasterRadius && last.shop == settings.coffeeShopRadius
        } ?? false
        let roasterRadius = settings.roasterRadius
        let shopRadius = settings.coffeeShopRadius
        searched = (roasterRadius, shopRadius, now())
        generation += 1
        let searchGeneration = generation
        isSearching = true
        appleAnswered = false
        catalogueState = .none
        if !keepsShown || NearbyModel.isFailed(roasters) || NearbyModel.isFailed(coffeeShops) {
            roasterEntries = []
            roasters = .searching
            coffeeShops = .searching
        }
        let location = self.location
        let searcher = searcher
        task = Task { [weak self] in
            let position: NearbyCoordinate
            do {
                position = try await location.currentCoordinate()
            } catch {
                if !Task.isCancelled {
                    self?.finish(roasters: .failed(.unavailable), coffeeShops: .failed(.unavailable))
                }
                return
            }
            if Task.isCancelled { return }
            self?.readCatalogue(around: position, radiusMeters: roasterRadius.meters, generation: searchGeneration)
            async let roasterResult = NearbyModel.run(searcher, .roaster, position, roasterRadius.meters)
            async let shopResult = NearbyModel.run(searcher, .coffeeShop, position, shopRadius.meters)
            let (roasterAnswer, shopAnswer) = await (roasterResult, shopResult)
            if Task.isCancelled || self?.generation != searchGeneration { return }
            let strips = NearbyStripContent.makePair(
                roasters: roasterAnswer,
                roasterRadiusMeters: roasterRadius.meters,
                coffeeShops: shopAnswer,
                coffeeShopRadiusMeters: shopRadius.meters
            )
            let pool = NearbyModel.pool(roasterAnswer, roasterRadius.meters, shopAnswer, shopRadius.meters)
            self?.finish(roasters: strips.roasters, coffeeShops: strips.coffeeShops, applePool: pool)
            await self?.mix()
        }
    }

    /// CoffeeDB, beside Apple's search: whatever goes wrong (off, offline, 429, 503, no answer within the deadline) leaves
    /// the strip as Apple has it.
    private func readCatalogue(around position: NearbyCoordinate, radiusMeters: Int, generation searchGeneration: Int) {
        guard let catalogue else { return }
        catalogueState = .pending
        let deadline = catalogueDeadline
        catalogueTask?.cancel()
        let reading = Task { [weak self] in
            let read = try? await catalogue.read(around: position, radiusMeters: Double(radiusMeters))
            guard !Task.isCancelled, let self, self.generation == searchGeneration else {
                return
            }
            guard let read else {
                self.catalogueFailed()
                return
            }
            self.directoryRead = (read, position, radiusMeters, [:])
            await self.mix()
            guard !Task.isCancelled, self.generation == searchGeneration else { return }
            self.catalogueState = .read
            self.updateSearching()
            let resolved = await catalogue.resolveTowns(reads: read.reads, table: read.table, ownCountryCode: read.ownCountryCode)
            guard !resolved.isEmpty, !Task.isCancelled, self.generation == searchGeneration else { return }
            self.directoryRead = (read, position, radiusMeters, resolved)
            await self.mix()
        }
        catalogueTask = reading
        // The deadline: a read that is not in by then is cancelled and counts as failed.
        Task { [weak self] in
            try? await Task.sleep(for: deadline)
            guard let self, self.generation == searchGeneration, self.catalogueState == .pending, !reading.isCancelled else { return }
            reading.cancel()
            self.catalogueFailed()
        }
    }

    /// Mixes what both sources gave so far (M7-T121).
    private func mix() async {
        guard let held = directoryRead else { return }
        let pool = applePool
        let entries = await Task.detached(priority: .userInitiated) {
            NearMeRules.arrange(
                reads: held.read.reads, table: held.read.table, position: held.position,
                ownCountryCode: held.read.ownCountryCode, radiusMeters: Double(held.radius),
                resolved: held.resolved, apple: pool, limit: NearbyRules.maximumPlaces
            ).within
        }.value
        // A newer search, or an Apple answer that arrived meanwhile, mixes again itself.
        guard !Task.isCancelled, directoryRead != nil, pool == applePool else { return }
        roasterEntries = entries
    }

    /// Apple's roasters that the coffee shop strip has not taken (the Apple-only rule of M2-T89), for matching.
    private nonisolated static func pool(
        _ roasters: Result<[NearbyPlace], NearbySearchError>,
        _ roasterRadius: Int,
        _ shops: Result<[NearbyPlace], NearbySearchError>,
        _ shopRadius: Int
    ) -> [NearbyPlace] {
        guard case .success(let found) = roasters else { return [] }
        var shopPlaces: [NearbyPlace] = []
        if case .success(let places) = shops { shopPlaces = places }
        let kept = NearbyRules.arrangedStrips(roasters: found, roasterRadiusMeters: roasterRadius, coffeeShops: shopPlaces, coffeeShopRadiusMeters: shopRadius, limit: Int.max).roasters
        let keptNames = Set(kept.map { NearbyRules.normalizedName($0.name) })
        let moved = Set(NearbyRules.arranged(found, radiusMeters: roasterRadius, limit: Int.max).map { NearbyRules.normalizedName($0.name) }).subtracting(keptNames)
        return found.filter { !moved.contains(NearbyRules.normalizedName($0.name)) }
    }

    private func finish(roasters: NearbyStripContent, coffeeShops: NearbyStripContent, applePool: [NearbyPlace] = []) {
        self.applePool = applePool
        if case .places(let places) = roasters {
            // At once, with the CoffeeDB tiles added by `mix()`; without them these are the strip. While a refresh's
            // CoffeeDB read is still out, the mixed tiles on screen stay until `mix()` replaces them (M14-T48).
            if directoryRead == nil, catalogueState != .pending || roasterEntries.isEmpty {
                roasterEntries = places.map(NearbyRoasterEntry.apple)
            }
        } else if directoryRead == nil, catalogueState != .pending {
            roasterEntries = []
        }
        self.roasters = roasters
        self.coffeeShops = coffeeShops
        appleAnswered = true
        updateSearching()
        // A failed search is tried again the next time the screen appears.
        if case .failed = roasters { searched = nil }
        if case .failed = coffeeShops { searched = nil }
    }

    /// The CoffeeDB read failed (off, offline, 429, 503): the strip is Apple's alone.
    private func catalogueFailed() {
        catalogueState = .failed
        if directoryRead == nil, appleAnswered {
            if case .places(let places) = roasters {
                roasterEntries = places.map(NearbyRoasterEntry.apple)
            } else {
                roasterEntries = []
            }
        }
        updateSearching()
    }

    private func updateSearching() {
        let wasSearching = isSearching
        isSearching = !appleAnswered
        if wasSearching && !isSearching { settledCount += 1 }
    }

    private static func isFailed(_ content: NearbyStripContent) -> Bool {
        if case .failed = content {
            return true
        }
        return false
    }

    private nonisolated static func run(
        _ searcher: NearbyPlaceSearching,
        _ kind: NearbyKind,
        _ position: NearbyCoordinate,
        _ radius: Int
    ) async -> Result<[NearbyPlace], NearbySearchError> {
        do {
            return .success(try await searcher.search(kind: kind, around: position, radiusMeters: radius))
        } catch let error as NearbySearchError {
            return .failure(error)
        } catch {
            return .failure(.failure(.unavailable))
        }
    }
}
