import SwiftUI

// The community tags under the shelf's bags and the panel they unfold (ADR 0098,
// docs/design/community-on-your-bags.md). Everything here is held in memory: nothing is stored or queued.

extension ShelfScreen {
    /// The bags of the shelf scene, in the order the scene shows them.
    var communityRows: [ShelfRow] {
        screen.primaryHold?.rows ?? model.sceneRows
    }

    /// The server ids of the current bags' beans, in shelf order; a bag without one (not synced, or on this device only)
    /// has no tag.
    var communityBeanIDs: [String] {
        communityRows.compactMap(\.beanServerID)
    }

    /// What a new read depends on: the set of beans (the order of the shelf does not matter) and the paid flag.
    var communityReadID: [String] {
        communityBeanIDs.sorted() + [shelfCommunity.isPaid ? "paid" : "free", sharingMode.isLocalOnly ? "local" : "community"]
    }

    /// The row of tags is drawn for paid access or when at least one current bag has a rated brew.
    var showsCommunityTags: Bool {
        !sharingMode.isLocalOnly && shelfCommunity.showsRow(hasRatedBag: communityRows.contains { row in row.averages.bag != nil })
    }

    /// The tag under a bag of the scene, nil for an empty slot.
    func communityTag(for id: UUID) -> HomeBagTag? {
        guard let row = communityRows.first(where: { $0.id == id }),
              let beanID = row.beanServerID,
              let tag = shelfCommunity.tag(forBean: beanID) else {
            return nil
        }
        return HomeBagTag(
            beanID: beanID,
            tag: tag,
            title: row.bean.title(vocabulary: vocabulary, language: language),
            isOpen: shelfCommunity.openBeanID == beanID
        )
    }

    func loadShelfCommunity() async {
        shelfCommunity.setPaid(await entitlementProvider?.current().canAddOrEditPaidContent() == true)
        await shelfCommunity.load(beanIDs: communityBeanIDs, reader: apiClient, mode: sharingMode)
    }

    /// A tap on a tag: opens its panel in place, or closes it.
    func toggleCommunityPanel(_ beanID: String) {
        if systemReduceMotion {
            shelfCommunity.toggle(bean: beanID)
        } else {
            withAnimation(.easeInOut(duration: 0.25)) {
                shelfCommunity.toggle(bean: beanID)
            }
        }
    }

    func closeCommunityPanel() {
        guard shelfCommunity.openBeanID != nil else {
            return
        }
        if systemReduceMotion {
            shelfCommunity.closePanel()
        } else {
            withAnimation(.easeInOut(duration: 0.25)) {
                shelfCommunity.closePanel()
            }
        }
    }

    /// The panel's full read, once per bean and session, for a paid panel.
    func loadCommunityPanel() async {
        guard let beanID = shelfCommunity.openBeanID,
              case .numbers(let numbers)? = shelfCommunity.tags[beanID], numbers.isFull else {
            return
        }
        let entitlement = await entitlementProvider?.current()
        await shelfCommunity.loadDetails(forBean: beanID, reader: apiClient, names: exploreNames, entitlement: entitlement, mode: sharingMode)
    }

    /// The open panel, under the carousel row with its page controls and above Add Brew.
    @ViewBuilder
    var communityPanelSection: some View {
        if let beanID = shelfCommunity.openBeanID,
           case .numbers(let numbers)? = shelfCommunity.tags[beanID],
           let row = communityRows.first(where: { $0.beanServerID == beanID }) {
            Section {
                ShelfCommunityPanel(
                    title: row.bean.title(vocabulary: vocabulary, language: language),
                    numbers: numbers,
                    details: numbers.isFull ? shelfCommunity.details(forBean: beanID, reader: apiClient, names: exploreNames) : nil,
                    vocabulary: vocabulary,
                    language: language,
                    onClose: { toggleCommunityPanel(beanID) }
                )
                .id(beanID)
                .homeColumnMarker("home-community-panel-column")
                .homeRow(above: .item)
            }
        }
    }
}
