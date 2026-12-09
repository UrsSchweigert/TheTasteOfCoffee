import XCTest
@testable import Cupmark

/// The short card after a saved rating (M14-T17): its sentences, its numbers and when it closes.
@MainActor
final class RatingResultTests: XCTestCase {
    private var appBundle: Bundle { Bundle(for: AppBundleToken.self) }
    private let english = Locale(identifier: "en_US")

    func testTheComparisonIsMadeWithTheShownNumbers() {
        XCTAssertEqual(RatingResult.comparison(overall: 4, average: nil), .none)
        XCTAssertEqual(RatingResult.comparison(overall: 4, average: 3.6), .above(0.4))
        XCTAssertEqual(RatingResult.comparison(overall: 3, average: 3.4), .below(0.4))
        XCTAssertEqual(RatingResult.comparison(overall: 3.5, average: 3.5), .same)
        XCTAssertEqual(RatingResult.comparison(overall: 3.5, average: 3.46), .same, "shown as 3.5")
    }

    func testTheSentences() {
        func text(_ comparison: RatingResult.Comparison) -> String? {
            RatingResult(overall: 4, comparison: comparison, brewNumber: 1).comparisonText(locale: english, bundle: appBundle)
        }
        XCTAssertNil(text(.none), "the first rated brew of a bag has no comparison")
        XCTAssertTrue(text(.above(0.4))?.contains("0.4") == true)
        XCTAssertNotEqual(text(.above(0.4)), text(.below(0.4)))
        XCTAssertNotNil(text(.same))
    }

    func testItClosesByItselfAfterFiveSecondsButNotWithVoiceOver() async {
        var waited: [Duration] = []
        var closed = 0
        await RatingResultClosing.run(voiceOver: false, sleep: { waited.append($0) }, close: { closed += 1 })
        XCTAssertEqual(waited, [.seconds(5)])
        XCTAssertEqual(closed, 1)
        await RatingResultClosing.run(voiceOver: true, sleep: { waited.append($0) }, close: { closed += 1 })
        XCTAssertEqual(waited.count, 1)
        XCTAssertEqual(closed, 1)
    }

    func testACancelledWaitClosesNothing() async {
        var closed = 0
        await RatingResultClosing.run(voiceOver: false, sleep: { _ in throw CancellationError() }, close: { closed += 1 })
        XCTAssertEqual(closed, 0)
    }

    func testReduceMotionOnlyFades() {
        XCTAssertTrue(RatingResultClosing.slides(reduceMotion: false))
        XCTAssertFalse(RatingResultClosing.slides(reduceMotion: true))
    }
}
