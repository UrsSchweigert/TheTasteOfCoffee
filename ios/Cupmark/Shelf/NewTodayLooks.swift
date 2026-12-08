import Foundation
import Observation

/// The bag looks of the "New today" cards (M7-T108): a card whose coffee has a picture is drawn as a bag that looks
/// like that package, made by the shelf's own maker (`BagLookMaker`, M2-T156) from the coffee's picture.
///
/// - Memory only: the looks live as long as the session (`CatalogueSession`), like the pictures they are made from
///   (ADR 0072: the app does not keep a CoffeeDB picture). Nothing is written to the look cache, the store, the outbox
///   or an export, and a card is not a bag.
/// - A card shows the stock bag while its picture loads, when it has none, when the picture cannot be read and when
///   the look is poor (the maker finds no package or no colours). It never shows the cup placeholder.
/// - A picture that did not load, or work that could not run, is tried again when the card next appears, at the
///   earliest `retryPause` later; a poor look is remembered and not made again. One load per picture at a time.
@MainActor
@Observable
final class NewTodayLooks {
    typealias ReadPicture = @MainActor (String) async -> Data?

    static let retryPause: TimeInterval = 60

    /// The looks to draw, by the picture's id.
    private(set) var looks: [String: BagLook] = [:]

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
        BagGraphicChoice.choose(look: card.imageID.flatMap { id in looks[id] }, art: card.artName)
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
        let made = await Task.detached(priority: .utility) { () -> (hasRun: Bool, look: BagLook?) in
            guard let record = maker.make(from: data, source: "picture:\(imageID)") else {
                return (false, nil)
            }
            return (true, BagLook(record))
        }.value
        guard made.hasRun else {
            // The work could not run (a system request failed): tried again later.
            retryAt[imageID] = now().addingTimeInterval(NewTodayLooks.retryPause)
            return
        }
        retryAt[imageID] = nil
        if let look = made.look {
            looks[imageID] = look
        } else {
            poor.insert(imageID)
        }
    }
}
