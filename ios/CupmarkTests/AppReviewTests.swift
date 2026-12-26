import SwiftUI
import XCTest
@testable import Cupmark

/// The rating prompt (M4-T58): asked after a send that succeeded with one of the top two satisfaction values, never after
/// a neutral or negative value, no value, or a failed send; the last ask stays in the device's defaults; the App Store
/// page address comes from the build setting and only while it is digits.
@MainActor
final class AppReviewTests: XCTestCase {
    private final class FakeAsker: ReviewAsking {
        private(set) var asked = 0
        func askForReview() {
            asked += 1
        }
    }

    private final class FakeSender: FeedbackSending, @unchecked Sendable {
        let outcome: @Sendable () throws -> FeedbackDelivery
        init(_ outcome: @escaping @Sendable () throws -> FeedbackDelivery = { .sent }) {
            self.outcome = outcome
        }
        func sendFeedback(_ request: API.FeedbackRequest) async throws -> FeedbackDelivery {
            try outcome()
        }
    }

    private func suite() throws -> (ReviewAskSetting, UserDefaults) {
        let name = "CupmarkAppReviewTests-\(UUID().uuidString)"
        let defaults = try XCTUnwrap(UserDefaults(suiteName: name))
        addTeardownBlock { defaults.removePersistentDomain(forName: name) }
        return (ReviewAskSetting(defaults: defaults), defaults)
    }

    private func model(
        sender: FakeSender = FakeSender(),
        asker: FakeAsker,
        setting: ReviewAskSetting,
        now: @escaping @Sendable () -> Date = { Date.now }
    ) -> FeedbackModel {
        FeedbackModel(sender: sender, appVersion: "1.2.3", reviewAsker: asker, reviewSetting: setting, now: now)
    }

    private var values: [API.FeedbackSatisfaction] { FeedbackModel.satisfactionValues }

    // MARK: - Rules

    func testOnlyTheTopTwoValuesArePositive() throws {
        XCTAssertGreaterThanOrEqual(values.count, 3)
        let positive = Set(values.suffix(2))
        for value in values {
            XCTAssertEqual(ReviewAskRules.isPositive(value, among: values), positive.contains(value), "value \(value)")
        }
        XCTAssertFalse(ReviewAskRules.isPositive(nil, among: values), "not set is not positive")
    }

    func testAnAskIsDueOnceAndThenAfterTheInterval() {
        let calendar = Calendar(identifier: .gregorian)
        let start = Date(timeIntervalSince1970: 1_700_000_000)
        XCTAssertTrue(ReviewAskRules.isDue(lastAsk: nil, now: start, calendar: calendar))
        let days = ReviewAskRules.minimumDaysBetweenAsks
        let before = calendar.date(byAdding: .day, value: days - 1, to: start) ?? start
        let after = calendar.date(byAdding: .day, value: days, to: start) ?? start
        XCTAssertFalse(ReviewAskRules.isDue(lastAsk: start, now: before, calendar: calendar))
        XCTAssertTrue(ReviewAskRules.isDue(lastAsk: start, now: after, calendar: calendar))
    }

    // MARK: - The model

    func testAPositiveFeedbackAsksAndRemembersTheDateLocally() async throws {
        let (setting, _) = try suite()
        let asker = FakeAsker()
        let now = Date(timeIntervalSince1970: 1_700_000_000)
        let model = model(asker: asker, setting: setting, now: { now })
        model.message = "Nice"
        model.satisfaction = values.last
        await model.send()
        XCTAssertEqual(model.status, .sent)
        XCTAssertEqual(asker.asked, 1)
        XCTAssertEqual(setting.lastAsk, now)
    }

    func testTheSecondHighestValueAsksToo() async throws {
        let (setting, _) = try suite()
        let asker = FakeAsker()
        let model = model(asker: asker, setting: setting)
        model.message = "Good"
        model.satisfaction = values.dropLast().last
        await model.send()
        XCTAssertEqual(asker.asked, 1)
    }

    func testNeutralNegativeAndUnsetFeedbackNeverAsks() async throws {
        let (setting, _) = try suite()
        let asker = FakeAsker()
        let model = model(asker: asker, setting: setting)
        for value in Array(values.dropLast(2)) + [nil] {
            model.message = "Text"
            model.satisfaction = value
            await model.send()
            XCTAssertEqual(model.status, .sent)
        }
        XCTAssertEqual(asker.asked, 0)
        XCTAssertNil(setting.lastAsk, "no ask, no date")
    }

    func testAFailedSendNeverAsks() async throws {
        let (setting, _) = try suite()
        let asker = FakeAsker()
        let failures: [@Sendable () throws -> FeedbackDelivery] = [
            { throw APIError.transport(.notConnectedToInternet) },
            { throw APIError.badRequest },
            { .dailyLimit(retryAfterSeconds: 60) },
        ]
        for failure in failures {
            let model = model(sender: FakeSender(failure), asker: asker, setting: setting)
            model.message = "Text"
            model.satisfaction = values.last
            await model.send()
            XCTAssertNotEqual(model.status, .sent)
        }
        XCTAssertEqual(asker.asked, 0)
        XCTAssertNil(setting.lastAsk)
    }

    func testAskedAgainOnlyAfterTheInterval() async throws {
        let (setting, _) = try suite()
        let asker = FakeAsker()
        let start = Date(timeIntervalSince1970: 1_700_000_000)
        let clock = Clock(start)
        let model = model(asker: asker, setting: setting, now: { clock.now })
        for _ in 0..<2 {
            model.message = "Nice"
            model.satisfaction = values.last
            await model.send()
        }
        XCTAssertEqual(asker.asked, 1, "the second positive feedback of the same day does not ask again")
        clock.now = start.addingTimeInterval(TimeInterval(ReviewAskRules.minimumDaysBetweenAsks + 1) * 86_400)
        model.message = "Nice"
        model.satisfaction = values.last
        await model.send()
        XCTAssertEqual(asker.asked, 2)
    }

    func testTheDateLivesInTheDevicesDefaultsUnderOneKey() throws {
        let (setting, defaults) = try suite()
        XCTAssertNil(setting.lastAsk)
        let date = Date(timeIntervalSince1970: 1_700_000_000)
        setting.lastAsk = date
        XCTAssertEqual(defaults.object(forKey: ReviewAskSetting.key) as? Date, date)
    }

    // MARK: - The App Store page

    func testTheReviewPageNeedsADigitsOnlyID() {
        XCTAssertEqual(AppStoreReviewLink.url(appStoreID: "1234567890")?.absoluteString, "https://apps.apple.com/app/id1234567890?action=write-review")
        for bad: Any? in [nil, "", "$(CUPMARK_APP_STORE_ID)", "12 34", "id123", "12a", 123] {
            XCTAssertNil(AppStoreReviewLink.url(appStoreID: bad), "\(String(describing: bad))")
        }
    }

    /// The id of the built app (`Config/*.xcconfig` through Info.plist) gives the address, and the environment value
    /// that shows the "Rate" row in Settings holds it.
    func testTheBuiltAppHasItsReviewPageAndShowsTheRateRow() {
        let expected = "https://apps.apple.com/app/id6839166156?action=write-review"
        XCTAssertEqual(AppStoreReviewLink.load()?.absoluteString, expected)
        XCTAssertEqual(EnvironmentValues().appStoreReviewURL?.absoluteString, expected)
    }

    private final class Clock: @unchecked Sendable {
        private let lock = NSLock()
        private var value: Date
        init(_ value: Date) { self.value = value }
        var now: Date {
            get { lock.withLock { value } }
            set { lock.withLock { value = newValue } }
        }
    }
}
