import SwiftUI

/// What a coffee page needs to know about where it was opened from (M7-T95, ADR 0072 point 3).
struct CatalogueCoffeePageContext {
    let vocabulary: VocabularyStore
    let language: VocabularyLanguage
    /// The roaster's country (ISO code) when the opener knows it; the place line shows the city alone without it.
    let countryCode: String?
    /// The pick flow's steps for "Add to shelf"; nil hides the button (nothing to save to).
    let addToShelf: CataloguePickFlow?
    /// The loader of the coffee's picture (M7-T94); nil shows the stock bag only.
    var pictures: CataloguePictureLoader? = nil
    /// The session's bag looks (M7-T108, M7-T111): the bag at the top is drawn from them, so it is the bag of the
    /// "New today" card that opened the page. Nil shows the stock bag only.
    var looks: NewTodayLooks? = nil
    /// Where the roaster's description comes from (M7-T119); nil shows none.
    var description: CatalogueDescriptionSource? = nil
    /// The stock bag to start with (a "New today" card's own); nil takes one by the coffee's id.
    var bagArt: String? = nil

    var locale: Locale { BeanEntryScreen.locale(for: language) }
}

/// One read-only fact of a coffee: the attribute, its vocabulary label and, where the app has one, the short
/// explanation of the value (M7-T114).
struct CatalogueCoffeeFact: Equatable {
    let field: BeanAttributeField
    let value: String
    var explanation: String? = nil
}

extension CatalogueBrowse {
    /// The small leading icon of a fact: decorative, the label and value are read.
    static func symbol(for field: BeanAttributeField) -> String {
        switch field {
        case .origin: return "globe"
        case .variety: return "leaf"
        case .process: return "drop"
        case .roastLevel: return "flame"
        default: return "circle"
        }
    }

    /// The facts of the page's "details" rows in the order Origin, Process, Roast level; an attribute the server could
    /// not map has no row. Nothing else is invented (ADR 0072 point 3).
    static func facts(
        _ attributes: API.BeanAttributes,
        vocabulary: VocabularyStore,
        language: VocabularyLanguage,
        coffeeID: String = "",
        bundle: Bundle = .main
    ) -> [CatalogueCoffeeFact] {
        var facts: [CatalogueCoffeeFact] = []
        if let origin = attributes.origin {
            facts.append(fact(.origin, origin, vocabulary: vocabulary, language: language, coffeeID: coffeeID, after: facts, bundle: bundle))
        }
        if let variety = attributes.variety {
            facts.append(fact(.variety, variety, vocabulary: vocabulary, language: language, coffeeID: coffeeID, after: facts, bundle: bundle))
        }
        if let process = attributes.process {
            facts.append(fact(.process, process, vocabulary: vocabulary, language: language, coffeeID: coffeeID, after: facts, bundle: bundle))
        }
        if let roastLevel = attributes.roastLevel {
            facts.append(CatalogueCoffeeFact(field: .roastLevel, value: VocabularyLabels.label(for: roastLevel, in: vocabulary, language: language)))
        }
        return facts
    }

    /// A fact with the explanation of its value, where the app has one (M7-T114), in a wording that does not start like
    /// the ones above it (M7-T128).
    private static func fact<Item: VocabularyItem>(
        _ field: BeanAttributeField,
        _ item: Item,
        vocabulary: VocabularyStore,
        language: VocabularyLanguage,
        coffeeID: String,
        after facts: [CatalogueCoffeeFact],
        bundle: Bundle
    ) -> CatalogueCoffeeFact {
        let openings = Set(facts.compactMap(\.explanation).map(AttributeExplanations.opening(of:)))
        return CatalogueCoffeeFact(
            field: field,
            value: VocabularyLabels.label(for: item, in: vocabulary, language: language),
            explanation: AttributeExplanations.text(for: item, language: language, coffeeID: coffeeID, field: field, avoiding: openings, bundle: bundle)
        )
    }
}

/// Opens the pick flow's confirm screen for a coffee, pushed on the current stack (M7-T95, ADR 0072 point 4): the same
/// `CatalogueCoffeeDestinationView` as the pick flow, so the save, the 409 and 404 handling and the closing are its.
struct CatalogueAddToShelfDestination: ViewModifier {
    @Bindable var choice: CatalogueCoffeeChoice
    let flow: CataloguePickFlow?
    let roaster: API.RoasterSummary?
    let countryCode: String?

    func body(content: Content) -> some View {
        content.navigationDestination(item: $choice.destination) { destination in
            if let flow, let roaster {
                CatalogueCoffeeDestinationView(flow: flow, destination: destination, roaster: roaster, countryCode: countryCode ?? "")
            }
        }
    }
}

