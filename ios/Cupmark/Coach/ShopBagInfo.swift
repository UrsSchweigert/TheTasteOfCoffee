import Foundation

extension ShopBagInfo {
    /// A bean the catalogue answered: the operator's attribute values first, then the picked ones, as the shelf reads them.
    /// The name and maker are the catalogue's own (curated, CoffeeDB or Open Food Facts text) and are plain text for the
    /// list only.
    init(bean: API.Bean) {
        self.init(
            attributes: ShopAttributes(bean: bean),
            name: bean.curated?.name ?? bean.catalogueCoffee?.name ?? bean.openFoodFacts?.name,
            maker: bean.curated?.maker ?? bean.roaster?.name ?? bean.openFoodFacts?.brand
        )
    }

    /// A bean already on the person's shelf: read from the store, with no request at all.
    @MainActor
    init(stored bean: StoredBean) {
        let summary = ShelfBeanSummary(bean)
        func value(_ field: BeanAttributeField) -> String? {
            summary.attributes.first { row in row.field == field }?.valueID
        }
        self.init(
            attributes: ShopAttributes(
                roastLevel: value(.roastLevel).flatMap { Vocabulary.RoastLevel(rawValue: $0) },
                process: value(.process).flatMap { Vocabulary.Process(rawValue: $0) },
                origin: value(.origin).flatMap { Vocabulary.Origin(rawValue: $0) },
                species: value(.species).flatMap { Vocabulary.Species(rawValue: $0) },
                variety: value(.variety).flatMap { Vocabulary.Variety(rawValue: $0) }
            ),
            name: summary.name,
            maker: summary.brand
        )
    }
}
