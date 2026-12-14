import Foundation
import Observation

/// The state of the "Test data" screen (M7-T144): what the store holds of it and what the last action did. The actions
/// are `AccountStore.addTestData` and `removeTestData`; nothing here is typed, queued or sent.
@MainActor
@Observable
final class TestDataModel {
    enum Result: Equatable, Sendable {
        case untouched
        case added
        case alreadyThere
        case removed
        case failed
    }

    let store: AccountStore
    private(set) var summary = TestDataSummary()
    private(set) var result: Result = .untouched

    private let now: () -> Date

    init(store: AccountStore, now: @escaping () -> Date = { Date() }) {
        self.store = store
        self.now = now
        reload()
    }

    /// Counts the test data again. A store that cannot be read counts as none.
    func reload() {
        summary = (try? store.testDataSummary()) ?? TestDataSummary()
    }

    func add() {
        do {
            switch try store.addTestData(now: now()) {
            case .added:
                result = .added
                #if DEBUG
                // Marketing screenshots only (ADR 0091 addendum 2026-12-14): names and photos for the test bags.
                let store = store
                Task { await MarketingBags.apply(to: store) }
                #endif
            case .alreadyThere: result = .alreadyThere
            }
        } catch {
            result = .failed
        }
        reload()
    }

    func remove() {
        do {
            try store.removeTestData()
            result = .removed
        } catch {
            result = .failed
        }
        reload()
    }
}
