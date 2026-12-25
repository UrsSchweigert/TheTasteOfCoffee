import Observation
import SwiftUI

/// Where "Add to shelf" of a community page leads: the confirm screen of the add flow, for the bean as the server
/// answered it or for the bean the device has already.
enum ExploreBeanShelfDestination: Hashable, Sendable {
    case server(API.Bean)
    /// A bean on the device. `answered` is the server's answer for the same coffee where the device's copy has no name
    /// of its own (a copy kept from before the curated entry was stored, or a scan that waits for its look-up): it
    /// names the coffee on the bag screen, so no own name is asked for a coffee the server names (M7-T167).
    case stored(UUID, answered: API.Bean? = nil)
}

/// "Add to shelf" on the community page of a coffee. It adds nothing itself: it leads to the bag screen of the add
/// flow, whose Save writes the bag through the store and the outbox. A coffee with a current bag on the shelf shows
/// that instead; a finished bag does not count, so the coffee can be added again.
///
/// A bean on the device that has a name needs no request. Otherwise the bean is read after the tap, never before; in
/// local-only mode nothing is asked, so the button then exists only for a bean on the device. A read that names a
/// bean the device keeps updates the kept copy where nothing waits on it (`AccountStore.takeShownBean`), so the
/// published curated name and maker stay on the shelf (M7-T167).
@MainActor
@Observable
final class ExploreBeanShelfModel {
    enum State: Equatable, Sendable {
        /// Nothing to show: the bean is not on the device and cannot be asked for.
        case hidden
        case offered
        case onShelf
    }

    typealias BeanRead = @MainActor (ResourceID) async throws -> API.Bean

    private(set) var state: State = .hidden
    /// The bean is being read.
    private(set) var isWorking = false
    /// Why the last tap led nowhere.
    private(set) var problem: CataloguePickProblem?
    var destination: ExploreBeanShelfDestination?

    private let beanID: String
    private let store: AccountStore
    private let read: BeanRead?
    private var isLocalOnly = false

    init(beanID: String, store: AccountStore, read: BeanRead?) {
        self.beanID = beanID
        self.store = store
        self.read = read
    }

    /// Reads the shelf again; asks the server nothing.
    func refresh(mode: SharingMode) {
        isLocalOnly = mode.isLocalOnly
        let stored = try? store.bean(serverID: beanID)
        if let stored, isOnShelf(stored) {
            state = .onShelf
        } else if stored != nil || (!isLocalOnly && read != nil && ResourceID(beanID) != nil) {
            state = .offered
        } else {
            state = .hidden
        }
    }

    /// The tap: finds the bean and leads to the bag screen; one at a time.
    func add() async {
        guard !isWorking, state == .offered else {
            return
        }
        problem = nil
        let stored = try? store.bean(serverID: beanID)
        let canRead = !isLocalOnly && read != nil && ResourceID(beanID) != nil
        if let stored, !ShelfBeanSummary(stored).needsOwnName || !canRead {
            destination = .stored(stored.localID)
            return
        }
        guard canRead, let read, let id = ResourceID(beanID) else {
            return
        }
        isWorking = true
        defer {
            isWorking = false
        }
        do {
            let bean = try await read(id)
            guard !Task.isCancelled else {
                return
            }
            if let stored = try? store.bean(serverID: beanID) {
                // The kept copy has no name: the answer refreshes it where nothing waits on it, and names the coffee
                // on the bag screen either way.
                _ = try? store.takeShownBean(bean)
                destination = .stored(stored.localID, answered: bean)
                return
            }
            // A bean of this catalogue coffee, or with this barcode, that waits on the device for its server id is
            // the same coffee: its bag goes on it, and no second copy is made (the look-up or the create's 409 then
            // joins it to the server's bean, ADR 0025).
            if let coffee = bean.catalogueCoffee,
               let pending = try? store.bean(catalogueCoffeeID: coffee.catalogueCoffeeId),
               pending.serverID == nil {
                lead(to: pending, answered: nil)
                return
            }
            if let barcode = bean.barcode,
               let pending = try? store.bean(barcode: barcode),
               pending.serverID == nil {
                lead(to: pending, answered: bean)
                return
            }
            destination = .server(bean)
        } catch {
            guard !Task.isCancelled else {
                return
            }
            if let stored = try? store.bean(serverID: beanID) {
                // The read failed, but the coffee is on the device: the bag screen asks for a name as before.
                destination = .stored(stored.localID)
                return
            }
            problem = CataloguePickProblem(error)
        }
    }

    /// The bag screen for a bean that waits for its server id, or the line that it is on the shelf already.
    private func lead(to pending: StoredBean, answered: API.Bean?) {
        if isOnShelf(pending) {
            state = .onShelf
        } else {
            destination = .stored(pending.localID, answered: answered)
        }
    }

    private func isOnShelf(_ bean: StoredBean) -> Bool {
        let entries = (try? store.shelfEntries()) ?? []
        return entries.contains { entry in !entry.finished && entry.bean?.localID == bean.localID }
    }
}

/// The part of the community page with the button, or the line that the coffee is on the shelf already.
struct ExploreBeanShelfSection: View {
    let model: ExploreBeanShelfModel
    /// The page's title, for VoiceOver.
    let coffee: String

    var body: some View {
        switch model.state {
        case .hidden:
            EmptyView()
        case .offered:
            if let problem = model.problem {
                CataloguePickProblemSection(message: CataloguePickTexts.coffeeMessage(for: problem)) {
                    add()
                }
            }
            Section {
                Button {
                    add()
                } label: {
                    CatalogueAddToShelfLabel(isWorking: model.isWorking)
                        .frame(maxWidth: .infinity, minHeight: 44)
                }
                .buttonStyle(.prominent)
                .disabled(model.isWorking)
                .accessibilityLabel(Text(verbatim: L10n.catalogueCoffeeAddToShelfSpoken(coffee)))
                .accessibilityHint(Text(L10n.catalogueCoffeeAddToShelfHint))
                .accessibilityIdentifier("explore-bean-add")
            }
            .listRowBackground(Color.clear)
        case .onShelf:
            Section {
                Label {
                    Text(L10n.exploreBeanOnShelf)
                        .fixedSize(horizontal: false, vertical: true)
                } icon: {
                    Image(systemName: "checkmark.circle")
                        .accessibilityHidden(true)
                }
                .foregroundStyle(Theme.textPrimary)
                .frame(maxWidth: .infinity, minHeight: 44, alignment: .leading)
                .accessibilityElement(children: .combine)
                .accessibilityIdentifier("explore-bean-on-shelf")
            }
            .cardRow()
        }
    }

    private func add() {
        Task {
            await model.add()
        }
    }
}
