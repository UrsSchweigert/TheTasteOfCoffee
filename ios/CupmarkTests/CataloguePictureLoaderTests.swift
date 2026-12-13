import UIKit
import XCTest
@testable import Cupmark

/// The picture loader of M7-T94 (ADR 0072, option A2) against a fake reader: the memory cache, the placeholder for every
/// failure, the 429 pause, the per-picture 503, the limit of loads at once, and cancellation when a row goes off screen.
@MainActor
final class CataloguePictureLoaderTests: XCTestCase {
    /// A scripted reader. `gate` holds every call until `open()`, so a test can see how many run at once.
    private final class FakeReader: CataloguePictureReading, @unchecked Sendable {
        private let lock = NSLock()
        private var calls: [String] = []
        private var running = 0
        private var peakRunning = 0
        private var cancelledCalls = 0
        private var answer: CataloguePictureAnswer
        private var gated: Bool
        /// A reply that has already left the server arrives even when the caller is cancelled.
        var ignoresCancellation = false
        private var gateWaiters: [CheckedContinuation<Void, Never>] = []

        init(answer: CataloguePictureAnswer, gated: Bool = false) {
            self.answer = answer
            self.gated = gated
        }

        var requested: [String] { lock.withLock { calls } }
        var peak: Int { lock.withLock { peakRunning } }
        var cancelled: Int { lock.withLock { cancelledCalls } }

        func setAnswer(_ new: CataloguePictureAnswer) {
            lock.withLock { answer = new }
        }

        func open() {
            let waiters: [CheckedContinuation<Void, Never>] = lock.withLock {
                gated = false
                let current = gateWaiters
                gateWaiters = []
                return current
            }
            for waiter in waiters {
                waiter.resume()
            }
        }

        func cataloguePicture(_ imageID: ResourceID) async throws -> CataloguePictureAnswer {
            lock.withLock {
                calls.append(imageID.rawValue)
                running += 1
                peakRunning = max(peakRunning, running)
            }
            defer {
                lock.withLock { running -= 1 }
            }
            let isGated = lock.withLock { gated }
            if isGated {
                await withTaskCancellationHandler {
                    await withCheckedContinuation { (continuation: CheckedContinuation<Void, Never>) in
                        lock.withLock { gateWaiters.append(continuation) }
                    }
                } onCancel: {
                    // A cancelled call stays parked until `open()`; it is counted here.
                    self.lock.withLock { self.cancelledCalls += 1 }
                    if !self.ignoresCancellation {
                        self.open()
                    }
                }
                if !ignoresCancellation {
                    try Task.checkCancellation()
                }
            }
            return lock.withLock { answer }
        }
    }

    private func jpeg(side: CGFloat = 320) -> Data {
        let renderer = UIGraphicsImageRenderer(size: CGSize(width: side, height: side))
        let image = renderer.image { context in
            UIColor.brown.setFill()
            context.fill(CGRect(x: 0, y: 0, width: side, height: side))
        }
        return image.jpegData(compressionQuality: 0.8) ?? Data()
    }

    private func imageID(_ n: Int) -> String {
        FakeSyncBackend.id(n)
    }

    private func settle() async {
        for _ in 0..<20 {
            await Task.yield()
        }
    }

    func testACachedPictureMakesNoSecondRequestAndIsDecodedAtTheAskedSize() async throws {
        let reader = FakeReader(answer: .image(jpeg()))
        let loader = CataloguePictureLoader(reader: reader)
        let id = imageID(901)

        let first = await loader.image(for: id, maxPixelSize: 100)
        let again = await loader.image(for: id, maxPixelSize: 100)
        let larger = await loader.image(for: id, maxPixelSize: 200)

        XCTAssertNotNil(first)
        XCTAssertNotNil(again)
        XCTAssertEqual(max(first?.size.width ?? 0, first?.size.height ?? 0), 100, "downsampled to the displayed pixels")
        XCTAssertEqual(max(larger?.size.width ?? 0, larger?.size.height ?? 0), 200, "another size comes from the cached bytes")
        XCTAssertEqual(reader.requested, [id], "one request in all")
    }

    func testNoIdOrABadIdIsThePlaceholderWithoutARequest() async {
        let reader = FakeReader(answer: .image(jpeg()))
        let loader = CataloguePictureLoader(reader: reader)
        let none = await loader.image(for: nil, maxPixelSize: 100)
        let bad = await loader.image(for: "not-an-id", maxPixelSize: 100)
        XCTAssertNil(none)
        XCTAssertNil(bad)
        XCTAssertTrue(reader.requested.isEmpty)
    }

