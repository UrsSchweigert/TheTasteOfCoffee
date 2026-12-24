import SwiftUI
import XCTest
@testable import Cupmark

/// The rating of a coaching conversation (ADR 0117): the model and its one request, the typed reason,
/// the client, the card's answer and the brew guide's end. No store is involved anywhere.
@MainActor
final class CoachRatingTests: XCTestCase {
    override func tearDown() async throws {
        CoachAvailability.shared.set(false)
    }

    private func model(
        _ service: FakeCoachService,
        surface: API.CoachSurface = .explain,
        method: Vocabulary.Method? = nil
    ) -> CoachRatingModel {
        CoachRatingModel(surface: surface, method: method, vocabularyVersion: Vocabulary.version, service: service)
    }

    private func waitUntil(_ condition: @MainActor () -> Bool, file: StaticString = #filePath, line: UInt = #line) async {
        for _ in 0..<2_000 where !condition() {
            await Task.yield()
            try? await Task.sleep(for: .milliseconds(2))
        }
        XCTAssertTrue(condition(), "timed out", file: file, line: line)
    }

    // MARK: - The model

    func testHelpfulSendsOneRequestAtOnceAndOnlyOnce() async {
        let service = FakeCoachService()
        let rating = model(service, surface: .shop)
        rating.helpful()
        rating.helpful()
        rating.notHelpful()
        await waitUntil { rating.phase == .sent }
        XCTAssertEqual(service.ratings.count, 1)
        XCTAssertEqual(service.ratings.first?.rating, .helpful)
        XCTAssertEqual(service.ratings.first?.surface, .shop)
        XCTAssertNil(service.ratings.first?.reason)
        XCTAssertNil(service.ratings.first?.method)
    }

    func testNotHelpfulSendsNothingUntilTheReasonEnds() async throws {
        let service = FakeCoachService()
        let method = try XCTUnwrap(Vocabulary.Method(rawValue: "espresso"))
        let rating = model(service, method: method)
        rating.notHelpful()
        XCTAssertEqual(rating.phase, .reason)
        XCTAssertTrue(service.ratings.isEmpty)
        rating.draft.replace(with: "  Too long\nand unclear  ")
        rating.send()
        await waitUntil { rating.phase == .sent }
        rating.sheetEnded()
        XCTAssertEqual(service.ratings.count, 1)
        XCTAssertEqual(service.ratings.first?.rating, .notHelpful)
        XCTAssertEqual(service.ratings.first?.reason, "Too long\nand unclear")
        XCTAssertEqual(service.ratings.first?.method, method)
        XCTAssertEqual(rating.draft.text, "", "nothing typed stays")
    }

    func testSkipAndDismissalSendTheRatingWithoutTheReason() async {
        for skips in [true, false] {
            let service = FakeCoachService()
            let rating = model(service)
            rating.notHelpful()
            rating.draft.replace(with: "secret words")
            if skips {
                rating.skip()
            }
            rating.sheetEnded()
            await waitUntil { rating.phase == .sent }
            XCTAssertEqual(service.ratings.count, 1, "skips \(skips)")
            XCTAssertEqual(service.ratings.first?.rating, .notHelpful)
            XCTAssertNil(service.ratings.first?.reason)
            XCTAssertEqual(rating.draft.text, "")
        }
    }

    func testClosingBeforeAChoiceSendsNothing() async {
        let service = FakeCoachService()
        let rating = model(service)
        rating.sheetEnded()
        XCTAssertEqual(rating.phase, .asking)
        XCTAssertTrue(service.ratings.isEmpty)
    }

    func testAFailedSendIsSaidAndCanBeTriedAgain() async {
        let service = FakeCoachService()
        service.setRatingOutcomes([.failure(.transport(.notConnectedToInternet)), .success(.refused)])
        let rating = model(service)
        rating.helpful()
        await waitUntil { rating.phase == .failed(.offline) }
        XCTAssertTrue(rating.canRetry)
        rating.retry()
        await waitUntil { rating.phase == .failed(.other) }
        rating.retry()
        await waitUntil { rating.phase == .sent }
        XCTAssertEqual(service.ratings.map(\.rating), [.helpful, .helpful, .helpful])
    }

    func testAFailedSendWithAReasonKeepsTheTextForSendingAgain() async {
        let service = FakeCoachService()
        service.setRatingOutcomes([.failure(.transport(.timedOut))])
        let rating = model(service)
        rating.notHelpful()
        rating.draft.replace(with: "Too long")
        rating.send()
        await waitUntil { rating.phase == .failed(.offline) }
        XCTAssertEqual(rating.draft.text, "Too long")
        rating.send()
        await waitUntil { rating.phase == .sent }
        XCTAssertEqual(service.ratings.map(\.reason), ["Too long", "Too long"])
    }

    func testTheDailyLimitIsNotTriedAgain() async {
        let service = FakeCoachService()
        service.setRatingOutcomes([.success(.dailyLimit)])
        let rating = model(service)
        rating.notHelpful()
        rating.skip()
        await waitUntil { rating.phase == .failed(.dailyLimit) }
        rating.sheetEnded()
        rating.retry()
        XCTAssertFalse(rating.canRetry)
        XCTAssertEqual(service.ratings.count, 1)
    }