extension View {
    func catalogueAddToShelfDestination(choice: CatalogueCoffeeChoice, flow: CataloguePickFlow?, roaster: API.RoasterSummary?, countryCode: String?) -> some View {
        modifier(CatalogueAddToShelfDestination(choice: choice, flow: flow, roaster: roaster, countryCode: countryCode))
    }
}

/// The two buttons of a coffee row on the roaster page: "Learn more" and "Add to shelf" side by side, left-aligned and
/// only as wide as their labels, stacked ("Add to shelf" first) at accessibility text sizes. They stand in the row's text
/// column; each has a 44 pt hit area (`CompactActionButtonStyle`); neither makes the row a button.
struct CatalogueCoffeeRowButtons: View {
    let coffeeName: String
    let identifier: String
    let canAdd: Bool
    /// This coffee is being read (a progress indicator); `isBusy`: any coffee is, so a second tap would be ignored.
    let isWorking: Bool
    let isBusy: Bool
    let onLearnMore: @MainActor () -> Void
    let onAdd: @MainActor () -> Void
    @Environment(\.dynamicTypeSize) private var dynamicTypeSize

    var body: some View {
        if dynamicTypeSize.isAccessibilitySize {
            VStack(alignment: .leading, spacing: 8) {
                addButton
                learnButton
            }
        } else {
            // "Add to shelf" sits at the trailing edge (M14-T73); "Learn more" at the leading one.
            HStack(spacing: 8) {
                learnButton
                Spacer(minLength: 0)
                addButton
            }
        }
    }

    private var learnButton: some View {
        Button {
            onLearnMore()
        } label: {
            Label {
                Text(L10n.catalogueCoffeeLearnMore)
            } icon: {
                Image(systemName: "info.circle")
                    .accessibilityHidden(true)
            }
        }
        .buttonStyle(.compactAction)
        .accessibilityLabel(Text(verbatim: L10n.catalogueCoffeeLearnMoreSpoken(coffeeName)))
        .accessibilityIdentifier("\(identifier)-learn")
    }

    @ViewBuilder
    private var addButton: some View {
        if canAdd {
            Button {
                onAdd()
            } label: {
                CatalogueAddToShelfLabel(isWorking: isWorking)
            }
            .buttonStyle(.compactActionFilled)
            .disabled(isBusy)
            .accessibilityLabel(Text(verbatim: L10n.catalogueCoffeeAddToShelfSpoken(coffeeName)))
            .accessibilityHint(Text(L10n.catalogueCoffeeAddToShelfHint))
            .accessibilityIdentifier("\(identifier)-add")
        }
    }
}

/// The text of an "Add to shelf" button, with a progress indicator while the coffee is being read.
struct CatalogueAddToShelfLabel: View {
    let isWorking: Bool

    var body: some View {
        HStack(spacing: 6) {
            if isWorking {
                ProgressView()
                    .accessibilityHidden(true)
            } else {
                Image(systemName: "plus.circle")
                    .accessibilityHidden(true)
            }
            Text(L10n.catalogueCoffeeAddToShelf)
                .multilineTextAlignment(.center)
        }
    }
}

/// The coffee page (M7-T95, ADR 0072 point 3): one read-only screen for a coffee the list already read. The page shows at
/// once from the values it is given and makes one read of its own for the roaster's description (M7-T119, ADR 0076). "Add to shelf" at the end starts the pick flow's
/// steps (a request only after the tap). Reused by the roaster page and, later, by "New today" (M7-T98) and the
/// community cards (M4-T45). Every CoffeeDB text is shown verbatim.
struct CatalogueCoffeePageScreen: View {
    let coffee: API.CatalogueCoffee
    let roaster: API.RoasterSummary?
    let context: CatalogueCoffeePageContext
    @State private var choice: CatalogueCoffeeChoice?
    /// The roaster's own words about the coffee, in memory only; nil until read, and without one.
    @State private var roasterText: String?

    init(coffee: API.CatalogueCoffee, roaster: API.RoasterSummary?, context: CatalogueCoffeePageContext) {
        self.coffee = coffee
        self.roaster = roaster
        self.context = context
        if let flow = context.addToShelf {
            _choice = State(initialValue: CatalogueCoffeeChoice(store: flow.store, reads: CatalogueCoffeeReads(client: flow.client)))
        } else {
            _choice = State(initialValue: nil)
        }
    }

