import XCTest
@testable import Cupmark

/// Reading the tutorials from the server (M10-T22, M10-T23, ADR 0092 point 7): the merge with the shipped content, the
/// hourly limit, 304, every failure, the picture cache. A fake client stands in for the network; files go to a temporary
/// directory.
private final class FakeTutorialsClient: TutorialsFetching, @unchecked Sendable {
    private let lock = NSLock()
    private var _calls: [String?] = []
    var answers: [Result<TutorialsAnswer, Error>]

    init(_ answers: [Result<TutorialsAnswer, Error>]) { self.answers = answers }

    var calls: [String?] { lock.withLock { _calls } }

    func tutorials(ifNoneMatch entityTag: String?) async throws -> TutorialsAnswer {
        let next: Result<TutorialsAnswer, Error> = lock.withLock {
            _calls.append(entityTag)
            return answers.isEmpty ? .failure(APIError.serviceUnavailable) : answers.removeFirst()
        }
        return try next.get()
    }
}

private final class FakePictureClient: TutorialPictureFetching, @unchecked Sendable {
    private let lock = NSLock()
    private var _requests: [String] = []
    var failing: Set<String> = []

    var requests: [String] { lock.withLock { _requests } }

    func tutorialPicture(_ pictureID: ResourceID) async throws -> Data {
        let shouldFail = lock.withLock { () -> Bool in
            _requests.append(pictureID.rawValue)
            return failing.contains(pictureID.rawValue)
        }
        if shouldFail { throw APIError.notFound }
        return Data([0xFF, 0xD8, 0xFF, 0xE0, 0x01])
    }
}

private final class Clock: @unchecked Sendable {
    private let lock = NSLock()
    private var current = Date(timeIntervalSince1970: 1_800_000_000)
    func read() -> Date { lock.withLock { current } }
    func advance(_ seconds: TimeInterval) { lock.withLock { current = current.addingTimeInterval(seconds) } }
}

final class TutorialServerTests: XCTestCase {
    private let photoA = "01J0000000000000000000000A"
    private let photoB = "01J0000000000000000000000B"
    private let hero = "01J0000000000000000000000H"

    private var directory = URL(fileURLWithPath: NSTemporaryDirectory())

    override func setUpWithError() throws {
        directory = URL(fileURLWithPath: NSTemporaryDirectory()).appending(path: "tutorial-tests-\(UUID().uuidString)", directoryHint: .isDirectory)
    }

    override func tearDownWithError() throws {
        try? FileManager.default.removeItem(at: directory)
    }

    // MARK: - Helpers

    private func body(
        revision: Int = 3,
        contractVersion: Int = TutorialCatalogue.referenceVersion,
        steps: [API.TutorialStep]? = nil,
        heroPhotoId: String? = nil
    ) -> API.Tutorials {
        let list = steps ?? [
            API.TutorialStep(stepId: "warm_up", textEn: "Server English", textDe: "Server Deutsch", photoId: photoA),
            API.TutorialStep(stepId: "no_such_step", textEn: "Ghost", textDe: "Geist"),
        ]
        return API.Tutorials(
            available: true,
            contractVersion: contractVersion,
            revision: revision,
            methods: [API.TutorialMethod(methodId: .espresso, revision: revision, heroPhotoId: heroPhotoId, steps: list)]
        )
    }

    private func espresso(_ server: TutorialServerContent?) throws -> TutorialContent {
        try XCTUnwrap(TutorialContent(methodID: "espresso")).merged(with: server)
    }

    // MARK: - Merge

    func testServerTextReplacesTheShippedTextPerStepAndLanguage() throws {
        let content = try XCTUnwrap(TutorialServerContent(body()))
        let merged = try espresso(content)
        XCTAssertEqual(merged.text(forStepAt: 0, language: .en), .server("Server English"))
        XCTAssertEqual(merged.text(forStepAt: 0, language: .de), .server("Server Deutsch"))
        XCTAssertEqual(merged.text(forStepAt: 1, language: .en), .shipped(key: "tutorial.espresso.weigh_dose"), "a step the server did not send stays shipped")
    }

    func testAMissingLanguageFallsBackToTheShippedText() throws {
        let steps = [API.TutorialStep(stepId: "warm_up", textEn: "Only English", textDe: "   \n ")]
        let merged = try espresso(TutorialServerContent(body(steps: steps)))
        XCTAssertEqual(merged.text(forStepAt: 0, language: .en), .server("Only English"))
        XCTAssertEqual(merged.text(forStepAt: 0, language: .de), .shipped(key: "tutorial.espresso.warm_up"))
    }

