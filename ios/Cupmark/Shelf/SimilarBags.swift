import Foundation

extension SimilarBag {
    /// The person's rated bags for "Beans like yours", read from the local store: each bag's own mean overall, the
    /// attributes in use for it, the flavour notes picked on its rated brews and the roaster the session knows. Bags
    /// without a rated brew are left out. Reads only; nothing leaves the phone.
    @MainActor
    static func list(from store: AccountStore) -> (bags: [SimilarBag], roasterNames: [String: String]) {
        guard let entries = try? store.shelfEntries(), let brews = try? store.brewsNewestFirst() else {
            return ([], [:])
        }
        let averages = (try? store.shelfAverages(of: entries)) ?? [:]
        var notes: [UUID: [Vocabulary.FlavourNote]] = [:]
        for brew in brews where brew.syncState != .pendingDelete {
            guard let entryID = brew.shelfEntry?.localID, let rating = brew.shownRating else {
                continue
            }
            for note in rating.knownFlavourNotes where !(notes[entryID] ?? []).contains(note) {
                notes[entryID, default: []].append(note)
            }
        }
        var bags: [SimilarBag] = []
        var names: [String: String] = [:]
        for entry in entries {
            guard let mean = averages[entry.localID]?.bag?.mean else {
                continue
            }
            let rows = BeanAttributeRow.effective(override: entry.attributeOverrideIDs, beanRows: ShelfBeanSummary(entry.bean).attributes)
            func value(_ field: BeanAttributeField) -> String? {
                rows.first { row in row.field == field }?.valueID
            }
            var roaster: API.Roaster?
            if let beanID = entry.bean?.serverID {
                roaster = store.catalogueSession.roaster(ofBean: beanID)
            }
            if let roaster {
                names[roaster.roasterId] = roaster.name
            }
            bags.append(SimilarBag(
                meanScore: mean,
                roasterID: roaster?.roasterId,
                catalogueCoffeeID: entry.bean?.catalogueCoffeeID,
                origin: value(.origin).flatMap { Vocabulary.Origin(rawValue: $0) },
                process: value(.process).flatMap { Vocabulary.Process(rawValue: $0) },
                roastLevel: value(.roastLevel).flatMap { Vocabulary.RoastLevel(rawValue: $0) },
                flavourNotes: notes[entry.localID] ?? []
            ))
        }
        return (bags, names)
    }
}

extension SimilarCoffeesSource {
    /// The source of a signed-in account: its store, and the roaster route of its API client when there is one.
    @MainActor
    static func live(store: AccountStore, client: APIClient?) -> SimilarCoffeesSource {
        SimilarCoffeesSource(
            bags: { SimilarBag.list(from: store) },
            read: client.map { client in
                { @Sendable roasterID in
                    try await client.roasterCoffeesResult(roasterID, limit: SimilarCoffeesModel.pageLimit)
                }
            },
            session: store.catalogueSession
        )
    }
}
