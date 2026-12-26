import Foundation
import Observation

/// The reads of the editorial lists (ADR 0083 point j). Ids only; the title and blurb are operator text in the answer,
/// shown as plain text and never stored.
protocol EditorialListReading: Sendable {
    func listEditorialLists(cursor: API.Cursor?, limit: Int?) async throws -> API.EditorialListPage
    func getEditorialList(_ listID: ResourceID) async throws -> API.EditorialListCoffees
}

extension APIClient: EditorialListReading {}

/// Pushes one editorial list, registered at the stack root.
struct EditorialListRoute: Hashable {
    let list: API.EditorialList
}

/// The "Picks" of Explore: the published lists in the server's order. Reading the index is free; which list is free is
/// the server's `free` flag, and the server refuses the others to a person without paid access whatever this shows.
/// Held for as long as the screen is open. A failed read keeps what was shown (nothing on the first read).
@MainActor
@Observable
final class EditorialListsModel {
    static let pageLimit = 100
    /// The server holds at most 200 lists; this bounds the requests if a cursor never ends.
    static let maximumPages = 5

    private(set) var lists: [API.EditorialList] = []
    private(set) var hasPaidAccess = false

    func isLocked(_ list: API.EditorialList) -> Bool {
        !list.free && !hasPaidAccess
    }

    func load(entitlement: Entitlement?, reader: (any EditorialListReading)?) async {
        hasPaidAccess = entitlement?.canAddOrEditPaidContent() == true
        guard let reader else {
            return
        }
        var read: [API.EditorialList] = []
        var cursor: API.Cursor?
        for _ in 0..<Self.maximumPages {
            guard let page = try? await reader.listEditorialLists(cursor: cursor, limit: Self.pageLimit), !Task.isCancelled else {
                return
            }
            read += page.items
            cursor = page.nextCursor
            if cursor == nil {
                break
            }
        }
        lists = read
    }
}

/// The coffees of one list: the server's bean ids in the operator's order.
@MainActor
@Observable
final class EditorialListModel {
    enum State: Equatable, Sendable {
        case loading
        case loaded([String])
        /// 403 `entitlement_required`.
        case locked
        /// 404: unpublished since the index was read.
        case gone
        case failed
    }

    private(set) var state: State = .loading
    let listID: String

    init(listID: String) {
        self.listID = listID
    }

    func load(reader: (any EditorialListReading)?) async {
        guard let reader, let id = ResourceID(listID) else {
            state = .failed
            return
        }
        // Coffees already shown stay while they are read again, and when that read fails for a passing reason.
        let isShowingCoffees: Bool
        if case .loaded = state {
            isShowingCoffees = true
        } else {
            isShowingCoffees = false
            state = .loading
        }
        do {
            let answer = try await reader.getEditorialList(id)
            guard !Task.isCancelled else {
                return
            }
            state = .loaded(answer.beanIds)
        } catch {
            guard !Task.isCancelled else {
                return
            }
            switch error as? APIError {
            case .entitlementRequired?: state = .locked
            case .notFound?: state = .gone
            default:
                if !isShowingCoffees {
                    state = .failed
                }
            }
        }
    }
}
