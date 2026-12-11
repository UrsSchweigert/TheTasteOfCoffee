import CoreGraphics
import Foundation
import Observation

/// The bag looks of the "New today" cards (M7-T108): a card whose coffee has a picture is drawn as a bag that looks
/// like that package, made by the shelf's own maker (`BagLookMaker`, M2-T156) from the coffee's picture.
///
/// - Memory only: the looks live as long as the session (`CatalogueSession`), like the pictures they are made from
///   (ADR 0072: the app does not keep a CoffeeDB picture). Nothing is written to the look cache, the store, the outbox
///   or an export, and a card is not a bag.
/// - A card always shows the coffee's picture once it is read (M7-T111, owner 2026-12-08 "Photo on the bag"): the
///   front cut from it as the bag's label; where no front can be cut, the whole picture where the label is, on the
///   bag in the package's colour; where the look is poor (the maker finds no package or no colours), the whole
///   picture on the stock bag. `photo(for:)` is that whole picture, kept only for these two cases.
/// - A card shows the bare stock bag only while its picture loads, when it has none and when the picture cannot be
///   read. It never shows the cup placeholder.
/// - A picture that did not load, or work that could not run, is tried again when the card next appears, at the
///   earliest `retryPause` later; a poor look is remembered and not made again. One load per picture at a time.
/// - The coffee page (`CatalogueCoffeePageScreen`) draws its bag from the same looks, so the card and the page it
///   opens show the same bag and the picture is read once.
/// Waits for background work at most `limit` (M14-T57): the Highlight decides which cards it shows when the work is done
/// or the limit has passed, whichever comes first. The work itself goes on after the limit.
enum HomeLookWait {
    @MainActor
    static func wait(for work: Task<Void, Never>, within limit: Duration) async {
        let (stream, continuation) = AsyncStream<Void>.makeStream()
        let watcher = Task {
            await work.value
            continuation.yield(())
            continuation.finish()
        }
        let timer = Task {
            try? await Task.sleep(for: limit)
            continuation.yield(())
            continuation.finish()
        }
        for await _ in stream {
            break
        }
        watcher.cancel()
        timer.cancel()
    }
}

@MainActor
@Observable
final class NewTodayLooks {
    typealias ReadPicture = @MainActor (String) async -> Data?

    static let retryPause: TimeInterval = 60

    /// The whole picture on a bag is at most this many pixels on its longest side: enough for the coffee page's bag.
    static let photoPixelSize = 640

    /// The looks to draw, by the picture's id.
    private(set) var looks: [String: BagLook] = [:]
    /// The whole pictures to put on a bag, by the picture's id: only where the look has no front or is poor.
    private(set) var photos: [String: CGImage] = [:]

    @ObservationIgnored private let maker: BagLookMaker
    @ObservationIgnored private let now: () -> Date
    /// Pictures that give no look: drawn with the stock art, not worked on again.
    /// The pictures whose look settled as poor (observed: the Highlight re-draws when one settles, M14-T58).
    private var poor: Set<String> = []
    @ObservationIgnored private var retryAt: [String: Date] = [:]
    @ObservationIgnored private var loading: Set<String> = []
    /// The looks and photos made since the last publish: shown once for a group, not once per look (M14-T56).
    @ObservationIgnored private let looksBatch = LookBatch<String, BagLook>()
    @ObservationIgnored private let photosBatch = LookBatch<String, CGImage>()

    init(maker: BagLookMaker, now: @escaping () -> Date = { Date() }) {
        self.maker = maker
        self.now = now
        looksBatch.onFlush = { [weak self] changes in
            self?.applyLooks(changes)
        }
        photosBatch.onFlush = { [weak self] changes in
            self?.applyPhotos(changes)
        }
    }

    /// Shows the looks made so far at once (the coalescing pause is not waited for).
    func flushPending() {
        looksBatch.flush()
        photosBatch.flush()
    }

