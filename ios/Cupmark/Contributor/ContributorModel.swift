import Foundation
import Observation

/// The calls of the contributor screen (ADR 0060, ADR 0069 point 4). `APIClient` is the live one; tests use a fake.
protocol ContributorAPI: Sendable {
    /// `GET /contributor`. The first call makes the account's code, so only the screen of the Settings row calls it.
    func getContributor() async throws -> API.ContributorStatus
}

extension APIClient: ContributorAPI {}

/// Why a contributor call did not work.
enum ContributorProblem: Equatable, Sendable {
    /// 404: the server does not offer contributors (yet).
    case notAvailable
    /// 401, also after the refresh.
    case signInRequired
    /// 429.
    case tooManyRequests
    /// No network, a server error or anything else: trying again may work.
    case failed

    init(_ error: any Error) {
        switch error as? APIError {
        case .notFound?: self = .notAvailable
        case .unauthorized?: self = .signInRequired
        case .tooManyRequests?: self = .tooManyRequests
        default: self = .failed
        }
    }
}

/// The caller's contributor state, read when the screen of "Help build the coffee database" is shown. It is held in
/// memory only: nothing of it is written to the store, to the settings or to a file, and each showing reads it again, so
/// a role an admin took back hides the contributor parts at the next read.
@MainActor
@Observable
final class ContributorModel {
    enum State: Equatable, Sendable {
        case loading
        case loaded(API.ContributorStatus)
        case failed(ContributorProblem)
    }

    private(set) var state: State = .loading
    private let api: (any ContributorAPI)?

    init(api: (any ContributorAPI)?) {
        self.api = api
    }

    /// The answer of the last read, nil while there is none.
    var status: API.ContributorStatus? {
        if case .loaded(let status) = state {
            return status
        }
        return nil
    }

    /// Reads the state. A held answer stays on screen while it is read again.
    func load() async {
        guard let api else {
            state = .failed(.notAvailable)
            return
        }
        if status == nil {
            state = .loading
        }
        do {
            state = .loaded(try await api.getContributor())
        } catch {
            guard !Task.isCancelled else {
                return
            }
            state = .failed(ContributorProblem(error))
        }
    }
}
