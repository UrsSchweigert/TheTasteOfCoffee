import SwiftUI

/// The pages the Sources page links to: the licence texts of Open Food Facts and CoffeeDB's own site for its credit
/// "Powered by coffeeDB" (M7-T17, ADR 0067). A tap opens the browser; the app itself loads nothing from them. There
/// is no link to Open Food Facts itself: the app names none of its hosts (ADR 0011).
enum SourceLicence: CaseIterable {
    /// The Open Food Facts database.
    case openDatabase
    /// The Open Food Facts pictures.
    case attributionShareAlike
    /// CoffeeDB: "Powered by coffeeDB", once in the app, as CoffeeDB's terms ask (ADR 0053 point 6).
    case coffeeDB
    /// GeoNames, the table of towns that sorts roasters by distance (M7-T88, ADR 0070 point 3.5): the credit, linked.
    case geoNames
    /// The text of the licence of that table, CC BY 4.0.
    case attribution
    /// Natural Earth, the outlines of the world map above the country list: public domain, credited on this page anyway.
    case naturalEarth

    var url: URL? {
        switch self {
        case .openDatabase: URL(string: "https://opendatacommons.org/licenses/odbl/1-0/")
        case .attributionShareAlike: URL(string: "https://creativecommons.org/licenses/by-sa/3.0/")
        case .coffeeDB: URL(string: "https://coffeedb.pro")
        case .geoNames: URL(string: "https://www.geonames.org")
        case .attribution: URL(string: "https://creativecommons.org/licenses/by/4.0/")
        case .naturalEarth: URL(string: "https://www.naturalearthdata.com/about/terms-of-use/")
        }
    }

    var title: LocalizedStringKey {
        switch self {
        case .openDatabase: L10n.sourcesLinkOpenDatabase
        case .attributionShareAlike: L10n.sourcesLinkAttributionShareAlike
        case .coffeeDB: L10n.sourcesLinkCoffeeDB
        case .geoNames: L10n.sourcesLinkGeoNames
        case .attribution: L10n.sourcesLinkAttribution
        case .naturalEarth: L10n.sourcesLinkNaturalEarth
        }
    }

    var identifier: String {
        switch self {
        case .openDatabase: "sources-link-odbl"
        case .attributionShareAlike: "sources-link-cc-by-sa"
        case .coffeeDB: "sources-link-coffeedb"
        case .geoNames: "sources-link-geonames"
        case .attribution: "sources-link-cc-by"
        case .naturalEarth: "sources-link-natural-earth"
        }
    }
}

/// "Sources" in Settings (M2-T146, ADR 0011): where the catalogue's data and pictures come from, with their licences.
/// It is the one place that credits Open Food Facts; no credit line stands under a photo. It also carries CoffeeDB's
/// "Powered by coffeeDB" once (M7-T17), beside the "Data by coffeeDB" of each record on the bean screens. Read-only.
struct SourcesScreen: View {
    var body: some View {
        List {
            Section {
                Text(L10n.sourcesOpenFoodFactsName)
                    .font(.headline)
                    .accessibilityAddTraits(.isHeader)
                    .accessibilityIdentifier("sources-open-food-facts")
                paragraph(L10n.sourcesOpenFoodFactsData, licence: .openDatabase, identifier: "sources-data")
                paragraph(L10n.sourcesOpenFoodFactsPictures, licence: .attributionShareAlike, identifier: "sources-pictures")
            }
            .cardRow()
            // CoffeeDB (M7-T17, ADR 0067): what is asked of it and when, and its credit, linked and opened only on a tap.
            Section {
                Text(L10n.sourcesCoffeeDBName)
                    .font(.headline)
                    .accessibilityAddTraits(.isHeader)
                    .accessibilityIdentifier("sources-coffeedb")
                paragraph(L10n.sourcesCoffeeDBData, licence: .coffeeDB, identifier: "sources-coffeedb-data")
                Text(L10n.sourcesCoffeeDBPictures)
                    .fixedSize(horizontal: false, vertical: true)
                    .accessibilityIdentifier("sources-coffeedb-pictures")
            }
            .cardRow()
            // GeoNames (M7-T88, ADR 0070 point 3.5): the credit CC BY 4.0 asks for, linked, opened only on a tap.
            Section {
                Text(L10n.sourcesGeoNamesName)
                    .font(.headline)
                    .accessibilityAddTraits(.isHeader)
                    .accessibilityIdentifier("sources-geonames")
                paragraph(L10n.sourcesGeoNamesData, licence: .geoNames, identifier: "sources-geonames-data")
                licenceLink(.attribution)
            }
            .cardRow()
            // Natural Earth: the outlines of the country map. Public domain and no credit asked; credited all the same.
            Section {
                Text(L10n.sourcesNaturalEarthName)
                    .font(.headline)
                    .accessibilityAddTraits(.isHeader)
                    .accessibilityIdentifier("sources-natural-earth")
                paragraph(L10n.sourcesNaturalEarthData, licence: .naturalEarth, identifier: "sources-natural-earth-data")
            }
            .cardRow()
        }
        .marbleScreen()
        .navigationTitle(Text(L10n.sourcesTitle))
        .navigationBarTitleDisplayMode(.inline)
    }

    /// What is taken and under which licence, with the link to the licence's text under it.
    @ViewBuilder
    private func paragraph(_ text: LocalizedStringKey, licence: SourceLicence, identifier: String) -> some View {
        Text(text)
            .fixedSize(horizontal: false, vertical: true)
            .accessibilityIdentifier(identifier)
        licenceLink(licence)
    }

    @ViewBuilder
    private func licenceLink(_ licence: SourceLicence) -> some View {
        if let url = licence.url {
            Link(destination: url) {
                Text(licence.title)
                    .accentText()
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .minimumTapTarget()
            }
            .accessibilityIdentifier(licence.identifier)
        }
    }
}
