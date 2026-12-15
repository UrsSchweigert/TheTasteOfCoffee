import XCTest
@testable import Cupmark

/// "Your week" (M14-T20, ADR 0089): the three numbers of the last seven days from fixture brews, the empty week, the
/// edges of the window, and the texts in both languages. Vocabulary values come from the generated enums.
final class YourWeekTests: XCTestCase {
    private let now = Date(timeIntervalSince1970: 1_800_000_000)

    private func day(_ offset: Double) -> Date {
        now.addingTimeInterval(offset * 24 * 60 * 60)
    }

    private func rating(overall: Double?, notes: [Vocabulary.FlavourNote] = []) -> RatingValues {
        var scores: [String: Double] = [:]
        if let overall {
            scores[Vocabulary.Criterion.overall.rawValue] = overall
        }
        return RatingValues(scores: scores, flavourNotes: notes.isEmpty ? nil : notes.map(\.rawValue), buyAgain: nil)
    }

    private func brew(_ at: Date, rating: RatingValues? = nil, removed: Bool = false) -> StatisticsBrew {
        StatisticsBrew(brewedAt: at, method: nil, bean: nil, rating: rating, isRemoved: removed)
    }

    func testAnEmptyWeekIsEmptyNotZeroNumbers() {
        let week = YourWeek.compute([], now: now)
        XCTAssertTrue(week.isEmpty)
        XCTAssertEqual(week, .empty)
        XCTAssertNil(week.averageOverall)
        XCTAssertNil(week.topNote)
        // Brews only older than the window are an empty week too.
        XCTAssertTrue(YourWeek.compute([brew(day(-8), rating: rating(overall: 8))], now: now).isEmpty)
    }

    func testOneBrewWithoutARatingCountsButHasNoAverageOrNote() {
        let week = YourWeek.compute([brew(day(-1))], now: now)
        XCTAssertEqual(week.brewCount, 1)
        XCTAssertNil(week.averageOverall)
        XCTAssertNil(week.topNote)
        XCTAssertFalse(week.isEmpty)
    }

    func testOneRatedBrewGivesItsOverallAndItsNote() throws {
        let note = try XCTUnwrap(Vocabulary.FlavourNote.allCases.first)
        let week = YourWeek.compute([brew(day(-2), rating: rating(overall: 7, notes: [note]))], now: now)
        XCTAssertEqual(week.brewCount, 1)
        XCTAssertEqual(try XCTUnwrap(week.averageOverall), 7, accuracy: 0.0001)
        XCTAssertEqual(week.topNote, note)
    }

    func testManyBrewsAverageOnlyTheRatedOnesAndTakeTheMostUsedNote() throws {
        let notes = Vocabulary.FlavourNote.allCases
        XCTAssertGreaterThan(notes.count, 2)
        let first = notes[0], second = notes[1]
        let brews = [
            brew(day(-1), rating: rating(overall: 8, notes: [second])),
            brew(day(-2), rating: rating(overall: 6, notes: [second, first])),
            brew(day(-3), rating: rating(overall: 4, notes: [first])),
            brew(day(-4)),
            brew(day(-5), rating: rating(overall: 2), removed: true)
        ]
        let week = YourWeek.compute(brews, now: now)
        XCTAssertEqual(week.brewCount, 4, "a removed brew is not counted")
        XCTAssertEqual(try XCTUnwrap(week.averageOverall), 6, accuracy: 0.0001, "the unrated and the removed brew are left out")
        XCTAssertEqual(week.topNote, first, "one note each twice: the first in vocabulary order wins the tie")
    }

    func testTheWindowIsSevenDaysEndingNow() {
        let inside = brew(day(-6.9), rating: rating(overall: 4))
        let edge = brew(day(-7), rating: rating(overall: 4))
        let outside = brew(day(-7.01), rating: rating(overall: 4))
        let future = brew(day(0.5), rating: rating(overall: 4))
        XCTAssertEqual(YourWeek.compute([inside, edge, outside, future], now: now).brewCount, 2, "the start of the window counts, a later brew and an older one do not")
        XCTAssertEqual(YourWeek.windowDays, 7)
    }

    func testTheTextsAreInBothLanguagesAndTheNoteIsTheVocabularyLabel() throws {
        let app = Bundle(for: AppBundleToken.self)
        let vocabulary = try VocabularyStore.load(from: app)
        let note = try XCTUnwrap(Vocabulary.FlavourNote.allCases.first)
        let week = YourWeek(brewCount: 3, averageOverall: 7.5, topNote: note)
        for language in [VocabularyLanguage.en, .de] {
            let locale = Locale(identifier: language == .en ? "en" : "de")
            let bundle = try XCTUnwrap(app.path(forResource: language == .en ? "en" : "de", ofType: "lproj").flatMap(Bundle.init(path:)))
            let texts = YourWeekTexts(week, vocabulary: vocabulary, language: language, locale: locale, bundle: bundle)
            XCTAssertEqual(texts.brews, "3")
            XCTAssertEqual(texts.topNote, try vocabulary.label(for: note, language: language))
            XCTAssertEqual(texts.average, RatingFormat.shownScore(7.5, locale: locale))
            let spoken = texts.spoken(isEmpty: false, bundle: bundle)
            XCTAssertTrue(spoken.hasPrefix(language == .en ? "Your week" : "Deine Woche"), spoken)
            XCTAssertTrue(spoken.contains(try XCTUnwrap(texts.topNote)))
            if language == .de {
                XCTAssertTrue(spoken.contains("Durchschnitt Gesamteindruck"), "spoken, never the sign Ø: \(spoken)")
                XCTAssertFalse(spoken.contains("Ø"))
            }
            let empty = texts.spoken(isEmpty: true, bundle: bundle)
            XCTAssertEqual(empty, language == .en ? "Your week. No brews this week yet. Start one." : "Deine Woche. Diese Woche noch keine Brews. Starte einen.")
        }
        let noRating = YourWeekTexts(YourWeek(brewCount: 1, averageOverall: nil, topNote: nil), vocabulary: vocabulary, language: .en)
        XCTAssertNil(noRating.average)
        XCTAssertNil(noRating.topNote)
    }

    /// The model reads the store's brews: a brew saved a day ago is in the week, one saved ten days ago is not.
    @MainActor
    func testTheModelReadsTheStore() throws {
        let store = try AccountStore.inMemory()
        var bean = StoredBean(try StoreFixtures.bean())
        try store.addBean(&bean, syncState: .synced)
        var entry = StoredShelfEntry(try StoreFixtures.shelfEntryInput(), serverID: FakeSyncBackend.id(720))
        try store.addShelfEntry(&entry, bean: bean, syncState: .synced)
        let formatter = ISO8601DateFormatter()
        formatter.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        let recent = formatter.string(from: now.addingTimeInterval(-24 * 60 * 60))
        let old = formatter.string(from: now.addingTimeInterval(-10 * 24 * 60 * 60))
        try store.addBrew(shelfEntry: entry, syncState: .synced) { try StoredBrew(try StoreFixtures.brewInput(brewedAt: recent), serverID: FakeSyncBackend.id(721)) }
        try store.addBrew(shelfEntry: entry, syncState: .synced) { try StoredBrew(try StoreFixtures.brewInput(brewedAt: old), serverID: FakeSyncBackend.id(722)) }
        let model = YourWeekModel(store: store, now: { self.now })
        XCTAssertTrue(model.week.isEmpty, "nothing is read before reload")
        model.reload()
        XCTAssertEqual(model.week.brewCount, 1)
    }
}
