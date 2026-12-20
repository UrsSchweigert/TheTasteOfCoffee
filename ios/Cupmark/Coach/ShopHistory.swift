import Foundation

extension ShopRatedBrew {
    /// The person's rated brews, read from the local store: each brew's overall score on the shown scale, the attributes in
    /// use for its bag (the person's own pick, else the bean's) and the flavour categories of the notes picked on it. A
    /// brew without a rating, or one that does not score `overall`, is left out. Reads only; nothing leaves the phone.
    @MainActor
    static func list(from store: AccountStore) -> [ShopRatedBrew] {
        guard let brews = try? store.brewsNewestFirst() else {
            return []
        }
        var attributesByEntry: [UUID: ShopAttributes] = [:]
        var rated: [ShopRatedBrew] = []
        for brew in brews {
            guard let rating = brew.shownRating, let overall = rating.scores[Vocabulary.Criterion.overall.rawValue],
                  let entry = brew.shelfEntry else {
                continue
            }
            var attributes: ShopAttributes
            if let known = attributesByEntry[entry.localID] {
                attributes = known
            } else {
                let rows = BeanAttributeRow.effective(override: entry.attributeOverrideIDs, beanRows: ShelfBeanSummary(entry.bean).attributes)
                func value(_ field: BeanAttributeField) -> String? {
                    rows.first { row in row.field == field }?.valueID
                }
                attributes = ShopAttributes(
                    roastLevel: value(.roastLevel).flatMap { Vocabulary.RoastLevel(rawValue: $0) },
                    process: value(.process).flatMap { Vocabulary.Process(rawValue: $0) },
                    origin: value(.origin).flatMap { Vocabulary.Origin(rawValue: $0) },
                    species: value(.species).flatMap { Vocabulary.Species(rawValue: $0) },
                    variety: value(.variety).flatMap { Vocabulary.Variety(rawValue: $0) }
                )
                attributesByEntry[entry.localID] = attributes
            }
            let categories = SimilarCoffees.categories(of: rating.knownFlavourNotes)
            attributes.flavourCategories = categories
            rated.append(ShopRatedBrew(overall: overall, attributes: attributes))
        }
        return rated
    }
}

extension ShopAttributes {
    /// The attributes of a bean the catalogue answered: the operator's value first, then the picked one, as the shelf reads them.
    init(bean: API.Bean) {
        self.init(
            roastLevel: bean.operatorAttributes.roastLevel ?? bean.pickedAttributes.roastLevel,
            process: bean.operatorAttributes.process ?? bean.pickedAttributes.process,
            origin: bean.operatorAttributes.origin ?? bean.pickedAttributes.origin,
            species: bean.operatorAttributes.species ?? bean.pickedAttributes.species,
            variety: bean.operatorAttributes.variety ?? bean.pickedAttributes.variety
        )
    }
}
