import SwiftUI

/// "Browse roasters" (M7-T86, ADR 0070 point 2.3): the pick flow's country and roaster lists in a read-only mode, and a
/// roaster's page with its offered coffees. Nothing is picked, saved, stored or queued; the lists are the session's
/// (`CatalogueSession`), the credit "Data by coffeeDB" stands on every record, and CoffeeDB text is shown verbatim only.
enum CatalogueBrowse {
    /// VoiceOver's reading of a roaster row: "Roaster, <name>, <city>", or "Roaster, <name>" without a city.
    static func roasterSpokenLabel(name: String, city: String?, bundle: Bundle = .main) -> String {
        guard let city, !city.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else {
            return L10n.catalogueRoasterAccessibility(name: name, bundle: bundle)
        }
        return L10n.catalogueRoasterCityAccessibility(name: name, city: city, bundle: bundle)
    }

    /// The mapped attributes of a coffee as vocabulary labels, in the order origin, process, roast level; an attribute the
    /// server could not map is simply absent.
    static func attributeLabels(_ attributes: API.BeanAttributes, vocabulary: VocabularyStore, language: VocabularyLanguage) -> [String] {
        var labels: [String] = []
        if let origin = attributes.origin {
            labels.append(VocabularyLabels.label(for: origin, in: vocabulary, language: language))
        }
        if let process = attributes.process {
            labels.append(VocabularyLabels.label(for: process, in: vocabulary, language: language))
        }
        if let roastLevel = attributes.roastLevel {
            labels.append(VocabularyLabels.label(for: roastLevel, in: vocabulary, language: language))
        }
        return labels
    }

    /// The labels on one line ("Ethiopia, Washed, Light").
    static func line(_ parts: [String]) -> String {
        parts.joined(separator: ", ")
    }

    /// The roaster's place on one line ("Munich, Germany"); nil without both. The country is the system's name.
    static func place(city: String?, countryCode: String, locale: Locale) -> String? {
        let name = CatalogueRecord.countryName(code: countryCode, locale: locale)
        let parts = [city, name].compactMap { part in part }.filter { part in !part.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty }
        return parts.isEmpty ? nil : line(parts)
    }
}

/// A roaster's page in "Browse roasters": its name, city and country, its credit, and its offered coffees, each with
/// name, origin, process and roast level and its own credit. Read-only: no row can be tapped to pick anything.
struct CatalogueRoasterPageScreen: View {
    let context: CatalogueListContext
    let country: RoasterCountryRow
    let roaster: API.RoasterSummary
    @State private var list: CataloguePageList<API.CatalogueCoffee>

    init(context: CatalogueListContext, country: RoasterCountryRow, roaster: API.RoasterSummary) {
        self.context = context
        self.country = country
        self.roaster = roaster
        let client = context.client
        let fetch: CataloguePageList<API.CatalogueCoffee>.Fetch
        if let roasterID = ResourceID(roaster.roasterId) {
            fetch = CataloguePickReads.coffees(roaster: roasterID, session: context.session) { id, cursor in
                try await client.listRoasterCoffees(id, cursor: cursor)
            }
        } else {
            fetch = { _ in throw APIError.invalidRequest }
        }
        _list = State(initialValue: CataloguePageList(fetch: fetch))
    }

    var body: some View {
        List {
            header
            coffees
        }
        .marbleScreen()
        .navigationTitle(Text(verbatim: roaster.name))
        .navigationBarTitleDisplayMode(.inline)
        .task {
            await list.loadFirst()
        }
    }

    private var header: some View {
        Section {
            VStack(alignment: .leading, spacing: 4) {
                Text(verbatim: roaster.name)
                    .font(.headline)
                    .foregroundStyle(Theme.textPrimary)
                    .fixedSize(horizontal: false, vertical: true)
                if let place = CatalogueBrowse.place(city: roaster.city, countryCode: country.countryCode, locale: context.locale) {
                    Text(verbatim: place)
                        .font(.footnote)
                        .secondaryText()
                        .fixedSize(horizontal: false, vertical: true)
                }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            .frame(minHeight: 44)
            .accessibilityElement(children: .ignore)
            .accessibilityLabel(Text(verbatim: CatalogueBrowse.roasterSpokenLabel(name: roaster.name, city: roaster.city)))
            .accessibilityIdentifier("catalogue-browse-roaster")
            if let url = CatalogueRecord.creditURL(roaster.coffeedbUrl) {
                CataloguePickCredit(url: url, hint: L10n.catalogueRoasterCreditHint, identifier: "catalogue-browse-roaster-credit")
            }
        }
        .surfaceRow()
    }

    @ViewBuilder
    private var coffees: some View {
        CataloguePagedRows(list: list, emptyMessage: L10n.cataloguePickNoCoffees) { coffee in
            coffeeRow(coffee)
        }
    }

    private func coffeeRow(_ coffee: API.CatalogueCoffee) -> some View {
        let labels = CatalogueBrowse.attributeLabels(coffee.prefillAttributes, vocabulary: context.vocabulary, language: context.language)
        return VStack(alignment: .leading, spacing: 0) {
            VStack(alignment: .leading, spacing: 2) {
                Text(verbatim: coffee.name)
                    .foregroundStyle(Theme.textPrimary)
                    .fixedSize(horizontal: false, vertical: true)
                if !labels.isEmpty {
                    Text(verbatim: CatalogueBrowse.line(labels))
                        .font(.footnote)
                        .secondaryText()
                        .fixedSize(horizontal: false, vertical: true)
                }
            }
            .frame(maxWidth: .infinity, minHeight: 44, alignment: .leading)
            .accessibilityElement(children: .ignore)
            .accessibilityLabel(Text(verbatim: CatalogueBrowse.line([coffee.name] + labels)))
            .accessibilityIdentifier("catalogue-browse-coffee-\(coffee.catalogueCoffeeId)")
            if let url = CatalogueRecord.creditURL(coffee.coffeedbUrl) {
                CataloguePickCredit(url: url, hint: L10n.catalogueCoffeeCreditHint, identifier: "catalogue-browse-coffee-\(coffee.catalogueCoffeeId)-credit")
            }
        }
    }
}
