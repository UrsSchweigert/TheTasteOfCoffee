import SwiftUI

/// "Buy again" on a person's own bag (ADR 0127), labelled "Werbung". No price, picture or product name; the deal's title
/// and code are the merchant's own words, shown verbatim.
struct BagOfferCard: View {
    let offer: BagOffer
    let locale: Locale
    let onOpen: () -> Void

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            Text(L10n.offersBuyAgain)
                .font(.headline)
                .foregroundStyle(Theme.textPrimary)
                .accessibilityAddTraits(.isHeader)
                .accessibilityIdentifier("bag-offer-title")
            if let deal = offer.deal {
                Text(verbatim: deal.title)
                    .foregroundStyle(Theme.textPrimary)
                    .accessibilityIdentifier("bag-offer-deal")
                DealTerms(deal: deal, locale: locale)
            }
            Button(action: onOpen) {
                Text(L10n.offersBuyAgainAt(BagOfferCard.shopName(offer.coffee.shop)))
                    .frame(maxWidth: .infinity)
            }
            .buttonStyle(.prominent)
            .accessibilityHint(Text(L10n.dealsOpenShopHint))
            .accessibilityIdentifier("bag-offer-open")
            OfferCommissionNote(identifier: "bag-offer-note")
        }
        .multilineTextAlignment(.leading)
        .fixedSize(horizontal: false, vertical: true)
        .frame(maxWidth: .infinity, alignment: .leading)
        .offerCard(.placement)
    }

    /// The shop's name from the String Catalog, by the protocol's closed id.
    static func shopName(_ shop: API.OfferShop) -> String {
        switch shop {
        case .roastmarket: L10n.offersShopRoastmarket
        }
    }
}
