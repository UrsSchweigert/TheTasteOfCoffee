import Foundation

// Which bags of the deals are shown (ADR 0122). Pure, so it is tested without a view.

/// One bag on a shelf with the deal it belongs to.
struct DealShelfItem: Identifiable, Equatable {
    let deal: API.Deal
    let bag: API.DealBag

    var id: API.PlacementId { bag.placementId }
    /// What the deal's title says it saves, in percent; nil for no saving.
    var saving: Double? { DealShelf.saving(in: deal.title) }
}

/// The bags of the title screen's two shelves (ADR 0122 addendum). On a screen's slot, nil is a shelf without room.
struct DealShelves: Equatable {
    var deals: [DealShelfItem]?
    /// The "Roaster of the month" shelf, the bags of one deal.
    var highlight: [DealShelfItem]?
}

enum DealShelf {
    /// The most bags of one deal in the Deals list.
    static let limit = 12
    /// The most bags of the title screen's shelf.
    static let titleLimit = 3

    /// The saving a deal's title states, in percent. Nil without a percentage, with an "up to" wording or a range, and
    /// with two different percentages (which one holds for a bag is not known). A content share such as "100% Arabica"
    /// is no saving.
    static func saving(in title: String) -> Double? {
        let text = title.lowercased()
        let upTo = /\b(bis\s+zu|up\s+to)\b|\bbis\s*[-−–]?\s*\d+([.,]\d+)?\s*%|\d\s*%?\s*[-–]\s*\d+([.,]\d+)?\s*%/
        guard text.firstMatch(of: upTo) == nil else {
            return nil
        }
        var found = Set<Double>()
        for match in text.matches(of: /(\d+(?:[.,]\d+)?)\s*%/) {
            let rest = text[match.range.upperBound...]
            guard rest.prefixMatch(of: /[\s-]*(arabica|robusta|koffeinfrei|entkoffeiniert|decaf|caffeine)/) == nil,
                let value = Double(match.output.1.replacing(",", with: ".")), value > 0, value < 100
            else {
                continue
            }
            found.insert(value)
        }
        return found.count == 1 ? found.first : nil
    }

    /// The deal behind the "Roaster of the month" shelf: the oldest (the server's order) with bags whose title says so.
    static func highlightDeal(_ deals: [API.Deal]) -> API.Deal? {
        deals.first { deal in
            !bags(of: deal).isEmpty
                && ["röster des monats", "roaster of the month"].contains { words in
                    deal.title.range(of: words, options: .caseInsensitive) != nil
                }
        }
    }

    /// Both shelves of the title screen. The highlighted deal's bags are not on the deals shelf.
    static func shelves(_ deals: [API.Deal]) -> (deals: [DealShelfItem], highlight: [DealShelfItem]) {
        let picked = highlightDeal(deals)
        let highlight = picked.map { deal in Array(bags(of: deal).prefix(titleLimit)) } ?? []
        let taken = Set(picked.map { deal in bags(of: deal).map(\.id) } ?? [])
        let others = title(deals.filter { deal in deal.placementId != picked?.placementId })
        return (others.filter { item in !taken.contains(item.id) }, highlight)
    }

    /// The deals shelf's bags: the highest saving first, bags of deals without one last; deals with the same saving
    /// take turns in the server's order.
    static func title(_ deals: [API.Deal]) -> [DealShelfItem] {
        let savings = deals.map { deal in saving(in: deal.title) }
        let ranks: [Double?] = Set(savings.compactMap { $0 }).sorted(by: >).map { $0 } + [nil]
        var items: [DealShelfItem] = []
        var seen = Set<API.PlacementId>()
        for rank in ranks {
            let group = zip(deals, savings).filter { $0.1 == rank }.map(\.0)
            for item in turns(group, limit: titleLimit) where items.count < titleLimit && seen.insert(item.id).inserted {
                items.append(item)
            }
        }
        return items
    }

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

    /// The deals' bags, the deals taking turns in the server's order, at most `limit`.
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
