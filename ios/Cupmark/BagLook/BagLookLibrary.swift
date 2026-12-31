import CryptoKit
import Foundation
import Observation
import UIKit

/// Which photo a look is made from: the first source of the bag screen's package photo.
enum BagLookSource {
    /// What names the photo in the cache: the contents of the own photo (so another photo under the same file name is
    /// another source), or the id of the catalogue picture.
    static func key(of source: BagPackagePhotoSource, ownData: Data?) -> String {
        switch source {
        case .own:
            let digest = SHA256.hash(data: ownData ?? Data())
            let hex: String = digest.map { byte in String(format: "%02x", byte) }.joined()
            return "own:\(hex)"
        case .catalogue(let id):
            return "catalogue:\(id.rawValue)"
        case .shop:
            let digest = SHA256.hash(data: ownData ?? Data())
            let hex: String = digest.map { byte in String(format: "%02x", byte) }.joined()
            // Shop pictures are read as complete product photos; "v2" makes earlier looks again.
            return "shop:v2:\(hex)"
        }
    }
}

/// The looks of one store's bags: read from the cache or made from the photo, one at a time and off the main
/// actor, and held in memory for the shelf and the bag screen, which only draw them.
@MainActor
@Observable
final class BagLookLibrary {
    /// The looks to draw, by the bag's local id. A bag without one looks as always.
    private(set) var looks: [UUID: BagLook] = [:]
    /// The whole picture of a catalogue coffee's bag whose look has no front, is a fallback or is poor, by the
    /// bag's local id: drawn on the stock bag, in memory only (ADR 0072).
    private(set) var photos: [UUID: CGImage] = [:]
    /// The bags whose look is still being made: the bag shows its silhouette meanwhile. Published in the
    /// same groups as the looks (`madeBatch`).
    private(set) var making: Set<UUID> = []
    /// The pop-in key of each bag's look, `picture:<image id>` for a catalogue picture and the source key otherwise.
    /// Not observed: it is read with the look, which is published.
    @ObservationIgnored private var popKeys: [UUID: String] = [:]
    /// The look, its whole picture and the making flag of each bag, published together: a bag is ready for its
    /// pop-in in the same group as its label or picture, never for one of them.
    @ObservationIgnored private let madeBatch = LookBatch<UUID, BagMade>()

    @ObservationIgnored private weak var store: AccountStore?
    @ObservationIgnored private let files: BagLookStore?
    @ObservationIgnored private let maker: BagLookMaker
    /// The source key each bag was last settled with.
    @ObservationIgnored private var keys: [UUID: String] = [:]
    /// The source keys whose work could not run this time: not tried again until `retryFailed()`, so a save or a page
    /// of the shelf repeats no work.
    @ObservationIgnored private var failed: Set<String> = []
    /// How many times the work could not run for each source key in this session. It survives `retryFailed()`:
    /// after `BagLookMaker.couldNotRunLimit` tries the key is given up for the session, the maker is not run for it
    /// again, and the stock bag is kept until the next start.
    @ObservationIgnored private(set) var couldNotRunCount: [String: Int] = [:]
    /// The source keys whose picture did not load, with the time from which a refresh asks again: the
    /// pictures may be switched off on the server and come on later, with the app still open. One request per key and
    /// pause at most, so nothing loops.
    @ObservationIgnored private var loadRetries: [String: Date] = [:]
    @ObservationIgnored private let now: () -> Date
    /// How long a picture that did not load is left alone.
    static let loadRetryPause: TimeInterval = 60
    /// The bags waiting for their look, the first one next. A bag on screen is moved to the front (`prioritize`) and
    /// stays in the queue until its look is settled, so a cancelled work round loses nothing.
    @ObservationIgnored private var queue: [UUID] = []
    @ObservationIgnored private var worker: Task<Void, Never>?
    /// Counts the work rounds, so a round that ends does not clear the worker of a newer one.
    @ObservationIgnored private var generation = 0
    /// Set by `pauseWork()` (the app went to the background): no new round starts until `refresh` again.
    @ObservationIgnored private var paused = false
    @ObservationIgnored private var client: APIClient?
    @ObservationIgnored private var isStopped = false
    /// Asks whether CoffeeDB may be asked for this person (paid access, ADR 0093 point 4); set by the title screen. Nil asks
    /// nothing and counts as open (tests and screens without the rule). While it answers no, a bag of a catalogue coffee
    /// keeps its stock bag: no read of the coffee, no picture, no kept look.
    @ObservationIgnored var coffeeDBIsOpen: (@MainActor () async -> Bool)?
    /// The kept looks of catalogue pictures, nil when the switch is off (the App Store build) or for a store
    /// without one. Read before any network read; written only for a finished look.
    @ObservationIgnored private let catalogueCache: CatalogueBagLookCache?
    /// The catalogue coffees whose answer was read again after a 404 for their picture: at most once per coffee
    /// for the session, so nothing loops.
    @ObservationIgnored private var rereadCoffees: Set<String> = []
    /// The whole pictures decoded for the shelf, by picture id: two bags of one coffee share one decode. Memory
    /// only, ends with the store.
    @ObservationIgnored private var shelfPictures: [String: CGImage] = [:]
    /// The longest side of a whole picture on the shelf: a shelf bag is small on screen.
    static let shelfPhotoPixelSize = 320

