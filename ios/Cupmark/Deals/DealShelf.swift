import Foundation

// Which bags of the deals are shown (ADR 0122). Pure, so it is tested without a view.

/// One bag on a shelf with the deal it belongs to.
struct DealShelfItem: Identifiable, Equatable {
    let deal: API.Deal
    let bag: API.DealBag

    var id: API.PlacementId { bag.placementId }
}

enum DealShelf {
    /// The most bags of one deal, and of the title screen's shelf.
    static let limit = 12

    /// False once the "Valid until" day has passed.
    static func isCurrent(_ deal: API.Deal, at now: Date) -> Bool {
        guard let validUntil = deal.validUntil, let today = API.CalendarDate.utcDay(of: now) else {
            return true
        }
        return validUntil >= today
    }

    /// The deal's bags that may be drawn: a bag's id that no link may be built from, or a picture id that is none of the
    /// server's, leaves the bag out.
    static func bags(of deal: API.Deal) -> [DealShelfItem] {
        let usable = (deal.bags ?? []).filter { bag in
            bag.placementId.hasPrefix("awinp_") && PlacementEventBatcher.isPlacementID(bag.placementId) && ResourceID(bag.imageId) != nil
        }
        return usable.prefix(limit).map { bag in DealShelfItem(deal: deal, bag: bag) }
    }

    /// The title screen's bags: the deals take turns in the server's order, at most `limit`.
    static func turns(_ deals: [API.Deal], limit: Int = DealShelf.limit) -> [DealShelfItem] {
        let queues = deals.map { deal in bags(of: deal) }
        var items: [DealShelfItem] = []
        var seen = Set<API.PlacementId>()
        for turn in 0..<(queues.map(\.count).max() ?? 0) {
            for queue in queues where turn < queue.count && items.count < limit {
                if seen.insert(queue[turn].id).inserted {
                    items.append(queue[turn])
                }
            }
        }
        return items
    }

    static func imageIDs(of deals: [API.Deal]) -> Set<String> {
        Set(deals.flatMap { deal in bags(of: deal).map(\.bag.imageId) })
    }
}
