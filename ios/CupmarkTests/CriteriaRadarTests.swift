import XCTest
@testable import Cupmark

/// The criteria diagram (M2-T181): the pure geometry with fixed numbers and the spoken value of a fixture.
final class CriteriaRadarTests: XCTestCase {
    private let centre = CGPoint(x: 100, y: 100)
    private let accuracy = 0.0001

    private func assertPoint(_ point: CGPoint, _ x: Double, _ y: Double, file: StaticString = #filePath, line: UInt = #line) {
        XCTAssertEqual(Double(point.x), x, accuracy: accuracy, file: file, line: line)
        XCTAssertEqual(Double(point.y), y, accuracy: accuracy, file: file, line: line)
    }

    func testAnglesStartAtTheTopAndGoClockwise() {
        XCTAssertEqual(CriteriaRadarGeometry.angle(index: 0, count: 3), 0, accuracy: accuracy)
        XCTAssertEqual(CriteriaRadarGeometry.angle(index: 1, count: 3), 2 * Double.pi / 3, accuracy: accuracy)
        XCTAssertEqual(CriteriaRadarGeometry.angle(index: 2, count: 5), 4 * Double.pi / 5, accuracy: accuracy)
        XCTAssertEqual(CriteriaRadarGeometry.angle(index: 2, count: 8), Double.pi / 2, accuracy: accuracy)
        XCTAssertEqual(CriteriaRadarGeometry.angle(index: 4, count: 8), Double.pi, accuracy: accuracy)
        XCTAssertEqual(CriteriaRadarGeometry.angle(index: 0, count: 0), 0)
    }

    func testPointsOnTheAxes() {
        assertPoint(CriteriaRadarGeometry.point(index: 0, count: 8, share: 1, radius: 50, centre: centre), 100, 50)
        assertPoint(CriteriaRadarGeometry.point(index: 2, count: 8, share: 1, radius: 50, centre: centre), 150, 100)
        assertPoint(CriteriaRadarGeometry.point(index: 4, count: 8, share: 0.5, radius: 50, centre: centre), 100, 125)
        assertPoint(CriteriaRadarGeometry.point(index: 6, count: 8, share: 1, radius: 50, centre: centre), 50, 100)
    }

    func testValueShareAndClamping() {
        XCTAssertEqual(CriteriaRadarGeometry.share(of: 0, top: 5), 0)
        XCTAssertEqual(CriteriaRadarGeometry.share(of: 5, top: 5), 1)
        XCTAssertEqual(CriteriaRadarGeometry.share(of: 2.5, top: 5), 0.5)
        XCTAssertEqual(CriteriaRadarGeometry.share(of: 7, top: 5), 1)
        XCTAssertEqual(CriteriaRadarGeometry.share(of: -1, top: 5), 0)
        XCTAssertEqual(CriteriaRadarGeometry.share(of: 3, top: 0), 0)
    }

    func testAValueOfZeroIsTheCentreAndTheTopIsTheRing() {
        let polygon = CriteriaRadarGeometry.polygon(values: [0, 5, 0, 5, 0], top: 5, radius: 50, centre: centre)
        XCTAssertEqual(polygon.count, 5)
        assertPoint(polygon[0], 100, 100)
        let outer = CriteriaRadarGeometry.point(index: 1, count: 5, share: 1, radius: 50, centre: centre)
        assertPoint(polygon[1], Double(outer.x), Double(outer.y))
    }

    func testAMissingValueHasNoPointAndTheOthersKeepTheirAxes() {
        let polygon = CriteriaRadarGeometry.polygon(values: [5, nil, 5, 5], top: 5, radius: 50, centre: centre)
        XCTAssertEqual(polygon.count, 3)
        assertPoint(polygon[0], 100, 50)
        assertPoint(polygon[1], 100, 150) // axis 2 of 4: straight down
        assertPoint(polygon[2], 50, 100) // axis 3 of 4: to the left
    }

    func testFewerThanThreeValuesGiveNoDiagram() {
        XCTAssertFalse(CriteriaRadarGeometry.hasDiagram(values: [3, nil, 4, nil, nil]))
        XCTAssertFalse(CriteriaRadarGeometry.hasDiagram(values: []))
        XCTAssertTrue(CriteriaRadarGeometry.hasDiagram(values: [3, nil, 4, nil, 2]))
    }

    func testRingRadiiEndAtTheTopOfTheScale() {
        let radii = CriteriaRadarGeometry.ringRadii(radius: 100)
        XCTAssertEqual(radii.count, CriteriaRadarGeometry.ringCount)
        XCTAssertEqual(radii.last ?? 0, 100, accuracy: accuracy)
        XCTAssertEqual(radii.first ?? 0, 100 / Double(CriteriaRadarGeometry.ringCount), accuracy: accuracy)
    }

