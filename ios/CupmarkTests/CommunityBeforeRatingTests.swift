import XCTest
@testable import Cupmark

/// The community numbers before the user has rated (M4-T24, ADR 0046 point 3): the bag screen and the confirm screen.
/// Every number is the server's; the device only decides what it may show (`CommunityState`) and never computes a rater
/// count. The fake reader stands in for `GET /beans/{bean_id}/community`.
@MainActor
final class CommunityBeforeRatingTests: XCTestCase {
    private let beanID = "01JD00000000000000000000B1"

    private actor FakeReader: CommunityReading {
        private(set) var calls: [String] = []
        private let answer: Result<API.Community, Error>

        init(_ answer: Result<API.Community, Error>) {
            self.answer = answer
        }

        func getBeanCommunity(_ beanID: ResourceID) async throws -> API.Community {
            calls.append(beanID.rawValue)
            return try answer.get()
        }
    }

    private func criteria() -> API.CommunityCriteria {
        let stats = { (mean: Double) in API.CriterionStats(mean: mean, spread: 0.5) }
        return API.CommunityCriteria(
            aroma: stats(3.5), flavour: stats(3.6), aftertaste: stats(3.4), acidity: stats(3.8),
            body: stats(3.6), sweetness: stats(3.7), balance: stats(3.8), overall: stats(3.7)
        )
    }

    private func okBody(raters: Int, verified: Bool = true) -> API.Community {
        API.Community(status: .ok, verified: verified, overall: 3.7, raters: raters, criteria: criteria())
    }

    private func state(_ answer: Result<API.Community, Error>, _ entitlement: Entitlement) async -> CommunityState {
        let model = CommunityModel()
        await model.load(bean: beanID, loader: CommunityLoader(reader: FakeReader(answer)), provider: FixedEntitlementProvider(entitlement))
        return model.state
    }

    private let subscribed = Entitlement(state: .subscribed)
    private let trial = Entitlement(state: .trial)
    private let expired = Entitlement(state: .expired)

    // MARK: - A bean the catalogue has (the bag screen and the confirm screen of a known coffee)

    func testEntitledAndTrialUsersSeeEveryCriterionAtTheMinimumOfRaters() async {
        for entitlement in [subscribed, trial] {
            let shown = await state(.success(okBody(raters: CommunityState.minimumRaters)), entitlement)
            XCTAssertEqual(Set(shown.values.keys), Set(Vocabulary.Criterion.allCases), "\(entitlement.state)")
            XCTAssertEqual(shown.overall, CommunityValue(mean: 3.7, raters: CommunityState.minimumRaters), "the server's count, as sent")
        }
    }

    func testRatersBelowTheMinimumSayNotEnoughRatingsAndShowNoNumber() async {
        for entitlement in [subscribed, trial, .free, expired] {
            let notEnough = await state(.success(API.Community(status: .notEnoughRatings)), entitlement)
            XCTAssertEqual(notEnough, .notEnoughRatings)
            // A body that breaks invariant 4 is refused as a whole .
            let two = await state(.success(okBody(raters: CommunityState.minimumRaters - 1)), entitlement)
            XCTAssertEqual(two, .notEnoughRatings)
            XCTAssertNil(two.overall)
            let four = await state(.success(okBody(raters: CommunityState.minimumRaters)), entitlement)
            XCTAssertNotNil(four.overall)
        }
    }

    func testFreeAndExpiredUsersWhoDidNotRateTheBeanGetTheTeaser() async {
        for entitlement in [Entitlement.free, expired] {
            let shown = await state(.failure(APIError.entitlementRequired), entitlement)
            XCTAssertEqual(shown, .locked, "\(entitlement.state)")
            XCTAssertNil(shown.overall)
        }
    }

    func testFreeAndExpiredUsersWhoRatedTheBeanGetTheOverallOnly() async {
        let giveToGet = API.Community(status: .overallOnly, verified: true, overall: 3.7, raters: 12)
        for entitlement in [Entitlement.free, expired] {
            let shown = await state(.success(giveToGet), entitlement)
            XCTAssertEqual(shown.values, [.overall: CommunityValue(mean: 3.7, raters: 12)])
        }
        // A full body is narrowed to the overall for a user the device does not know to be entitled.
        let narrowed = await state(.success(okBody(raters: 12)), expired)
        XCTAssertEqual(narrowed.values.count, 1)
    }