    var body: some View {
        List {
            bagSection
            nameSection
            factsSection
            creditSection
            buySection
            addSection
        }
        .marbleScreen()
        .navigationTitle(screenTitle)
        .navigationBarTitleDisplayMode(.inline)
        .task {
            roasterText = await context.description?.text(of: coffee.catalogueCoffeeId)
        }
        .modifier(PageDestination(choice: choice, flow: context.addToShelf, roaster: roaster, countryCode: context.countryCode))
    }

    /// The coffee's name, CoffeeDB text, verbatim.
    private var screenTitle: Text {
        Text(verbatim: coffee.name)
    }

    /// "Add to shelf, <coffee>" for VoiceOver.
    private var spokenAdd: String {
        L10n.catalogueCoffeeAddToShelfSpoken(coffee.name)
    }

    /// "Buy now, <coffee>" for VoiceOver (M14-T73).
    private var spokenBuy: String {
        L10n.catalogueCoffeeBuyNowSpoken(coffee.name)
    }

    /// The bag at the top (M7-T111, owner 2026-12-08): the bag of a "New today" card, bigger, in place of the plain
    /// picture. The coffee's picture is on it, as the cut front or whole; the stock bag stands while it loads and
    /// for a coffee without a picture. Decorative: the coffee's name below is what VoiceOver reads (ADR 0072 point 2).
    private var bagSection: some View {
        Section {
            CatalogueCoffeeBag(
                imageID: coffee.imageId,
                art: context.bagArt ?? CatalogueCoffeeBag.art(forCoffee: coffee.catalogueCoffeeId),
                pictures: context.pictures,
                looks: context.looks
            )
            .frame(maxWidth: .infinity)
            .listRowInsets(EdgeInsets())
        }
        .listRowBackground(Color.clear)
    }

    /// The first card: the coffee's name, the roaster and its town, and under them the roaster's text with its credit in
    /// brackets (M7-T141, owner 2026-12-09), with no header of its own. The name block is one VoiceOver element; the
    /// text follows as the next one, so VoiceOver reads name, text and credit in that order and the credit stays a link.
    private var nameSection: some View {
        Section {
            VStack(alignment: .leading, spacing: 8) {
                VStack(alignment: .leading, spacing: 4) {
                    Text(verbatim: coffee.name)
                        .font(.headline)
                        .foregroundStyle(Theme.textPrimary)
                        .fixedSize(horizontal: false, vertical: true)
                        .accessibilityIdentifier("catalogue-coffee-page-name")
                    if let roaster {
                        Text(verbatim: roaster.name)
                            .foregroundStyle(Theme.textPrimary)
                            .fixedSize(horizontal: false, vertical: true)
                        if let place = placeLine(roaster) {
                            Text(verbatim: place)
                                .font(.footnote)
                                .secondaryText()
                                .fixedSize(horizontal: false, vertical: true)
                        }
                    }
                }
                .frame(maxWidth: .infinity, minHeight: 44, alignment: .leading)
                .accessibilityElement(children: .combine)
                descriptionText
            }
            .frame(maxWidth: .infinity, alignment: .leading)
        }
        .surfaceRow()
    }

    private func placeLine(_ roaster: API.RoasterSummary) -> String? {
        if let code = context.countryCode {
            return CatalogueBrowse.place(city: roaster.city, countryCode: code, locale: context.locale)
        }
        let city = roaster.city?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
        return city.isEmpty ? nil : city
    }

    @ViewBuilder
    private var factsSection: some View {
        let facts = CatalogueBrowse.facts(coffee.prefillAttributes, vocabulary: context.vocabulary, language: context.language, coffeeID: coffee.catalogueCoffeeId)
        if !facts.isEmpty {
            Section {
                ForEach(facts, id: \.field) { fact in
                    // A value the app can explain has the text directly under it (M7-T128); nothing to tap.
                    VStack(alignment: .leading, spacing: 6) {
                        factRow(fact)
                        if let explanation = fact.explanation {
                            Text(verbatim: explanation)
                                .font(.footnote)
                                .secondaryText()
                                .fixedSize(horizontal: false, vertical: true)
                                .accessibilityIdentifier("catalogue-coffee-page-\(String(describing: fact.field))-explanation")
                        }
                    }
                    .padding(.vertical, fact.explanation == nil ? 0 : 4)
                }
            }
            .surfaceRow()
        }
    }

