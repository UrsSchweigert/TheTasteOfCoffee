import Foundation
import SwiftData

// The A to Z sections and the recents of the roaster and coffee lists (M14-T32 a). The sectioning is pure, so tests call it with
// any names. There is no search field (invariant 1): the rail of letters and the recents replace it. The names are
// CoffeeDB text, held for the session; nothing here is stored, sent or logged.

/// A section of a roaster or coffee list under one index letter.
struct CataloguePickSection<Item: Identifiable & Sendable>: Identifiable, Sendable {
    /// An uppercase letter without diacritics, or `PickListSections.otherLetter`.
    let letter: String
    var items: [Item]

    var id: String { letter }
}

enum CataloguePickSections {
    /// A list shorter than this shows no rail of letters: a few rows need no index.
    static let minimumItemsForIndex = 20
    /// The most recent coffees one list shows at its top.
    static let recentLimit = 3

    /// The list item that a rail letter scrolls to.
    static func anchorID(_ letter: String) -> String {
        "pick-letter-" + letter
    }

    /// Whether a list of `itemCount` items has a rail and, with it, at least two letters to jump between.
    static func showsIndex(itemCount: Int, letterCount: Int) -> Bool {
        itemCount >= minimumItemsForIndex && letterCount >= 2
    }

    /// `items` sorted by name (case and diacritics ignored, in `locale`; the id breaks ties) and split by index letter.
    /// Only letters that occur get a section; names that do not start with a letter go to `#`, which comes last.
    static func sections<Item: Identifiable & Sendable>(
        _ items: [Item],
        name: (Item) -> String,
        locale: Locale
    ) -> [CataloguePickSection<Item>] where Item.ID == String {
        let sorted = items.sorted { lhs, rhs in
            let order = name(lhs).compare(name(rhs), options: [.caseInsensitive, .diacriticInsensitive], range: nil, locale: locale)
            if order == .orderedSame {
                return lhs.id < rhs.id
            }
            return order == .orderedAscending
        }
        var result: [CataloguePickSection<Item>] = []
        for item in sorted {
            let letter = PickListSections.indexLetter(for: name(item), locale: locale)
            if let index = result.firstIndex(where: { section in section.letter == letter }) {
                result[index].items.append(item)
            } else {
                result.append(CataloguePickSection(letter: letter, items: [item]))
            }
        }
        if let other = result.firstIndex(where: { section in section.letter == PickListSections.otherLetter }) {
            result.append(result.remove(at: other))
        }
        return result
    }

    /// The sections of a list long enough for a rail (`minimumItemsForIndex`), else nil: a short list stays plain, with no
    /// letter rows.
    static func indexedSections<Item: Identifiable & Sendable>(
        _ items: [Item],
        name: (Item) -> String,
        locale: Locale
    ) -> [CataloguePickSection<Item>]? where Item.ID == String {
        guard items.count >= minimumItemsForIndex else {
            return nil
        }
        return sections(items, name: name, locale: locale)
    }

    /// The coffee ids to show as recents, newest first, each once, from `(id, usedAt)` pairs of the stored beans.
    static func recentIDs(from uses: [(id: String, usedAt: Date)]) -> [String] {
        var seen = Set<String>()
        var ids: [String] = []
        for use in uses.sorted(by: { lhs, rhs in lhs.usedAt == rhs.usedAt ? lhs.id < rhs.id : lhs.usedAt > rhs.usedAt }) where seen.insert(use.id).inserted {
            ids.append(use.id)
        }
        return ids
    }

    /// The items of the list named by `recentIDs`, in that order, at most `limit`. An id the list no longer offers is
    /// dropped (a coffee the roaster stopped selling is not a recent).
    static func recents<Item: Identifiable & Sendable>(
        among items: [Item],
        recentIDs: [String],
        limit: Int = recentLimit
    ) -> [Item] where Item.ID == String {
        let byID = Dictionary(items.map { ($0.id, $0) }, uniquingKeysWith: { first, _ in first })
        return Array(recentIDs.compactMap { byID[$0] }.prefix(max(limit, 0)))
    }
}

extension AccountStore {
    /// The catalogue coffees the person used for a bag, newest first (M14-T32 a): every stored bean that was made from a
    /// catalogue coffee and has a live shelf entry (one not waiting to be deleted), ordered by the newest such entry. A
    /// bean with no live entry is not a recent. Read from the local store as it is; nothing new is kept, and nothing
    /// leaves the device.
    func recentCatalogueCoffeeIDs() -> [String] {
        let beans = (try? context.fetch(FetchDescriptor<StoredBean>(
            predicate: #Predicate<StoredBean> { bean in bean.catalogueCoffeeID != nil }
        ))) ?? []
        let uses = beans.compactMap { bean -> (id: String, usedAt: Date)? in
            let live = bean.shelfEntries.filter { entry in entry.syncState != .pendingDelete }
            guard let id = bean.catalogueCoffeeID, let usedAt = live.map(\.createdAt).max() else {
                return nil
            }
            return (id, usedAt)
        }
        return CataloguePickSections.recentIDs(from: uses)
    }
}