    init(
        store: AccountStore,
        files: BagLookStore?,
        maker: BagLookMaker,
        now: @escaping () -> Date = { Date() },
        catalogueCache: CatalogueBagLookCache? = nil
    ) {
        self.store = store
        self.files = files
        self.maker = maker
        self.now = now
        self.catalogueCache = catalogueCache
        // The look, its picture and the making flag are published in one group.
        madeBatch.onFlush = { [weak self] changes in
            self?.applyMade(changes)
        }
    }

    /// What the bag shows now, or what waits for the next group: one value for the look, its picture and the
    /// making flag, so they are read together.
    private func made(_ entry: UUID) -> BagMade {
        // The published state is read first, and always: a view that draws the bag while a change waits in the
        // batch must still depend on the observed properties, or the flush that publishes the change redraws nothing and
        // the bag stays as the silhouette it was drawn as.
        let published = BagMade(look: looks[entry], photo: photos[entry], making: making.contains(entry))
        if let pending = madeBatch.pendingChange(for: entry), let value = pending {
            return value
        }
        return published
    }

    /// Changes what the bag waits for in the next group, from what it shows or waits for now.
    private func change(_ entry: UUID, _ edit: (inout BagMade) -> Void) {
        var value = made(entry)
        edit(&value)
        madeBatch.set(entry, value)
    }

    /// Whether the bag's look is still being made: a silhouette, not a stock bag, is drawn meanwhile.
    func isMaking(_ entry: UUID) -> Bool {
        made(entry).making
    }

    /// The pop-in key of the bag's look. Known from the moment the bag is queued: until its look's key
    /// is known, the bag's own key, so a second view of the bag while it is made does not reveal it again.
    func popKey(of entry: UUID) -> String? {
        if let key = popKeys[entry] {
            return key
        }
        return isMaking(entry) ? "queued:\(entry.uuidString)" : nil
    }

    /// The pop-in source of a bag: its key and whether its look is being made.
    func popIn(of entry: UUID, marker: String? = nil) -> BagPopInSource {
        BagPopInSource(key: popKey(of: entry), making: isMaking(entry), marker: marker)
    }

    func look(of entry: UUID) -> BagLook? {
        // A look (or its removal) that waits for the coalesced publish is already the answer.
        made(entry).look
    }

    /// The whole picture to draw on the stock bag of `entry`, nil when its look is drawn.
    func photo(of entry: UUID) -> CGImage? {
        made(entry).photo
    }

