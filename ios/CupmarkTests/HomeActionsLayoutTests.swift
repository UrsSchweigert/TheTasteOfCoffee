import SwiftUI
import XCTest
@testable import Cupmark

private struct NoCamera: LabelPhotoCameraEnvironment {
    func availability() -> LabelPhotoCameraAvailability {
        .available
    }
}

/// The pills of the title screen on screen (M19-T54, moved from `BrewPathUITests`): Add Brew takes the full width,
/// names its bag and keeps its place and size in every state; with a brew of the last 20 minutes Brew Shot stands under
/// it (next to "Same again" where offered), and at the largest text size everything stacks and stays inside the window. The pills are `HomeActionsView` in the title screen's column (16 points
/// from each edge, `HomeColumn.inset`). The rule of the 20 minutes and the label texts are in `HomeScreenTests`.
@MainActor
final class HomeActionsLayoutTests: XCTestCase {
    private let bagName = "Cupmark Test Blend"
    private let ownName = "Morning bag"
    private let now = Date(timeIntervalSince1970: 1_795_000_000)

    private func model(recentBrew: Bool) throws -> CupShotModel {
        let store = try AccountStore.inMemory()
        if recentBrew {
            let entry = try StoreFixtures.syncedShelfEntry(in: store)
            let brewedAt = ISO8601DateFormatter().string(from: now.addingTimeInterval(-60))
            var brew = try StoredBrew(try StoreFixtures.brewInput(brewedAt: brewedAt), serverID: nil)
            try store.addBrew(&brew, shelfEntry: entry, syncState: .pendingCreate)
        }
        let now = now
        let model = CupShotModel(
            store: store,
            vocabulary: try VocabularyStore.load(from: Bundle(for: AppBundleToken.self)),
            language: .en,
            camera: NoCamera(),
            locale: Locale(identifier: "en_US"),
            bundle: Bundle(for: AppBundleToken.self),
            now: { now }
        )
        model.reload()
        XCTAssertEqual(model.hasRecentBrew, recentBrew)
        return model
    }

    private func pills(recentBrew: Bool, bag: String, size: CGSize, textSize: UIContentSizeCategory? = nil, sameAgain: Bool = false) throws -> HostedScreen {
        let content = HomeActionsView(cupShot: try model(recentBrew: recentBrew), brewBag: (id: UUID(), title: bag), onAddBrew: { _ in }, sameAgain: sameAgain)
            .padding(.horizontal, HomeColumn.inset)
            // Top aligned, as on the screen: the hosted view would otherwise centre the pills.
            .frame(maxHeight: .infinity, alignment: .top)
        return try HostedScreen(content, size: size, textSize: textSize)
    }

    /// No brew of the last 20 minutes: neither the Brew Shot pill nor a note about it is in the layout, and Add Brew
    /// takes the full width, with the bag's name as its second line and in its label.
    func testWithoutARecentBrewAddBrewTakesTheFullWidthAndNamesItsBag() throws {
        for size in [HostedScreen.smallPhone, HostedScreen.standardPhone] {
            let hosted = try pills(recentBrew: false, bag: bagName, size: size)
            defer { hosted.close() }
            let addBrew = try XCTUnwrap(hosted.element("home-add-brew"), "no Add Brew at \(size)")
            XCTAssertTrue(hosted.lacks("home-cup-shot", settledOn: "home-add-brew"), "no brew in the last 20 minutes: no Brew Shot pill")
            XCTAssertTrue(hosted.lacks("home-cup-shot-note", settledOn: "home-add-brew"), "the permanent note is gone")

            let window = CGRect(origin: .zero, size: size)
            XCTAssertGreaterThanOrEqual(addBrew.frame.height, 44 - 0.01)
            XCTAssertGreaterThan(addBrew.frame.width, window.width * 0.8, "Add Brew does not take the full width: \(addBrew.frame)")
            XCTAssertGreaterThanOrEqual(addBrew.frame.minX, window.minX)
            XCTAssertLessThanOrEqual(addBrew.frame.maxX, window.maxX)
            XCTAssertEqual(addBrew.label, "Add Brew, \(bagName)", "VoiceOver reads the action and the bag")
            XCTAssertTrue(addBrew.isEnabled)
        }
        // The permanent "add a brew first" note is gone: its text is in no language of the app.
        for language in ["en", "de"] {
            let path = try XCTUnwrap(Bundle(for: AppBundleToken.self).path(forResource: language, ofType: "lproj"))
            let bundle = try XCTUnwrap(Bundle(path: path))
            XCTAssertEqual(bundle.localizedString(forKey: "home.cup_shot.no_brew", value: "missing", table: nil), "missing", language)
            // The text itself, under whatever key: no value of the catalogue has the old sentence.
            let table = try XCTUnwrap(bundle.path(forResource: "Localizable", ofType: "strings"), "no string table for \(language)")
            let values = try XCTUnwrap(NSDictionary(contentsOfFile: table) as? [String: String], language).values
            XCTAssertFalse(values.contains { $0.contains("Add a brew first") || $0.contains("within the last 20 minutes") }, "the old note's text is back (\(language))")
        }
    }

