import SwiftUI

/// M2-T175, REMOVED BY M2-T176: the triple tap and the banner.
extension View {
    /// Makes the view the hidden switch: a triple tap and, only while the gate is open, an accessibility action.
    /// With the gate closed it adds nothing (no gesture, no action).
    func offerPreviewSwitch() -> some View {
        modifier(OfferPreviewSwitch())
    }

    /// The banner that says which view the preview shows, under the content while the preview is on.
    func offerPreviewBanner(_ model: OfferPreviewModel) -> some View {
        safeAreaInset(edge: .bottom, spacing: 0) {
            if let mode = model.mode {
                Text(mode == .paid ? L10n.previewPaid : L10n.previewFree)
                    .sectionNotePlate()
                    .padding(.horizontal, 12)
                    .padding(.bottom, 4)
                    .accessibilityIdentifier("offer-preview-banner")
            }
        }
    }
}

private struct OfferPreviewSwitch: ViewModifier {
    @Environment(\.offerPreview) private var preview
    @Environment(\.entitlementProvider) private var provider

    func body(content: Content) -> some View {
        if let preview, preview.isAvailable {
            content
                .onTapGesture(count: 3) {
                    toggle(preview)
                }
                .accessibilityAction(named: Text(L10n.previewSwitch)) {
                    toggle(preview)
                }
        } else {
            content
        }
    }

    private func toggle(_ preview: OfferPreviewModel) {
        Task {
            let real: Entitlement
            if let wrapper = provider as? PreviewEntitlementProvider {
                real = await wrapper.realEntitlement()
            } else if let provider {
                real = await provider.current()
            } else {
                real = .free
            }
            preview.toggle(realIsPaid: real.canAddOrEditPaidContent())
        }
    }
}
