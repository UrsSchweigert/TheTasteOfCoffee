import Foundation

// "Your coffee year" (M12-T24, ADR 0083 points c and g): how the person's taste shifted over the months of one year, the best
// bag per method, cups per month and the cost per cup where a price was entered. Computed on the phone from the account's
// own brews, offline, with no route; `CoffeeYear.compute` is pure over plain values (`CoffeeYearBrew`), so it is tested
// without SwiftData. The free statistics (ADR 0027) stay as they are; this screen is paid (subscription or trial).

/// A bag as the coffee year knows it: the shelf entry's local id and what the shelf shows for it. The summary may hold the
/// person's own name and maker (ADR 0058): shown on this screen only, never put into an image (`YearReviewImage`).
struct CoffeeYearBag: Equatable, Sendable {
    let id: UUID
    let summary: ShelfBeanSummary
}

/// One brew of the local store, as plain values.
struct CoffeeYearBrew: Equatable, Sendable {
    let brewedAt: Date
    /// Nil for a method id the bundled vocabulary does not know: counted in the cups, left out per method.
    let method: Vocabulary.Method?
    /// The brew's bag, nil when it has none.
    let bag: CoffeeYearBag?
    /// Nil for an unrated brew; on the shown scale (`StoredBrew.shownRating`).
    let shownRating: RatingValues?
    /// The dose in decigrams, nil when not entered (a machine method has none).
    let doseDg: Int?
    /// The bag's price band (EUR per kilogram, the vocabulary's `price_band_basis`), nil when no price was entered.
    let priceBand: Vocabulary.PriceBand?
    /// Removed on the device: left out of everything.
    let isRemoved: Bool

    init(
        brewedAt: Date,
        method: Vocabulary.Method?,
        bag: CoffeeYearBag? = nil,
        rating: RatingValues? = nil,
        doseDg: Int? = nil,
        priceBand: Vocabulary.PriceBand? = nil,
        isRemoved: Bool = false
    ) {
        self.brewedAt = brewedAt
        self.method = method
        self.bag = bag
        self.shownRating = rating
        self.doseDg = doseDg
        self.priceBand = priceBand
        self.isRemoved = isRemoved
    }
}

/// What a cup cost, in the currency of the vocabulary's `price_band_basis` (euros), from the price band of its bag and its dose: a band gives a range, and the top band has no
/// upper end (`high` nil).
struct CostPerCup: Equatable, Sendable {
    let low: Double
    let high: Double?
}

/// One month of the year.
struct CoffeeMonth: Equatable, Sendable {
    /// 1 (January) to 12.
    let month: Int
    /// The first moment of the month in the calendar.
    let start: Date
    /// Brews in the month, rated or not.
    let cups: Int
    /// The mean per criterion over the month's rated brews, in vocabulary order; empty without one.
    let means: [CriterionMean]
    /// Nil when no brew of the month has both a price and a dose.
    let costPerCup: CostPerCup?

    /// The mean of `criterion` this month, nil when no rating scored it.
    func mean(of criterion: Vocabulary.Criterion) -> Double? {
        means.first { $0.criterion == criterion }?.mean
    }
}

/// The best bag of one method in the year: the highest mean `overall` among bags with enough rated brews of the method
/// (`StatisticsRules.minimumRatedBrews`, the rule of the free "best", so one good cup does not win).
struct BestBagOfMethod: Equatable, Sendable {
    let method: Vocabulary.Method
    let bag: CoffeeYearBag
    let score: RankedScore<UUID>
}

/// The coffee year of ADR 0083 point (g).
struct CoffeeYear: Equatable, Sendable {
    let year: Int
    /// Twelve months, January first; a month without brews has 0 cups.
    let months: [CoffeeMonth]
    /// One entry per method with a winner, in vocabulary order.
    let bestBags: [BestBagOfMethod]
    /// Brews of the year.
    let cups: Int
    /// The cost per cup over the year's brews that have a price and a dose; nil without one.
    let costPerCup: CostPerCup?

