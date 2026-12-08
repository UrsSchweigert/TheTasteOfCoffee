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
    @ObservationIgnored private var poor: Set<String> = []
    @ObservationIgnored private var retryAt: [String: Date] = [:]
    @ObservationIgnored private var loading: Set<String> = []

    init(maker: BagLookMaker, now: @escaping () -> Date = { Date() }) {
        self.maker = maker
        self.now = now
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

    /// Makes the look of `imageID` unless it is there, known to be poor, being made, or failed less than
    /// `retryPause` ago. `read` gives the picture's bytes (the session's picture loader), nil when it cannot.
    func load(_ imageID: String?, read: ReadPicture?) async {
        guard let imageID, let read, looks[imageID] == nil, !poor.contains(imageID), !loading.contains(imageID) else {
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
            retryAt[imageID] = now().addingTimeInterval(NewTodayLooks.retryPause)
            return
        }
        let maker = maker
        let made = await Task.detached(priority: .utility) { () -> (hasRun: Bool, look: BagLook?, photo: CGImage?) in
            guard let record = maker.make(from: data, source: "picture:\(imageID)") else {
                return (false, nil, nil)
            }
            let look = BagLook(record)
            // The whole picture is kept only where the bag has no front to show (M7-T111).
            let photo = look?.label == nil ? BagLookMaker.decode(data, maxPixelSize: NewTodayLooks.photoPixelSize) : nil
            return (true, look, photo)
        }.value
        guard made.hasRun else {
            // The work could not run (a system request failed): tried again later.
            retryAt[imageID] = now().addingTimeInterval(NewTodayLooks.retryPause)
            return
        }
        retryAt[imageID] = nil
        photos[imageID] = made.photo
        if let look = made.look {
            looks[imageID] = look
        } else {
            poor.insert(imageID)
        }
    }
}
