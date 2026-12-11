import Foundation
import CoreGraphics

/// The bag pop-in (M14-T60, reworked in M14-T63, `docs/design/bag-pop-in.md`). A bag whose look is made is drawn as its
/// silhouette: the shape of its stock bag, dark, with a teal shimmer and, after a short grace, a teal glow round it. When
/// the look is ready (its body and its label, or its whole picture, published together) the silhouette gives way to the
/// look in one reveal with one flash of light. This file holds the numbers, the state machine and the bookkeeping; the
/// views only draw the state.
enum BagPopInTiming {
    /// The silhouette is drawn alone for this long after the look is made started; the glow comes after it.
    static let grace: TimeInterval = 0.15
    /// The glow fades in over this time.
    static let glowFadeIn: TimeInterval = 0.2
    /// The glow is shown this long at most (M14-T64). A look that is not ready by then gives up the silhouette for the
    /// stock bag (`BagPopInMachine.ghostTimedOut`), so a bag is never a ghost for good; a look that comes later still
    /// reveals once.
    static let ghostLimit: TimeInterval = 15
    /// The glow breathes: one half cycle (dimmer to brighter) takes this long, repeating.
    static let glowBreath: TimeInterval = 1.6
    /// The glow's blur: how far it spreads past the silhouette's edge.
    static let glowBlurRadius: CGFloat = 8
    /// How far the glow reaches past the bag's frame, so the clips of the parents leave room for it (a little more than
    /// the blur, `BagGlowReachClip`).
    static let glowReach: CGFloat = 12
    /// One sweep of the shimmer across the silhouette (linear, repeating).
    static let shimmerPeriod: TimeInterval = 1.6
    /// The reveal's spring: `.spring(duration:bounce:)`, the body and its label growing together.
    static let revealSpringDuration: TimeInterval = 0.4
    static let revealSpringBounce: Double = 0.3
    /// The bag and its label start at this scale and grow to full size with the reveal (one layer).
    static let revealStartScale: CGFloat = 0.92
    /// The flash swells once over this time; the reveal is over when the flash is.
    static let flashDuration: TimeInterval = 0.6
    /// The flash's peak opacity and how much it grows at its peak (a share of the bag's size).
    static let flashPeakOpacity: Double = 0.85
    static let flashGrowth: CGFloat = 0.06
    /// Reduce Motion: the plain fade of the look and of the silhouette; no spring, no flash.
    static let reduceMotionFade: TimeInterval = 0.25
    /// Reveals of one batch come this far apart (reading order).
    static let stagger: TimeInterval = 0.12
    /// At most this many flashes on screen at a time, app-wide.
    static let maxFlashes = 2
}

/// What a bag's look is, for the pop-in: a finished look with its label, a finished whole picture, still being made, or
/// nothing (the stock bag for good).
enum BagPopInInput: Equatable {
    case making
    case finished(BagPopInKind)
    case none
}

/// What is ready: the look with its label, or the whole picture where the look has no label (M7-T161).
enum BagPopInKind: Equatable, Hashable {
    case label
    case picture
}

/// How one reveal is drawn, from Reduce Motion and the launch switch of the flash (`BagBurst.isSkippedByLaunch`).
struct BagPopInStyle: Equatable {
    /// The bag and its label spring in; false for the plain fade.
    let spring: Bool
    /// The silhouette shimmers and the glow breathes while the look is made; false for a still silhouette.
    let animated: Bool
    /// The one flash of light passes at the reveal.
    let flashes: Bool

    static func of(reduceMotion: Bool, flashSwitchedOn: Bool) -> BagPopInStyle {
        if reduceMotion {
            return BagPopInStyle(spring: false, animated: false, flashes: false)
        }
        return BagPopInStyle(spring: true, animated: true, flashes: flashSwitchedOn)
    }
}

