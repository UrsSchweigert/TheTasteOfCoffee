import Foundation

/// What a bean screen shows of CoffeeDB (M7-T16, ADR 0053 points 3 and 6, ADR 0067 points 3 and 4): the catalogue
/// coffee the bean was made from and its roaster, each with the per-record credit "Data by coffeeDB".
///
/// - The coffee's name is the one the device keeps (`StoredBean.catalogueCoffee`) or the server answered
///   (`Bean.catalogue_coffee`); the roaster is the server's answer of this session only (`CatalogueSession`), never
///   stored. Without a roaster (the lookup switched off, not reachable, or not answered yet) the screens show the
///   kept name and its credit, and no roaster, without an error.
/// - Every text here is untrusted CoffeeDB text: views show it with `Text(verbatim:)` only, never as a localisation
///   key or Markdown, and it is never logged.
/// - Links are only links: `creditURL` and `website` are opened in Safari when the person taps them, and nothing is
///   loaded from them by the app. A link that is not https (or, for a credit, not on coffeedb.pro) is dropped, and
///   its text stays plain.
/// - Pure, so the unit tests check it without a store or a screen.
struct CatalogueRecord: Equatable, Sendable {
    /// The catalogue coffee of the bean.
    struct Coffee: Equatable, Sendable {
        let name: String
        /// The coffee's page on coffeedb.pro, the target of its credit; nil when the device has no usable link.
        let creditURL: URL?
    }

    /// The roaster of the bean, as the server answered it in this session.
    struct Roaster: Equatable, Sendable {
        let name: String
        let city: String?
        /// The system's localised name of the roaster's country (from `country_code`), nil without a code.
        let country: String?
        /// The roaster's website, https only; nil without one.
        let website: URL?
        /// The roaster's page on coffeedb.pro, the target of its credit.
        let creditURL: URL?

        /// The host of the website, the short text the link shows ("example.com"); nil without a website.
        var websiteHost: String? {
            guard let host = website?.host(percentEncoded: false) else {
                return nil
            }
            return host.hasPrefix("www.") ? String(host.dropFirst(4)) : host
        }

        /// City and country on one line ("Munich, Germany"); nil without both.
        var place: String? {
            let parts = [city, country].compactMap { part in part }
            return parts.isEmpty ? nil : parts.joined(separator: ", ")
        }
    }

    let coffee: Coffee?
    let roaster: Roaster?

    /// Nothing from the catalogue: the screens are as they were before CoffeeDB.
    var isEmpty: Bool {
        coffee == nil && roaster == nil
    }

    init(coffee: Coffee?, roaster: Roaster?) {
        self.coffee = coffee
        self.roaster = roaster
    }

    /// From the server's parts: a bean's (or the pick flow's) catalogue coffee and the roaster.
    init(coffeeName: String?, coffeeURL: String?, roaster: API.Roaster?, locale: Locale) {
        let name = CatalogueRecord.shown(coffeeName)
        self.coffee = name.map { name in Coffee(name: name, creditURL: CatalogueRecord.creditURL(coffeeURL)) }
        self.roaster = roaster.flatMap { roaster in CatalogueRecord.roaster(roaster, locale: locale) }
    }

    /// A bean the server answered (the lookup, the confirm screen, the bean detail): its coffee and its roaster.
    init(bean: API.Bean, locale: Locale) {
        self.init(
            coffeeName: bean.catalogueCoffee?.name,
            coffeeURL: bean.catalogueCoffee?.coffeedbUrl,
            roaster: bean.roaster,
            locale: locale
        )
    }

    /// A bean on the device (the bag screen): the coffee it keeps, and the roaster read in this session.
    init(stored bean: StoredBean?, roaster: API.Roaster?, locale: Locale) {
        self.init(
            coffeeName: bean?.catalogueCoffeeName,
            coffeeURL: bean?.catalogueCoffeeURL,
            roaster: roaster,
            locale: locale
        )
    }

    /// The confirm screen of the pick flow (M7-T27): the picked coffee and the roaster of the list it was picked from,
    /// with the country of the country list. The list's roaster has no website.
    init(picked coffee: API.CatalogueCoffeeDetail, roaster: API.RoasterSummary?, countryCode: String?, locale: Locale) {
        let name = CatalogueRecord.shown(coffee.name)
        self.coffee = name.map { name in Coffee(name: name, creditURL: CatalogueRecord.creditURL(coffee.coffeedbUrl)) }
        self.roaster = roaster.flatMap { summary in
            CatalogueRecord.shown(summary.name).map { name in
                Roaster(
                    name: name,
                    city: CatalogueRecord.shown(summary.city),
                    country: CatalogueRecord.countryName(code: countryCode, locale: locale),
                    website: nil,
                    creditURL: CatalogueRecord.creditURL(summary.coffeedbUrl)
                )
            }
        }
    }

