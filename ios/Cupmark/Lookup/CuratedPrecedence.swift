import Foundation

/// Which source gives each field of a coffee on a screen (ADR 0069 point 2, ADR 0061 addendum of 2026-12-04):
///
/// | Field | Order |
/// | --- | --- |
/// | Name | the person's own (ADR 0058), CoffeeDB, the curated entry, Open Food Facts |
/// | Maker | the person's own, CoffeeDB's roaster, the curated maker, the Open Food Facts brand |
/// | Picture | the person's own label photo of the bag, the curated picture, the Open Food Facts copy |
/// | Properties | the bag's override (ADR 0052), then `operator_attributes` (CoffeeDB's mapping and the published curated values live there), then the picks |
///
/// A bean from a catalogue coffee never has a curated entry and takes no Open Food Facts text, so the two never compete
/// on one bean. The shelf's name and maker (`ShelfBeanSummary`), the bag's picture (`BagPackagePhotoSource`) and the
/// properties (`BeanAttributeRow.effective`) follow the same order; this type names the source of each field, so a screen
/// shows the Open Food Facts credit only while a field of the `open_food_facts` group is on it, and only those fields.
struct CuratedPrecedence: Equatable, Sendable {
    enum Source: Equatable, Sendable {
        case own
        case coffeeDB
        case curated
        case openFoodFacts
    }

    let name: Source?
    let maker: Source?
    let picture: Source?

    /// The sources for `bean` as the server answered it, under the bag's own name, maker and photo where it has them.
    init(bean: API.Bean, ownName: String? = nil, ownMaker: String? = nil, hasOwnPhoto: Bool = false) {
        let coffee = bean.catalogueCoffee
        let curated = coffee == nil ? bean.curated : nil
        let product = coffee == nil ? bean.openFoodFacts : nil
        name = CuratedPrecedence.first([
            (.own, ownName),
            (.coffeeDB, coffee?.name),
            (.curated, curated?.name),
            (.openFoodFacts, product?.name),
        ])
        maker = CuratedPrecedence.first([
            (.own, ownMaker),
            (.coffeeDB, bean.roaster?.name),
            (.curated, curated?.maker),
            (.openFoodFacts, product?.brand),
        ])
        if hasOwnPhoto {
            picture = .own
        } else {
            picture = CuratedPrecedence.first([
                (.curated, curated?.imageId),
                (.openFoodFacts, product?.imageId),
            ])
        }
    }

    /// Whether the bean has a published curated entry that the screen shows (not a catalogue coffee's bean).
    static func showsCuratedEntry(_ bean: API.Bean) -> Bool {
        bean.catalogueCoffee == nil && bean.curated != nil
    }

    /// The Open Food Facts credit belongs on the screen: a field of the `open_food_facts` group is shown.
    var showsOpenFoodFactsCredit: Bool {
        name == .openFoodFacts || maker == .openFoodFacts || picture == .openFoodFacts
    }

    /// The part of the bean's Open Food Facts product the screen shows: only the fields whose source is Open Food Facts,
    /// nil when none is (then no credit either).
    func shownOpenFoodFacts(of bean: API.Bean) -> API.OpenFoodFactsProduct? {
        guard showsOpenFoodFactsCredit, let product = bean.openFoodFacts else {
            return nil
        }
        return API.OpenFoodFactsProduct(
            name: name == .openFoodFacts ? product.name : nil,
            brand: maker == .openFoodFacts ? product.brand : nil,
            imageId: picture == .openFoodFacts ? product.imageId : nil
        )
    }

    /// The first source whose value is there and not blank.
    private static func first(_ candidates: [(Source, String?)]) -> Source? {
        candidates.first { _, value in
            guard let value else {
                return false
            }
            return !value.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
        }?.0
    }
}
