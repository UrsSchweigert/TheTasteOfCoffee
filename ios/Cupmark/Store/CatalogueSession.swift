import CoreGraphics
import Foundation

/// CoffeeDB text held for the session only (M7-T26, ADR 0067 points 2 and 3).
///
/// What CoffeeDB lets the app keep of a saved coffee (its id, its name and the credit link) is
/// kept with the cached bean in the store (`StoredBean.catalogueCoffee`). Everything else that
/// comes from CoffeeDB through our API is held here, in memory, and never written to disk:
/// - the roaster of a bean (`Bean.roaster`), joined by the server at read time;
/// - the pick lists of the pick flow (M7-T27): the countries, a country's roaster pages, a
///   roaster's coffee pages, and the coffee read before the confirm screen.
///
/// One per `AccountStore`, so it ends with the store: at sign-out, at a change of account and
/// when the app ends. An answer is used for at most `maximumAge` (CoffeeDB's terms allow caching
/// for 24 hours), then it reads as absent and the screen asks again. Untrusted text: shown as plain
/// text only, never logged. Use it from the store's actor (the main actor in the app), like the
/// store.
final class CatalogueSession {
    /// How long a held answer is used: the 24 hours CoffeeDB's terms allow for caching.
    static let maximumAge: TimeInterval = 24 * 60 * 60

    private struct Held<Value> {
        let value: Value
        let heldAt: Date
    }

    /// One page of a list: the list's owner (a country id or a roaster id) and the page's cursor,
    /// nil for the first page.
    private struct PageKey: Hashable {
        let owner: String
        let cursor: String?
    }

    private let now: () -> Date
    /// By bean id: the roaster of the server's last answer for the bean, nil when that answer had
    /// none (no catalogue coffee, the lookup switched off or not reachable).
    private var roasters: [String: Held<API.Roaster?>] = [:]
    private var countries: Held<API.RoasterCountryList>?
    private var roasterPages: [PageKey: Held<API.RoasterPage>] = [:]
    private var coffeePages: [PageKey: Held<API.CatalogueCoffeePage>] = [:]
    private var coffees: [String: Held<API.CatalogueCoffeeDetail>] = [:]
    /// By country id: a country's whole roaster list, as the home strip and "More Artisans" read it (M7-T122).
    private var wholeRoasterLists: [String: Held<(items: [API.RoasterSummary], isCut: Bool)>] = [:]

    /// By roaster id: the candidates "Beans like yours" made of the roaster's first page, for the day.
    private var similarCandidatePages: [String: Held<[SimilarCandidate]>] = [:]

    /// The session's picture loader (M7-T94): memory only, so it ends with the session like every other answer here.
    @MainActor private var pictureLoader: CataloguePictureLoader?

    /// The one loader of this session's coffee pictures, made on first use with `reader`.
    @MainActor
    func pictures(reading reader: any CataloguePictureReading) -> CataloguePictureLoader {
        if let pictureLoader {
            return pictureLoader
        }
        let loader = CataloguePictureLoader(reader: reader)
        pictureLoader = loader
        return loader
    }

    /// The bag looks of the "New today" cards (M7-T108): memory only, so they end with the session as the pictures do.
    @MainActor private var cardLookLibrary: NewTodayLooks?

    /// The one set of card looks of this session, made on first use with `maker`.
    @MainActor
    func cardLooks(maker: @autoclosure () -> BagLookMaker) -> NewTodayLooks {
        if let cardLookLibrary {
            return cardLookLibrary
        }
        let library = NewTodayLooks(maker: maker())
        cardLookLibrary = library
        return library
    }

    /// The good look the page or a card made for this picture in this session (M7-T158), nil when none was made. It makes
    /// nothing and reads nothing: the looks are only looked up.
    @MainActor
    func madeLook(pictureID: String) -> BagLook? {
        cardLookLibrary?.madeLook(imageID: pictureID)
    }

    /// The whole picture the page or a card made for this picture in this session (M7-T161), nil when none was made.
    @MainActor
    func madePhoto(pictureID: String) -> CGImage? {
        cardLookLibrary?.madePhoto(imageID: pictureID)
    }

    init(now: @escaping () -> Date = { Date() }) {
        self.now = now
    }

    // MARK: - The roaster of a bean

    /// Takes the session-only part of a bean the server answered: its roaster, or that it has
    /// none right now. Every answer replaces the one before, so a roaster that is gone (the switch
    /// turned off) is gone here too.
    func take(_ bean: API.Bean) {
        roasters[bean.beanId] = Held(value: bean.roaster, heldAt: now())
    }

    /// The roaster of the bean with this server id, as the server last answered it in this
    /// session; nil without an answer, with an answer that had none, or once it is too old.
    func roaster(ofBean beanID: String) -> API.Roaster? {
        guard let held = fresh(roasters[beanID]) else {
            return nil
        }
        return held.value
    }

    /// Whether the server answered for this bean in this session, recently enough
    /// (`maximumAge`). The pull does not re-read a cached bean from a catalogue coffee
    /// (M7-T78); a screen's read when the bean is shown fills it.
    func hasAnswer(forBean beanID: String) -> Bool {
        fresh(roasters[beanID]) != nil
    }