    func testA404IsThePlaceholderAndIsNotAskedAgain() async {
        let reader = FakeReader(answer: .notFound)
        let loader = CataloguePictureLoader(reader: reader)
        let id = imageID(902)
        let first = await loader.image(for: id, maxPixelSize: 100)
        let second = await loader.image(for: id, maxPixelSize: 100)
        XCTAssertNil(first)
        XCTAssertNil(second)
        XCTAssertEqual(reader.requested, [id])
        XCTAssertFalse(loader.isPaused, "one unknown picture does not stop the others")
        reader.setAnswer(.image(jpeg()))
        let other = await loader.image(for: imageID(903), maxPixelSize: 100)
        XCTAssertNotNil(other)
    }

    func testA429HonoursRetryAfterAndStopsAllLoadingUntilThen() async {
        var current = Date(timeIntervalSince1970: 1_000_000)
        let reader = FakeReader(answer: .throttled(retryAfterSeconds: 120))
        let loader = CataloguePictureLoader(reader: reader, now: { current })
        let first = await loader.image(for: imageID(904), maxPixelSize: 100)
        XCTAssertNil(first)
        XCTAssertTrue(loader.isPaused)

        let during = await loader.image(for: imageID(905), maxPixelSize: 100)
        XCTAssertNil(during)
        XCTAssertEqual(reader.requested.count, 1, "no request during the pause")

        current = current.addingTimeInterval(121)
        XCTAssertFalse(loader.isPaused)
        reader.setAnswer(.image(jpeg()))
        let after = await loader.image(for: imageID(905), maxPixelSize: 100)
        XCTAssertNotNil(after)
        XCTAssertEqual(reader.requested.count, 2)
    }

    func testA429WithoutRetryAfterIsTheDailyCapAndStopsForTheDay() async {
        var current = Date(timeIntervalSince1970: 1_000_000)
        let reader = FakeReader(answer: .throttled(retryAfterSeconds: nil))
        let loader = CataloguePictureLoader(reader: reader, now: { current })
        _ = await loader.image(for: imageID(906), maxPixelSize: 100)
        current = current.addingTimeInterval(60 * 60)
        XCTAssertTrue(loader.isPaused, "an hour later it is still stopped")
        let later = await loader.image(for: imageID(907), maxPixelSize: 100)
        XCTAssertNil(later)
        XCTAssertEqual(reader.requested.count, 1)
    }

    func testA503HidesOnlyThatPictureAndTheOthersStillLoad() async {
        var current = Date(timeIntervalSince1970: 1_000_000)
        let reader = FakeReader(answer: .unavailable)
        let loader = CataloguePictureLoader(reader: reader, now: { current })
        let first = await loader.image(for: imageID(908), maxPixelSize: 100)
        XCTAssertNil(first)
        XCTAssertFalse(loader.isPaused, "one 503 does not stop the other pictures")
        reader.setAnswer(.image(jpeg()))
        let other = await loader.image(for: imageID(909), maxPixelSize: 100)
        XCTAssertNotNil(other)
        _ = await loader.image(for: imageID(908), maxPixelSize: 100)
        XCTAssertEqual(reader.requested, [imageID(908), imageID(909)], "the failed picture is not asked again at once")
        current = current.addingTimeInterval(CataloguePictureLoader.pictureRetryDelay + 1)
        let later = await loader.image(for: imageID(908), maxPixelSize: 100)
        XCTAssertNotNil(later)
    }

    func testAMixOfOkAndTooBigPicturesStillShowsTheOkOnes() async {
        let reader = FakeReader(answer: .unavailable)
        let loader = CataloguePictureLoader(reader: reader)
        var shown = 0
        for n in 0..<20 {
            reader.setAnswer(n % 2 == 0 ? .unavailable : .image(jpeg()))
            if await loader.image(for: imageID(1000 + n), maxPixelSize: 100) != nil {
                shown += 1
            }
        }
        XCTAssertEqual(shown, 10)
    }

    func testManyUnavailableAnswersInARowNeverPauseAndOtherPicturesStillLoad() async {
        let reader = FakeReader(answer: .unavailable)
        let loader = CataloguePictureLoader(reader: reader)
        for n in 0..<30 {
            _ = await loader.image(for: imageID(1100 + n), maxPixelSize: 100)
        }
        XCTAssertFalse(loader.isPaused)
        reader.setAnswer(.image(jpeg()))
        let other = await loader.image(for: imageID(1200), maxPixelSize: 100)
        XCTAssertNotNil(other)
        XCTAssertEqual(reader.requested.count, 31)
    }