    func testAnUnknownStepIdIsIgnoredAndTheStepsStayTheShippedOnes() throws {
        let merged = try espresso(TutorialServerContent(body()))
        let shipped = try XCTUnwrap(TutorialContent(methodID: "espresso"))
        XCTAssertEqual(merged.steps, shipped.steps, "the server never adds, removes or reorders steps")
    }

    func testControlCharactersAreRemovedAndALongTextIsCut() {
        XCTAssertEqual(TutorialServerContent.safeText("Line one\nline\ttwo\u{0007}"), "Line one line two")
        XCTAssertNil(TutorialServerContent.safeText("\n \t"))
        XCTAssertEqual(TutorialServerContent.safeText(String(repeating: "a", count: 500))?.count, TutorialServerContent.maximumTextLength)
    }

    func testAnAnswerThatIsOffOrForAnotherStepListGivesNoContent() {
        XCTAssertNil(TutorialServerContent(API.Tutorials(available: false)))
        XCTAssertNil(TutorialServerContent(body(contractVersion: TutorialCatalogue.referenceVersion + 1)))
    }

    func testAMalformedPhotoIdIsDropped() throws {
        let steps = [API.TutorialStep(stepId: "warm_up", textEn: "A", textDe: "B", photoId: "../etc/passwd")]
        let content = try XCTUnwrap(TutorialServerContent(body(steps: steps)))
        XCTAssertNil(try espresso(content).remotePictureID(forStepAt: 0))
        XCTAssertNil(content.methods["espresso"]?.steps["warm_up"]?.photoID)
    }

    // MARK: - Store

    private func store(_ client: FakeTutorialsClient, clock: Clock = Clock()) -> TutorialStore {
        TutorialStore(client: client, directory: directory, now: { clock.read() })
    }

    func testA200SwapsInTheContentAndCachesItOnDisk() async throws {
        let client = FakeTutorialsClient([.success(.fresh(body(revision: 3)))])
        let first = store(client)
        let content = await first.refreshIfDue()
        XCTAssertEqual(content?.revision, 3)
        XCTAssertEqual(client.calls, [nil], "no cache: no If-None-Match")
        let reopened = store(FakeTutorialsClient([]))
        let cached = await reopened.cachedContent()
        XCTAssertEqual(cached?.revision, 3, "a new store reads the file")
        XCTAssertEqual(cached?.methods["espresso"]?.steps["warm_up"]?.textEn, "Server English")
    }

    func testTheCachedRevisionGoesOutAsIfNoneMatchAndA304KeepsTheCache() async throws {
        let clock = Clock()
        let client = FakeTutorialsClient([.success(.fresh(body(revision: 7))), .success(.notModified)])
        let tutorials = store(client, clock: clock)
        _ = await tutorials.refreshIfDue()
        clock.advance(TutorialStore.minimumInterval + 1)
        let content = await tutorials.refreshIfDue()
        XCTAssertEqual(client.calls, [nil, "\"7\""])
        XCTAssertEqual(content?.revision, 7, "304 keeps the cache")
        let cached = await tutorials.cachedContent()
        XCTAssertEqual(cached?.revision, 7)
    }

    func testTheRouteIsAskedAtMostOnceAnHour() async {
        let clock = Clock()
        let client = FakeTutorialsClient([.success(.fresh(body())), .success(.notModified), .success(.notModified)])
        let tutorials = store(client, clock: clock)
        _ = await tutorials.refreshIfDue()
        clock.advance(600)
        _ = await tutorials.refreshIfDue()
        XCTAssertEqual(client.calls.count, 1, "ten minutes later: no second ask")
        clock.advance(TutorialStore.minimumInterval)
        _ = await tutorials.refreshIfDue()
        XCTAssertEqual(client.calls.count, 2)
        let afterRestart = store(client, clock: clock)
        _ = await afterRestart.refreshIfDue()
        XCTAssertEqual(client.calls.count, 2, "the time of the last ask survives a restart")
    }