    /// Brings the looks of `entries` up to date, in their order. Returns at once; `waitUntilIdle()` waits.
    /// `client` loads a catalogue picture, only for a bag without an own photo and without a kept result.
    /// `first` are the bags on screen: their looks are made before the others.
    func refresh(_ entries: [UUID], client: APIClient?, first: [UUID] = []) {
        guard !isStopped, files != nil else {
            return
        }
        if let client {
            self.client = client
        }
        paused = false
        for entry in entries where !queue.contains(entry) {
            queue.append(entry)
            // A bag with a picture to read or make is being made from now; a bag without one never shows a ghost, and
            // one that shows the shop's picture keeps it while its coffee's picture is asked for again.
            guard hasPicture(entry), !keepsShopLook(entry) else {
                continue
            }
            // A look the session already made for the bag's picture is shown at once: the bag is drawn finished
            // in its first frame, with no ghost and no second reveal, as a bag that was made earlier in the session is.
            if let ready = sessionLook(of: entry) {
                // Already settled with this picture: nothing to publish again, so a refresh causes no redraw.
                if keys[entry] != ready.key {
                    publish(ready.look, photo: ready.photo, key: ready.key, for: entry, popKey: ready.popKey, immediately: true)
                }
                continue
            }
            change(entry) { $0.making = true }
        }
        prioritize(first)
        startWorkerIfIdle()
    }

    /// Whether the bag has a picture its look can be made from: an own photo, or a catalogue coffee.
    private func hasPicture(_ entry: UUID) -> Bool {
        guard let store else {
            return false
        }
        if BagPackagePhotoSource.candidates(ofShelfEntry: entry, in: store).first != nil {
            return true
        }
        return BagLookLibrary.catalogueCoffeeID(of: entry, in: store) != nil
    }

    /// The look (or whole picture) the session already made for a bag's catalogue coffee: the coffee's answer
    /// held for this session gives its picture id, and the page or a card's look for that picture is taken over. Nothing
    /// is read. Nil for a bag with a photo of its own (its look comes from the file), a coffee without a held answer or
    /// picture, or a picture no page or card made a look for in this session.
    private func sessionLook(of entry: UUID) -> (look: BagLook?, photo: CGImage?, key: String, popKey: String)? {
        guard let store, BagPackagePhotoSource.candidates(ofShelfEntry: entry, in: store).first == nil else {
            return nil
        }
        guard
            let coffeeID = BagLookLibrary.catalogueCoffeeID(of: entry, in: store),
            let imageID = store.catalogueSession.coffee(coffeeID)?.imageId
        else {
            return nil
        }
        let key = "coffee:\(coffeeID)"
        let popKey = "picture:\(imageID)"
        if let look = store.catalogueSession.madeLook(pictureID: imageID) {
            return (look, nil, key, popKey)
        }
        if let photo = store.catalogueSession.madePhoto(pictureID: imageID) {
            return (nil, photo, key, popKey)
        }
        return nil
    }

    /// Puts the bags of `entries` that wait for a look first, in their order: the bags on screen.
    func prioritize(_ entries: [UUID]) {
        guard !isStopped else {
            return
        }
        queue = BagLookLibrary.prioritized(queue, first: entries)
    }

    /// The queue with the bags of `first` that wait in it moved to the front, in their order; the rest keep theirs.
    nonisolated static func prioritized(_ queue: [UUID], first: [UUID]) -> [UUID] {
        var front: [UUID] = []
        for entry in first where queue.contains(entry) && !front.contains(entry) {
            front.append(entry)
        }
        return front + queue.filter { !front.contains($0) }
    }

    /// The app went to the background: the round in progress is cancelled and no new one starts. A bag's
    /// picture that was being read is not a failure; it is read again at the next `refresh`, which is the return.
    func pauseWork() {
        paused = true
        worker?.cancel()
    }

    private func startWorkerIfIdle() {
        guard worker == nil, !queue.isEmpty, !paused, !isStopped else {
            return
        }
        generation += 1
        let round = generation
        worker = Task { [weak self] in
            await self?.work(round)
        }
    }

