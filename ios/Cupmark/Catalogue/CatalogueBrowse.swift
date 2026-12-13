import SwiftUI

/// "Browse roasters" (M7-T86, ADR 0070 point 2.3): the pick flow's country and roaster lists in a read-only mode, and a
/// roaster's page with its offered coffees. Nothing is picked, saved, stored or queued; the lists are the session's
/// (`CatalogueSession`), the credit "Data by coffeeDB" stands on every record, and CoffeeDB text is shown verbatim only.
enum CatalogueBrowse {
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

    /// The small second line of a coffee row (M7-T105): the mapped labels (origin, process, roast level) on one line, nil
    /// without any.
    static func secondLine(_ labels: [String]) -> String? {
        labels.isEmpty ? nil : line(labels)
    }

    /// The roaster's place on one line ("Munich, Germany"); nil without both. The country is the system's name.
    static func place(city: String?, countryCode: String, locale: Locale) -> String? {
        let name = CatalogueRecord.countryName(code: countryCode, locale: locale)
        let parts = [city, name].compactMap { part in part }.filter { part in !part.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty }
        return parts.isEmpty ? nil : line(parts)
    }
}

/// A roaster's page in "Browse roasters": its name, city and country, its credit, and its offered coffees, each with
/// name, origin, process and roast level, two buttons ("Learn more", "Add to shelf") and its own credit. The row is
/// not a button (ADR 0072 point 5). Browsing is GET only: "Add to shelf" starts the pick flow's own steps on a tap.
struct CatalogueRoasterPageScreen: View {
    let context: CatalogueListContext
    let country: RoasterCountryRow
    let roaster: API.RoasterSummary
    @State private var list: CataloguePageList<API.CatalogueCoffee>
    /// The pick flow's reads for "Add to shelf"; nil when the opener offers no way to save.
    @State private var choice: CatalogueCoffeeChoice?
    @State private var learning: API.CatalogueCoffee?
    @Environment(\.dynamicTypeSize) private var dynamicTypeSize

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
        if let flow = context.addToShelf {
            _choice = State(initialValue: CatalogueCoffeeChoice(store: flow.store, reads: CatalogueCoffeeReads(client: client)))
        } else {
            _choice = State(initialValue: nil)
        }
    }

    var body: some View {
        List {
            header
            if let failure = choice?.failure {
                CataloguePickProblemSection(message: CataloguePickTexts.coffeeMessage(for: failure.problem)) {
                    Task {
                        await choice?.choose(failure.coffee)
                    }
                }
            }
            coffees
        }
        .denseList()
        .marbleScreen()
        .navigationTitle(screenTitle)
        .navigationBarTitleDisplayMode(.inline)
        .task {
            await list.loadFirst()
        }
        .navigationDestination(item: $learning) { coffee in
            CatalogueCoffeePageScreen(coffee: coffee, roaster: roaster, context: pageContext)
        }
        .modifier(RoasterPageAddDestination(choice: choice, flow: context.addToShelf, roaster: roaster, countryCode: country.countryCode))
    }

    private var pageContext: CatalogueCoffeePageContext {
        CatalogueCoffeePageContext(
            vocabulary: context.vocabulary,
            language: context.language,
            countryCode: country.countryCode,
            addToShelf: context.addToShelf,
            pictures: context.pictures,
            looks: context.looks,
            description: CatalogueDescriptionSource.live(client: context.client, session: context.session)
        )
    }

    /// The roaster's name, CoffeeDB text, verbatim.
    private var screenTitle: Text {
        Text(verbatim: roaster.name)
    }

    /// "Roaster, <name>, <city>" for VoiceOver.
    private var spokenRoaster: String {
        CatalogueRecord.roasterAccessibilityLabel(name: roaster.name, city: roaster.city)
    }

    private var header: some View {
        Section {
            HStack(alignment: .top, spacing: 8) {
                CatalogueSourceMark()
                // The credit stands right behind the name (M14-T73): on the name's line when it fits, and wraps under it
                // at large text sizes. The name and the town are one VoiceOver element of their own; the credit is a link.
                HStack(alignment: .firstTextBaseline, spacing: 6) {
                    VStack(alignment: .leading, spacing: 4) {
                        Text(verbatim: roaster.name)
                            .font(.headline)
                            .foregroundStyle(Theme.textPrimary)
                            .multilineTextAlignment(.leading)
                            .fixedSize(horizontal: false, vertical: true)
                        if let place = CatalogueBrowse.place(city: roaster.city, countryCode: country.countryCode, locale: context.locale) {
                            Text(verbatim: place)
                                .font(.footnote)
                                .secondaryText()
                                .multilineTextAlignment(.leading)
                                .fixedSize(horizontal: false, vertical: true)
                        }
                    }
                    .accessibilityElement(children: .ignore)
                    .accessibilityLabel(Text(verbatim: spokenRoaster))
                    .accessibilityIdentifier("catalogue-browse-roaster")
                    if let url = CatalogueRecord.creditURL(roaster.coffeedbUrl) {
                        CatalogueCompactCredit(url: url, hint: L10n.catalogueRoasterCreditHint, identifier: "catalogue-browse-roaster-credit", isInline: true)
                    }
                }
                .frame(maxWidth: .infinity, alignment: .leading)
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            .frame(minHeight: 44)
        }
        .surfaceRow()
    }

    @ViewBuilder
    private var coffees: some View {
        CataloguePagedRows(list: list, emptyMessage: L10n.cataloguePickNoCoffees) { coffee in
            coffeeRow(coffee)
        }
    }

    /// The name and the label line of a coffee row, one VoiceOver element. "Data by coffeeDB" is a link of its own in a column
    /// beside it, at the bottom (the label line), laid out in an HStack so it takes the room its text needs at any text
    /// size and never covers the labels; at accessibility text sizes it stands under the buttons instead.
    private func coffeeTexts(_ coffee: API.CatalogueCoffee, labels: [String], spoken: String, identifier: String, creditURL: URL?) -> some View {
        HStack(alignment: .bottom, spacing: 8) {
            VStack(alignment: .leading, spacing: 0) {
                Text(verbatim: coffee.name)
                    .foregroundStyle(Theme.textPrimary)
                    .fixedSize(horizontal: false, vertical: true)
                if let line = CatalogueBrowse.secondLine(labels) {
                    Text(verbatim: line)
                        .font(.footnote)
                        .secondaryText()
                        .fixedSize(horizontal: false, vertical: true)
                }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            .accessibilityElement(children: .ignore)
            .accessibilityLabel(Text(verbatim: spoken))
            .accessibilityIdentifier(identifier)
            if let url = creditURL, !dynamicTypeSize.isAccessibilitySize {
                CatalogueCompactCredit(url: url, hint: L10n.catalogueCoffeeCreditHint, identifier: "\(identifier)-credit", isInline: true)
            }
        }
        // The capsule buttons' hit areas reach 9 pt above them: keep the credit's target clear of those.
        .padding(.bottom, creditURL != nil && !dynamicTypeSize.isAccessibilitySize ? CompactActionButtonStyle.hitInset : 0)
    }

    /// One compact row (M7-T105): the name, one small line of labels, then the two small capsule buttons under the text,
    /// with "Data by coffeeDB" beside the name and labels (under the buttons at accessibility text sizes). No picture here:
    /// the list asks the server for no picture (M7-T148, owner 2026-12-11); the coffee's page loads its own when it opens.
    /// No card box; the list's thin dividers separate the rows.
    private func coffeeRow(_ coffee: API.CatalogueCoffee) -> some View {
        let labels = CatalogueBrowse.attributeLabels(coffee.prefillAttributes, vocabulary: context.vocabulary, language: context.language)
        let spoken = CatalogueBrowse.line([coffee.name] + labels)
        let identifier = "catalogue-browse-coffee-\(coffee.catalogueCoffeeId)"
        let isWorking = choice?.pending == coffee.catalogueCoffeeId
        let creditURL = CatalogueRecord.creditURL(coffee.coffeedbUrl)
        let buttons = CatalogueCoffeeRowButtons(
            coffeeName: coffee.name,
            identifier: identifier,
            canAdd: choice != nil,
            isWorking: isWorking,
            isBusy: choice?.pending != nil,
            onLearnMore: {
                learning = coffee
            },
            onAdd: {
                Task {
                    await choice?.choose(coffee)
                }
            }
        )
        return VStack(alignment: .leading, spacing: 0) {
            coffeeTexts(coffee, labels: labels, spoken: spoken, identifier: identifier, creditURL: creditURL)
            buttons
            if let url = creditURL, dynamicTypeSize.isAccessibilitySize {
                CataloguePickCredit(url: url, hint: L10n.catalogueCoffeeCreditHint, identifier: "\(identifier)-credit")
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(.vertical, 6)
    }
}

/// `catalogueAddToShelfDestination` for a choice that exists only when the opener offers "Add to shelf".
private struct RoasterPageAddDestination: ViewModifier {
    let choice: CatalogueCoffeeChoice?
    let flow: CataloguePickFlow?
    let roaster: API.RoasterSummary
    let countryCode: String

    @ViewBuilder
    func body(content: Content) -> some View {
        if let choice {
            content.catalogueAddToShelfDestination(choice: choice, flow: flow, roaster: roaster, countryCode: countryCode)
        } else {
            content
        }
    }
}
