import Foundation
import Observation

/// Whether the add flow offers "No barcode? Pick the roaster" (M7-T27, ADR 0067 point 4, docs/04 F1 step 4), or, when
/// only curated makers exist, "No barcode? Find the coffee" (ADR 0069 point 3).
///
/// - The entry is offered only once `GET /roaster_countries` answered `ok` with at least one country. With
///   `not_available` (the server-side switch is off or not set up), an error (404, 429, 503, another status, a body
///   that does not decode), no network or no answer within `deadline`, it is not offered.
/// - The check never holds anything else back: the scanner and "Describe the coffee instead" work while it runs, and
///   the entry is simply not there until it is offered (`state` starts at `checking`).
/// - It asks every time the add flow opens, so a switch turned off is followed at once; the answer is held for the
///   session only (`CatalogueSession`), where the country list reads it without a second request. Nothing is stored.
/// - Within one opening of the add flow it asks once (`checkOnce`): coming back to the scanner from the pick flow or
///   the describe screen reuses the answer, unless the pick flow found the lookup gone meanwhile (a 404 dropped the
///   held list), when it asks again so the entry can go.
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
    /// `GET /curated_makers`, the first page.
    typealias ReadCurated = @MainActor () async throws -> API.CuratedMakerPage

    /// How long the check waits for the answer. A cold server builds the list from CoffeeDB first (ADR 0067 addendum
    /// of 2026-12-06), so this is generous; the entry is only late, never the rest of the flow.
    static let deadline: Duration = .seconds(8)

    private(set) var state: State = .checking
    /// Whether a check of this entry ended with an answer (or a timeout); a cancelled one does not count.
    private(set) var hasAnswered = false

    /// Whether the last finished check got no answer (an error, no network or the deadline), as against an answer that
    /// does not offer the flow (`not_available`). Only the first is worth asking again (M7-T85).
    private(set) var lastCheckFailed = false

    var isOffered: Bool {
        state == .offered
    }

    /// Which of the two sources has something to show: CoffeeDB's roaster countries, the curated makers (ADR 0069
    /// point 3). The entry is offered when either has.
    private(set) var offersCountries = false
    private(set) var offersCurated = false

    init() {}

    /// Forgets the last answer, so the next check asks again: the person's paid access changed (ADR 0093 point 4).
    func reset() {
        state = .checking
        hasAnswered = false
        lastCheckFailed = false
        offersCountries = false
        offersCurated = false
    }

    /// Asks the server whether the pick flow is available: CoffeeDB's countries (only with paid access, `isOpen`) and
    /// the curated makers (free). Without a store (no stage configured, nobody signed in) the entry is hidden at once.
    func check(read: Read?, session: CatalogueSession?, isOpen: Bool = true, curated: ReadCurated? = nil, deadline: Duration = CataloguePickEntry.deadline) async {
        // Without paid access CoffeeDB is not offered and not asked (ADR 0093 point 4), with no teaser: the add flow
        // has no paid door.
        let countries = isOpen ? read : nil
        guard let session, countries != nil || curated != nil else {
            offersCountries = false
            offersCurated = false
            state = .hidden
            hasAnswered = true
            return
        }
        // A check again (the scanner shown again) keeps what the last one showed until its answer, so the entry does
        // not flicker.
        async let listed = CataloguePickEntry.answer(of: countries, within: deadline)
        async let makers = CataloguePickEntry.answer(of: curated, within: deadline)
        let answer = await listed
        let makerPage = await makers
        guard !Task.isCancelled else {
            // The add flow went away (or the view's task was replaced): no answer, and the next check asks again.
            return
        }
        hasAnswered = true
        lastCheckFailed = countries != nil && answer == nil
        offersCurated = makerPage.map { !$0.items.isEmpty } ?? false
        if let answer, CataloguePickEntry.offers(answer) {
            session.hold(answer)
            offersCountries = true
        } else {
            offersCountries = false
        }
        state = offersCountries || offersCurated ? .offered : .hidden
    }

    /// The check of one opening of the add flow (`ScanFlowView`): asks only when this entry has no answer yet, or when
    /// it offered the flow and the session no longer holds the country list (a 404 of the pick flow dropped it, or it
    /// is older than the session keeps it). Coming back to the scanner otherwise asks nothing.
    func checkOnce(read: Read?, session: CatalogueSession?, isOpen: Bool = true, curated: ReadCurated? = nil, deadline: Duration = CataloguePickEntry.deadline) async {
        if hasAnswered, !(offersCountries && session?.roasterCountries == nil) {
            return
        }
        await check(read: read, session: session, isOpen: isOpen, curated: curated, deadline: deadline)
    }

    /// Whether an answer offers the pick flow: `ok` with at least one country. An `ok` without one would lead to an
    /// empty list, so it is treated as not available.
    static func offers(_ list: API.RoasterCountryList) -> Bool {
        list.status == .ok && !list.items.isEmpty
    }

    /// The answer of `read`, or nil when there is none to ask, it failed or took longer than `deadline` (the request
    /// is then cancelled).
    static func answer<Answer: Sendable>(of read: (@MainActor () async throws -> Answer)?, within deadline: Duration) async -> Answer? {
        guard let read else {
            return nil
        }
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