    func testEveryFailureKeepsWhatIsShown() async {
        let failures: [Error] = [
            APIError.serviceUnavailable, APIError.unauthorized, APIError.tooManyRequests,
            APIError.transport(.notConnectedToInternet), APIError.undecodable, APIError.server(status: 500),
        ]
        for failure in failures {
            let clock = Clock()
            let client = FakeTutorialsClient([.success(.fresh(body(revision: 5))), .failure(failure)])
            let tutorials = store(client, clock: clock)
            _ = await tutorials.refreshIfDue()
            clock.advance(TutorialStore.minimumInterval + 1)
            let content = await tutorials.refreshIfDue()
            XCTAssertEqual(content?.revision, 5, "\(failure) must keep the cached content")
            try? FileManager.default.removeItem(at: directory)
        }
        let empty = FakeTutorialsClient([.failure(APIError.transport(.notConnectedToInternet))])
        let offline = await store(empty).refreshIfDue()
        XCTAssertNil(offline, "offline with no cache: the shipped content shows")
    }

    func testAnOfflineAskIsNotCountedAgainstTheHour() async {
        let client = FakeTutorialsClient([.failure(APIError.transport(.notConnectedToInternet)), .success(.fresh(body()))])
        let tutorials = store(client)
        _ = await tutorials.refreshIfDue()
        let content = await tutorials.refreshIfDue()
        XCTAssertEqual(client.calls.count, 2)
        XCTAssertNotNil(content)
    }

    func testTheFeatureOffClearsTheCacheSoTheShippedContentShows() async {
        let clock = Clock()
        let client = FakeTutorialsClient([.success(.fresh(body())), .success(.fresh(API.Tutorials(available: false)))])
        let tutorials = store(client, clock: clock)
        _ = await tutorials.refreshIfDue()
        clock.advance(TutorialStore.minimumInterval + 1)
        let content = await tutorials.refreshIfDue()
        XCTAssertNil(content)
        let cached = await tutorials.cachedContent()
        XCTAssertNil(cached)
    }

    func testAnAnswerForAnotherContractVersionKeepsTheShippedContent() async {
        let client = FakeTutorialsClient([.success(.fresh(body(contractVersion: 99)))])
        let content = await store(client).refreshIfDue()
        XCTAssertNil(content)
    }

    func testAnOldCacheWithAnUnknownStepIdOrAnUnreadableFileIsHarmless() async throws {
        let old = TutorialServerContent(
            contractVersion: TutorialCatalogue.referenceVersion,
            revision: 1,
            methods: ["espresso": TutorialServerMethod(heroPhotoID: nil, steps: [
                "retired_step": TutorialServerStep(textEn: "Gone", textDe: "Weg", photoID: nil),
                "warm_up": TutorialServerStep(textEn: "Kept", textDe: nil, photoID: nil),
            ]), "retired_method": TutorialServerMethod(heroPhotoID: nil, steps: [:])]
        )
        let merged = try espresso(old)
        XCTAssertEqual(merged.stepCount, TutorialContent(methodID: "espresso")?.stepCount)
        XCTAssertEqual(merged.text(forStepAt: 0, language: .en), .server("Kept"))
        // An unreadable file.
        try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
        try Data("not json".utf8).write(to: directory.appending(path: "tutorials.json"))
        let cached = await store(FakeTutorialsClient([])).cachedContent()
        XCTAssertNil(cached)
        // A cache made for another step list.
        let other = TutorialServerContent(contractVersion: 99, revision: 1, methods: [:])
        try JSONEncoder().encode(["content": other]).write(to: directory.appending(path: "tutorials.json"))
        let ignored = await store(FakeTutorialsClient([])).cachedContent()
        XCTAssertNil(ignored)
    }

    func testTheCacheFileIsExcludedFromBackup() async throws {
        _ = await store(FakeTutorialsClient([.success(.fresh(body()))])).refreshIfDue()
        let values = try directory.appending(path: "tutorials.json").resourceValues(forKeys: [.isExcludedFromBackupKey])
        XCTAssertEqual(values.isExcludedFromBackup, true)
    }

    // MARK: - Pictures

    func testAStepWithoutAPhotoIdWantsNoPictureAndTheHeroOnlyShowsOnTheFirstCard() throws {
        let merged = try espresso(TutorialServerContent(body(heroPhotoId: hero)))
        XCTAssertEqual(merged.remotePictureID(forStepAt: 0), hero, "the server's hero beats the step photo and the shipped hero")
        XCTAssertEqual(merged.remotePictureID(forStepAt: 1), nil, "a step with no photo_id wants no picture")
        let noHero = try espresso(TutorialServerContent(body()))
        XCTAssertNil(noHero.remotePictureID(forStepAt: 0), "without a server hero the shipped hero stands on the first card")
        XCTAssertNil(try XCTUnwrap(TutorialContent(methodID: "espresso")).remotePictureID(forStepAt: 0))
    }

