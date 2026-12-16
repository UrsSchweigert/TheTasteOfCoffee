import Foundation
import Observation
import SwiftUI

/// What the title screen keeps between its updates: the loading gate, the reload coalescer, the primary hold, the reveal
/// of the held group and the Highlight's last report. `ShelfScreen` draws from it and calls its transitions; the rules
/// that need no state stay in `ShelfScreenLogic`.
@MainActor
@Observable
final class ShelfScreenModel {
    /// The wait before the held group and a late section fade in, so the fade runs on rows that are already built.
    static let revealDelay: Duration = .milliseconds(30)

    /// The loading gate: what a read fills in after the first draw is held back and appears in one step.
    let gate: HomeLoadGate
    /// Gathers the store's save notifications into few reloads of the screen.
    @ObservationIgnored let reloadCoalescer: HomeReloadCoalescer

    /// Whether the shelf itself is on screen: false while a screen is pushed over it.
    private(set) var isOnScreen = false
    /// A bag was made primary on its own screen: the order the title screen showed is kept until it is shown again.
    private(set) var primaryHold: PrimaryHold?
    /// The held group below the top has faded in.
    private(set) var groupRevealed = false
    /// The late sections that have faded into their own placeholder since.
    private(set) var lateRevealed: Set<HomeHeldSection> = []
    /// Whether the beans' questions were offered since the app was last opened.
    private(set) var askedForConfirmation = false
    /// What the Highlight last reported, so a report is made once per change.
    @ObservationIgnored private(set) var highlightSignature = ""
    @ObservationIgnored private(set) var highlightTests: Task<Void, Never>?
    @ObservationIgnored var highlightReports: HighlightLookReporter?

    init(
        gate: HomeLoadGate = HomeLoadGate(),
        scheduler: @escaping HomeReloadCoalescer.Scheduler = HomeReloadCoalescer.taskScheduler
    ) {
        self.gate = gate
        reloadCoalescer = HomeReloadCoalescer(scheduler: scheduler)
    }

    // MARK: Appearing

    /// The screen appeared: the shelf is on screen, the first read starts and the top may be drawn.
    func appeared(reload: @escaping () -> Void) {
        isOnScreen = true
        reloadCoalescer.reload = reload
        reloadCoalescer.show(force: true)
        gate.report(.store, .ready)
    }

    /// The screen left the screen: a waiting reload is dropped.
    func disappeared() {
        isOnScreen = false
        reloadCoalescer.hide()
    }

    /// The store saved: a reload follows once the burst is over.
    func saved(reload: @escaping () -> Void) {
        reloadCoalescer.reload = reload
        reloadCoalescer.saved()
    }

    // MARK: Questions for pending beans

    /// The questions were offered: not again until the app has been in the background.
    func markAsked() {
        askedForConfirmation = true
    }

    /// The app went to the background: the next opening asks again.
    func appWentToBackground() {
        askedForConfirmation = false
    }

    // MARK: Primary hold

    /// A bag's screen is about to make it primary: the order shown now is kept. A hold that exists is not replaced.
    func holdOrder(bagID: UUID, rows: [ShelfRow]) {
        guard primaryHold == nil else {
            return
        }
        primaryHold = PrimaryHold(bagID: bagID, rows: rows)
    }

    /// The hold is over.
    func releaseHold() {
        primaryHold = nil
    }

    // MARK: Reveal

    /// Whether the rows of a held section are on screen.
    func isRevealed(_ section: HomeHeldSection) -> Bool {
        ShelfScreenLogic.isRevealed(groupRevealed: groupRevealed, isLate: gate.isLate(section), lateRevealed: lateRevealed.contains(section))
    }

    /// The group appears: its rows are built invisible in the gate's update and fade in one turn later.
    func revealGroup(animation: Animation) async {
        try? await Task.sleep(for: Self.revealDelay)
        withAnimation(animation) {
            groupRevealed = true
        }
    }

    /// Late sections that have their data now fade into their placeholders, without moving anything else.
    func revealLate(_ shown: Set<HomeHeldSection>, animation: Animation) async {
        let due = shown.intersection(gate.lateSections).subtracting(lateRevealed)
        guard !due.isEmpty else {
            return
        }
        try? await Task.sleep(for: Self.revealDelay)
        withAnimation(animation) {
            lateRevealed.formUnion(due)
        }
    }

    // MARK: Highlight

    /// Records what the Highlight shows; false when it is the same as the last report.
    func noteHighlight(signature: String) -> Bool {
        guard signature != highlightSignature else {
            return false
        }
        highlightSignature = signature
        return true
    }

    /// Starts the idle tests; the ones still running stop.
    func replaceHighlightTests(with task: Task<Void, Never>) {
        highlightTests?.cancel()
        highlightTests = task
    }
}
