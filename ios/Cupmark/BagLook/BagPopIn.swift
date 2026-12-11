import Foundation

/// The bag pop-in (M14-T60, `docs/design/bag-pop-in.md`): a bag whose look is still being made shows a ghost outline on
/// its label spot; when the look is ready the label pops in, and once per bag per app session a short pulse of light
/// passes over it. This file holds the numbers, the state machine and the bookkeeping; the views only draw the state.
/// No particles (owner, 2026-12-11).
enum BagPopInTiming {
    /// Before the ghost shows, a look that arrives in this time is shown at once, with no ghost.
    static let grace: TimeInterval = 0.15
    /// The ghost fades in over this time.
    static let ghostFadeIn: TimeInterval = 0.2
    /// The ghost fades out over this time when the look pops in (or the work failed).
    static let ghostFadeOut: TimeInterval = 0.15
    /// Once visible, the ghost stays at least this long, so it never blinks. Only a ghost that showed waits this long:
    /// a look that arrives within the grace is shown at once (M14-T62 raised it from 0.4 s).
    static let ghostMinimum: TimeInterval = 0.8
    /// One sweep of the shimmer (1.2 s moving, 0.4 s rest in the design; one linear sweep per period here).
    static let shimmerPeriod: TimeInterval = 1.6
    /// The spring of the label's arrival: `.spring(duration:bounce:)`.
    static let popSpringDuration: TimeInterval = 0.4
    static let popSpringBounce: Double = 0.3
    /// The label's scale at the start of the pop; a whole picture starts a little larger.
    static let labelStartScale: CGFloat = 0.6
    static let pictureStartScale: CGFloat = 0.85
    /// The share of the spring over which the label rises from invisible to visible (0.12 s of 0.4 s).
    static let opacityShare: Double = 0.3
    /// Where the pulse starts, after the pop starts (the label is at full size about then).
    static let pulseStart: TimeInterval = 0.08
    /// How long the pulse of light passes over the label.
    static let pulseDuration: TimeInterval = 0.7
    /// The pulse's peak opacity over the label (M14-T62: brighter, with `plusLighter`).
    static let pulsePeakOpacity: Double = 0.85
    /// How far the pulse runs past the label's edge, as a share of the label's width and height on each side (M14-T62).
    static let pulseOutset: CGFloat = 0.12
    /// Pops of one batch come this far apart (reading order).
    static let stagger: TimeInterval = 0.12
    /// Reduce Motion: the plain fade of the label or picture, and of the ghost.
    static let reduceMotionFade: TimeInterval = 0.25
    /// The pop is over this long after it started when there is no pulse.
    static let popEnd: TimeInterval = 0.45
    /// At most this many pulses on screen at a time, app-wide.
    static let maxPulses = 2
}

/// What a bag's look is, for the pop-in: a finished label, a finished whole picture, still being made, or nothing (the
/// stock bag for good).
enum BagPopInInput: Equatable {
    case making
    case finished(BagPopInKind)
    case none
}

/// What arrived: the label of a look, or the whole picture where the look has no label (M7-T161).
enum BagPopInKind: Equatable, Hashable {
    case label
    case picture

    /// Only a label gets the pulse of light; a whole picture pops in without it.
    var pulses: Bool {
        self == .label
    }
}

/// How one arrival is drawn, from the switches (Reduce Motion) and its kind (`BagPopInStyle.arrival`).
struct BagPopInStyle: Equatable {
    /// The label scales in with a spring overshoot; false for the plain fade.
    let spring: Bool
    /// The ghost shimmers; false for a still outline.
    let shimmers: Bool
    /// The pulse of light passes over the label.
    let pulses: Bool

    static func arrival(kind: BagPopInKind, reduceMotion: Bool, pulseSwitchedOn: Bool) -> BagPopInStyle {
        if reduceMotion {
            return BagPopInStyle(spring: false, shimmers: false, pulses: false)
        }
        return BagPopInStyle(spring: true, shimmers: true, pulses: kind.pulses && pulseSwitchedOn)
    }
}

/// The source of a bag's pop-in, as a bag view receives it: the key of the look (once per key per session), whether the
/// look is still being made, and a UI-test marker prefix. `still` draws as the bag always did: no ghost, no pop.
struct BagPopInSource: Equatable {
    let key: String?
    let making: Bool
    /// UI tests only: the prefix of the ghost's marker element (`<prefix>-ghost`); nil in every other build.
    var marker: String? = nil

    static let still = BagPopInSource(key: nil, making: false)

    /// The input for a bag: a look or a whole picture is finished; else making while asked; else nothing.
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

/// The keys of the looks shown or popped in this app session (M14-T60): memory only, never observed, never written
/// anywhere, emptied when the store closes. A key is one picture (`picture:<image id>`) or one own photo (`own:<hash>`).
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

/// The pulses on screen and the pacing of the pops (M14-T60): at most `BagPopInTiming.maxPulses` pulses at a time, and
/// pops of one batch `stagger` apart. Memory only.
@MainActor
final class BagPopInBudget {
    static let shared = BagPopInBudget()