/// The source of a bag's pop-in, as a bag view receives it: the key of the look (once per key per session), whether the
/// look is still being made, and a UI-test marker prefix. `still` draws as the bag always did: no silhouette, no reveal.
struct BagPopInSource: Equatable {
    let key: String?
    let making: Bool
    /// UI tests only: the prefix of the ghost's marker element (`<prefix>-ghost`); nil in every other build.
    var marker: String? = nil

    static let still = BagPopInSource(key: nil, making: false)

    /// The input for a bag: a look with its label, or a whole picture, is ready; else making while asked; else nothing.
    /// The look and its picture arrive in one group (`BagMade`), so a bag is never ready for half of them.
    func input(hasLook: Bool, lookHasLabel: Bool, hasPhoto: Bool) -> BagPopInInput {
        if hasPhoto {
            return .finished(hasLook && lookHasLabel ? .label : .picture)
        }
        if hasLook {
            return .finished(.label)
        }
        return making ? .making : .none
    }
}

/// The keys of the looks shown or revealed in this app session (M14-T60): memory only, never observed, never written
/// anywhere, emptied when the store closes. A key is one picture (`picture:<image id>`), one own photo (`own:<hash>`) or
/// the queued bag itself (`queued:<bag id>`) until its look's key is known.
@MainActor
final class BagPopInLedger {
    static let shared = BagPopInLedger()

    private var keys: Set<String> = []

    func contains(_ key: String) -> Bool {
        keys.contains(key)
    }

    func insert(_ key: String) {
        keys.insert(key)
    }

    /// The store was closed (sign-out, account deletion).
    func clear() {
        keys = []
    }
}

/// The flashes on screen and the pacing of the reveals (M14-T63): at most `BagPopInTiming.maxFlashes` flashes at a time,
/// and reveals of one batch `stagger` apart. Memory only.
@MainActor
final class BagPopInBudget {
    static let shared = BagPopInBudget()

    private(set) var flashesOnScreen = 0
    private var lastStart: TimeInterval = -Double.infinity

    /// A place for one flash; false when two are on screen already (the reveal then has no flash).
    func acquireFlash() -> Bool {
        guard flashesOnScreen < BagPopInTiming.maxFlashes else {
            return false
        }
        flashesOnScreen += 1
        return true
    }

    func releaseFlash() {
        flashesOnScreen = max(0, flashesOnScreen - 1)
    }

    /// The delay before a reveal that is ready at `now` may start: never sooner than `stagger` after the last one started.
    func reserveStart(now: TimeInterval) -> TimeInterval {
        let start = max(now, lastStart + BagPopInTiming.stagger)
        lastStart = start
        return start - now
    }
}

/// The state of one bag's pop-in. A pure value: the view feeds it the input and the timer events, and draws the phase.
///
/// - `waiting`: the look is made; the silhouette is drawn, no glow yet (the grace).
/// - `ghost`: the look is made; the silhouette and its glow are drawn.
/// - `revealing`: the look is ready; the bag and its label come in, the silhouette fades, one flash. The key is in the
///   ledger from here on, so it never replays.
/// - `shown`: the finished bag. Final: a bag never goes back to a silhouette.
/// - `plain`: the stock bag, the work failed or there is no picture. Only a finished look can follow, and it reveals
///   when the bag is on screen and its key was not shown before.
@MainActor
struct BagPopInMachine: Equatable {
    enum Phase: Equatable, Hashable {
        case waiting
        case ghost
        case revealing
        case shown
        case plain
    }

    private(set) var phase: Phase
    private(set) var key: String?
    /// Whether the bag is on screen. A look that is ready while it is not is shown finished, never revealed.
    private(set) var visible: Bool
    /// The work failed while the look was made. After a failure a later `making` never brings the silhouette back.
    private(set) var failed = false

    /// The look is made: the bag is drawn as its silhouette, without its label and name.
    var isMaking: Bool {
        phase == .waiting || phase == .ghost
    }

    /// The look is ready and comes in: the bag and its label spring in, the silhouette fades.
    var isRevealing: Bool {
        phase == .revealing
    }

