import Foundation
import Observation

/// Where a coffee picked in the pick flow leads (M7-T27): the one confirm screen of the add flow (M2-T101).
enum CatalogueCoffeeDestination: Hashable, Sendable {
    /// No bean yet: the confirm screen of the coffee, its picks prefilled from `prefill_attributes`; its one button
    /// creates the bean (`POST /beans` with `catalogue_coffee_id`) and the bag.
    case newBean(API.CatalogueCoffeeDetail)
    /// The coffee already has a bean (another person picked it): that bean, and none is created. The bag screen is the
    /// confirm screen, with the bag's own characteristics to change.
    case existingBean(API.Bean)
    /// A bean of this coffee is on the device already (cached, or with its create queued): that bean.
    case storedBean(UUID)
}

/// The reads that name a catalogue coffee's bean (ADR 0067 point 3, ADR 0025 Addendum M7-T26): `GET
/// /catalogue_coffees/{id}` gives `bean_id`, and `GET /beans/{bean_id}` gives the bean. The same two reads, in the
/// same order, as the outbox makes after a 409 of a catalogue create (`SyncEngine.adoptCatalogueCoffeeBean`).
struct CatalogueCoffeeReads {
    typealias CoffeeRead = @MainActor (ResourceID) async throws -> API.CatalogueCoffeeDetail
    typealias BeanRead = @MainActor (ResourceID) async throws -> API.Bean

    let coffee: CoffeeRead
    let bean: BeanRead

    init(coffee: @escaping CoffeeRead, bean: @escaping BeanRead) {
        self.coffee = coffee
        self.bean = bean
    }

    init(client: APIClient) {
        self.init(
            coffee: { id in try await client.getCatalogueCoffee(id) },
            bean: { id in try await client.getBean(id) }
        )
    }

    /// What the server says about the coffee now: its detail, and its bean when it has one. A bean that is gone
    /// between the two reads (404) counts as none. A 404 of the coffee read throws `APIError.notFound`.
    @MainActor
    func read(_ coffeeID: ResourceID) async throws -> (detail: API.CatalogueCoffeeDetail, bean: API.Bean?) {
        let detail = try await coffee(coffeeID)
        guard let beanID = detail.beanId.flatMap({ value in ResourceID(value) }) else {
            return (detail, nil)
        }
        do {
            return (detail, try await bean(beanID))
        } catch APIError.notFound {
            return (detail, nil)
        }
    }
}

/// The tap on a coffee of a roaster's list (M7-T27): finds where it leads.
///
/// 1. A bean of the coffee on the device is that bean, with no request.
/// 2. Otherwise the coffee is read (the session's answer of at most 24 hours first): with a `bean_id` that bean is
///    read and used, and nothing is created; without one the confirm screen creates it.
///
/// A failed read says why (`problem`) and keeps the list as it was; the person can try again or describe the bag.
@MainActor
@Observable
final class CatalogueCoffeeChoice {
    /// The coffee being resolved, while its reads run.
    private(set) var pending: String?
    /// The coffee whose reads failed, and why.
    private(set) var failure: (coffee: API.CatalogueCoffee, problem: CataloguePickProblem)?
    /// Where the last resolved coffee leads; the screen pushes it and clears it when it closes.
    var destination: CatalogueCoffeeDestination?

    private let store: AccountStore
    private let reads: CatalogueCoffeeReads

    init(store: AccountStore, reads: CatalogueCoffeeReads) {
        self.store = store
        self.reads = reads
    }

    var problem: CataloguePickProblem? {
        failure?.problem
    }

    /// Resolves `coffee`; one at a time.
    func choose(_ coffee: API.CatalogueCoffee) async {
        guard pending == nil, let coffeeID = ResourceID(coffee.catalogueCoffeeId) else {
            return
        }
        failure = nil
        if let local = try? store.bean(catalogueCoffeeID: coffee.catalogueCoffeeId) {
            destination = .storedBean(local.localID)
            return
        }
        pending = coffee.catalogueCoffeeId
        defer {
            pending = nil
        }
        do {
            destination = try await resolve(coffeeID)
        } catch {
            guard !Task.isCancelled else {
                return
            }
            let problem = CataloguePickProblem(error)
            if problem == .unavailable {
                store.catalogueSession.dropPickLists()
            }
            failure = (coffee, problem)
        }
    }

