import Foundation
import StoreKit
import SwiftUI

/// Asks Apple's own rating dialog (M4-T58). Apple decides whether it shows (at most three times a year) and offers no
/// way to prefill a review's text. The real asker wraps SwiftUI's `RequestReviewAction`; tests use a fake.
@MainActor
protocol ReviewAsking {
    func askForReview()
}

/// The real asker: the action the screen got from the environment.
@MainActor
struct SystemReviewAsker: ReviewAsking {
    let action: RequestReviewAction

    func askForReview() {
        action()
    }
}

/// When to ask, from the closed list of the feedback's satisfaction values (vocabulary, never typed here).
enum ReviewAskRules {
    /// How many of the top satisfaction values count as positive.
    static let positiveValueCount = 2
    /// The least time between two asks of ours, in days. Apple limits the dialog on its own as well; this keeps the app
    /// from asking again at once after every positive feedback.
    static let minimumDaysBetweenAsks = 30

    /// True for the top two values of `values` (the range in ascending order); nil ("not set") is never positive.
    static func isPositive(_ satisfaction: API.FeedbackSatisfaction?, among values: [API.FeedbackSatisfaction]) -> Bool {
        guard let satisfaction else {
            return false
        }
        return values.sorted().suffix(positiveValueCount).contains(satisfaction)
    }

    /// True when no ask happened yet, or the last one is at least `minimumDaysBetweenAsks` days ago.
    static func isDue(lastAsk: Date?, now: Date, calendar: Calendar = .current) -> Bool {
        guard let lastAsk else {
            return true
        }
        guard let next = calendar.date(byAdding: .day, value: minimumDaysBetweenAsks, to: lastAsk) else {
            return false
        }
        return now >= next
    }
}

/// The date of the last ask of the rating dialog. Kept in this device's defaults only: never sent to the API, never
/// synced, never exported (M4-T58).
struct ReviewAskSetting: @unchecked Sendable {
    // `UserDefaults` is thread-safe; the value is one date.
    static let key = "reviewLastAskDate"
    static let standard = ReviewAskSetting(defaults: .standard)

    private let defaults: UserDefaults

    init(defaults: UserDefaults) {
        self.defaults = defaults
    }

    var lastAsk: Date? {
        get { defaults.object(forKey: ReviewAskSetting.key) as? Date }
        nonmutating set { defaults.set(newValue, forKey: ReviewAskSetting.key) }
    }
}

/// The page where a person writes a review in the App Store (M4-T58): `CUPMARK_APP_STORE_ID` of `Config/*.xcconfig`,
/// through `CupmarkAppStoreID` of `Config/Info.plist`. Only digits count. Empty until the app has an App Store id; the
/// "Rate" row in Settings is then not shown, so it never points to a page that does not exist.
enum AppStoreReviewLink {
    static let key = "CupmarkAppStoreID"

    static func url(appStoreID value: Any?) -> URL? {
        guard let text = value as? String, !text.isEmpty, text.allSatisfy({ $0.isASCII && $0.isNumber }) else {
            return nil
        }
        return URL(string: "https://apps.apple.com/app/id\(text)?action=write-review")
    }

    static func load(from bundle: Bundle = .main) -> URL? {
        url(appStoreID: bundle.infoDictionary?[key])
    }
}

private struct AppStoreReviewURLKey: EnvironmentKey {
    static let defaultValue: URL? = AppStoreReviewLink.load()
}

extension EnvironmentValues {
    /// The App Store's write-review page; nil while the app has no App Store id. A UI-test launch sets one.
    var appStoreReviewURL: URL? {
        get { self[AppStoreReviewURLKey.self] }
        set { self[AppStoreReviewURLKey.self] = newValue }
    }
}
