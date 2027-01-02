import Foundation
import Observation

extension CoffeeYearBrew {
    /// The plain values of a stored brew: its rating on the shown scale, its dose and its bag's price band. Reads only.
    init(_ brew: StoredBrew, bag: CoffeeYearBag?) {
        self.init(
            brewedAt: brew.brewedAt,
            method: brew.method,
            bag: bag,
            rating: brew.shownRating,
            doseDg: brew.doseDg,
            priceBand: brew.shelfEntry?.priceBand,
            isRemoved: brew.syncState == .pendingDelete
        )
    }

    /// The plain values of `brews`, each bag's summary made once.
    static func values(of brews: [StoredBrew]) -> [CoffeeYearBrew] {
        var bags: [UUID: CoffeeYearBag] = [:]
        return brews.map { brew in
            var bag: CoffeeYearBag?
            if let entry = brew.shelfEntry {
                if let known = bags[entry.localID] {
                    bag = known
                } else {
                    let made = CoffeeYearBag(id: entry.localID, summary: ShelfBeanSummary(bag: entry))
                    bags[entry.localID] = made
                    bag = made
                }
            }
            return CoffeeYearBrew(brew, bag: bag)
        }
    }
}

/// The state of "Your coffee year" (M12-T24): the account's own brews read from the local store, so it works offline.
/// Read-only on the store. The year and the criterion of the taste chart are chosen on the screen and kept only while it
/// is open.
@MainActor
@Observable
final class CoffeeYearModel {
    /// Nil before the first read and after a failed one.
    private(set) var coffeeYear: CoffeeYear?
    private(set) var loadFailed = false
    /// The years the picker offers, newest first.
    private(set) var years: [Int] = []
    /// The year shown.
    var year: Int {
        didSet { recompute() }
    }
    /// The criterion of the taste chart: `overall` first.
    var criterion: Vocabulary.Criterion = .overall

    let store: AccountStore
    private var brews: [CoffeeYearBrew] = []
    /// Set once the first read has chosen the year to open on; a later reload keeps the person's year.
    private var hasOpened = false
    private let now: () -> Date
    private let calendar: Calendar

    init(store: AccountStore, now: @escaping () -> Date = { Date() }, calendar: Calendar = .current) {
        self.store = store
        self.now = now
        self.calendar = calendar
        self.year = calendar.component(.year, from: now())
    }

    /// Reads the store now.
    func reload() {
        do {
            brews = CoffeeYearBrew.values(of: try store.brewsNewestFirst())
            loadFailed = false
            years = CoffeeYear.years(of: brews, now: now(), calendar: calendar)
            if !hasOpened {
                hasOpened = true
                year = CoffeeYear.openingYear(of: brews, now: now(), calendar: calendar)
            }
            recompute()
        } catch {
            coffeeYear = nil
            years = []
            loadFailed = true
        }
    }

    private func recompute() {
        guard !loadFailed else { return }
        coffeeYear = CoffeeYear.compute(brews, year: year, calendar: calendar)
    }
}

/// The words of the coffee year that are worked out, not typed: the cost per cup and the VoiceOver summaries of the charts.
enum CoffeeYearText {
    /// A cost in the vocabulary's currency (`price_band_basis`), in the person's locale.
    static func money(_ value: Double, locale: Locale) -> String {
        value.formatted(.currency(code: Vocabulary.Constants.priceBandBasisCurrency).locale(locale).precision(.fractionLength(2)))
    }

    /// "€0.27 to €0.54", or "from €1.44" for the top band.
    static func cost(_ cost: CostPerCup, locale: Locale, bundle: Bundle = .main) -> String {
        if let high = cost.high {
            return L10n.coffeeYearCostRange(money(cost.low, locale: locale), money(high, locale: locale), bundle: bundle)
        }
        return L10n.coffeeYearCostFrom(money(cost.low, locale: locale), bundle: bundle)
    }

    /// The month's name in the person's language ("May").
    static func monthName(_ month: CoffeeMonth, locale: Locale, calendar: Calendar = .current) -> String {
        var style = Date.FormatStyle.dateTime.month(.wide).locale(locale)
        style.calendar = calendar
        style.timeZone = calendar.timeZone
        return month.start.formatted(style)
    }

    /// VoiceOver's summary of the cups chart: the cups of the year and the busiest month.
    static func cupsSummary(_ year: CoffeeYear, locale: Locale, calendar: Calendar = .current, bundle: Bundle = .main) -> String {
        let total = year.cups.formatted(.number.locale(locale))
        guard let busiest = year.months.max(by: { lhs, rhs in lhs.cups < rhs.cups || (lhs.cups == rhs.cups && lhs.month > rhs.month) }),
              busiest.cups > 0 else {
            return L10n.coffeeYearCupsSummaryNone(bundle: bundle)
        }
        return L10n.coffeeYearCupsSummary(total, monthName(busiest, locale: locale, calendar: calendar), busiest.cups.formatted(.number.locale(locale)), bundle: bundle)
    }

    /// VoiceOver's summary of the taste chart for one criterion: the highest and the lowest month, or the one month.
    static func tasteSummary(
        _ year: CoffeeYear,
        criterion: Vocabulary.Criterion,
        criterionName: String,
        locale: Locale,
        calendar: Calendar = .current,
        bundle: Bundle = .main
    ) -> String {
        let points = year.months.compactMap { month in month.mean(of: criterion).map { (month: month, mean: $0) } }
        let style = StatisticsRules.meanStyle().locale(locale)
        guard let highest = points.max(by: { $0.mean < $1.mean }), let lowest = points.min(by: { $0.mean < $1.mean }) else {
            return L10n.coffeeYearTasteSummaryNone(criterionName, bundle: bundle)
        }
        if points.count == 1 || highest.mean == lowest.mean {
            return L10n.coffeeYearTasteSummaryOne(criterionName, monthName(highest.month, locale: locale, calendar: calendar), highest.mean.formatted(style), bundle: bundle)
        }
        return L10n.coffeeYearTasteSummary(
            criterionName,
            monthName(highest.month, locale: locale, calendar: calendar),
            highest.mean.formatted(style),
            monthName(lowest.month, locale: locale, calendar: calendar),
            lowest.mean.formatted(style),
            bundle: bundle
        )
    }
}
