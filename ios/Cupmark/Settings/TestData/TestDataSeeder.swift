import Foundation
import SwiftData

// Test data for TestFlight checks (M7-T144, ADR 0091). "Add test bags and brews" writes a few bags with rated brews into the
// local store, so Repeat, "Your usual notes", the statistics, "Your week" and "All bags" can be checked on a phone with an
// empty shelf. Everything is made from the closed vocabulary (methods, criteria, flavour notes, origins, processes, roast
// levels, bag sizes, price bands) and the scale's own range; no text is made or typed, and no photo is added.
//
// Every row it adds carries a `LocalOnlyMark` (`Store/LocalOnlyMarkModel.swift`): it has no server id, no outbox operation
// is made for it, and no later edit, delete or coffee change of it is queued (`Store/AccountStore+LocalOnly.swift`). So
// nothing is sent or synced, whatever the person does with it. "Remove test data" deletes exactly the marked rows, and the
// brews added to a test bag, which go with it.

/// What the test data of the plan looks like. Pure values: the days are counted back from the day of adding.
enum TestDataPlan {
    /// One bag: when it was roasted, whether it is finished, and how many days ago each of its rated brews was made, newest
    /// first.
    struct Bag: Equatable, Sendable {
        let roastedDaysAgo: Int
        let isFinished: Bool
        let brewDaysAgo: [Int]
    }

    /// Three bags: a current one with brews in the last week, a second current one, and a finished one. Each has at least
    /// three rated brews (the number "Your usual notes" waits for), and the first has brews on several days of this week.
    static let bags: [Bag] = [
        Bag(roastedDaysAgo: 9, isFinished: false, brewDaysAgo: [0, 1, 2, 4, 6]),
        Bag(roastedDaysAgo: 20, isFinished: false, brewDaysAgo: [2, 3, 5, 10]),
        Bag(roastedDaysAgo: 45, isFinished: true, brewDaysAgo: [30, 33, 36, 40]),
    ]

    /// How many hours before the day's start of counting the newest brew of a day was made: not within the last 20 minutes,
    /// so the Brew Shot pill does not appear because of test data.
    static let hoursBeforeNow = 3

    /// The score of one criterion of one brew, on the scale's own half steps and different from brew to brew. `position` is
    /// the criterion's place in the vocabulary, `bagIndex` and `brewIndex` say which brew it is.
    static func score(position: Int, bagIndex: Int, brewIndex: Int) -> Double {
        let scale = Vocabulary.Ranges.scale
        let steps = max(1, Int(((scale.maximum - scale.minimum) / scale.multipleOf).rounded()) + 1)
        let step = (position * 3 + brewIndex * 5 + bagIndex * 2) % steps
        return min(scale.maximum, scale.minimum + Double(step) * scale.multipleOf)
    }

    /// The flavour notes of one brew: a window of the vocabulary's notes that moves by one note every brew, so the notes of
    /// neighbouring brews overlap and "Your usual notes" has something to offer.
    static func flavourNotes(bagIndex: Int, brewIndex: Int) -> [String] {
        let all = Vocabulary.FlavourNote.allCases
        return all.dropFirst((bagIndex + brewIndex) % 3).prefix(Vocabulary.Constants.maxPicks).map(\.rawValue)
    }
}

/// What "Add test bags and brews" did.
enum TestDataOutcome: Equatable, Sendable {
    case added(bags: Int, brews: Int)
    /// The test data was there already: nothing was added.
    case alreadyThere
}

/// What the marked test data holds now.
struct TestDataSummary: Equatable, Sendable {
    var bags = 0
    var brews = 0
    /// Every mark of the test data still in the store, also one of a bean whose bags the person deleted by hand. Remove
    /// stays possible while there is one, so the screen cannot get stuck.
    var marks = 0

    var isEmpty: Bool { marks == 0 && bags == 0 && brews == 0 }
}

enum TestDataError: Error, Equatable {
    /// The vocabulary has no method or no origin, so there is nothing to make test data from.
    case emptyVocabulary
    /// A date of the plan does not exist in the calendar.
    case invalidDate
}

