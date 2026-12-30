import Foundation
import Observation

/// One opening of the Deals list: `GET /deals` once, held only as long as the screen.
@MainActor
@Observable
final class DealsListModel {
    enum State: Equatable {
        case idle
        case loading
        case loaded([API.Deal])
        case empty
        case failed
    }

    private(set) var state = State.idle
    @ObservationIgnored private let batcher: PlacementEventBatcher?
    @ObservationIgnored private let pictures: DealPictures?
    @ObservationIgnored private let now: @Sendable () -> Date

    init(batcher: PlacementEventBatcher?, pictures: DealPictures? = nil, now: @escaping @Sendable () -> Date = { Date() }) {
        self.batcher = batcher
        self.pictures = pictures
        self.now = now
    }

    /// Reads the list, once. While the offers answer does not allow offers (ADR 0113) nothing is asked and nothing
    /// shows. A deal whose id breaks the contract's pattern is left out, since no address is built from it.
    func load(reader: (any DealsReading)?, offers: OffersState) async {
        guard state == .idle else {
            return
        }
        guard OfferCardKind.dealsEntry.isShown(in: offers) else {
            state = .empty
            return
        }
        guard let reader else {
            state = .failed
            return
        }
        state = .loading
        do {
            let listed = try await reader.listDeals().deals
            await pictures?.keepOnly(DealShelf.imageIDs(of: listed))
            let deals = listed.filter { deal in
                PlacementEventBatcher.isPlacementID(deal.placementId) && DealShelf.isCurrent(deal, at: now())
            }
            state = deals.isEmpty ? .empty : .loaded(deals)
        } catch is CancellationError {
            state = .idle
        } catch {
            state = Task.isCancelled ? .idle : .failed
        }
    }

    /// A card or a bag of the deal's shelf came on screen. Counted for the deal, never for a bag.
    func shown(_ deal: API.Deal) {
        batcher?.record(.shown, placement: deal.placementId)
    }

    /// "Open shop" was tapped: counts it and gives the address to open, the server's counted redirect
    /// (`GET /go/{placement_id}`). The app never learns the shop's own address. Nil without a server address.
    func tapped(_ deal: API.Deal, baseURL: URL?) -> URL? {
        guard let url = DealsListModel.shopURL(placement: deal.placementId, baseURL: baseURL) else {
            return nil
        }
        batcher?.record(.tapped, placement: deal.placementId)
        return url
    }

    /// "Open product" was tapped: counts a tap for the deal (never for the bag) and gives the bag's counted redirect.
    func tappedProduct(_ item: DealShelfItem, baseURL: URL?) -> URL? {
        guard let url = DealsListModel.shopURL(placement: item.bag.placementId, baseURL: baseURL) else {
            return nil
        }
        batcher?.record(.tapped, placement: item.deal.placementId)
        return url
    }

    nonisolated static func shopURL(placement: API.PlacementId, baseURL: URL?) -> URL? {
        guard let baseURL, PlacementEventBatcher.isPlacementID(placement) else {
            return nil
        }
        return baseURL.appendingPathComponent("go").appendingPathComponent(placement)
    }
}

extension API.Deal {
    /// The short text when it says more than the title, else nil: merchants often send the same sentence in both.
    /// Letter case, surrounding and repeated whitespace and punctuation at the end do not count as a difference.
    var addedShortText: String? {
        let text = API.Deal.comparable(shortText)
        return text.isEmpty || text == API.Deal.comparable(title) ? nil : shortText
    }

    /// Only sentence punctuation is cut from the end: a "%" or a currency sign there carries meaning.
    private static func comparable(_ text: String) -> String {
        let endMarks: Set<Character> = [".", ",", ";", ":", "!", "?", "…", "·", "-", "–", "—"]
        var words = text.folding(options: .caseInsensitive, locale: nil)
            .split(whereSeparator: \.isWhitespace)
            .joined(separator: " ")[...]
        while let last = words.last, last.isWhitespace || endMarks.contains(last) {
            words = words.dropLast()
        }
        return String(words)
    }
}