    func testTheBytesPathSkipsAPictureThatAnswered503ForTenMinutes() async {
        var current = Date(timeIntervalSince1970: 1_000_000)
        let reader = FakeReader(answer: .unavailable)
        let loader = CataloguePictureLoader(reader: reader, now: { current })
        let first = await loader.data(for: imageID(1300))
        XCTAssertNil(first)
        reader.setAnswer(.image(jpeg()))
        let again = await loader.data(for: imageID(1300))
        XCTAssertNil(again)
        XCTAssertEqual(reader.requested.count, 1)
        let other = await loader.data(for: imageID(1301))
        XCTAssertNotNil(other)
        current = current.addingTimeInterval(CataloguePictureLoader.pictureRetryDelay + 1)
        let later = await loader.data(for: imageID(1300))
        XCTAssertNotNil(later)
    }

    /// M7-T157: a failure the reader throws that is not a lost network hides only its picture; nothing pauses.
    func testAServerErrorThrownByTheReaderHidesOnlyThatPicture() async {
        final class Flaky: CataloguePictureReading, @unchecked Sendable {
            private let lock = NSLock()
            private var calls = 0
            private let picture: Data
            init(picture: Data) {
                self.picture = picture
            }
            func cataloguePicture(_ imageID: ResourceID) async throws -> CataloguePictureAnswer {
                let first = lock.withLock { () -> Bool in
                    calls += 1
                    return calls == 1
                }
                if first {
                    throw APIError.server(status: 500)
                }
                return .image(picture)
            }
        }
        let loader = CataloguePictureLoader(reader: Flaky(picture: jpeg()))
        let failed = await loader.image(for: imageID(1400), maxPixelSize: 100)
        XCTAssertNil(failed)
        XCTAssertFalse(loader.isPaused, "a server error is not a lost network")
        let other = await loader.image(for: imageID(1401), maxPixelSize: 100)
        XCTAssertNotNil(other, "the other pictures still load at once")
    }

    func testATransportFailureIsThePlaceholderWithABackoff() async {
        struct Down: CataloguePictureReading {
            func cataloguePicture(_ imageID: ResourceID) async throws -> CataloguePictureAnswer {
                throw APIError.transport(.notConnectedToInternet)
            }
        }
        let loader = CataloguePictureLoader(reader: Down())
        let picture = await loader.image(for: imageID(909), maxPixelSize: 100)
        XCTAssertNil(picture)
        XCTAssertTrue(loader.isPaused)
    }

    func testOnlyAFewLoadsRunAtOnceAndTheRestWait() async {
        let reader = FakeReader(answer: .image(jpeg()), gated: true)
        let loader = CataloguePictureLoader(reader: reader, maximumLoads: 3)
        var tasks: [Task<UIImage?, Never>] = []
        for n in 0..<8 {
            let id = imageID(910 + n)
            tasks.append(Task { await loader.image(for: id, maxPixelSize: 100) })
        }
        await settle()
        XCTAssertEqual(reader.requested.count, 3, "three at once, five waiting")
        reader.open()
        var loaded = 0
        for task in tasks {
            if await task.value != nil {
                loaded += 1
            }
        }
        XCTAssertEqual(loaded, 8)
        XCTAssertEqual(reader.requested.count, 8)
        XCTAssertLessThanOrEqual(reader.peak, 3)
    }

    func testARowThatGoesOffScreenCancelsItsRunningAndItsWaitingLoad() async {
        let reader = FakeReader(answer: .image(jpeg()), gated: true)
        let loader = CataloguePictureLoader(reader: reader, maximumLoads: 1)
        let running = Task { await loader.image(for: imageID(920), maxPixelSize: 100) }
        let waiting = Task { await loader.image(for: imageID(921), maxPixelSize: 100) }
        await settle()
        XCTAssertEqual(reader.requested.count, 1, "the second one waits for a slot")

        waiting.cancel()
        await settle()
        running.cancel()
        let runningResult = await running.value
        let waitingResult = await waiting.value
        XCTAssertNil(runningResult)
        XCTAssertNil(waitingResult)
        XCTAssertEqual(reader.cancelled, 1, "the running request was cancelled")
        XCTAssertEqual(reader.requested.count, 1, "the waiting load never made a request")
        XCTAssertFalse(loader.isPaused, "a cancelled load is not a failure")

        // The slot is free again.
        reader.open()
        let next = await loader.image(for: imageID(922), maxPixelSize: 100)
        XCTAssertNotNil(next)
    }