extension AccountStore {
    /// Whether the store holds test bags. Only a marked bag counts: marks that are left over (a bean whose bags the person
    /// deleted by hand) do not, so adding works again; `addTestData` clears them first.
    func hasTestData() throws -> Bool {
        let ids = Set(try localOnlyMarks(tag: .testData).map(\.localID))
        guard !ids.isEmpty else {
            return false
        }
        return try context.fetch(FetchDescriptor<StoredShelfEntry>()).contains { entry in ids.contains(entry.localID) }
    }

    /// The bags and the brews of the test data, brews of a test bag included.
    func testDataSummary() throws -> TestDataSummary {
        let ids = Set(try localOnlyMarks(tag: .testData).map(\.localID))
        guard !ids.isEmpty else {
            return TestDataSummary()
        }
        let bags = try context.fetch(FetchDescriptor<StoredShelfEntry>()).filter { entry in ids.contains(entry.localID) }
        let brews = try context.fetch(FetchDescriptor<StoredBrew>()).filter { brew in
            ids.contains(brew.localID) || brew.shelfEntry.map { entry in ids.contains(entry.localID) } == true
        }
        return TestDataSummary(bags: bags.count, brews: brews.count, marks: ids.count)
    }

    /// Adds the bags of `TestDataPlan` with their rated brews, all marked local-only, in one write: it all happens or
    /// nothing does (the rows are inserted and linked here and saved once; no outbox operation is made, as for any item read
    /// from the server). Adding twice adds nothing the second time. A coffee the account already has from the catalogue is
    /// used for a bag (the bean stays as it is); for the other bags a bean is made from vocabulary picks, marked too.
    /// A write apart (`writeApart`): on failure nothing is added.
    @discardableResult
    func addTestData(now: Date = Date(), calendar: Calendar = .current) throws -> TestDataOutcome {
        if try hasTestData() {
            return .alreadyThere
        }
        // Marks left over from test rows the person deleted by hand go first, so they cannot block this.
        try removeTestData()
        let methods = Array(Vocabulary.Method.allCases.prefix(3))
        let origins = Vocabulary.Origin.allCases
        guard !methods.isEmpty, !origins.isEmpty else {
            throw TestDataError.emptyVocabulary
        }
        var brewCount = 0
        try writeApart {
            let cached = try cachedCatalogueBeans()
            for (bagIndex, plan) in TestDataPlan.bags.enumerated() {
                let bean: StoredBean
                if bagIndex < cached.count {
                    bean = cached[bagIndex]
                } else {
                    bean = StoredBean()
                    bean.pickedOriginID = origins[bagIndex % origins.count].rawValue
                    bean.pickedProcessID = Vocabulary.Process.allCases[safe: bagIndex]?.rawValue
                    bean.pickedRoastLevelID = Vocabulary.RoastLevel.allCases[safe: bagIndex]?.rawValue
                    bean.syncState = .synced
                    context.insert(bean)
                    try stageLocalOnlyMark(for: bean.localID, tag: .testData)
                }
                let roast = try calendarDate(daysAgo: plan.roastedDaysAgo, now: now, calendar: calendar)
                let entry = StoredShelfEntry(purchaseDate: try calendarDate(daysAgo: plan.roastedDaysAgo - 2, now: now, calendar: calendar))
                entry.roastDate = roast
                entry.bagSize = Vocabulary.BagSize.allCases[safe: bagIndex]
                entry.priceBand = Vocabulary.PriceBand.allCases[safe: bagIndex]
                entry.finished = plan.isFinished
                entry.syncState = .synced
                // Insert first, then link: both ends are then in the same context.
                context.insert(entry)
                entry.bean = bean
                try stageLocalOnlyMark(for: entry.localID, tag: .testData)

                for (brewIndex, daysAgo) in plan.brewDaysAgo.enumerated() {
                    let brew = makeTestBrew(
                        method: methods[(bagIndex + brewIndex) % methods.count],
                        bagIndex: bagIndex,
                        brewIndex: brewIndex,
                        daysAgo: daysAgo,
                        now: now
                    )
                    try brew.setRating(RatingValues(
                        scores: Dictionary(uniqueKeysWithValues: Vocabulary.Criterion.allCases.enumerated().map { position, criterion in
                            (criterion.rawValue, TestDataPlan.score(position: position, bagIndex: bagIndex, brewIndex: brewIndex))
                        }),
                        flavourNotes: TestDataPlan.flavourNotes(bagIndex: bagIndex, brewIndex: brewIndex),
                        buyAgain: brewIndex.isMultiple(of: 2)
                    ))
                    brew.syncState = .synced
                    context.insert(brew)
                    brew.shelfEntry = entry
                    try stageLocalOnlyMark(for: brew.localID, tag: .testData)
                    brewCount += 1
                }
            }
            // One save for everything: all of it is on disk, or none of it.
            try save()
        }
        return .added(bags: TestDataPlan.bags.count, brews: brewCount)
    }