    // MARK: - The read when a bean is shown (M7-T16)

    /// How long a read of a bean that was started on display (and got no answer: offline, 503, 429) keeps the next
    /// one back. A screen that is shown again, or bags swiped back and forth, then make no stream of reads.
    static let displayReadInterval: TimeInterval = 60

    /// By bean id: when a screen last started a read of the bean.
    private var displayReads: [String: Date] = [:]

    /// Whether a screen that shows the bean with this server id may read it now, and if so, notes the read. No: the
    /// bean has an answer held (an earlier screen's, or a sync's read of a new bean), or a read of it started less than
    /// `displayReadInterval` ago. So a bean is read at most once per screen showing and never in a loop; other beans
    /// are never read ahead.
    func beginDisplayRead(ofBean beanID: String) -> Bool {
        if hasAnswer(forBean: beanID) {
            return false
        }
        if let started = displayReads[beanID], now().timeIntervalSince(started) < CatalogueSession.displayReadInterval {
            return false
        }
        displayReads[beanID] = now()
        return true
    }

    // MARK: - The pick lists (M7-T27)

    /// `GET /roaster_countries`, as last answered.
    var roasterCountries: API.RoasterCountryList? {
        fresh(countries)?.value
    }

    func hold(_ list: API.RoasterCountryList) {
        countries = Held(value: list, heldAt: now())
    }

    /// One page of `GET /roasters?country_id=`, as last answered; `cursor` nil for the first page.
    func roasterPage(country countryID: String, cursor: String?) -> API.RoasterPage? {
        fresh(roasterPages[PageKey(owner: countryID, cursor: cursor)])?.value
    }

    func hold(_ page: API.RoasterPage, country countryID: String, cursor: String?) {
        roasterPages[PageKey(owner: countryID, cursor: cursor)] = Held(value: page, heldAt: now())
    }

    /// One page of `GET /roasters/{roaster_id}/coffees`, as last answered.
    func coffeePage(roaster roasterID: String, cursor: String?) -> API.CatalogueCoffeePage? {
        fresh(coffeePages[PageKey(owner: roasterID, cursor: cursor)])?.value
    }

    func hold(_ page: API.CatalogueCoffeePage, roaster roasterID: String, cursor: String?) {
        coffeePages[PageKey(owner: roasterID, cursor: cursor)] = Held(value: page, heldAt: now())
    }

    /// The candidates of "Beans like yours" for one roaster, held for at most `maximumAge`; nil without them.
    func similarCandidates(roaster roasterID: String) -> [SimilarCandidate]? {
        fresh(similarCandidatePages[roasterID])?.value
    }

    func hold(similarCandidates: [SimilarCandidate], roaster roasterID: String) {
        similarCandidatePages[roasterID] = Held(value: similarCandidates, heldAt: now())
    }

    /// `GET /catalogue_coffees/{catalogue_coffee_id}`, as last answered.
    func coffee(_ catalogueCoffeeID: String) -> API.CatalogueCoffeeDetail? {
        fresh(coffees[catalogueCoffeeID])?.value
    }

    /// Drops the held answer for one coffee, so the next read asks the server again (M7-T161).
    func forgetCoffee(_ catalogueCoffeeID: String) {
        coffees[catalogueCoffeeID] = nil
    }

    func hold(_ coffee: API.CatalogueCoffeeDetail) {
        coffees[coffee.catalogueCoffeeId] = Held(value: coffee, heldAt: now())
    }

    /// A country's whole roaster list, for the home strip and "More Artisans" (M7-T122).
    func nearbyRoasters(country countryID: String) -> (items: [API.RoasterSummary], isCut: Bool)? {
        fresh(wholeRoasterLists[countryID])?.value
    }

    func hold(nearbyRoasters items: [API.RoasterSummary], isCut: Bool, country countryID: String) {
        wholeRoasterLists[countryID] = Held(value: (items, isCut), heldAt: now())
    }

    /// Drops the pick lists, for example when the lookup turned unavailable mid-flow. The roasters
    /// of beans stay.
    func dropPickLists() {
        countries = nil
        roasterPages = [:]
        coffeePages = [:]
        similarCandidatePages = [:]
        coffees = [:]
        wholeRoasterLists = [:]
    }

    /// Drops everything held.
    func removeAll() {
        roasters = [:]
        displayReads = [:]
        dropPickLists()
    }

    // MARK: - Age

    private func fresh<Value>(_ held: Held<Value>?) -> Held<Value>? {
        guard let held else {
            return nil
        }
        let age = now().timeIntervalSince(held.heldAt)
        return age < CatalogueSession.maximumAge ? held : nil
    }
}

extension API.Bean {
    /// The bean without what is held for the session only (`roaster`), as the store keeps it. The
    /// pull compares a cached bean with this, so a roaster in the answer does not count as a change.
    var storedPart: API.Bean {
        var copy = self
        copy.roaster = nil
        return copy
    }
}
