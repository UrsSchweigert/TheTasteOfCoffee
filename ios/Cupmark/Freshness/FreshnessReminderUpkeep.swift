import SwiftUI

/// Keeps the freshness reminders (M12-T26) equal to the signed-in account's open bags: after every save of the store (a
/// bag added, its roast date changed, finished or deleted, also by a pull), when the app comes to the front, when the
/// setting changes and when the entitlement changes. Reads the store and the cached entitlement only; sends nothing.
struct FreshnessReminderUpkeep: ViewModifier {
    let store: AccountStore
    let service: FreshnessReminderService
    @Environment(\.entitlementProvider) private var entitlementProvider
    @Environment(\.scenePhase) private var scenePhase
    /// Bumped by every trigger; the task below runs one pass per value, and a quick run of saves cancels the waiting one.
    @State private var generation = 0

    func body(content: Content) -> some View {
        content
            .task(id: generation) {
                // A short wait, so a sync drain's run of saves makes one pass.
                try? await Task.sleep(for: .milliseconds(400))
                guard !Task.isCancelled else {
                    return
                }
                await reconcile()
            }
            .onReceive(NotificationCenter.default.publisher(for: AccountStore.didSaveNotification, object: store)) { _ in
                generation &+= 1
            }
            .onReceive(NotificationCenter.default.publisher(for: FreshnessReminderSetting.didChangeNotification).receive(on: DispatchQueue.main)) { _ in
                generation &+= 1
            }
            .onReceive(NotificationCenter.default.publisher(for: ServerEntitlementProvider.didChangeNotification).receive(on: DispatchQueue.main)) { _ in
                generation &+= 1
            }
            .onChange(of: scenePhase) { _, phase in
                if phase == .active {
                    generation &+= 1
                }
            }
    }

    private func reconcile() async {
        let isPaid = await entitlementProvider?.current().canAddOrEditPaidContent() ?? false
        guard let entries = try? store.shelfEntries() else {
            return
        }
        let bags = entries.map { entry in
            FreshnessBag(localID: entry.localID, roastDate: entry.roastDate, isOpen: entry.isCurrent)
        }
        await service.reconcile(bags: bags, isPaid: isPaid)
    }
}

extension View {
    /// The reminders' upkeep for `store`'s account; set once, on the signed-in root.
    func freshnessReminderUpkeep(store: AccountStore, service: FreshnessReminderService = .live) -> some View {
        modifier(FreshnessReminderUpkeep(store: store, service: service))
    }
}