    private func applyLooks(_ changes: [String: BagLook?]) {
        var next = looks
        for (id, look) in changes {
            next[id] = look
        }
        looks = next
    }

    private func applyPhotos(_ changes: [String: CGImage?]) {
        var next = photos
        for (id, photo) in changes {
            next[id] = photo
        }
        photos = next
    }

    /// What the card draws: the look of its picture once made, else the stock art of its place in the section.
    func choice(for card: NewTodayCard) -> BagGraphicChoice {
        choice(imageID: card.imageID, art: card.artName)
    }

    /// The whole picture the card's bag carries where its label is; nil where the front is on the bag, and before
    /// the picture is read.
    func photo(for card: NewTodayCard) -> CGImage? {
        photo(imageID: card.imageID)
    }

    /// The same for any coffee with a picture (the coffee page): its look, else the stock art `art`.
    func choice(imageID: String?, art: String) -> BagGraphicChoice {
        BagGraphicChoice.choose(look: imageID.flatMap { id in looks[id] }, art: art)
    }

    func photo(imageID: String?) -> CGImage? {
        imageID.flatMap { id in photos[id] }
    }

    /// Whether the card is still usable on the Highlight (M14-T58): it has a good look, or its look is still pending. A
    /// card is out only once it has settled as unusable: no picture at all, or a poor look (no image the maker can read).
    /// A pending look (not yet made, or made later) keeps the card, drawn as the stock bag with its name until the look comes.
    func isUsable(_ card: NewTodayCard) -> Bool {
        guard let imageID = card.imageID else {
            return false
        }
        if looks[imageID] != nil {
            return true
        }
        return !poor.contains(imageID)
    }

    /// The first `limit` usable cards of `candidates`, in their order: a removed card is replaced by the next candidate.
    /// Observed state (not a one-time decision): a look that settles later changes what the section shows.
    func visible(_ candidates: [NewTodayCard], limit: Int) -> [NewTodayCard] {
        Array(candidates.filter(isUsable).prefix(max(0, limit)))
    }

    /// Makes the look of `imageID` unless it is there, known to be poor, being made, or failed less than
    /// `retryPause` ago. `read` gives the picture's bytes (the session's picture loader), nil when it cannot.
    func load(_ imageID: String?, read: ReadPicture?) async {
        guard let imageID, let read, looks[imageID] == nil, looksBatch.pendingChange(for: imageID) == nil, !poor.contains(imageID), !loading.contains(imageID) else {
            return
        }
        if let wait = retryAt[imageID], now() < wait {
            return
        }
        loading.insert(imageID)
        defer {
            loading.remove(imageID)
        }
        guard let data = await read(imageID) else {
            // A load cancelled while the picture was read (the row went off screen, the bag's task restarted) is not a
            // failure: the next appearance asks at once (owner, 2026-12-10).
            if !Task.isCancelled {
                retryAt[imageID] = now().addingTimeInterval(NewTodayLooks.retryPause)
            }
            return
        }
        let maker = maker
        // One look at a time for the whole app, off the main actor (M14-T56).
        let made = await BagLookWorkGate.shared.run { () -> (hasRun: Bool, look: BagLook?, photo: CGImage?) in
            guard let record = maker.make(from: data, source: "picture:\(imageID)") else {
                return (false, nil, nil)
            }
            let look = BagLook(record)
            // The whole picture is kept only where the bag has no front to show (M7-T111).
            let photo = look?.label == nil ? BagLookMaker.decode(data, maxPixelSize: NewTodayLooks.photoPixelSize) : nil
            return (true, look, photo)
        }
        guard made.hasRun else {
            // The work could not run (a system request failed): tried again later.
            retryAt[imageID] = now().addingTimeInterval(NewTodayLooks.retryPause)
            return
        }
        retryAt[imageID] = nil
        photosBatch.set(imageID, made.photo)
        if let look = made.look {
            looksBatch.set(imageID, look)
        } else {
            poor.insert(imageID)
        }
    }
}
