import Foundation
import Observation

/// Reads the roaster of a bean from a catalogue coffee when a screen shows the bean (M7-T16, ADR 0067 point 3: the
/// roaster is never kept, so it is read when shown).
///
/// - An answer held for the session (a sync's read of a new bean, or an earlier screen's, `CatalogueSession`) is
///   used at once, with no request. The pull does not re-read cached catalogue beans (M7-T78).
/// - Otherwise one `GET /beans/{bean_id}`, at most once per `CatalogueSession.displayReadInterval` for that bean, so
///   showing a screen again or swiping between bags never makes a stream of reads. Only the bean on screen is read;
///   no other bean is read ahead. The server answers from its lookup cache and limits.
/// - A failed read (offline, 503, 429, 404) shows no roaster and no error: the screen keeps the kept coffee name and
///   its credit.
/// - A bean that is not from a catalogue coffee is never read here.
/// - Without paid access (`isOpen` false, ADR 0093 point 4) no roaster is shown and nothing is read: the bag keeps its
///   kept name and credit, as the server answers a person without paid access.
@MainActor
@Observable
final class CatalogueRoasterReader {
    /// `GET /beans/{bean_id}`; `APIClient.getBean` in the app, a fake in tests.
    typealias Read = @MainActor (ResourceID) async throws -> API.Bean

    /// The roaster to show; nil without one.
    private(set) var roaster: API.Roaster?
    /// The bean `roaster` belongs to.
    private(set) var beanServerID: String?

    init() {}

    /// Shows the roaster of the bean with `beanServerID`, reading it when the session holds no answer.
    func show(beanServerID: String?, isFromCatalogueCoffee: Bool, isOpen: Bool = true, store: AccountStore, read: Read?) async {
        guard isFromCatalogueCoffee, let beanServerID else {
            roaster = nil
            self.beanServerID = nil
            return
        }
        guard isOpen else {
            roaster = nil
            self.beanServerID = beanServerID
            return
        }
        if self.beanServerID != beanServerID {
            roaster = nil
            self.beanServerID = beanServerID
        }
        let session = store.catalogueSession
        if session.hasAnswer(forBean: beanServerID) {
            roaster = session.roaster(ofBean: beanServerID)
            return
        }
        guard let read, let resource = ResourceID(beanServerID), session.beginDisplayRead(ofBean: beanServerID) else {
            return
        }
        let answer: API.Bean
        do {
            answer = try await read(resource)
        } catch {
            // No roaster, no error: the kept name and its credit stay.
            return
        }
        guard !Task.isCancelled, answer.beanId == beanServerID else {
            return
        }
        // A failed write changes nothing on screen: the roaster is held in the session either way.
        _ = try? store.takeShownBean(answer)
        if self.beanServerID == beanServerID {
            roaster = answer.roaster
        }
    }
}
