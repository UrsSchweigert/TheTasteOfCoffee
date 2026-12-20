import Foundation

extension ExploreCoffee {
    /// The coffees of the shelf for Explore (M4-T25): one per server bean, in the store's order (latest purchase
    /// first), with the title the shelf shows. A bag whose bean the server does not know yet (a pending bean) is left
    /// out. Read here, in the shelf, so Explore itself never touches the store.
    @MainActor
    static func list(from store: AccountStore, vocabulary: VocabularyStore, language: VocabularyLanguage) -> [ExploreCoffee] {
        guard let entries = try? store.shelfEntries() else {
            return []
        }
        let averages = (try? store.shelfAverages(of: entries)) ?? [:]
        var seen: Set<String> = []
        var result: [ExploreCoffee] = []
        for entry in entries {
            guard let beanID = entry.bean?.serverID, !seen.contains(beanID) else {
                continue
            }
            seen.insert(beanID)
            let title = ShelfBeanSummary(bag: entry).title(vocabulary: vocabulary, language: language)
            let shown = averages[entry.localID]
            result.append(ExploreCoffee(beanID: beanID, title: title, ownRating: (shown?.product ?? shown?.bag)?.mean))
        }
        return result
    }
}