    private func resolve(_ coffeeID: ResourceID) async throws -> CatalogueCoffeeDestination {
        let session = store.catalogueSession
        if let held = session.coffee(coffeeID.rawValue), held.beanId == nil {
            return .newBean(held)
        }
        let answer = try await reads.read(coffeeID)
        session.hold(answer.detail)
        guard let bean = answer.bean else {
            return .newBean(answer.detail)
        }
        return .existingBean(bean)
    }
}

/// The one confirm screen of a coffee picked from CoffeeDB that has no bean yet (M7-T27, M2-T101): the picks start
/// from the coffee's `prefill_attributes` and stay editable; the one button creates the bean and saves the bag.
///
/// - `POST /beans` carries `catalogue_coffee_id`, the bundled vocabulary version and the picks, never a barcode or an
///   Open Food Facts confirmation (the server takes the coffee's name itself; the app sends no text).
/// - 201: the bag is saved on the new bean.
/// - 409 (someone made the bean meanwhile): the coffee and its bean are read as the outbox does after a 409
///   (`CatalogueCoffeeReads`), and the bag goes on that bean; nothing is created. When the coffee then names no bean,
///   or its bean answers 404, the server rejected that bean and none can be made: the outbox parks such a create as
///   rejected (`SyncEngine.adoptCatalogueCoffeeBean`), and this screen says the coffee is not available, with no
///   Try Again (a second tap would only get the same 409) and the way to describe the bag instead.
/// - 404 (switched off, or the coffee is no longer known): the screen says so in one sentence and offers to try again
///   or to describe the bag with the same picks.
/// - No network, 429, 503 or another failure that may pass: the bean is saved on the device with its queued create
///   and the coffee's kept name and link (`AccountStore.addOfflineBean(_:catalogueCoffee:)`), and the bag with it; the
///   outbox creates it later and adopts the coffee's bean on a 409 (ADR 0025 Addendum M7-T26).
/// - 400 is shown and the same body is never sent again; 401 asks to sign in again.
/// - A bean that was made (or saved on the device) before the bag could be written is kept: the next tap writes the
///   bag only.
@MainActor
@Observable
final class CatalogueCoffeeConfirmModel {
    enum Failure: Equatable, Sendable {
        /// 404: the coffee cannot be looked up any more.
        case coffeeGone
        /// A 409 for a coffee that names no bean, or whose bean is gone (404): the server rejected the coffee's bean
        /// and none can be made. The same outcome as the outbox's (parked as rejected); not offered again.
        case beanUnavailable
        /// The device could not save the bean or the bag: try again.
        case retryable
        /// 400: not sent again with the same picks.
        case rejected
        /// 401: sign in again.
        case signInRequired
    }

    enum State: Equatable, Sendable {
        case editing
        case saving
        /// The bag is written; the flow closes.
        case saved(UUID)
        case failed(Failure)
    }

    /// The bean the bag goes on, once there is one.
    private enum Bean: Equatable {
        case server(API.Bean)
        case device(UUID)
    }

    let coffee: API.CatalogueCoffeeDetail
    /// The picks of the "Details" section, prefilled from the coffee.
    var picks: API.BeanAttributes
    /// The bag being added on this screen (`addConfirming`).
    let bag: ShelfEntryEditorModel
    private(set) var state: State = .editing
    private(set) var rejectedRequest: API.BeanCreate?
    private var bean: Bean?

    private let client: APIClient
    private let reads: CatalogueCoffeeReads

    init(coffee: API.CatalogueCoffeeDetail, bag: ShelfEntryEditorModel, client: APIClient, reads: CatalogueCoffeeReads? = nil) {
        self.coffee = coffee
        self.picks = coffee.prefillAttributes
        self.bag = bag
        self.client = client
        self.reads = reads ?? CatalogueCoffeeReads(client: client)
        bag.setConfirmingProduct(name: coffee.name, brand: nil)
    }

    /// The body of `POST /beans`.
    var request: API.BeanCreate {
        API.BeanCreate(
            vocabularyVersion: Vocabulary.version,
            barcode: nil,
            openFoodFactsConfirmed: nil,
            attributes: picks,
            catalogueCoffeeId: coffee.catalogueCoffeeId
        )
    }

