import SwiftUI

extension ShelfScreen {
    /// Reads whether the "Help me choose" row shows: paid or trial access and a coach that is available. A free person asks
    /// nothing at all.
    func loadShopEntry() async {
        let paid = await entitlementProvider?.current().canAddOrEditPaidContent() == true
        await shopEntry.load(hasPaidAccess: paid, service: coachService)
    }
}