    /// Lets the next `refresh` try again what failed: when the app comes to the foreground (a new start has a new
    /// library).
    func retryFailed() {
        failed = []
        loadRetries = [:]
        // The could-not-run count is not reset here: it lasts the session, as `NewTodayLooks.gaveUp` does.
    }

    func waitUntilIdle() async {
        // A round that a pause cancelled may be followed by one a refresh started: both are waited for.
        while let current = worker {
            await current.value
        }
        // What the round made is shown now, not after the coalescing pause.
        madeBatch.flush()
    }

    /// The store was closed (sign-out, account deletion): nothing more is made or written.
    ///
    /// Returns the work round in progress, nil when none runs. It is cancelled but may still be in a file read, a
    /// picture's making or the kept catalogue look's write (detached tasks it waits for), and it holds the store while it
    /// runs: account deletion waits for it before it removes the files (`SyncHost.waitUntilClosedStoresEnded`, ADR 0031).
    @discardableResult
    func stop() -> Task<Void, Never>? {
        isStopped = true
        queue = []
        let round = worker
        worker?.cancel()
        madeBatch.cancel()
        looks = [:]
        photos = [:]
        shelfPictures = [:]
        keys = [:]
        making = []
        popKeys = [:]
        BagPopInLedger.shared.clear()
        return round
    }

    private func work(_ round: Int) async {
        while !isStopped, !Task.isCancelled, let entry = queue.first {
            await settle(entry)
            // A cancelled round leaves the bag queued: the next round settles it.
            if Task.isCancelled {
                break
            }
            // Settled: a look that was published cleared the flag already; a bag that got no look (a failure waiting for
            // its retry, no picture) is no longer being made, so it shows its stock bag and no ghost.
            change(entry) { $0.making = false }
            if let index = queue.firstIndex(of: entry) {
                queue.remove(at: index)
            }
        }
        if round == generation {
            worker = nil
        }
        madeBatch.flush()
        // A round cancelled by `pauseWork` leaves its bags queued; a refresh that came meanwhile starts the next one here.
        startWorkerIfIdle()
    }

    private func forget(_ entry: UUID) {
        keys[entry] = nil
        popKeys[entry] = nil
        let shown = made(entry)
        if shown.look != nil || shown.photo != nil {
            change(entry) { value in
                value.look = nil
                value.photo = nil
            }
        }
    }

    /// Publishes a group of changes of the looks, the whole pictures and the making flags in one assignment each:
    /// a bag's look and its picture are never shown one without the other.
    private func applyMade(_ changes: [UUID: BagMade?]) {
        guard !isStopped else {
            return
        }
        var nextLooks = looks
        var nextPhotos = photos
        var nextMaking = making
        for (entry, value) in changes {
            let made = value ?? BagMade()
            nextLooks[entry] = made.look
            nextPhotos[entry] = made.photo
            if made.making {
                nextMaking.insert(entry)
            } else {
                nextMaking.remove(entry)
            }
        }
        looks = nextLooks
        photos = nextPhotos
        making = nextMaking
    }

    private func settle(_ entry: UUID) async {
        guard let store, let files else {
            return
        }
        // Only the first source, as the bag screen shows it: a poor own photo does not fall back to another picture.
        guard let source = BagPackagePhotoSource.candidates(ofShelfEntry: entry, in: store).first else {
            // The kept look of a shop picture stays for a catalogue coffee's bag that falls back to it.
            if BagPackagePhotoSource.shopFallback(ofShelfEntry: entry, in: store) == nil {
                files.remove(entry)
            }
            await settleCatalogueCoffee(entry, in: store)
            return
        }
        await settle(entry, source: source, files: files)
    }