    /// The coffee as the bean keeps it: id, name and the credit link (ADR 0067 point 3).
    var keptCoffee: API.BeanCatalogueCoffee {
        API.BeanCatalogueCoffee(catalogueCoffeeId: coffee.catalogueCoffeeId, name: coffee.name, coffeedbUrl: coffee.coffeedbUrl)
    }

    var isSaving: Bool {
        state == .saving
    }

    /// Whether the picks can still be changed: not while saving, and not once a bean exists for them.
    var isEditable: Bool {
        bean == nil && state != .saving
    }

    var canSave: Bool {
        guard bag.canSave, state != .saving, state != .failed(.signInRequired), state != .failed(.beanUnavailable) else {
            return false
        }
        if case .saved = state {
            return false
        }
        return bean != nil || request != rejectedRequest
    }

    /// Creates the bean (or uses the one there is) and writes the bag. Returns the bag's local id once written.
    @discardableResult
    func save() async -> UUID? {
        guard canSave else {
            return nil
        }
        state = .saving
        if bean == nil {
            bean = await makeBean()
        }
        guard let bean else {
            return nil
        }
        return writeBag(on: bean)
    }

    private func makeBean() async -> Bean? {
        let body = request
        // Local-only mode (ADR 0112 point 3): `POST /beans` is not sent. The bean is saved on the device with its queued
        // create and the coffee's kept name and link, as for a failure that may pass; the outbox holds the create.
        if bag.store.sharingMode().isLocalOnly {
            return saveBeanOnDevice(body)
        }
        do {
            return .server(try await client.createBean(body))
        } catch APIError.conflict {
            return await existingBean(body)
        } catch APIError.notFound {
            state = .failed(.coffeeGone)
        } catch APIError.badRequest {
            rejectedRequest = body
            state = .failed(.rejected)
        } catch APIError.unauthorized {
            state = .failed(.signInRequired)
        } catch {
            return failedToSend(error, body: body)
        }
        return nil
    }

    /// After a 409: the coffee's bean, read as the outbox reads it.
    private func existingBean(_ body: API.BeanCreate) async -> Bean? {
        guard let coffeeID = ResourceID(coffee.catalogueCoffeeId) else {
            state = .failed(.retryable)
            return nil
        }
        do {
            let answer = try await reads.read(coffeeID)
            guard let existing = answer.bean else {
                // No `bean_id`, or the bean answered 404 (`CatalogueCoffeeReads` counts that as none): the coffee's
                // bean was rejected and the server makes no other, so another tap would get the same 409. The outbox
                // parks this create as rejected; the screen says the coffee is not available.
                state = .failed(.beanUnavailable)
                return nil
            }
            return .server(existing)
        } catch APIError.notFound {
            state = .failed(.coffeeGone)
        } catch APIError.unauthorized {
            state = .failed(.signInRequired)
        } catch {
            return failedToSend(error, body: body)
        }
        return nil
    }

    /// A failure that may pass: the bean is saved on the device with its queued create. So is a 403 `consent_required`
    /// (ADR 0120), after which the store holds uploads until the sharing answers are given.
    private func failedToSend(_ error: any Error, body: API.BeanCreate) -> Bean? {
        if case .consentRequired? = error as? APIError {
            bag.store.noteConsentRefusal()
        }
        if error is CancellationError || Task.isCancelled {
            state = .editing
            return nil
        }
        return saveBeanOnDevice(body)
    }

    /// The bean with its queued create and the coffee's kept name and link, on the device.
    private func saveBeanOnDevice(_ body: API.BeanCreate) -> Bean? {
        do {
            let result = try bag.store.addOfflineBean(body, catalogueCoffee: keptCoffee)
            return .device(result.bean.localID)
        } catch {
            state = .failed(.retryable)
            return nil
        }
    }

    private func writeBag(on bean: Bean) -> UUID? {
        let written: UUID?
        switch bean {
        case .server(let server):
            written = bag.save(confirmedBean: server)
        case .device(let localID):
            written = bag.save(confirmedStoredBean: localID)
        }
        guard let written else {
            // `bag.failure` says why; the next tap writes the bag only.
            state = .failed(.retryable)
            return nil
        }
        state = .saved(written)
        return written
    }
}
