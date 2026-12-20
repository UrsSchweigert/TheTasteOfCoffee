import XCTest
@testable import Cupmark

/// The flow of "Help me choose": the scan, the lookups, the list, and the coach part (ADR 0078 addendum of 2026-12-19).
@MainActor
final class ShopModelTests: XCTestCase {
    private let first = "4006381333931"
    private let second = "4006381333948"
    private let third = "4006381333955"

    override func tearDown() async throws {
        CoachAvailability.shared.set(false)
    }

    private func brew(_ overall: Double, process: Vocabulary.Process, origin: Vocabulary.Origin, roast: Vocabulary.RoastLevel) -> ShopRatedBrew {
        ShopRatedBrew(overall: overall, attributes: ShopAttributes(roastLevel: roast, process: process, origin: origin))
    }

    private var lovedHistory: [ShopRatedBrew] {
        [
            brew(5, process: .washed, origin: .ethiopia, roast: .light),
            brew(5, process: .washed, origin: .ethiopia, roast: .light),
            brew(2, process: .natural, origin: .kenya, roast: .dark),
        ]
    }

    private func info(process: Vocabulary.Process, origin: Vocabulary.Origin, roast: Vocabulary.RoastLevel, name: String? = nil) -> ShopBagInfo {
        ShopBagInfo(attributes: ShopAttributes(roastLevel: roast, process: process, origin: origin), name: name, maker: nil)
    }

    private func makeModel(
        service: FakeCoachService? = nil,
        history: [ShopRatedBrew]? = nil,
                lookups: LookupCounter = LookupCounter()
    ) throws -> ShopModel {
        let store = try AccountStore.inMemory()
        try store.addSyncedProfile(API.Profile(locale: .en, consent: API.Consent(contributeToAggregates: false)))
        let good = info(process: .washed, origin: .ethiopia, roast: .light, name: "Bag One")
        let poor = info(process: .natural, origin: .kenya, roast: .dark)
        let first = self.first
        let second = self.second
        let rated = history ?? lovedHistory
        let model = ShopModel(
            lookup: { barcode in
                lookups.add(barcode.digits)
                if lookups.isFailing(barcode.digits) {
                    throw APIError.transport(.notConnectedToInternet)
                }
                switch barcode.digits {
                case first: return good
                case second: return poor
                default: return nil
                }
            },
            history: { rated },
            makeCoach: { request in
                CoachCardModel(service: service, store: store, request: nil, shopRequest: request, pause: { _ in })
            }
        )
        model.hasPaidAccess = true
        return model
    }

    private func settle(_ model: ShopModel, until phase: ShopModel.Phase = .result) async {
        for _ in 0..<300 where model.phase != phase {
            try? await Task.sleep(for: .milliseconds(10))
        }
    }

    func testTwoBagsGiveTheRankedListAndAnUnknownBagIsNotRanked() async throws {
        let model = try makeModel(service: FakeCoachService())
        XCTAssertFalse(model.canFinish)
        XCTAssertTrue(model.scanned(first))
        XCTAssertFalse(model.scanned(first), "the same bag twice counts once")
        XCTAssertFalse(model.scanned("123"))
        XCTAssertFalse(model.canFinish)
        model.scanned(second)
        model.scanned(third)
        XCTAssertEqual(model.scannedCount, 3)
        model.finish()
        await settle(model)
        XCTAssertEqual(model.phase, .result)
        XCTAssertEqual(model.rows.map(\.position), [1, 2, 3])
        guard case .ranked(let rank, _) = model.rows[0].kind else {
            return XCTFail("the first row is ranked")
        }
        XCTAssertEqual(rank, 1)
        XCTAssertEqual(model.rows[2].kind, .unknown)
        XCTAssertNil(model.tooFewRatings)
        XCTAssertNotNil(model.coach, "two ranked bags can be explained")
    }

    func testTheFifthBagEndsTheScanByItself() async throws {
        let model = try makeModel()
        for code in [first, second, third, "4006381333962", "4006381333979"] {
            model.scanned(code)
        }
        XCTAssertNotEqual(model.phase, .scanning)
        await settle(model)
        XCTAssertEqual(model.rows.count, 5)
        XCTAssertFalse(model.scanned("4006381333986"))
    }

    func testTooFewRatedBrewsSaysSoAndRanksNothing() async throws {
        let service = FakeCoachService()
        let model = try makeModel(service: service, history: Array(lovedHistory.prefix(2)))
        model.scanned(first)
        model.scanned(second)
        model.finish()
        await settle(model)
        XCTAssertEqual(model.tooFewRatings, 2)
        XCTAssertTrue(model.rows.isEmpty)
        XCTAssertNil(model.coach)
        XCTAssertTrue(service.shopRequests.isEmpty, "no request when nothing is ranked")
    }

    func testOneRankedBagHasNothingToExplain() async throws {
        let model = try makeModel(service: FakeCoachService())
        model.scanned(first)
        model.scanned(third)
        model.finish()
        await settle(model)
        XCTAssertEqual(model.rows.count, 2)
        XCTAssertNil(model.coach)
    }

    func testAFailedLookupCanBeTriedAgainAndAsksOnlyTheFailedBag() async throws {
        let lookups = LookupCounter()
        lookups.setFailing([second])
        let model = try makeModel(lookups: lookups)
        model.scanned(first)
        model.scanned(second)
        model.finish()
        await settle(model, until: .lookupFailed)
        XCTAssertEqual(model.phase, .lookupFailed)
        XCTAssertTrue(model.rows.isEmpty)
        lookups.setFailing([])
        model.retry()
        await settle(model)
        XCTAssertEqual(model.phase, .result)
        XCTAssertEqual(model.rows.count, 2)
        XCTAssertEqual(lookups.count(of: first), 1, "the bag that was found is not asked again")
        XCTAssertEqual(lookups.count(of: second), 2)
    }