    /// Makes or reads the look of `entry` from `source`: the first source of the bag, or the shop's picture a catalogue
    /// coffee without a picture falls back to (ADR 0124 point 4).
    private func settle(_ entry: UUID, source: BagPackagePhotoSource, files: BagLookStore) async {
        var ownData: Data?
        if let url = source.file {
            ownData = await Task.detached(priority: .utility) { try? Data(contentsOf: url) }.value
        }
        let key = BagLookSource.key(of: source, ownData: ownData)
        if keys[entry] == key {
            return
        }
        // Another photo than before: the old pictures would show the wrong package.
        forget(entry)
        if failed.contains(key) || gaveUp(key) {
            return
        }
        if let retryAt = loadRetries[key], now() < retryAt {
            return
        }
        let kept = await Task.detached(priority: .utility) { () -> (BagLookRecord, BagLook?)? in
            guard let record = files.record(of: entry), record.source == key else {
                return nil
            }
            return (record, BagLook(record))
        }.value
        if let kept {
            publish(kept.1, key: key, for: entry)
            return
        }
        var data = ownData
        if case .catalogue(let id) = source {
            guard let client else {
                // Nothing was asked: a later refresh with a client does.
                return
            }
            do {
                data = try await client.catalogueImage(id)
                loadRetries[key] = nil
            } catch {
                // Not for good: the picture may be there later. The next refresh after the pause asks again.
                loadRetries[key] = now().addingTimeInterval(BagLookLibrary.loadRetryPause)
                return
            }
        }
        guard let data else {
            // The own file could not be read: nothing was asked, tried again at the next refresh.
            return
        }
        let maker = maker
        let completePicture = if case .shop = source { true } else { false }
        // UI tests only: the pause runs before the work gate, per picture, in parallel with other pictures' pauses.
        #if DEBUG
        await BagLookUITestPause.pause()
        #endif
        let made = await BagLookWorkGate.shared.run { () -> (run: BagLookRun, look: BagLook?) in
            let run = maker.run(from: data, source: key, completePicture: completePicture)
            guard let record = run.record else {
                return (run, nil)
            }
            return (run, BagLook(record))
        }
        guard let record = made.run.record else {
            noteCouldNotRun(key)
            return
        }
        // Written here, on the main actor, only while the bag and its photo are still the same: never after the bag
        // was removed or the store closed.
        guard !isStopped, isCurrent(key, of: entry) else {
            return
        }
        files.write(record, for: entry)
        publish(made.look, key: key, for: entry)
    }

    /// The work for `key` could not run: tried again after the pause, and after `couldNotRunLimit` tries it is
    /// given up for the session: `gaveUp` stops the maker for it, even after `retryFailed()`.
    private func noteCouldNotRun(_ key: String) {
        let tries = (couldNotRunCount[key] ?? 0) + 1
        couldNotRunCount[key] = tries
        if tries >= BagLookMaker.couldNotRunLimit {
            failed.insert(key)
        } else {
            loadRetries[key] = now().addingTimeInterval(BagLookLibrary.loadRetryPause)
        }
    }

    /// Whether the work for `key` could not run `couldNotRunLimit` times this session.
    private func gaveUp(_ key: String) -> Bool {
        (couldNotRunCount[key] ?? 0) >= BagLookMaker.couldNotRunLimit
    }

    // MARK: - A bag of a catalogue coffee

    /// The catalogue coffee of a stored bag without an own photo, nil for any other bag.
    private static func catalogueCoffeeID(of entry: UUID, in store: AccountStore) -> String? {
        guard
            let stored = try? store.shelfEntry(localID: entry),
            stored.syncState != .pendingDelete,
            store.bagLabelPhotoFile(ofShelfEntry: entry) == nil
        else {
            return nil
        }
        return stored.bean?.catalogueCoffeeID
    }

