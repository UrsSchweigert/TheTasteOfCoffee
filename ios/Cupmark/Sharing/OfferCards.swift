import SwiftUI

/// Every kind of card or entry the app shows as an offer (ADR 0113 point 2). Each carries the label "Werbung" through
/// `offerCard(_:)`; a new kind must name its label here, and `scripts/offer-card-label.test.mjs` fails when a view named
/// like an offer card does not use `offerCard(_:)`. The app has no offer card on a screen today: the Deals list and the
/// placement cards are built later and use this label from their first day.
enum OfferCardKind: CaseIterable, Sendable {
    /// A placement offer card on the shelf or on a bag.
    case placement
    /// One entry of the Deals list.
    case dealsEntry

    /// The catalogue key of the label. Both languages read "Werbung", as the owner's text says.
    var labelKey: String {
        switch self {
        case .placement, .dealsEntry: "offers.label.werbung"
        }
    }

    /// The card may show. With the build switch off nothing changes; with it on, no card of any kind shows while the
    /// person's offers answer is not yes (`OffersState`).
    func isShown(in state: OffersState) -> Bool {
        state.allowsOffers
    }
}

/// The label "Werbung" (advertising) of an offer card. One view for every card; the text is the catalogue's.
struct WerbungLabel: View {
    var body: some View {
        Text(L10n.offersLabelWerbung)
            .font(.caption.weight(.semibold))
            .foregroundStyle(Theme.textPrimary)
            .padding(.horizontal, 8)
            .padding(.vertical, 2)
            .background(Theme.formBackground, in: Capsule())
            .accessibilityIdentifier("offer-label-werbung")
    }
}

/// The note under the offers switch and reachable from the Deals list (ADR 0113 point 2): offers are marked Werbung, Mokiva
/// may earn a commission, and a rating or a ranking never changes.
struct OfferCommissionNote: View {
    let identifier: String

    var body: some View {
        Text(L10n.consentOffersNote)
            .font(.footnote)
            .secondaryText()
            .fixedSize(horizontal: false, vertical: true)
            .accessibilityIdentifier(identifier)
    }
}

extension View {
    /// Puts the "Werbung" label above an offer card of `kind`. VoiceOver reads the label first.
    func offerCard(_ kind: OfferCardKind) -> some View {
        VStack(alignment: .leading, spacing: 6) {
            WerbungLabel()
            self
        }
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("offer-card-\(String(describing: kind))")
    }
}

extension AccountStore {
    /// A tap on the Deals row (ADR 0113 point 3): the offers answer becomes yes at once, with no sheet, with the same
    /// answer and text version as the onboarding switch (the server sets the date). Returns false when the store has no
    /// profile, true otherwise (also when the answer was yes already, which writes nothing). With the build switch off the
    /// row does not change an answer and the list opens as before.
    @discardableResult
    func turnOffersOnFromDealsRow() throws -> Bool {
        guard previewSwitch.isOn else {
            return true
        }
        return try setOffersAnswer(true, version: ConsentTextVersion.current)
    }
}
