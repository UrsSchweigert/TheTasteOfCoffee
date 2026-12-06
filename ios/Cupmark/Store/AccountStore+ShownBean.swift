import Foundation

extension AccountStore {
    /// A bean the server answered because a screen showed it (M7-T16, ADR 0067 point 3: CoffeeDB text is refreshed
    /// when shown). Its roaster is held for the session only (`CatalogueSession`), never stored. A cached copy that
    /// waits for nothing takes the answer as the pull would (the roaster is no change, `API.Bean.storedPart`), so the
    /// kept coffee name follows CoffeeDB; a copy with a queued or parked operation keeps its local values. Returns
    /// whether the store was written.
    @discardableResult
    func takeShownBean(_ bean: API.Bean) throws -> Bool {
        catalogueSession.take(bean)
        guard let local = try self.bean(serverID: bean.beanId), local.syncState == .synced else {
            return false
        }
        guard try outboxOperations(for: local.localID).isEmpty else {
            return false
        }
        if let stored = try? local.apiBean(), stored == bean.storedPart {
            return false
        }
        try write {
            local.apply(bean)
            try save()
        }
        return true
    }
}