    /// A bag added from a roaster's list (a CoffeeDB coffee) has no own photo and no Open Food Facts picture, so
    /// it would wear the stock bag while the same coffee's card and page show its package. It gets the package too. Its
    /// look is made the way a card's is (`NewTodayLooks`): from the coffee's picture, read through our API, in memory only.
    /// Nothing of the picture or the look is written (ADR 0072: no CoffeeDB picture on the device's disk), and the store
    /// keeps no picture id: the id comes from the coffee's answer held for this session (at most 24 hours), else from one
    /// read of the coffee (`GET /catalogue_coffees/{id}`). A coffee without a picture, a failed read, the pictures switched
    /// off or a poor look leave the stock bag; a failed read is asked again after the pause, a refusal (no access, the
    /// coffee gone) and a poor look only after `retryFailed()`. A good look the coffee page or a card made for the same
    /// picture in this session is taken over first, with no read.
    ///
    /// A bag added from a deal wears the shop's picture instead of the stock bag whenever the coffee's cannot be shown
    /// (ADR 0124 point 4); a later refresh that gets the coffee's picture takes over.
    private func settleCatalogueCoffee(_ entry: UUID, in store: AccountStore) async {
        if await !showCatalogueCoffee(entry, in: store), !Task.isCancelled, !isStopped {
            _ = await settleShopFallback(entry, in: store)
        }
    }