    /// VoiceOver's reading of the roaster: "Roaster, <name>, <city>", or "Roaster, <name>" without a city. `bundle`
    /// is the app bundle; tests pass a language's `.lproj`.
    static func roasterAccessibilityLabel(_ roaster: Roaster, bundle: Bundle = .main) -> String {
        roasterAccessibilityLabel(name: roaster.name, city: roaster.city, bundle: bundle)
    }

    /// The same reading from a roaster's name and city as a list gives them; a city of white space is no city.
    static func roasterAccessibilityLabel(name: String, city: String?, bundle: Bundle = .main) -> String {
        guard let city = shown(city) else {
            return L10n.catalogueRoasterAccessibility(name: name, bundle: bundle)
        }
        return L10n.catalogueRoasterCityAccessibility(name: name, city: city, bundle: bundle)
    }

    // MARK: - Rules

    /// The hosts a credit link may point at: CoffeeDB's own pages, as the contract's pattern says.
    static let creditHosts: Set<String> = ["coffeedb.pro"]

    /// A credit link: https on coffeedb.pro only, without a user or a password; nil otherwise.
    static func creditURL(_ text: String?) -> URL? {
        guard let url = httpsURL(text), let host = url.host(percentEncoded: false) else {
            return nil
        }
        return creditHosts.contains(host.lowercased()) ? url : nil
    }

    /// A roaster's website: an https URL with a host, without a user or a password; nil otherwise (the contract says
    /// the app follows only https).
    static func websiteURL(_ text: String?) -> URL? {
        httpsURL(text)
    }

    /// The system's name of a region in `locale` from a two-letter code ("de" is "Germany" in English and
    /// "Deutschland" in German); nil for no code or one the system does not know.
    static func countryName(code: String?, locale: Locale) -> String? {
        guard let code, code.count == 2 else {
            return nil
        }
        return locale.localizedString(forRegionCode: code.uppercased())
    }

    private static func roaster(_ roaster: API.Roaster, locale: Locale) -> Roaster? {
        guard let name = shown(roaster.name) else {
            return nil
        }
        return Roaster(
            name: name,
            city: shown(roaster.city),
            country: countryName(code: roaster.countryCode, locale: locale),
            website: websiteURL(roaster.website),
            creditURL: creditURL(roaster.coffeedbUrl)
        )
    }

    private static func httpsURL(_ text: String?) -> URL? {
        guard let text = shown(text), let components = URLComponents(string: text) else {
            return nil
        }
        guard components.scheme?.lowercased() == "https", components.user == nil, components.password == nil else {
            return nil
        }
        guard let host = components.host, !host.isEmpty else {
            return nil
        }
        return components.url
    }

    /// Text that is empty or only white space is treated as missing.
    private static func shown(_ text: String?) -> String? {
        guard let text, !text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else {
            return nil
        }
        return text
    }
}

/// Where a screen's bean gets its CoffeeDB parts from (M7-T16): the coffee the device keeps or the server answered,
/// and either the roaster that came with the server's answer (the confirm screen of a coffee the catalogue has) or
/// the server id of the bean whose roaster the screen reads when shown (`CatalogueRoasterReader`).
struct BeanCatalogueSource: Equatable, Sendable {
    var coffeeName: String?
    var coffeeURL: String?
    /// The server id of a cached bean from a catalogue coffee, read when shown; nil for every other bean and while the
    /// bean has no server id yet.
    var readBeanID: String?
    /// The roaster of a server answer the screen already has; nil otherwise.
    var answeredRoaster: API.Roaster?
    var isFromCatalogueCoffee = false

    init() {}

    /// A bean on the device.
    init(stored bean: StoredBean?) {
        coffeeName = bean?.catalogueCoffeeName
        coffeeURL = bean?.catalogueCoffeeURL
        isFromCatalogueCoffee = bean?.isFromCatalogueCoffee == true
        readBeanID = isFromCatalogueCoffee ? bean?.serverID : nil
    }

    /// A bean the server answered.
    init(answered bean: API.Bean) {
        coffeeName = bean.catalogueCoffee?.name
        coffeeURL = bean.catalogueCoffee?.coffeedbUrl
        answeredRoaster = bean.roaster
        isFromCatalogueCoffee = bean.catalogueCoffee != nil
    }

    /// What the screen shows: the answered roaster, else the one read in this session.
    func record(sessionRoaster: API.Roaster?, locale: Locale) -> CatalogueRecord {
        CatalogueRecord(coffeeName: coffeeName, coffeeURL: coffeeURL, roaster: answeredRoaster ?? sessionRoaster, locale: locale)
    }
}