    func testStartOverForgetsTheListAndTheAnswer() async throws {
        let model = try makeModel(service: FakeCoachService())
        model.scanned(first)
        model.scanned(second)
        model.finish()
        await settle(model)
        model.startOver()
        XCTAssertEqual(model.phase, .scanning)
        XCTAssertEqual(model.scannedCount, 0)
        XCTAssertTrue(model.rows.isEmpty)
        XCTAssertNil(model.coach)
    }

    func testTheCoachExplainsAfterTheConsentAndTheListStays() async throws {
        let service = FakeCoachService()
        service.setShopOutcomes([.success(.explanation(API.CoachShopExplanation(
            topic: .tasting, candidatePositions: [1, 2], text: "The first bag matches what you liked.",
            language: .en, creditsLeftThisMonth: 41, creditsAllowanceThisMonth: 150
        )))])
        let model = try makeModel(service: service)
        model.scanned(first)
        model.scanned(second)
        model.finish()
        await settle(model)
        let coach = try XCTUnwrap(model.coach)
        for _ in 0..<300 where !coach.showsButton {
            try await Task.sleep(for: .milliseconds(10))
        }
        XCTAssertTrue(coach.showsButton)
        XCTAssertEqual(coach.creditsLeft, 42)
        coach.explainTapped()
        XCTAssertTrue(coach.isShowingConsent, "the first use asks for the consent")
        XCTAssertTrue(service.shopRequests.isEmpty, "nothing is sent before a yes")
        coach.agree()
        for _ in 0..<300 where coach.phase == .loading || coach.phase == .consent {
            try await Task.sleep(for: .milliseconds(10))
        }
        XCTAssertEqual(coach.phase, .answer("The first bag matches what you liked."))
        XCTAssertEqual(coach.creditsLeft, 41)
        XCTAssertEqual(service.shopRequests.count, 1)
        XCTAssertEqual(model.rows.count, 2, "the list is untouched")
    }

    func testARefusedExplanationLeavesTheListAndSaysWhy() async throws {
        let service = FakeCoachService()
        service.setShopOutcomes([.success(.refused(.allowanceUsedUp))])
        let model = try makeModel(service: service)
        model.scanned(first)
        model.scanned(second)
        model.finish()
        await settle(model)
        let coach = try XCTUnwrap(model.coach)
        for _ in 0..<300 where !coach.showsButton {
            try await Task.sleep(for: .milliseconds(10))
        }
        coach.explainTapped()
        coach.agree()
        for _ in 0..<300 where coach.phase == .loading || coach.phase == .consent {
            try await Task.sleep(for: .milliseconds(10))
        }
        XCTAssertEqual(coach.phase, .notice(.allowanceUsedUp))
        XCTAssertEqual(model.rows.count, 2)
    }

    func testWithoutPaidAccessOrWhileNotAvailableTheCoachShowsNoButton() async throws {
        let unavailable = API.CoachStatus(available: false, creditsLeftThisMonth: 1, creditsAllowanceThisMonth: 150)
        let model = try makeModel(service: FakeCoachService(status: .success(unavailable)))
        model.scanned(first)
        model.scanned(second)
        model.finish()
        await settle(model)
        let coach = try XCTUnwrap(model.coach)
        try await Task.sleep(for: .milliseconds(100))
        XCTAssertFalse(coach.showsButton)
        XCTAssertEqual(model.rows.count, 2, "the ranked list works without the coach")
    }

    func testTheEntryShowsOnlyForPaidAccessWhileTheCoachIsAvailable() async {
        let entry = ShopEntryModel()
        let service = FakeCoachService()
        await entry.load(hasPaidAccess: false, service: service)
        XCTAssertFalse(entry.isShown)
        XCTAssertEqual(service.statusCalls, 0, "a free person asks nothing")
        await entry.load(hasPaidAccess: true, service: service)
        XCTAssertTrue(entry.isShown)
        let off = FakeCoachService(status: .success(API.CoachStatus(available: false, creditsLeftThisMonth: 0, creditsAllowanceThisMonth: 150)))
        await entry.load(hasPaidAccess: true, service: off)
        XCTAssertFalse(entry.isShown)
        await entry.load(hasPaidAccess: true, service: service)
        let failing = FakeCoachService(status: .failure(.transport(.notConnectedToInternet)))
        await entry.load(hasPaidAccess: true, service: failing)
        XCTAssertFalse(entry.isShown, "a failed read shows nothing and no error")
    }
}

/// Counts the barcodes a lookup was asked for.
final class LookupCounter: @unchecked Sendable {
    private let lock = NSLock()
    private var asked: [String] = []

    func add(_ digits: String) {
        lock.lock()
        asked.append(digits)
        lock.unlock()
    }

    private var failing: Set<String> = []

    func setFailing(_ digits: Set<String>) {
        lock.lock()
        failing = digits
        lock.unlock()
    }

    func isFailing(_ digits: String) -> Bool {
        lock.lock()
        defer { lock.unlock() }
        return failing.contains(digits)
    }

    func count(of digits: String) -> Int {
        lock.lock()
        defer { lock.unlock() }
        return asked.filter { $0 == digits }.count
    }
}