    /// False when the coffee's picture cannot be shown now.
    private func showCatalogueCoffee(_ entry: UUID, in store: AccountStore) async -> Bool {
        guard let coffeeID = BagLookLibrary.catalogueCoffeeID(of: entry, in: store) else {
            forget(entry)
            return true
        }
        if let isOpen = coffeeDBIsOpen, await !isOpen() {
            // No paid access: the stock bag, with nothing of CoffeeDB on it (or the shop's picture of a bag added from a
            // deal, ADR 0124). A later refresh asks again.
            if await !settleShopFallback(entry, in: store) {
                forget(entry)
            }
            return true
        }
        let key = "coffee:\(coffeeID)"
        if keys[entry] == key {
            return true
        }
        // The look kept from the last 24 hours is shown at once, before any network read.
        if let kept = await keptCatalogueLook(coffeeID: coffeeID) {
            forget(entry)
            // Shown in this frame: a kept look is finished at first draw, with no ghost and no pop.
            publish(kept.look, photo: kept.photo, key: key, for: entry, popKey: "picture:\(kept.imageID)", immediately: true)
            return true
        }
        // The shop's picture, once shown, stays until the coffee's is there.
        if !showsShopLook(entry) || BagPackagePhotoSource.shopFallback(ofShelfEntry: entry, in: store) == nil {
            forget(entry)
        }
        if failed.contains(key) || gaveUp(key) {
            return false
        }
        if let retryAt = loadRetries[key], now() < retryAt {
            return false
        }
        guard let client, let coffeeResource = ResourceID(coffeeID) else {
            // Nothing was asked: a later refresh with a client does.
            return false
        }
        let session = store.catalogueSession
        var detail = session.coffee(coffeeID)
        if detail == nil {
            do {
                let read = try await client.getCatalogueCoffee(coffeeResource)
                session.hold(read)
                detail = read
            } catch APIError.notFound, APIError.entitlementRequired, APIError.unauthorized {
                // Not for this session: the coffee is gone, or the account has no access to the catalogue.
                failed.insert(key)
                return false
            } catch {
                loadRetries[key] = now().addingTimeInterval(BagLookLibrary.loadRetryPause)
                return false
            }
        }
        loadRetries[key] = nil
        guard var imageID = detail?.imageId else {
            // The coffee has no picture: the shop's picture of a bag added from a deal (ADR 0124), else the stock bag,
            // settled until the next start.
            if await !settleShopFallback(entry, in: store) {
                publish(nil, key: key, for: entry)
            }
            return true
        }
        // The look the coffee page or a "New today" card made for this picture in this session is the bag's
        // look: the same package, with no second read of the picture. A second read can fail where the first did not
        // (the server keeps a picture copy for 24 hours, a daily cap pauses reads), and a failed read left the stock bag
        // while the page showed the package. The page's whole picture is taken over the same way, with its look
        // when there is one, else the stock bag.
        if let madeOnPage = session.madeLook(pictureID: imageID) {
            publish(madeOnPage, key: key, for: entry, popKey: "picture:\(imageID)")
            return true
        }
        if let pagePhoto = session.madePhoto(pictureID: imageID) {
            publish(nil, photo: pagePhoto, key: key, for: entry, popKey: "picture:\(imageID)")
            return true
        }
        let loader = session.pictures(reading: client)
        var data = await loader.data(for: imageID)
        if data == nil, !Task.isCancelled, loader.isUnknown(imageID), !rereadCoffees.contains(coffeeID) {
            // The picture id the held answer gave is gone on the server (its copy expires after 24 hours): the
            // coffee is read once more for a fresh id, and the picture is asked for once more. Once per coffee and session.
            rereadCoffees.insert(coffeeID)
            session.forgetCoffee(coffeeID)
            do {
                let fresh = try await client.getCatalogueCoffee(coffeeResource)
                session.hold(fresh)
                if let freshID = fresh.imageId {
                    imageID = freshID
                    data = await loader.data(for: freshID)
                }
            } catch APIError.notFound, APIError.entitlementRequired, APIError.unauthorized {
                // Refused as a first read is: not for this session.
                failed.insert(key)
                return false
            } catch {
                // The re-read did not run to an answer (cancelled, or the network): it does not count, so the next try reads
                // again.
                rereadCoffees.remove(coffeeID)
                if !Task.isCancelled {
                    loadRetries[key] = now().addingTimeInterval(BagLookLibrary.loadRetryPause)
                }
                return false
            }
        }
        guard let data else {
            // Cancelled while the picture was read: no failure, the next refresh asks at once.
            if !Task.isCancelled {
                loadRetries[key] = now().addingTimeInterval(BagLookLibrary.loadRetryPause)
            }
            return false
        }
        let maker = maker
        let pixels = BagLookLibrary.shelfPhotoPixelSize
        // The whole picture is kept where the bag has no front to show, or the look is a fallback or poor: the
        // stock bag then carries the whole picture, as a "New today" card and the coffee page do. Only the finished look
        // shows it, never a stand-in while the look is made (a ghost outline with shimmer waits instead).
        // UI tests only: the pause runs before the work gate, per picture, in parallel with other pictures' pauses.
        #if DEBUG
        await BagLookUITestPause.pause()
        #endif
        let made = await BagLookWorkGate.shared.run { () -> (run: BagLookRun, look: BagLook?, photo: CGImage?, photoData: Data?) in
            let run = maker.run(from: data, source: key)
            guard let record = run.record else {
                return (run, nil, nil, nil)
            }
            let look = BagLook(record)
            let whole = look == nil || look?.label == nil || look?.isFallback == true
            let photo = whole ? BagLookMaker.decode(data, maxPixelSize: pixels) : nil
            let photoData = photo.flatMap { BagLookMaker.encode($0, as: .jpeg) }
            return (run, look, photo, photoData)
        }
        if let photo = made.photo {
            shelfPictures[imageID] = photo
        }
        guard made.run.record != nil else {
            noteCouldNotRun(key)
            return false
        }
        // Only while the bag is still this coffee's and has no own photo: never after it was removed or the store closed.
        guard !isStopped, BagLookLibrary.catalogueCoffeeID(of: entry, in: store) == coffeeID else {
            return true
        }
        // Kept for 24 hours: the next start shows it at once. Written only while the bag is still this coffee's.
        if let catalogueCache, let record = made.run.record {
            let kept = CatalogueBagLookEntry(
                coffeeID: coffeeID,
                imageID: imageID,
                savedAt: now(),
                record: record,
                photo: made.photoData
            )
            await Task.detached(priority: .utility) { catalogueCache.write(kept) }.value
        }
        guard let look = made.look, look.label != nil, !look.isFallback else {
            // A poor, fallback or colours-only look: the stock bag with the whole picture. A poor look (no look at
            // all) is not tried again this session, as before; the picture stays on the bag.
            publish(nil, photo: made.photo, key: key, for: entry, popKey: "picture:\(imageID)")
            if made.look == nil {
                failed.insert(key)
            }
            return true
        }
        publish(look, key: key, for: entry, popKey: "picture:\(imageID)")
        return true
    }

