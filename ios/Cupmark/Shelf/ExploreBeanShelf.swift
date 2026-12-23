import Observation
import SwiftUI

/// Where "Add to shelf" of a community page leads: the confirm screen of the add flow, for the bean as the server
/// answered it or for the bean the device has already.
enum ExploreBeanShelfDestination: Hashable, Sendable {
    case server(API.Bean)
    case stored(UUID)
}

/// "Add to shelf" on the community page of a coffee. It adds nothing itself: it leads to the bag screen of the add
/// flow, whose Save writes the bag through the store and the outbox. A coffee with a current bag on the shelf shows
/// that instead; a finished bag does not count, so the coffee can be added again.
///
/// A bean on the device needs no request. Otherwise the bean is read after the tap, never before; in local-only mode
/// nothing is asked, so the button then exists only for a bean on the device.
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
        if let stored = try? store.bean(serverID: beanID) {
            destination = .stored(stored.localID)
            return
        }
        guard !isLocalOnly, let read, let id = ResourceID(beanID) else {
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
            // A bean of this catalogue coffee that waits on the device for its server id is the same coffee: its bag
            // goes on it, and no second copy is made.
            if let coffee = bean.catalogueCoffee,
               let pending = try? store.bean(catalogueCoffeeID: coffee.catalogueCoffeeId),
               pending.serverID == nil {
                if isOnShelf(pending) {
                    state = .onShelf
                } else {
                    destination = .stored(pending.localID)
                }
                return
            }
            destination = .server(bean)
        } catch {
            guard !Task.isCancelled else {
                return
            }
            problem = CataloguePickProblem(error)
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