    var isEmpty: Bool { cups == 0 }
    /// Whether any month has a rating, so the taste chart has something to show.
    var hasRatings: Bool { months.contains { !$0.means.isEmpty } }
    /// The months that have a price, for the cost list.
    var monthsWithCost: [CoffeeMonth] { months.filter { $0.costPerCup != nil } }
}

extension CoffeeYear {
    /// The coffee year `year` of `brews` in `calendar` (the device calendar in the app). Pure: reads nothing else.
    static func compute(_ brews: [CoffeeYearBrew], year: Int, calendar: Calendar) -> CoffeeYear {
        let live = brews.filter { !$0.isRemoved && calendar.component(.year, from: $0.brewedAt) == year }
        let months: [CoffeeMonth] = (1...12).compactMap { month in
            guard let start = calendar.date(from: DateComponents(year: year, month: month, day: 1)) else { return nil }
            let inMonth = live.filter { calendar.component(.month, from: $0.brewedAt) == month }
            return CoffeeMonth(
                month: month,
                start: start,
                cups: inMonth.count,
                means: PersonalStatistics.means(of: inMonth.compactMap(\.shownRating)),
                costPerCup: costPerCup(of: inMonth)
            )
        }
        return CoffeeYear(
            year: year,
            months: months,
            bestBags: bestBags(of: live),
            cups: live.count,
            costPerCup: costPerCup(of: live)
        )
    }

    /// The years the picker offers, newest first: every year with a brew, and the current one always.
    static func years(of brews: [CoffeeYearBrew], now: Date, calendar: Calendar) -> [Int] {
        var years = Set(brews.filter { !$0.isRemoved }.map { calendar.component(.year, from: $0.brewedAt) })
        years.insert(calendar.component(.year, from: now))
        return years.sorted(by: >)
    }

    /// The year the screen opens on: the current one when it has brews, else the newest that has, else the current one.
    static func openingYear(of brews: [CoffeeYearBrew], now: Date, calendar: Calendar) -> Int {
        let current = calendar.component(.year, from: now)
        let withBrews = Set(brews.filter { !$0.isRemoved }.map { calendar.component(.year, from: $0.brewedAt) })
        if withBrews.contains(current) {
            return current
        }
        return withBrews.max() ?? current
    }

    /// The cost of one cup in euros from its band and dose, nil without both (or with a dose of 0).
    static func cost(of brew: CoffeeYearBrew) -> CostPerCup? {
        guard let band = brew.priceBand, let dose = brew.doseDg, dose > 0 else { return nil }
        let grams = Double(dose) / 10
        let perGram = 1 / Double(Vocabulary.Constants.priceBandBasisPerGrams)
        return CostPerCup(
            low: Double(band.minimum) * grams * perGram,
            high: band.maximumExclusive.map { Double($0) * grams * perGram }
        )
    }

    /// The mean cost per cup over the brews with a cost; the range has an upper end only when every one of them has one.
    static func costPerCup(of brews: [CoffeeYearBrew]) -> CostPerCup? {
        let costs = brews.compactMap(cost(of:))
        guard !costs.isEmpty else { return nil }
        let low = costs.map(\.low).reduce(0, +) / Double(costs.count)
        let highs = costs.compactMap(\.high)
        let high = highs.count == costs.count ? highs.reduce(0, +) / Double(highs.count) : nil
        return CostPerCup(low: low, high: high)
    }

    /// The best bag of each method, in vocabulary order.
    static func bestBags(of brews: [CoffeeYearBrew]) -> [BestBagOfMethod] {
        Vocabulary.Method.allCases.compactMap { method in
            var bags: [UUID: CoffeeYearBag] = [:]
            let samples = brews.compactMap { brew -> (key: UUID, brewedAt: Date, overall: Double)? in
                guard brew.method == method, let bag = brew.bag, let overall = brew.shownRating?.score(for: .overall) else { return nil }
                bags[bag.id] = bag
                return (key: bag.id, brewedAt: brew.brewedAt, overall: overall)
            }
            guard let winner = PersonalStatistics.best(of: samples, precedes: { $0.uuidString < $1.uuidString }),
                  let bag = bags[winner.key] else { return nil }
            return BestBagOfMethod(method: method, bag: bag, score: winner)
        }
    }
}