    func testAStepPhotoShowsOnItsCardOnceItIsOnThePhone() throws {
        let steps = [API.TutorialStep(stepId: "weigh_dose", textEn: "A", textDe: "B", photoId: photoB)]
        let merged = try espresso(TutorialServerContent(body(steps: steps)))
        XCTAssertEqual(merged.remotePictureID(forStepAt: 1), photoB)
        XCTAssertEqual(merged.pictureSource(forStepAt: 1, loaded: [], exists: { _ in false }), nil, "loading: no picture, no placeholder")
        XCTAssertEqual(merged.pictureSource(forStepAt: 1, loaded: [photoB], exists: { _ in false }), .remote(photoB))
        XCTAssertEqual(merged.pictureSource(forStepAt: 1, loaded: [], exists: { _ in true }), .asset("tutorial_espresso_weigh_dose"))
    }

    func testAPictureIsCachedAfterTheFirstLoadAndNotRequestedAgain() async {
        let client = FakePictureClient()
        let pictures = TutorialPictureStore(client: client, directory: directory)
        let first = await pictures.image(for: photoA)
        let second = await pictures.image(for: photoA)
        XCTAssertNotNil(first)
        XCTAssertEqual(first, second)
        XCTAssertEqual(client.requests, [photoA])
        let again = TutorialPictureStore(client: client, directory: directory)
        _ = await again.image(for: photoA)
        XCTAssertEqual(client.requests, [photoA], "the file survives a new store")
    }

    func testAFailedPictureIsHiddenAndNotAskedAgainRightAway() async {
        let client = FakePictureClient()
        client.failing = [photoA]
        let clock = Clock()
        let pictures = TutorialPictureStore(client: client, directory: directory, now: { clock.read() })
        let first = await pictures.image(for: photoA)
        XCTAssertNil(first)
        _ = await pictures.image(for: photoA)
        XCTAssertEqual(client.requests.count, 1)
        clock.advance(TutorialPictureStore.retryDelay + 1)
        _ = await pictures.image(for: photoA)
        XCTAssertEqual(client.requests.count, 2)
        let malformed = await pictures.image(for: "../../x")
        XCTAssertNil(malformed)
        XCTAssertEqual(client.requests.count, 2, "a malformed id never reaches the network")
    }

    func testAPictureThatIsNotAJPEGIsNotKept() async throws {
        try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
        try Data("<html>".utf8).write(to: directory.appending(path: "\(photoA).jpg"))
        let client = FakePictureClient()
        let pictures = TutorialPictureStore(client: client, directory: directory)
        _ = await pictures.image(for: photoA)
        XCTAssertEqual(client.requests, [photoA], "a damaged file is fetched again")
    }

    func testAReplacedPictureIdRemovesTheOldFile() async {
        let client = FakePictureClient()
        let pictures = TutorialPictureStore(client: client, directory: directory)
        _ = await pictures.image(for: photoA)
        _ = await pictures.image(for: photoB)
        await pictures.retain(only: [photoB])
        let ids = await pictures.cachedIDs()
        XCTAssertEqual(ids, [photoB])
    }

    // MARK: - Model

    @MainActor
    func testTheModelShowsTheShippedContentAtOnceAndMergesTheRefreshedContent() async throws {
        let shipped = try XCTUnwrap(TutorialContent(methodID: "espresso"))
        let steps = [API.TutorialStep(stepId: "warm_up", textEn: "Fresh", textDe: "Frisch", photoId: photoA)]
        let client = FakeTutorialsClient([.success(.fresh(body(steps: steps)))])
        let pictureClient = FakePictureClient()
        let model = TutorialModel(
            content: shipped,
            language: .en,
            store: store(client),
            pictures: TutorialPictureStore(client: pictureClient, directory: directory.appending(path: "p"))
        )
        XCTAssertEqual(model.content.text(forStepAt: 0, language: .en), .shipped(key: "tutorial.espresso.warm_up"))
        await model.start()
        XCTAssertEqual(model.content.text(forStepAt: 0, language: .en), .server("Fresh"))
        XCTAssertEqual(model.pictureSource(at: 0), shipped.heroPicture.map { .asset($0) }, "the shipped hero stands on the first card")
    }

    @MainActor
    func testTheModelWithoutAClientKeepsTheShippedContent() async throws {
        let shipped = try XCTUnwrap(TutorialContent(methodID: "espresso"))
        let model = TutorialModel(content: shipped, language: .de)
        await model.start()
        XCTAssertEqual(model.content, shipped)
    }
}