    /// The silhouette is drawn: while the look is made and while it is revealed.
    var showsSilhouette: Bool {
        isMaking || isRevealing
    }

    /// The glow is drawn after the grace while the look is made, and fades with the silhouette in the reveal.
    var showsGlow: Bool {
        phase == .ghost || isRevealing
    }

    init(input: BagPopInInput, key: String?, ledger: BagPopInLedger, visible: Bool = true) {
        self.key = key
        self.visible = visible
        switch input {
        case .none:
            phase = .plain
        case .finished:
            phase = .shown
            Self.remember(key, in: ledger)
        case .making:
            if let key, ledger.contains(key) {
                phase = .shown
            } else {
                phase = .waiting
            }
        }
    }

    /// The look (or its end) arrived or changed: `input` is what the bag is now, `key` its current key.
    mutating func receive(_ input: BagPopInInput, key newKey: String?, ledger: BagPopInLedger) {
        key = newKey
        switch input {
        case .none:
            if isMaking {
                phase = .plain
                failed = true
            }
        case .making:
            // A bag first drawn as stock whose look is made now gets its silhouette again. A key that was revealed already
            // (another view, a return from the background) is shown finished, with no silhouette.
            if phase == .plain && !failed {
                if let key, ledger.contains(key) {
                    phase = .shown
                } else {
                    phase = .waiting
                }
            }
        case .finished:
            switch phase {
            case .waiting, .ghost, .plain:
                // Ready while on screen: one reveal, whether the silhouette had its glow yet or not. Off screen: shown.
                if visible {
                    startReveal(ledger)
                } else {
                    show(ledger)
                }
            case .revealing, .shown:
                break
            }
        }
    }

    /// The first grace of the making is over and the look is still made: the glow shows.
    mutating func graceElapsed() {
        if phase == .waiting {
            phase = .ghost
        }
    }

    /// The silhouette was drawn for `BagPopInTiming.ghostLimit` and the look is still not ready (M14-T64): the bag becomes
    /// the stock bag, as after a failure (`failed`, so a later `making` does not bring the silhouette back). A look that
    /// is ready later still reveals once (`receive`, from `plain`).
    mutating func ghostTimedOut() {
        if isMaking {
            phase = .plain
            failed = true
        }
    }

    /// The reveal is over: the bag is shown.
    mutating func revealEnded() {
        if phase == .revealing {
            phase = .shown
        }
    }

    /// The bag left the screen (scrolled away, another screen, another page). A reveal in progress is not resumed: it
    /// ends at once as shown, and a later return shows the finished bag.
    mutating func leftScreen() {
        visible = false
        if phase == .revealing {
            phase = .shown
        }
    }

    mutating func arrivedOnScreen() {
        visible = true
    }

    /// Starts the reveal, unless the key was revealed already by another view of the same picture: then the bag is shown
    /// at once, so two bags of one picture reveal only once.
    private mutating func startReveal(_ ledger: BagPopInLedger) {
        guard let key, !ledger.contains(key) else {
            show(ledger)
            return
        }
        ledger.insert(key)
        phase = .revealing
    }

    private mutating func show(_ ledger: BagPopInLedger) {
        phase = .shown
        Self.remember(key, in: ledger)
    }

    private static func remember(_ key: String?, in ledger: BagPopInLedger) {
        if let key {
            ledger.insert(key)
        }
    }
}

#if DEBUG
/// UI tests only (launch argument `-CupmarkUITestSlowLook`): a look is held for three seconds before it is made, so the
/// silhouette and its glow of a bag stay on the screen long enough for a UI test to see them (M14-T60). Nothing in a
/// Release build.
enum BagLookUITestPause {
    static let argument = "-CupmarkUITestSlowLook"

    static func pause() async {
        guard ProcessInfo.processInfo.arguments.contains(argument) else {
            return
        }
        try? await Task.sleep(for: .seconds(3))
    }
}
#endif
