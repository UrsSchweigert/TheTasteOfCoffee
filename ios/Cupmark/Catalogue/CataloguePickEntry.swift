import Foundation
import Observation

/// Whether the add flow offers "No barcode? Pick the roaster" (M7-T27, ADR 0067 point 4, docs/04 F1 step 4).
///
/// - The entry is offered only once `GET /roaster_countries` answered `ok` with at least one country. With
///   `not_available` (the server-side switch is off or not set up), an error (404, 429, 503, another status, a body
///   that does not decode), no network or no answer within `deadline`, it is not offered.
/// - The check never holds anything else back: the scanner and "Describe the coffee instead" work while it runs, and
///   the entry is simply not there until it is offered (`state` starts at `checking`).
/// - It asks every time the add flow opens, so a switch turned off is followed at once; the answer is held for the
///   session only (`CatalogueSession`), where the country list reads it without a second request. Nothing is stored.
@MainActor
@Observable
final class CataloguePickEntry {
    enum State: Equatable, Sendable {
        /// The check runs; the entry is not shown.
        case checking
        /// `GET /roaster_countries` answered `ok` with countries: the entry is shown.
        case offered
        /// Not offered (see the type's notes).
        case hidden
    }

    /// `GET /roaster_countries`: `APIClient.listRoasterCountries` in the app, a stub in tests.
    typealias Read = @MainActor () async throws -> API.RoasterCountryList

    /// How long the check waits for the answer. A cold server builds the list from CoffeeDB first (ADR 0067 addendum
    /// of 2026-12-06), so this is generous; the entry is only late, never the rest of the flow.
    static let deadline: Duration = .seconds(8)

    private(set) var state: State = .checking

    var isOffered: Bool {
        state == .offered
    }

    init() {}

    /// Asks the server whether the pick flow is available. Without a client or a store (no stage configured, nobody
    /// signed in) the entry is hidden at once.
    func check(read: Read?, session: CatalogueSession?, deadline: Duration = CataloguePickEntry.deadline) async {
        guard let read, let session else {
            state = .hidden
            return
        }
        // A check again (the scanner shown again) keeps what the last one showed until its answer, so the entry does
        // not flicker.
        let answer = await CataloguePickEntry.answer(of: read, within: deadline)
        guard let answer, CataloguePickEntry.offers(answer) else {
            state = .hidden
            return
        }
        session.hold(answer)
        state = .offered
    }

    /// Whether an answer offers the pick flow: `ok` with at least one country. An `ok` without one would lead to an
    /// empty list, so it is treated as not available.
    static func offers(_ list: API.RoasterCountryList) -> Bool {
        list.status == .ok && !list.items.isEmpty
    }

    /// The answer of `read`, or nil when it failed or took longer than `deadline` (the request is then cancelled).
    static func answer(of read: @escaping Read, within deadline: Duration) async -> API.RoasterCountryList? {
        let request = Task { @MainActor in
            try await read()
        }
        let timer = Task { @MainActor in
            try await Task.sleep(for: deadline)
            request.cancel()
        }
        defer {
            timer.cancel()
        }
        return await withTaskCancellationHandler {
            try? await request.value
        } onCancel: {
            request.cancel()
        }
    }
}