    private(set) var pulsesOnScreen = 0
    private var lastStart: TimeInterval = -Double.infinity

    /// A place for one pulse; false when two are on screen already (the pop then has no pulse).
    func acquirePulse() -> Bool {
        guard pulsesOnScreen < BagPopInTiming.maxPulses else {
            return false
        }
        pulsesOnScreen += 1
        return true
    }

    func releasePulse() {
        pulsesOnScreen = max(0, pulsesOnScreen - 1)
    }

    /// The delay before a pop that is ready at `now` may start: never sooner than `stagger` after the last one started.
    func reserveStart(now: TimeInterval) -> TimeInterval {
        let start = max(now, lastStart + BagPopInTiming.stagger)
        lastStart = start
        return start - now
    }
}

/// The state of one bag's pop-in. A pure value: the view feeds it the input and the timer events, and draws the phase.
///
/// - `waiting`: the first 0.15 s of making; nothing is drawn on the label spot yet.
/// - `ghost`: the outline shows; it stays at least 0.4 s once visible.
/// - `popping`: the label (or picture) arrives; the key is in the ledger from here on, so it never replays.
/// - `shown`: the finished bag. Final: a bag never goes back to a ghost.
/// - `plain`: the stock bag, the work failed or there is no picture. Only a finished look can follow, and it pops
///   when the bag is on screen and its key was not shown before.
@MainActor
struct BagPopInMachine: Equatable {
    enum Phase: Equatable, Hashable {
        case waiting
        case ghost
        case popping(BagPopInKind)
        case shown
        case plain
    }

    private(set) var phase: Phase
    private(set) var key: String?

    /// While the look is made (the grace and the ghost): the bag is drawn without its label and name and with the body
    /// it was drawn with (M14-T62). The label and the body change only when the pop starts.
    var isMaking: Bool {
        phase == .waiting || phase == .ghost
    }

    /// The arrival is on its way: the label or the whole picture is fading and growing in.
    var isPopping: Bool {
        if case .popping = phase {
            return true
        }
        return false
    }
    /// Whether the bag is on screen. A look that arrives while it is not is shown finished, never popped.
    private(set) var visible: Bool
    /// The ghost has been on screen for its minimum time.
    private var ghostReady = false
    /// A look that arrived before the ghost's minimum time: it pops when the time is over.
    private var pending: BagPopInKind?
    /// The work failed while the look was made (or while a ghost showed). After a failure a later `making` never brings
    /// the ghost back; a bag first drawn as stock, that was never made to fail, can still start making (M14-T60).
    private(set) var failed = false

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
            if phase == .waiting || phase == .ghost {
                phase = .plain
                pending = nil
                failed = true
            }
        case .making:
            // A bag first drawn as stock whose look is made now: the ghost shows as for any bag being made. A key that
            // was popped already (another view, a return from the background) is shown finished, with no ghost and no pop.
            if phase == .plain && !failed {
                if let key, ledger.contains(key) {
                    phase = .shown
                } else {
                    phase = .waiting
                    ghostReady = false
                }
            }
        case .finished(let kind):
            switch phase {
            case .waiting:
                show(ledger)
            case .ghost:
                if !visible || key == nil {
                    show(ledger)
                } else if ghostReady {
                    startPop(kind, ledger: ledger)
                } else {
                    pending = kind
                }
            case .plain:
                if visible, let key, !ledger.contains(key) {
                    startPop(kind, ledger: ledger)
                } else {
                    show(ledger)
                }
            case .popping, .shown:
                break
            }
        }
    }

    /// The first 0.15 s of making are over and the look is still made: the ghost shows.
    mutating func graceElapsed() {
        if phase == .waiting {
            phase = .ghost
            ghostReady = false
        }
    }

    /// The ghost has been on screen for its minimum time: a look that arrived meanwhile pops now.
    mutating func ghostShownLongEnough(ledger: BagPopInLedger) {
        guard phase == .ghost else {
            return
        }
        ghostReady = true
        if let kind = pending {
            pending = nil
            startPop(kind, ledger: ledger)
        }
    }

    /// The pop is over: the bag is shown.
    mutating func popEnded() {
        if case .popping = phase {
            phase = .shown
        }
    }

    /// The bag left the screen (scrolled away, another screen, another page). A pop in progress is not resumed: it ends
    /// at once as shown, and a later return shows the finished bag.
    mutating func leftScreen() {
        visible = false
        if case .popping = phase {
            phase = .shown
        }
    }

    mutating func arrivedOnScreen() {
        visible = true
    }

    /// Pops the look, unless its key was popped by another view of the same picture meanwhile: then it is shown at once,
    /// so two ghosts of one picture pop only once (M14-T60).
    private mutating func startPop(_ kind: BagPopInKind, ledger: BagPopInLedger) {
        guard let key, !ledger.contains(key) else {
            show(ledger)
            return
        }
        ledger.insert(key)
        pending = nil
        phase = .popping(kind)
    }

    private mutating func show(_ ledger: BagPopInLedger) {
        phase = .shown
        pending = nil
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
/// ghost of a bag stays on the screen long enough for a UI test to see it (M14-T60). Nothing in a Release build.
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
