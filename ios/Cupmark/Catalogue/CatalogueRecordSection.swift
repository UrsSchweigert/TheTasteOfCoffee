import SwiftUI

/// The catalogue coffee and its roaster on a bean screen (M7-T16): the bag screen, the confirm screen and the bean
/// detail. Each record carries the credit "Data by coffeeDB", linked to its page on coffeedb.pro (CoffeeDB's terms,
/// ADR 0053 point 6). Shows nothing for a bean without a catalogue coffee and without a roaster.
///
/// - CoffeeDB text (names, city, the website's host) is shown with `Text(verbatim:)` only.
/// - Links open in Safari only when tapped (`Link`); the section loads nothing from coffeedb.pro or a roaster's site,
///   and has no picture (ADR 0067, addendum of 2026-12-05).
/// - Every link is at least 44 points high; VoiceOver reads the roaster as "Roaster, <name>, <city>", with the country
///   as its value.
struct CatalogueRecordSection: View {
    let record: CatalogueRecord

    var body: some View {
        if !record.isEmpty {
            Section {
                if let coffee = record.coffee {
                    LabeledContent {
                        Text(verbatim: coffee.name)
                            .multilineTextAlignment(.trailing)
                    } label: {
                        Text(L10n.catalogueCoffee)
                    }
                    .accessibilityElement(children: .combine)
                    .accessibilityIdentifier("catalogue-coffee")
                    if let url = coffee.creditURL {
                        CatalogueLink(url: url, hint: L10n.catalogueCoffeeCreditHint, identifier: "catalogue-coffee-credit") {
                            Text(L10n.catalogueCredit)
                        }
                    }
                }
                if let roaster = record.roaster {
                    roasterRow(roaster)
                    if let website = roaster.website, let host = roaster.websiteHost {
                        CatalogueLink(url: website, hint: L10n.catalogueWebsiteHint, identifier: "catalogue-roaster-website") {
                            Label {
                                Text(verbatim: host)
                            } icon: {
                                Image(systemName: "globe")
                                    .accessibilityHidden(true)
                            }
                        }
                        .accessibilityLabel(Text(L10n.catalogueWebsite))
                        .accessibilityValue(Text(verbatim: host))
                    }
                    if let url = roaster.creditURL {
                        CatalogueLink(url: url, hint: L10n.catalogueRoasterCreditHint, identifier: "catalogue-roaster-credit") {
                            Text(L10n.catalogueCredit)
                        }
                    }
                }
            } header: {
                ThemeBeanFormHeader(title: record.roaster == nil ? L10n.catalogueCoffeeHeader : L10n.catalogueRoasterHeader, titleStyle: BagTypeScale.sectionTitleStyle)
            }
            .surfaceRow()
        }
    }

    private func roasterRow(_ roaster: CatalogueRecord.Roaster) -> some View {
        VStack(alignment: .leading, spacing: 2) {
            Text(verbatim: roaster.name)
                .fontWeight(.semibold)
                .foregroundStyle(Theme.textPrimary)
                .fixedSize(horizontal: false, vertical: true)
            if let place = roaster.place {
                Text(verbatim: place)
                    .font(.footnote)
                    .secondaryText()
                    .fixedSize(horizontal: false, vertical: true)
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(Text(verbatim: CatalogueRecord.roasterAccessibilityLabel(roaster)))
        .accessibilityValue(Text(verbatim: roaster.country ?? String()))
        .accessibilityIdentifier("catalogue-roaster")
    }
}

/// A link of the catalogue section: opens `url` in Safari when tapped, and only then. The whole row is the target, at
/// least 44 points high.
private struct CatalogueLink<Content: View>: View {
    let url: URL
    let hint: LocalizedStringKey
    let identifier: String
    @ViewBuilder let content: Content

    var body: some View {
        Link(destination: url) {
            content
                .accentText()
                .multilineTextAlignment(.leading)
                .fixedSize(horizontal: false, vertical: true)
                .frame(maxWidth: .infinity, minHeight: 44, alignment: .leading)
                .contentShape(Rectangle())
        }
        .accessibilityHint(Text(hint))
        .accessibilityIdentifier(identifier)
    }
}
