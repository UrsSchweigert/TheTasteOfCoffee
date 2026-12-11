import XCTest
@testable import Cupmark

/// The one flow to add a bag (M2-T101): the confirm screen of an Open Food Facts hit saves the bean's bag
/// through `ShelfEntryEditorModel.Mode.addConfirming` in one write, and the burst that follows is drawn from
/// plain values (launch switch, particle maths).
@MainActor
final class AddBagFlowTests: XCTestCase {
    private func now() throws -> Date {
        try StoreFixtures.timestamp("2026-11-25T08:30:00.123Z").date
    }

    private func calendar() throws -> Calendar {
        try StoreFixtures.calendar("Europe/Berlin")
    }

    func testTheConfirmingModeWritesNothingWithoutABean() throws {
        let store = try AccountStore.inMemory()
        let now = try now()
        let editor = ShelfEntryEditorModel(mode: .addConfirming, store: store, now: { now }, calendar: try calendar())
        XCTAssertTrue(editor.isAdding)
        XCTAssertTrue(editor.canSave, "a new bag has today as its purchase date")
        XCTAssertNil(editor.save(), "no bean yet: nothing is written")
        XCTAssertEqual(try store.shelfEntries().count, 0)
        XCTAssertEqual(try store.outboxOperations().count, 0)
    }

    func testTheConfirmedBeanAndTheBagAreSavedInOneWrite() throws {
        let store = try AccountStore.inMemory()
        let now = try now()
        let editor = ShelfEntryEditorModel(mode: .addConfirming, store: store, now: { now }, calendar: try calendar())
        editor.setBagSize(try StoreFixtures.last(Vocabulary.BagSize.self))
        editor.setPriceBand(try StoreFixtures.first(Vocabulary.PriceBand.self))

        let localID = editor.save(confirmedBean: try StoreFixtures.bean())

        XCTAssertNotNil(localID)
        let entries = try store.shelfEntries()
        XCTAssertEqual(entries.count, 1)
        XCTAssertEqual(entries.first?.localID, localID)
        XCTAssertEqual(entries.first?.bagSize, try StoreFixtures.last(Vocabulary.BagSize.self), "the adjusted fields are saved")
        XCTAssertFalse(try store.outboxOperations().isEmpty, "the bag's create is queued")
        XCTAssertNil(editor.failure)
    }

    func testOtherModesIgnoreAConfirmedBean() throws {
        let store = try AccountStore.inMemory()
        let now = try now()
        let editor = ShelfEntryEditorModel(mode: .add(try StoreFixtures.bean()), store: store, now: { now }, calendar: try calendar())
        XCTAssertNil(editor.save(confirmedBean: try StoreFixtures.bean()))
        XCTAssertEqual(try store.shelfEntries().count, 0)
    }

    func testASavedNewBagCannotBeSavedAgain() throws {
        let store = try AccountStore.inMemory()
        let now = try now()
        let confirming = ShelfEntryEditorModel(mode: .addConfirming, store: store, now: { now }, calendar: try calendar())
        XCTAssertNotNil(confirming.save(confirmedBean: try StoreFixtures.bean()))
        XCTAssertFalse(confirming.canSave, "a second tap must not add a second bag")
        XCTAssertNil(confirming.save(confirmedBean: try StoreFixtures.bean()))

        let adding = ShelfEntryEditorModel(mode: .add(try StoreFixtures.bean()), store: store, now: { now }, calendar: try calendar())
        XCTAssertNotNil(adding.save())
        XCTAssertFalse(adding.canSave)
        XCTAssertNil(adding.save())
        XCTAssertEqual(try store.shelfEntries().count, 2)
    }

    func testTheSkipArgumentIsTheOneTheUITestsPass() {
        XCTAssertEqual(BagBurst.skipArgument, "-CupmarkNoParticles")
    }

    func testTheBurstStartsAfterTheFlowHasClosedAndLastsOneToTwoSeconds() {
        let now = Date(timeIntervalSince1970: 1_000)
        let burst = BagBurst.starting(for: UUID(), now: now)
        XCTAssertGreaterThan(burst.start, now)
        XCTAssertGreaterThanOrEqual(BagBurst.duration, 1)
        XCTAssertLessThanOrEqual(BagBurst.duration, 2)
    }

    /// M14-T64: the order is scroll, then burst. The Home screen scrolls the shelf into view `scrollDelay` after the save
    /// and the scroll takes `scrollDuration`; the particles start only after both, so they never fly off the bag's page.
    func testTheBurstStartsOnlyAfterTheShelfHasScrolledIntoView() {
        let now = Date(timeIntervalSince1970: 1_000)
        let burst = BagBurst.starting(for: UUID(), now: now)
        let scrollIsOver = BagBurst.scrollDelay + BagBurst.scrollDuration
        XCTAssertGreaterThanOrEqual(burst.start.timeIntervalSince(now), scrollIsOver)
        XCTAssertEqual(burst.start.timeIntervalSince(now), BagBurst.afterScroll, accuracy: 0.0001)
    }

    /// M14-T64: the effect's state is dropped only after the burst is over (with a tail), never before.
    func testTheEffectStateIsDroppedOnlyAfterTheBurstIsOver() {
        XCTAssertEqual(BagBurst.endsAfterSave, BagBurst.afterScroll + BagBurst.duration + 0.5, accuracy: 0.0001)
        XCTAssertGreaterThanOrEqual(BagBurst.endsAfterSave - BagBurst.afterScroll - BagBurst.duration, 0.5 - 0.0001)
    }

    func testTheParticlesAreManyBeansAndSparklesThrownUp() {
        let particles = BagBurstParticle.make(count: 72)
        XCTAssertEqual(particles.count, 72)
        XCTAssertTrue(particles.contains { $0.kind == .bean })
        XCTAssertTrue(particles.contains { $0.kind == .sparkle })
        for particle in particles {
            XCTAssertLessThan(sin(particle.angle), 0, "thrown upwards (negative y)")
            XCTAssertLessThan(particle.delay, 0.2)
        }
    }

    func testAParticleRisesThenFallsAndFades() {
        let particle = BagBurstParticle(kind: .bean, angle: -Double.pi / 2, speed: 1, size: 8, spin: 0, delay: 0, alternate: false)
        let early = particle.offset(at: 0.1, sceneHeight: 100)
        let late = particle.offset(at: 1.6, sceneHeight: 100)
        XCTAssertLessThan(early.y, 0, "up first")
        XCTAssertGreaterThan(late.y, early.y, "gravity brings it down")
        XCTAssertEqual(BagBurstParticle.opacity(progress: 0.2), 1, accuracy: 0.0001)
        XCTAssertEqual(BagBurstParticle.opacity(progress: 1), 0, accuracy: 0.0001)
    }
}