    func testTheBandSpansNeighbouringAxesThatBothHaveARange() {
        let spread = ReferenceSpread(p10: 2.5, median: 3.5, p90: 5)
        let quads = CriteriaRadarGeometry.bandQuads(spreads: [spread, spread, nil, spread], top: 5, radius: 50, centre: centre)
        // Pairs 0-1 and 3-0 only: 1-2 and 2-3 have a gap.
        XCTAssertEqual(quads.count, 2)
        XCTAssertEqual(quads[0].count, 4)
        assertPoint(quads[0][0], 100, 75) // p10 at half the radius, straight up
        assertPoint(quads[0][1], 100, 50) // p90 at the ring
        XCTAssertTrue(CriteriaRadarGeometry.bandQuads(spreads: [spread, nil, nil], top: 5, radius: 50, centre: centre).isEmpty)
    }

    func testAxesFollowTheVocabularyAndTakeTheirNumbersFromTheRows() {
        let rows = [CoffeeAverageRow(criterion: .acidity, mean: 4, scoredBrews: 2, community: nil)]
        let axes = CriteriaRadarAxis.axes(rows: rows, labels: { $0.rawValue }, community: [.aroma: 3.7])
        XCTAssertEqual(axes.map(\.criterion), Vocabulary.Criterion.allCases)
        XCTAssertEqual(axes.first { $0.criterion == .acidity }?.value, 4)
        XCTAssertNil(axes.first { $0.criterion == .aroma }?.value)
        XCTAssertEqual(axes.first { $0.criterion == .aroma }?.community, 3.7)
    }

    // MARK: Spoken value

    private func bundle(_ language: VocabularyLanguage) throws -> Bundle {
        let path = try XCTUnwrap(Bundle(for: AppBundleToken.self).path(forResource: language.rawValue, ofType: "lproj"))
        return try XCTUnwrap(Bundle(path: path))
    }

    private func fixture(community: Bool) -> [CriteriaRadarAxis] {
        [
            CriteriaRadarAxis(criterion: .aroma, label: "Aroma", value: 3.5, reference: ReferenceSpread(p10: 3.5, median: 3.8, p90: 4), community: community ? 3.7 : nil),
            CriteriaRadarAxis(criterion: .acidity, label: "Acidity", value: 4, community: community ? 4.2 : nil),
            CriteriaRadarAxis(criterion: .body, label: "Body", value: nil, community: community ? 3 : nil),
            CriteriaRadarAxis(criterion: .overall, label: "Overall", value: 4.5),
        ]
    }

    func testTheSpokenValueListsEveryCriterionWithAValue() throws {
        let text = CriteriaRadarSpeech.value(axes: fixture(community: false), locale: Locale(identifier: "en_US"), bundle: try bundle(.en))
        XCTAssertTrue(text.hasPrefix("Aroma 3.5 of 5, reference range 3.5 to 4.0; Acidity 4.0 of 5; Overall 4.5 of 5"), text)
        XCTAssertFalse(text.contains("Body"))
        XCTAssertFalse(text.contains("Community"))
    }

    func testTheSpokenValueAddsTheCommunityShapeOnlyWhenItIsShown() throws {
        let english = try bundle(.en)
        let text = CriteriaRadarSpeech.value(axes: fixture(community: true), locale: Locale(identifier: "en_US"), bundle: english)
        XCTAssertTrue(text.contains("Community Aroma 3.7 of 5"), text)
        XCTAssertTrue(text.contains("Community Acidity 4.2 of 5"), text)
        // Fewer than three community points: no second shape, nothing spoken for it.
        var thin = fixture(community: false)
        thin[0] = CriteriaRadarAxis(criterion: .aroma, label: "Aroma", value: 3.5, community: 3.7)
        XCTAssertFalse(CriteriaRadarSpeech.value(axes: thin, locale: Locale(identifier: "en_US"), bundle: english).contains("Community"))
    }

    func testTheSpokenValueIsGermanInGerman() throws {
        let text = CriteriaRadarSpeech.value(axes: fixture(community: false), locale: Locale(identifier: "de_DE"), bundle: try bundle(.de))
        XCTAssertTrue(text.hasPrefix("Aroma 3,5 von 5"), text)
    }

    func testTheDiagramStringsExistInBothLanguages() throws {
        for language in VocabularyLanguage.allCases {
            let bundle = try bundle(language)
            for key in ["radar.label", "radar.legend.you", "radar.legend.community"] {
                XCTAssertNotEqual(bundle.localizedString(forKey: key, value: "MISSING", table: nil), "MISSING", "\(key) \(language)")
            }
        }
    }
}