    func testNothingIsWrittenToTheStoreOrTheOutboxAlsoInLocalOnlyMode() async throws {
        let store = try AccountStore.inMemory(previewSwitch: LawyerPreviewConsent(isOn: true))
        try store.addSyncedProfile(API.Profile(locale: .en, consent: API.Consent(contributeToAggregates: false)))
        XCTAssertEqual(store.sharingMode(), .localOnly, "nothing was answered, so the phone is in local-only mode")
        let queued = try store.outboxOperations().count
        let service = FakeCoachService()
        let rating = model(service)
        rating.notHelpful()
        rating.draft.replace(with: "Too long")
        rating.send()
        await waitUntil { rating.phase == .sent }
        XCTAssertEqual(service.ratings.count, 1, "the rating goes to Mokiva Team in local-only mode too")
        XCTAssertEqual(try store.outboxOperations().count, queued)
    }

    func testClosingAfterAFailedSendSendsNothing() async {
        for helpful in [true, false] {
            let service = FakeCoachService()
            service.setRatingOutcomes([.failure(.transport(.timedOut))])
            let rating = model(service)
            if helpful {
                rating.helpful()
            } else {
                rating.notHelpful()
                rating.draft.replace(with: "Too long")
                rating.send()
            }
            await waitUntil { rating.phase == .failed(.offline) }
            rating.sheetEnded()
            XCTAssertEqual(rating.phase, .failed(.offline), "helpful \(helpful)")
            XCTAssertEqual(service.ratings.count, 1, "helpful \(helpful)")
            XCTAssertEqual(rating.draft.text, "")
        }
    }

    // MARK: - The reason

    func testTheReasonIsClearedInEveryScenePhaseButActive() {
        let draft = CoachRatingReasonDraft()
        draft.replace(with: "Too long")
        draft.scenePhaseChanged(to: .active)
        XCTAssertEqual(draft.text, "Too long")
        for phase in [ScenePhase.inactive, .background] {
            draft.replace(with: "Too long")
            draft.scenePhaseChanged(to: phase)
            XCTAssertEqual(draft.text, "", "\(phase)")
        }
    }

    func testTheReasonIsTrimmedAsTheServerTrims() {
        let draft = CoachRatingReasonDraft()
        draft.replace(with: "\u{FEFF} \n Too long \u{FEFF}")
        XCTAssertEqual(draft.usable, "Too long")
        draft.replace(with: "\u{FEFF}\u{FEFF}")
        XCTAssertNil(draft.usable)
    }

    func testTheReasonStopsAt300CodePointsAndKeepsNewLines() {
        let draft = CoachRatingReasonDraft()
        draft.replace(with: String(repeating: "a", count: 305))
        XCTAssertEqual(draft.count, 300)
        draft.replace(with: "one\r\ntwo\u{2028}three\tfour\u{202E}\u{0007}\u{FFFF}")
        XCTAssertEqual(draft.text, "one\ntwo\nthree four")
        draft.replace(with: "  \n ")
        XCTAssertNil(draft.usable)
        draft.clear()
        XCTAssertEqual(draft.count, 0)
    }

    func testTheNotesAreInBothLanguages() throws {
        let app = Bundle(for: AppBundleToken.self)
        for (language, team) in [("en", "Mokiva Team"), ("de", "Mokiva Team")] {
            let bundle = try XCTUnwrap(Bundle(path: try XCTUnwrap(app.path(forResource: language, ofType: "lproj"))))
            for key in ["coach.feedback.note.team", "coach.feedback.note.community", "coach.feedback.note.personal", "coach.feedback.note.retention"] {
                XCTAssertNotEqual(bundle.localizedString(forKey: key, value: "MISSING", table: nil), "MISSING", "\(key) in \(language)")
            }
            XCTAssertTrue(bundle.localizedString(forKey: "coach.feedback.note.team", value: nil, table: nil).contains(team))
        }
        let de = try XCTUnwrap(Bundle(path: try XCTUnwrap(app.path(forResource: "de", ofType: "lproj"))))
        XCTAssertTrue(de.localizedString(forKey: "coach.feedback.note.personal", value: nil, table: nil).hasPrefix("Schreib keine"))
    }

    // MARK: - The client

    func testTheClientReadsTheStatusOfTheRatingRoute() async throws {
        let cases: [(Int, [String: String], CoachRatingDelivery)] = [
            (204, [:], .sent),
            (429, ["Retry-After": "3600"], .dailyLimit),
            (429, [:], .refused),
            (503, [:], .refused),
        ]
        for (status, headers, expected) in cases {
            let server = try StubServer { _ in StubResponse(status: status, headers: headers) }
            let client = APIClient(baseURL: server.baseURL, tokenProvider: FakeTokenProvider(), session: server.makeSession(), imageCache: nil)
            let request = API.CoachRatingRequest(
                vocabularyVersion: Vocabulary.version, surface: .brewGuide, rating: .notHelpful, reason: "Too long"
            )
            let delivery = try await client.sendCoachRating(request)
            XCTAssertEqual(delivery, expected, "status \(status)")
            let sent = try XCTUnwrap(server.requests.first)
            XCTAssertEqual(sent.method, "POST")
            XCTAssertEqual(sent.path, "/coach/ratings")
            let object = try XCTUnwrap(JSONSerialization.jsonObject(with: try XCTUnwrap(sent.body)) as? [String: Any])
            XCTAssertEqual(Set(object.keys), ["vocabulary_version", "surface", "rating", "reason"])
        }
    }
}