    func testOfflineOrAFailedReadShowsNothing() async {
        for error: Error in [APIError.transport(.notConnectedToInternet), APIError.serviceUnavailable, APIError.notFound] {
            let shown = await state(.failure(error), subscribed)
            XCTAssertEqual(shown, .hidden)
        }
    }

    func testAnUnverifiedBeanIsLabelledAndAVerifiedOneIsNot() async {
        let unverified = await state(.success(okBody(raters: 9, verified: false)), subscribed)
        XCTAssertTrue(unverified.isUnverified)
        let verified = await state(.success(okBody(raters: 9, verified: true)), subscribed)
        XCTAssertFalse(verified.isUnverified)
        // The server sent no flag: nothing is said.
        let unknown = await state(.success(API.Community(status: .overallOnly, overall: 3.7, raters: 9)), .free)
        XCTAssertFalse(unknown.isUnverified)
        XCTAssertFalse(CommunityState.notEnoughRatings.isUnverified)
    }

    func testTheUnverifiedLabelIsSpokenAfterTheValue() throws {
        let bundle = try XCTUnwrap(Bundle(for: AppBundleToken.self).path(forResource: "en", ofType: "lproj").flatMap(Bundle.init(path:)))
        let value = CommunityValue(mean: 3.6, raters: 12)
        let locale = Locale(identifier: "en")
        XCTAssertEqual(CommunityText.spoken(value, unverified: true, locale: locale, bundle: bundle), "Community average 3.6 of 5, from 12 raters, not verified")
        XCTAssertEqual(CommunityText.spoken(value, unverified: false, locale: locale, bundle: bundle), "Community average 3.6 of 5, from 12 raters")
    }

    // MARK: - A coffee the catalogue does not have yet (the Open Food Facts confirm screen)

    func testACoffeeNotInTheCatalogueSaysNotEnoughRatingsToEntitledUsersWithoutARequest() async {
        for entitlement in [subscribed, trial] {
            let model = CommunityModel()
            await model.loadWithoutCatalogueBean(provider: FixedEntitlementProvider(entitlement))
            XCTAssertEqual(model.state, .notEnoughRatings)
        }
        for entitlement in [Entitlement.free, expired] {
            let model = CommunityModel()
            await model.loadWithoutCatalogueBean(provider: FixedEntitlementProvider(entitlement))
            XCTAssertEqual(model.state, .locked, "the teaser for \(entitlement.state)")
        }
        let none = CommunityModel()
        await none.loadWithoutCatalogueBean(provider: nil)
        XCTAssertEqual(none.state, .locked, "no entitlement known: the teaser, never more")
    }

    // MARK: - Which bean a screen reads

    func testTheConfirmScreenReadsTheCatalogueBeanAndTheBagScreenItsBean() throws {
        let store = try AccountStore.inMemory()
        let catalogue = try StoreFixtures.bean()
        let confirm = ShelfEntryEditorModel(mode: .add(catalogue), store: store)
        XCTAssertEqual(confirm.communityBeanID, catalogue.beanId)
        XCTAssertTrue(confirm.isConfirmingCatalogueBean)

        let openFoodFacts = ShelfEntryEditorModel(mode: .addConfirming, store: store)
        XCTAssertNil(openFoodFacts.communityBeanID, "a coffee the catalogue does not have yet has no id to read")
        XCTAssertFalse(openFoodFacts.isConfirmingCatalogueBean)

        let entry = try StoreFixtures.syncedShelfEntry(in: store)
        let bag = ShelfEntryEditorModel(mode: .edit(entry.localID), store: store)
        XCTAssertEqual(bag.communityBeanID, entry.bean?.serverID)
        XCTAssertFalse(bag.isConfirmingCatalogueBean)
    }

    // MARK: - Nothing is stored

    func testReadingTheCommunityWritesNothingToTheStoreOrTheOutbox() async throws {
        let store = try AccountStore.inMemory()
        let entry = try StoreFixtures.syncedShelfEntry(in: store)
        let bag = ShelfEntryEditorModel(mode: .edit(entry.localID), store: store)
        let before = try store.outboxOperations().count
        let model = CommunityModel()
        let loader = CommunityLoader(reader: FakeReader(.success(okBody(raters: 12))))
        await model.load(bean: bag.communityBeanID, loader: loader, provider: FixedEntitlementProvider(subscribed))
        XCTAssertEqual(model.state.overall?.raters, 12)
        XCTAssertEqual(try store.outboxOperations().count, before, "nothing community is queued")
        XCTAssertFalse(store.context.hasChanges, "nothing community is written to the store")
    }
}