    /// The label and value of a fact, read as one element.
    private func factRow(_ fact: CatalogueCoffeeFact) -> some View {
        HStack(alignment: .center, spacing: 12) {
            Image(systemName: CatalogueBrowse.symbol(for: fact.field))
                .frame(width: 24)
                .secondaryText()
                .accessibilityHidden(true)
            VStack(alignment: .leading, spacing: 2) {
                Text(fact.field.title)
                    .font(.footnote)
                    .secondaryText()
                Text(verbatim: fact.value)
                    .foregroundStyle(Theme.textPrimary)
                    .fixedSize(horizontal: false, vertical: true)
            }
        }
        .frame(maxWidth: .infinity, minHeight: 44, alignment: .leading)
        .accessibilityElement(children: .combine)
        .accessibilityIdentifier("catalogue-coffee-page-\(String(describing: fact.field))")
    }

    private var shownDescription: String? {
        CatalogueDescriptionSource.shownText(roasterText, roaster: roaster?.name, credit: CatalogueRecord.creditURL(coffee.coffeedbUrl))
    }

    /// The roaster's text as it is (not translated, no Markdown), and its credit in brackets at the end of the same
    /// paragraph as a tappable link (M7-T135, ADR 0076). Part of the first card (M7-T141), nothing without a text.
    @ViewBuilder
    private var descriptionText: some View {
        if let roasterText = shownDescription, let url = CatalogueRecord.creditURL(coffee.coffeedbUrl) {
            Text(CatalogueDescriptionSource.paragraph(text: roasterText, credit: L10n.catalogueCreditText(), url: url))
                .foregroundStyle(Theme.textPrimary)
                .tint(Theme.accent)
                .fixedSize(horizontal: false, vertical: true)
                .frame(maxWidth: .infinity, alignment: .leading)
                .accessibilityHint(Text(L10n.catalogueCoffeeCreditHint))
                .accessibilityIdentifier("catalogue-coffee-page-description")
        }
    }

    @ViewBuilder
    private var creditSection: some View {
        // With the roaster's text the record's one credit stands with it, directly below.
        if shownDescription == nil, let url = CatalogueRecord.creditURL(coffee.coffeedbUrl) {
            Section {
                CataloguePickCredit(url: url, hint: L10n.catalogueCoffeeCreditHint, identifier: "catalogue-coffee-page-credit")
            }
            .surfaceRow()
        }
    }

    /// "Buy now" (M14-T73): the coffee's own CoffeeDB page, https on coffeedb.pro only (`CatalogueRecord.creditURL`), with no
    /// tag added to the link. Nothing is bought in the app; the link opens Safari when tapped.
    @ViewBuilder
    private var buySection: some View {
        if let url = CatalogueRecord.creditURL(coffee.coffeedbUrl) {
            Section {
                Link(destination: url) {
                    Label {
                        Text(L10n.catalogueCoffeeBuyNow)
                    } icon: {
                        Image(systemName: "cart")
                            .accessibilityHidden(true)
                    }
                    .accentText()
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .minimumTapTarget()
                }
                .buttonStyle(.borderless)
                .accessibilityLabel(Text(verbatim: spokenBuy))
                .accessibilityHint(Text(L10n.catalogueCoffeeBuyNowHint))
                .accessibilityIdentifier("catalogue-coffee-page-buy")
            }
            .surfaceRow()
        }
    }

    @ViewBuilder
    private var addSection: some View {
        if let choice, context.addToShelf != nil, roaster != nil {
            if let failure = choice.failure {
                CataloguePickProblemSection(message: CataloguePickTexts.coffeeMessage(for: failure.problem)) {
                    Task {
                        await choice.choose(coffee)
                    }
                }
            }
            Section {
                Button {
                    Task {
                        await choice.choose(coffee)
                    }
                } label: {
                    CatalogueAddToShelfLabel(isWorking: choice.pending == coffee.catalogueCoffeeId)
                        .frame(maxWidth: .infinity, minHeight: 44)
                }
                .buttonStyle(.prominent)
                .disabled(choice.pending != nil)
                .accessibilityLabel(Text(verbatim: spokenAdd))
                .accessibilityHint(Text(L10n.catalogueCoffeeAddToShelfHint))
                .accessibilityIdentifier("catalogue-coffee-page-add")
            }
            .listRowBackground(Color.clear)
        }
    }
}

/// `catalogueAddToShelfDestination` for a choice that exists only when the page can add.
private struct PageDestination: ViewModifier {
    let choice: CatalogueCoffeeChoice?
    let flow: CataloguePickFlow?
    let roaster: API.RoasterSummary?
    let countryCode: String?

    @ViewBuilder
    func body(content: Content) -> some View {
        if let choice {
            content.catalogueAddToShelfDestination(choice: choice, flow: flow, roaster: roaster, countryCode: countryCode)
        } else {
            content
        }
    }
}