    /// Removes exactly what `addTestData` added, in one write: the marked brews, the brews added to a test bag, the marked
    /// bags and beans (with their photos, notes and own texts, as any removal on the device does), and the marks. A bean
    /// the account had before stays. Returns what was removed; nothing is queued, since none of it was ever sent. A write
    /// apart (`writeApart`): on failure nothing is removed.
    @discardableResult
    func removeTestData() throws -> TestDataSummary {
        let marks = try localOnlyMarks(tag: .testData)
        guard !marks.isEmpty else {
            return TestDataSummary()
        }
        let ids = Set(marks.map(\.localID))
        var removed = TestDataSummary()
        try writeApart {
            let brews = try context.fetch(FetchDescriptor<StoredBrew>()).filter { brew in
                ids.contains(brew.localID) || brew.shelfEntry.map { entry in ids.contains(entry.localID) } == true
            }
            var gone = Set<UUID>()
            for brew in brews {
                try deleteFromDevice(brew)
                gone.insert(brew.localID)
                removed.brews += 1
            }
            for entry in try context.fetch(FetchDescriptor<StoredShelfEntry>()) where ids.contains(entry.localID) {
                try deleteFromDevice(entry)
                gone.insert(entry.localID)
                removed.bags += 1
            }
            for bean in try context.fetch(FetchDescriptor<StoredBean>()) where ids.contains(bean.localID) {
                // A test bean that a bag of the person's own was put on stays (it only loses its mark, below).
                guard bean.shelfEntries.allSatisfy({ entry in ids.contains(entry.localID) }) else {
                    continue
                }
                try deleteFromDevice(bean)
                gone.insert(bean.localID)
            }
            // `deleteFromDevice` took the mark of each item it removed; a mark whose item was already gone goes now.
            for mark in marks where !gone.contains(mark.localID) {
                context.delete(mark)
            }
            try save()
        }
        return removed
    }

    // MARK: - Helpers

    /// The account's own beans that came from a catalogue coffee, in a fixed order, not removed on the device and not test
    /// data.
    private func cachedCatalogueBeans() throws -> [StoredBean] {
        try context.fetch(FetchDescriptor<StoredBean>())
            .filter { bean in bean.catalogueCoffeeID != nil && bean.syncState != .pendingDelete }
            .sorted { lhs, rhs in lhs.localID.uuidString < rhs.localID.uuidString }
    }

    private func makeTestBrew(method: Vocabulary.Method, bagIndex: Int, brewIndex: Int, daysAgo: Int, now: Date) -> StoredBrew {
        let seconds = (now.timeIntervalSince1970 - Double(daysAgo * 86_400 + TestDataPlan.hoursBeforeNow * 3_600)).rounded(.down)
        let brew = StoredBrew(brewedAtMilliseconds: Int64(seconds) * 1000, methodID: method.rawValue)
        let variation = (bagIndex + brewIndex) % 3
        brew.doseDg = 180 + variation * 10
        brew.waterG = 300 + variation * 20
        brew.waterTempC = 92 + variation
        brew.brewTimeS = 180 + variation * 15
        brew.grindNormalised = 4 + Double(variation) * 0.5
        return brew
    }

    private func calendarDate(daysAgo: Int, now: Date, calendar: Calendar) throws -> API.CalendarDate {
        guard let date = calendar.date(byAdding: .day, value: -daysAgo, to: now) else {
            throw TestDataError.invalidDate
        }
        let parts = calendar.dateComponents([.year, .month, .day], from: date)
        guard let year = parts.year, let month = parts.month, let day = parts.day,
              let value = API.CalendarDate(year: year, month: month, day: day) else {
            throw TestDataError.invalidDate
        }
        return value
    }
}

private extension Array {
    /// The element at `index` counted around the end, nil for an empty array.
    subscript(safe index: Int) -> Element? {
        isEmpty ? nil : self[index % count]
    }
}
