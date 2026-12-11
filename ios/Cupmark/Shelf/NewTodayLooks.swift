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
///   picture on the stock bag. `photo(for:)` is that whole picture, kept only for these two cases. A fallback look
///   (M7-T152: no package outline, the whole picture is the label on a bag in its colour) is drawn like a look, but
///   it counts as poor for the Highlight: hidden there and reported as poor.
/// - A card shows the bare stock bag only while its picture loads, when it has none and when the picture cannot be
///   read. It never shows the cup placeholder.
/// - A picture that did not load, or work that could not run, is tried again when the card next appears, at the
///   earliest `retryPause` later; a poor look is remembered and not made again. One load per picture at a time.
/// - The coffee page (`CatalogueCoffeePageScreen`) draws its bag from the same looks, so the card and the page it
///   opens show the same bag and the picture is read once.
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

    /// Pictures whose look settled as unusable: the picture could not be read or gives no good look (M7-T146). A pending
    /// picture is in no set. Observable, so a card of the Highlight that is only a candidate drops out when it settles.
    private(set) var unusable: Set<String> = []
    /// Called once when a look settles by the maker: the picture's id and whether the look is good (M7-T146, reports to
    /// the server). Not called for a picture that did not load or work that could not run (M7-T149).
    @ObservationIgnored var onSettled: (@MainActor (String, Bool) -> Void)?

    @ObservationIgnored private let maker: BagLookMaker
    @ObservationIgnored private let now: () -> Date
    @ObservationIgnored private let diagnostics: BagLookDiagnostics
    /// Pictures that give no look: drawn with the stock art, not worked on again. Observable, so a Highlight card whose
    /// look turned out poor leaves the shelf as it settles (M7-T149).
    private(set) var poor: Set<String> = []
    /// Pictures whose work could not run `BagLookDiagnostics.couldNotRunLimit` times this session (M7-T154): hidden for the
    /// session on this phone, not reported (a failure says nothing about the package). Observable, so the Highlight
    /// drops the card.
    private(set) var gaveUp: Set<String> = []
    @ObservationIgnored private var couldNotRunCount: [String: Int] = [:]
    @ObservationIgnored private var retryAt: [String: Date] = [:]
    @ObservationIgnored private var loading: Set<String> = []
    /// The looks and photos made since the last publish: shown once for a group, not once per look (M14-T56).
    @ObservationIgnored private let looksBatch = LookBatch<String, BagLook>()
    @ObservationIgnored private let photosBatch = LookBatch<String, CGImage>()

    init(maker: BagLookMaker, now: @escaping () -> Date = { Date() }, diagnostics: BagLookDiagnostics = .shared) {
        self.maker = maker
        self.now = now
        self.diagnostics = diagnostics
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

    /// The pop-in source of the bag of `imageID` (M14-T60): the picture's key, and making while the picture is read or
    /// its look made. Nothing is making without a reader (no picture loader: the stock bag stays) or once settled.
    func popIn(imageID: String?, read: ReadPicture?, marker: String? = nil) -> BagPopInSource {
        guard let imageID else {
            return BagPopInSource(key: nil, making: false, marker: marker)
        }
        let making = read != nil
            && looks[imageID] == nil
            && photos[imageID] == nil
            && !unusable.contains(imageID)
            && !poor.contains(imageID)
            && !gaveUp.contains(imageID)
        return BagPopInSource(key: "picture:\(imageID)", making: making, marker: marker)
    }

    /// The cards the Highlight shows (M7-T146, M7-T149): every card at once, as any bag, except a card whose look settled
    /// as poor on this phone (it leaves the shelf, prepared or not). A candidate (`lookUnchecked`) is also left out once
    /// its look settled as unusable, or when it has no picture. A card whose look is still pending stays, and a card
    /// whose picture did not load stays as the stock bag. When every card is left out the section hides, as an empty one.
    func visible(_ cards: [NewTodayCard]) -> [NewTodayCard] {
        cards.filter { card in
            guard let imageID = card.imageID else {
                return !card.lookUnchecked
            }
            if poor.contains(imageID) || gaveUp.contains(imageID) {
                return false
            }
            guard card.lookUnchecked else {
                return true
            }
            return !unusable.contains(imageID)
        }
    }

    /// Whether the look of the picture is settled: made, or unusable.
    func isSettled(_ imageID: String?) -> Bool {
        guard let imageID else {
            return true
        }
        return looks[imageID] != nil || unusable.contains(imageID)
    }

    /// What the maker said about the picture: true for a good look (an outline and a photo label, M7-T154), false for a
    /// poor one (no outline, no label, or colours only), nil while it is pending or its picture or the work failed
    /// (M7-T149). Only a verdict is reported to the server.
    func verdict(_ imageID: String) -> Bool? {
        // Poor first: a fallback look (M7-T152) and a colours-only look (M7-T154) are drawn, and are poor verdicts.
        if poor.contains(imageID) {
            return false
        }
        guard let look = looks[imageID] else {
            return nil
        }
        return look.label != nil
    }

    /// The good look of `imageID` already made in this session (a card's or the coffee page's), shown or still waiting to
    /// be shown; nil for a poor look, a look not made yet and a picture not read. The shelf's bag takes it over (M7-T158),
    /// so the bag shows the look the page showed, with no second read of the picture.
    func madeLook(imageID: String) -> BagLook? {
        guard !poor.contains(imageID) else {
            return nil
        }
        let made: BagLook?
        if let pending = looksBatch.pendingChange(for: imageID) {
            made = pending
        } else {
            made = looks[imageID]
        }
        guard let made, made.label != nil, !made.isFallback else {
            return nil
        }
        return made
    }

    /// Makes the look of `imageID` unless it is there, known to be poor, being made, or failed less than
    /// `retryPause` ago. `read` gives the picture's bytes (the session's picture loader), nil when it cannot.
    func load(_ imageID: String?, read: ReadPicture?) async {
        guard let imageID, let read, looks[imageID] == nil, looksBatch.pendingChange(for: imageID) == nil, !poor.contains(imageID), !gaveUp.contains(imageID), !loading.contains(imageID) else {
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
                diagnostics.pictureNotRead()
                BagLookLog.shared.addNotRead(imageID: imageID)
                retryAt[imageID] = now().addingTimeInterval(NewTodayLooks.retryPause)
                // A picture that did not load says nothing about the package: not reported (M7-T149).
                settle(imageID, good: false, report: false)
            }
            return
        }
        diagnostics.pictureRead()
        let maker = maker
        // One look at a time for the whole app, off the main actor (M14-T56).
        let made = await BagLookWorkGate.shared.run { () -> (run: BagLookRun, look: BagLook?, photo: CGImage?) in
            let run = maker.run(from: data, source: "picture:\(imageID)")
            guard let record = run.record else {
                return (run, nil, nil)
            }
            let look = BagLook(record)
            // The whole picture is kept only where the bag has no front to show (M7-T111).
            let photo = look?.label == nil ? BagLookMaker.decode(data, maxPixelSize: NewTodayLooks.photoPixelSize) : nil
            return (run, look, photo)
        }
        diagnostics.made(made.run)
        // The look log (M7-T155) is written before the report, so the report can name this look.
        let failedTries = made.run.record == nil ? (couldNotRunCount[imageID] ?? 0) + 1 : 0
        BagLookLog.shared.add(imageID: imageID, run: made.run, gaveUp: failedTries >= BagLookDiagnostics.couldNotRunLimit)
        guard made.run.record != nil else {
            // The work could not run (the picture does not decode, the art is missing): tried again later, and after
            // `couldNotRunLimit` tries hidden for the session, so a card never sits raw forever (M7-T154).
            let tries = (couldNotRunCount[imageID] ?? 0) + 1
            couldNotRunCount[imageID] = tries
            if tries >= BagLookDiagnostics.couldNotRunLimit {
                gaveUp.insert(imageID)
            }
            retryAt[imageID] = now().addingTimeInterval(NewTodayLooks.retryPause)
            // Not a poor look: the maker never ran, so nothing is reported to the server (M7-T149).
            settle(imageID, good: false, report: false)
            return
        }
        retryAt[imageID] = nil
        photosBatch.set(imageID, made.photo)
        if let look = made.look {
            looksBatch.set(imageID, look)
            // A good look has an outline and a photo label (M7-T154). The fallback (M7-T152) and a colours-only look are
            // drawn, but are poor ones: hidden from the Highlight and reported as poor.
            if look.isFallback || look.label == nil {
                poor.insert(imageID)
                settle(imageID, good: false)
            } else {
                settle(imageID, good: true)
            }
        } else {
            poor.insert(imageID)
            settle(imageID, good: false)
        }
    }

    /// The whole picture the card or the page made for `imageID` in this session (M7-T161), shown or still waiting to be
    /// shown; nil when none was made. The shelf's bag takes it over with no read.
    func madePhoto(imageID: String) -> CGImage? {
        if let pending = photosBatch.pendingChange(for: imageID) {
            return pending
        }
        return photos[imageID]
    }

    /// `report` is false where the picture or the work failed: the card is held back as before, but the server is not
    /// told the package is poor, since a failed read must not flip a coffee's flag (M7-T149).
    private func settle(_ imageID: String, good: Bool, report: Bool = true) {
        if good {
            unusable.remove(imageID)
        } else {
            unusable.insert(imageID)
        }
        if report {
            onSettled?(imageID, good)
        }
    }
}