    /// A bag of a catalogue coffee that shows no picture of the coffee takes the shop's picture it was added with from a
    /// deal (ADR 0124 point 4). False when it has none.
    private func settleShopFallback(_ entry: UUID, in store: AccountStore) async -> Bool {
        guard let files, let shop = BagPackagePhotoSource.shopFallback(ofShelfEntry: entry, in: store) else {
            return false
        }
        await settle(entry, source: shop, files: files)
        return true
    }

    /// A catalogue coffee's bag that wears the shop's picture while the coffee's cannot be shown.
    private func keepsShopLook(_ entry: UUID) -> Bool {
        guard showsShopLook(entry), let store else {
            return false
        }
        return BagLookLibrary.catalogueCoffeeID(of: entry, in: store) != nil
    }

    private func showsShopLook(_ entry: UUID) -> Bool {
        keys[entry]?.hasPrefix("shop:") == true
    }

    /// The kept look of a catalogue coffee, read off the main actor. Nil when none is kept (or the switch is off).
    private func keptCatalogueLook(coffeeID: String) async -> (look: BagLook?, photo: CGImage?, imageID: String)? {
        guard let cache = catalogueCache else {
            return nil
        }
        let pixels = BagLookLibrary.shelfPhotoPixelSize
        return await Task.detached(priority: .utility) { () -> (look: BagLook?, photo: CGImage?, imageID: String)? in
            guard let entry = cache.entry(for: coffeeID) else {
                return nil
            }
            let shown = entry.shown(maxPixelSize: pixels)
            return (shown.look, shown.photo, entry.imageID)
        }.value
    }

    /// Whether `key` still names the bag's photo. The own photo is read again, as another photo keeps the file name;
    /// on the main actor (a small file), so nothing changes between this and the write.
    private func isCurrent(_ key: String, of entry: UUID) -> Bool {
        guard let store, let source = BagPackagePhotoSource.candidates(ofShelfEntry: entry, in: store).first
            ?? BagPackagePhotoSource.shopFallback(ofShelfEntry: entry, in: store) else {
            return false
        }
        var ownData: Data?
        if let url = source.file {
            ownData = try? Data(contentsOf: url)
        }
        return BagLookSource.key(of: source, ownData: ownData) == key
    }

    /// Publishes the settled look of a bag. `popKey` names the look for the pop-in; the source key by default.
    /// `immediately` shows it in this frame instead of at the next group (a kept look, which must not show a ghost first).
    private func publish(_ look: BagLook?, photo: CGImage? = nil, key: String, for entry: UUID, popKey: String? = nil, immediately: Bool = false) {
        guard !isStopped else {
            return
        }
        keys[entry] = key
        popKeys[entry] = popKey ?? key
        // The look, its picture and the end of the making go out in one group.
        change(entry) { value in
            value.look = look
            value.photo = photo
            value.making = false
        }
        if immediately {
            madeBatch.flush()
        }
    }

    /// The own photo of `entry` was written again: its look is made again at the next refresh.
    func photoChanged(of entry: UUID) {
        forget(entry)
    }
}

extension BagLookMaker {
    /// The app's maker: the system's requests and the shelf's bag art.
    @MainActor
    static func app(vision: PackageVision) -> BagLookMaker {
        let black = UIImage(named: Theme.Art.bagBlack)?.cgImage
        let cream = UIImage(named: Theme.Art.bagCream)?.cgImage
        return BagLookMaker(
            vision: vision,
            art: { isBlack in isBlack ? black : cream },
            labelAspect: HomeSceneLayout.photoLabelAspect
        )
    }
}

extension AccountStore {
    /// The looks of this store's bags, one library per store.
    @MainActor
    var bagLookLibrary: BagLookLibrary {
        if let lookLibrary {
            return lookLibrary
        }
        let library = BagLookLibrary(store: self, files: bagLooks, maker: .app(vision: packageVision), catalogueCache: catalogueBagLooks)
        lookLibrary = library
        return library
    }
}