    func testTheSamePictureAskedTwiceAtOnceMakesOneRequest() async {
        let reader = FakeReader(answer: .image(jpeg()), gated: true)
        let loader = CataloguePictureLoader(reader: reader)
        let id = imageID(930)
        let first = Task { await loader.image(for: id, maxPixelSize: 100) }
        let second = Task { await loader.image(for: id, maxPixelSize: 200) }
        await settle()
        XCTAssertEqual(reader.requested, [id], "the second row waits for the running request")
        reader.open()
        let one = await first.value
        let two = await second.value
        XCTAssertNotNil(one)
        XCTAssertNotNil(two)
        XCTAssertEqual(reader.requested.count, 1)
    }

    func testOneRowLeavingKeepsTheRequestForTheOtherRow() async {
        let reader = FakeReader(answer: .image(jpeg()), gated: true)
        let loader = CataloguePictureLoader(reader: reader)
        let id = imageID(931)
        let leaving = Task { await loader.image(for: id, maxPixelSize: 100) }
        let staying = Task { await loader.image(for: id, maxPixelSize: 100) }
        await settle()
        leaving.cancel()
        await settle()
        XCTAssertEqual(reader.cancelled, 0, "someone still waits for it")
        reader.open()
        let result = await staying.value
        XCTAssertNotNil(result)
        XCTAssertEqual(reader.requested.count, 1)
    }

    func testABytesCacheHitAfterWaitingForASlotMakesNoRequest() async {
        let reader = FakeReader(answer: .image(jpeg()), gated: true)
        let loader = CataloguePictureLoader(reader: reader, maximumLoads: 1)
        let id = imageID(932)
        let other = imageID(933)
        // The first picture holds the one slot; the second waits for it.
        let holding = Task { await loader.image(for: id, maxPixelSize: 100) }
        await settle()
        let waiting = Task { await loader.image(for: other, maxPixelSize: 100) }
        await settle()
        reader.open()
        _ = await holding.value
        _ = await waiting.value
        XCTAssertEqual(reader.requested.count, 2)
        let again = await loader.image(for: id, maxPixelSize: 100)
        XCTAssertNotNil(again)
        XCTAssertEqual(reader.requested.count, 2, "cached bytes make no request")
    }

    func testAnAnswerThatArrivesForAGoneRowIsStillCached() async {
        let reader = FakeReader(answer: .image(jpeg()), gated: true)
        reader.ignoresCancellation = true
        let loader = CataloguePictureLoader(reader: reader)
        let id = imageID(934)
        let row = Task { await loader.image(for: id, maxPixelSize: 100) }
        await settle()
        XCTAssertEqual(reader.requested, [id])
        // The row goes off screen, and the reply arrives anyway.
        row.cancel()
        await settle()
        reader.open()
        _ = await row.value
        await settle()
        let again = await loader.image(for: id, maxPixelSize: 100)
        XCTAssertNotNil(again, "the picture that arrived was kept")
        XCTAssertEqual(reader.requested.count, 1, "the second call makes no new request")
    }

    func testLowDataModeMakesNoRequestAndShowsThePlaceholder() async {
        let reader = FakeReader(answer: .image(jpeg()))
        var constrained = true
        let loader = CataloguePictureLoader(reader: reader, isConstrained: { constrained })
        let none = await loader.image(for: imageID(935), maxPixelSize: 100)
        XCTAssertNil(none)
        XCTAssertTrue(reader.requested.isEmpty, "no request while the path is constrained")
        constrained = false
        let some = await loader.image(for: imageID(935), maxPixelSize: 100)
        XCTAssertNotNil(some)
        XCTAssertEqual(reader.requested.count, 1)
    }

    /// The loader asks only for the calls it gets, and a lazy list's `.task` calls it only for rows on screen (the script
    /// test `the coffee picture is decoration, loads lazily ...` pins that): three calls of forty ids are three requests.
    func testTheLoaderRequestsOnlyForTheCallsItGets() async {
        let reader = FakeReader(answer: .image(jpeg()))
        let loader = CataloguePictureLoader(reader: reader)
        let all = (0..<40).map { n in imageID(940 + n) }
        for id in all.prefix(3) {
            _ = await loader.image(for: id, maxPixelSize: 100)
        }
        XCTAssertEqual(reader.requested, Array(all.prefix(3)))
    }
}
