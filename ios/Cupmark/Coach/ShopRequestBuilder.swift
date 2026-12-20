import Foundation

/// The request of "Help me choose" (ADR 0078 addendum of 2026-12-19, contract `CoachShopRequest`): ids and bounded numbers
/// only. The bags go by their place in the scan, never by a bean id, name, maker, roaster, barcode or price; a bag the
/// catalogue did not know only raises `unknown_bags`; no picture is part of it. A list the contract cannot ask about (fewer
/// than two bags, a taste without a well-rated brew) gives no request, so the screen shows no button.
enum ShopRequestBuilder {
    static let maximumUnknownBags = 3

    static func request(
        bags: [ShopRankedBag],
        unknownBags: Int,
        taste: ShopTaste,
        language: VocabularyLanguage = .current
    ) -> API.CoachShopRequest? {
        guard (2...5).contains(bags.count), bags.count + unknownBags <= 5, taste.wellRatedBrews >= 1 else {
            return nil
        }
        let candidates = bags.map { bag in
            API.CoachShopCandidate(
                position: bag.position,
                rank: bag.rank,
                fitPercent: bag.fitPercent,
                roastLevel: bag.attributes.roastLevel,
                process: bag.attributes.process,
                origin: bag.attributes.origin,
                species: bag.attributes.species,
                variety: bag.attributes.variety,
                flavourCategories: bag.attributes.flavourCategories.isEmpty ? nil : bag.attributes.flavourCategories
            )
        }
        return API.CoachShopRequest(
            vocabularyVersion: RatingScale.shownVersion,
            language: language,
            candidates: candidates,
            unknownBags: min(unknownBags, maximumUnknownBags),
            taste: API.CoachShopTaste(
                ratedBrews: min(100_000, max(1, taste.ratedBrews)),
                wellRatedBrews: max(1, taste.wellRatedBrews),
                roastLevels: taste.roastLevels.isEmpty ? nil : taste.roastLevels,
                processes: taste.processes.isEmpty ? nil : taste.processes,
                origins: taste.origins.isEmpty ? nil : taste.origins,
                flavourCategories: taste.flavourCategories.isEmpty ? nil : taste.flavourCategories
            )
        )
    }
}