    /// Add Brew has the same place and size with and without "Same again" and Brew Shot; those stand under it.
    func testAddBrewKeepsItsPlaceAndSizeInEveryState() throws {
        for size in [HostedScreen.smallPhone, HostedScreen.standardPhone] {
            var frames: [CGRect] = []
            for (recentBrew, sameAgain) in [(false, false), (false, true), (true, false), (true, true)] {
                let hosted = try pills(recentBrew: recentBrew, bag: bagName, size: size, sameAgain: sameAgain)
                defer { hosted.close() }
                let addBrew = try XCTUnwrap(hosted.element("home-add-brew"), "no Add Brew at \(size)")
                frames.append(addBrew.frame)
                var below: [CGRect] = []
                if sameAgain {
                    below.append(try XCTUnwrap(hosted.element("home-same-again")).frame)
                }
                if recentBrew {
                    let cupShot = try XCTUnwrap(hosted.element("home-cup-shot"), "the Brew Shot pill is missing at \(size)")
                    XCTAssertEqual(cupShot.label, "Brew Shot")
                    below.append(cupShot.frame)
                }
                for frame in below {
                    XCTAssertGreaterThanOrEqual(frame.height, 44 - 0.01)
                    XCTAssertGreaterThanOrEqual(frame.minY, addBrew.frame.maxY, "under Add Brew")
                    XCTAssertLessThanOrEqual(frame.maxX, size.width)
                }
                if below.count == 2 {
                    XCTAssertEqual(below[0].midY, below[1].midY, accuracy: 2, "on one line")
                    XCTAssertEqual(below[0].width, below[1].width, accuracy: 2, "the pills share the width")
                }
            }
            let first = try XCTUnwrap(frames.first)
            for frame in frames {
                XCTAssertEqual(frame.minX, first.minX, accuracy: 1)
                XCTAssertEqual(frame.minY, first.minY, accuracy: 1)
                XCTAssertEqual(frame.width, first.width, accuracy: 1)
                XCTAssertEqual(frame.height, first.height, accuracy: 1)
            }
        }
    }

    /// The second line is the person's own name of the bag when it has one (ADR 0058: shown on the phone only).
    func testAddBrewShowsTheOwnNameOfTheBag() throws {
        let hosted = try pills(recentBrew: false, bag: ownName, size: HostedScreen.standardPhone)
        defer { hosted.close() }
        let addBrew = try XCTUnwrap(hosted.element("home-add-brew"))
        XCTAssertEqual(addBrew.label, "Add Brew, Morning bag")
        XCTAssertGreaterThanOrEqual(addBrew.frame.height, 44 - 0.01)
    }

    /// At the largest text size the two pills stack, stay inside the window and keep their targets; alone, Add Brew
    /// with its second line fits too.
    func testAtTheLargestTextSizeThePillsStackAndStayInsideTheWindow() throws {
        for size in [HostedScreen.smallPhone, HostedScreen.standardPhone] {
            let window = CGRect(origin: .zero, size: size)
            let both = try pills(recentBrew: true, bag: ownName, size: size, textSize: HostedScreen.largestText)
            defer { both.close() }
            let cupShot = try XCTUnwrap(both.element("home-cup-shot"), "no Brew Shot at \(size)")
            let addBrew = try XCTUnwrap(both.element("home-add-brew"), "no Add Brew at \(size)")
            for (name, pill) in [("home-cup-shot", cupShot), ("home-add-brew", addBrew)] {
                XCTAssertGreaterThanOrEqual(pill.frame.height, 44 - 0.01, name)
                XCTAssertGreaterThanOrEqual(pill.frame.minX, window.minX, name)
                XCTAssertLessThanOrEqual(pill.frame.maxX, window.maxX, name)
            }
            XCTAssertLessThanOrEqual(addBrew.frame.maxY, cupShot.frame.minY + 1, "the pills stack at this size")
            XCTAssertEqual(addBrew.label, "Add Brew, Morning bag")
            both.close()

            let alone = try pills(recentBrew: false, bag: ownName, size: size, textSize: HostedScreen.largestText)
            defer { alone.close() }
            let only = try XCTUnwrap(alone.element("home-add-brew"), "no Add Brew alone at \(size)")
            XCTAssertTrue(alone.lacks("home-cup-shot", settledOn: "home-add-brew"))
            XCTAssertGreaterThanOrEqual(only.frame.height, 44 - 0.01)
            XCTAssertGreaterThanOrEqual(only.frame.minX, window.minX)
            XCTAssertLessThanOrEqual(only.frame.maxX, window.maxX)
        }
    }
}
