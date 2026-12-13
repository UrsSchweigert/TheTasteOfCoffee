import Observation
import OSLog
import SwiftUI

/// Timing of the title screen's cold start (M14-T76): when each section is in, when the group opens. Written to the
/// unified log (category `HomeLoad`) at the info level, so a run can be read with `log show`; nothing is stored or sent.
enum HomeLoadTiming {
    static let logger = Logger(subsystem: Bundle.main.bundleIdentifier ?? "Cupmark", category: "HomeLoad")

    /// The milliseconds from `start` to now, for the log line.
    static func milliseconds(since start: ContinuousClock.Instant) -> Int {
        let elapsed = start.duration(to: ContinuousClock.now)
        let parts = elapsed.components
        return Int(parts.seconds) * 1000 + Int(parts.attoseconds / 1_000_000_000_000_000)
    }
}

/// A part of the title screen whose content is filled in after the screen is first drawn (M14-T48): by a store read,
/// a read of the cached entitlement, a search or a fetch. The list of what changes after the first draw is in the
/// backlog entry of M14-T48.
enum HomeHeldSection: String, CaseIterable, Sendable {
    /// The local store's first read: the bags of the scene, the rows above it, Add Brew, "Your week", which blocks show.
    case store
    /// The cached entitlement (read from the device, no request): the trial banner above the scene.
    case entitlement
    /// The nearby strips: the position, Apple's two searches and the CoffeeDB roasters mixed into the first strip.
    case nearby
    /// The globe of the roaster row, which follows `GET /roaster_countries`.
    case lookup
    /// "Highlight of the day": `GET /catalogue_daily` and the bag looks of its coffees' pictures.
    case highlight
    /// The community bags: `GET /rankings`, the beans' reads and their looks.
    case community

    /// The sections the top of the screen waits for: local values only, so they are in within a frame or two.
    static let top: Set<HomeHeldSection> = [.store, .entitlement]
}

/// What a section has reported.
enum HomeSectionLoad: Equatable, Sendable {
    /// Not in yet: the section is held back behind its placeholder.
    case held
    /// In, with something to show.
    case ready
    /// In, with nothing to show: the section collapses.
    case empty
    /// The read failed: the section collapses, like an empty one, and never pops in later by itself.
    case failed

    var isSettled: Bool {
        self != .held
    }
}

/// How a section is drawn now.
enum HomeSectionPhase: Equatable, Sendable {
    /// A fixed-size, empty placeholder that keeps the section's final height (no spinner).
    case placeholder
    /// The content.
    case shown
    /// Nothing: no head, no frame.
    case collapsed
}

/// What a report changed, so the view knows whether there is anything to animate.
enum HomeGateChange: Equatable, Sendable {
    /// Nothing on screen changes: the same value again, or a section that is still held.
    case none
    /// The group (or a late section) appears now: the one animation.
    case reveal
    /// A section already on screen got another value: applied in place.
    case update
}

/// The loading gate of the title screen (M14-T48): every section that is filled in after the first draw is held back
/// behind a placeholder of its final height until its data is in, and the whole group then appears at once, in one
/// animation, instead of section by section.
///
/// - The top of the screen (`HomeHeldSection.top`: local values) is shown as soon as those are in.
/// - The rest opens together when every section has settled (ready, empty or failed) or at `timeLimit`, whichever
///   comes first. A section that is still held then is "late": it keeps its placeholder, which already has the
///   final height, and fills in by itself when its data comes, without moving anything else.
/// - Once open, the gate stays open for the life of the title screen. A later report with the same value changes
///   nothing; another value is an `update` applied in place.
///
/// Pure state, no timer of its own: the view starts the time limit and calls `timeOut()`. No request is made or
/// changed here, and nothing is stored.
@MainActor
@Observable
final class HomeLoadGate {
    /// About 1.5 seconds (M14-T48): then the sections still out appear in their placeholder state.
    static let timeLimit: Duration = .milliseconds(1500)

    private(set) var loads: [HomeHeldSection: HomeSectionLoad]
    /// The group below the top has appeared.
    private(set) var isOpen = false
    /// The group appeared at the time limit, not because everything was in.
    private(set) var timedOut = false
    /// The sections that were still held when the group appeared.
    private(set) var lateSections: Set<HomeHeldSection> = []
    /// What each section last showed, so the same value again changes nothing.
    @ObservationIgnored private var values: [HomeHeldSection: Int] = [:]
    /// When the gate was made: the start of the cold start that `HomeLoadTiming` measures.
    @ObservationIgnored private let startedAt = ContinuousClock.now

    init(sections: [HomeHeldSection] = HomeHeldSection.allCases) {
        loads = Dictionary(uniqueKeysWithValues: sections.map { ($0, HomeSectionLoad.held) })
    }

    /// The top of the screen may be drawn: the store and the cached entitlement are in (or the time is up).
    var isTopReady: Bool {
        timedOut || HomeHeldSection.top.allSatisfy { section in load(of: section).isSettled }
    }

    func load(of section: HomeHeldSection) -> HomeSectionLoad {
        // A section the gate does not wait for counts as in.
        loads[section] ?? .ready
    }

    /// How `section` is drawn now.
    func phase(of section: HomeHeldSection) -> HomeSectionPhase {
        let load = load(of: section)
        if HomeHeldSection.top.contains(section) {
            return phase(for: load, open: isTopReady)
        }
        return phase(for: load, open: isOpen)
    }

    private func phase(for load: HomeSectionLoad, open: Bool) -> HomeSectionPhase {
        guard open else {
            return .placeholder
        }
        switch load {
        case .held: return .placeholder
        case .ready: return .shown
        case .empty, .failed: return .collapsed
        }
    }

    /// The sections drawn with their content now.
    var shownSections: Set<HomeHeldSection> {
        Set(loads.keys.filter { phase(of: $0) == .shown })
    }

    /// `section` has its data: `load`, and `value` a fingerprint of what it shows (the coffees' ids, say). The same
    /// value again changes nothing on screen.
    @discardableResult
    func report(_ section: HomeHeldSection, _ load: HomeSectionLoad, value: Int? = nil) -> HomeGateChange {
        guard load.isSettled else {
            // A section never goes back to its placeholder: a new read keeps what is shown until it has an answer.
            return .none
        }
        let before = self.load(of: section)
        let beforeValue = values[section]
        loads[section] = load
        values[section] = value
        if !before.isSettled {
            let sinceStart = HomeLoadTiming.milliseconds(since: startedAt)
            HomeLoadTiming.logger.info("section \(section.rawValue, privacy: .public) \(String(describing: load), privacy: .public) after \(sinceStart, privacy: .public) ms")
            if !isOpen, loads.values.allSatisfy(\.isSettled) {
                isOpen = true
                let sinceStart = HomeLoadTiming.milliseconds(since: startedAt)
                HomeLoadTiming.logger.info("group open, all settled, after \(sinceStart, privacy: .public) ms")
                return .reveal
            }
            // A late section after the time limit fills its own placeholder; one that waited with the group appears
            // with it.
            if isOpen, lateSections.contains(section) {
                return load == .ready ? .reveal : .update
            }
            return .none
        }
        guard isOpen || HomeHeldSection.top.contains(section) else {
            return .none
        }
        return before == load && beforeValue == value ? .none : .update
    }

    /// The time limit is reached: the group appears now; what is still held is late and keeps its placeholder.
    @discardableResult
    func timeOut() -> HomeGateChange {
        guard !isOpen else {
            return .none
        }
        timedOut = true
        isOpen = true
        lateSections = Set(loads.filter { !$0.value.isSettled }.map(\.key))
        let sinceStart = HomeLoadTiming.milliseconds(since: startedAt)
        HomeLoadTiming.logger.info("group open at the time limit, \(self.lateSections.count, privacy: .public) late, after \(sinceStart, privacy: .public) ms")
        return .reveal
    }

    /// Whether `section` appeared after the group, on its own.
    func isLate(_ section: HomeHeldSection) -> Bool {
        lateSections.contains(section)
    }
}

/// How the group appears (M14-T48): a short fade with a small slide up; with Reduce Motion a plain cross-fade, no
/// slide.
enum HomeReveal {
    /// How far the content slides up while it fades in.
    static let slide: CGFloat = 12
    static let duration: Double = 0.35
    static let reducedDuration: Double = 0.25

    static func offset(isVisible: Bool, reduceMotion: Bool) -> CGFloat {
        isVisible || reduceMotion ? 0 : slide
    }

    static func animation(reduceMotion: Bool) -> Animation {
        reduceMotion ? .easeInOut(duration: reducedDuration) : .easeOut(duration: duration)
    }

    /// Reduce Motion as the system says, or as a UI-test launch says (a simulator's setting cannot be switched by a test).
    static func reduceMotion(system: Bool) -> Bool {
        #if DEBUG
        if ProcessInfo.processInfo.arguments.contains(reduceMotionArgument) {
            return true
        }
        #endif
        return system
    }

    #if DEBUG
    /// UI tests only: the reveal behaves as with Reduce Motion on.
    static let reduceMotionArgument = "-CupmarkUITestReduceMotion"
    #endif
}

private struct HomeRevealedKey: EnvironmentKey {
    static let defaultValue = true
}

extension EnvironmentValues {
    /// Whether the rows of a held section are revealed (M14-T48). True outside the title screen.
    var homeRevealed: Bool {
        get { self[HomeRevealedKey.self] }
        set { self[HomeRevealedKey.self] = newValue }
    }
}

/// A row of a held section: invisible, not touchable and not read by VoiceOver until the group is revealed; then it
/// fades in (and slides up a little, not with Reduce Motion). VoiceOver reads the group once it is there.
private struct HomeRevealModifier: ViewModifier {
    @Environment(\.homeRevealed) private var isVisible
    @Environment(\.accessibilityReduceMotion) private var systemReduceMotion

    func body(content: Content) -> some View {
        let reduceMotion = HomeReveal.reduceMotion(system: systemReduceMotion)
        content
            .opacity(isVisible ? 1 : 0)
            .offset(y: HomeReveal.offset(isVisible: isVisible, reduceMotion: reduceMotion))
            .allowsHitTesting(isVisible)
            .accessibilityHidden(!isVisible)
    }
}

extension View {
    /// Draws this row of the title screen only once its group is revealed (`homeRevealed`, M14-T48).
    func homeRevealed() -> some View {
        modifier(HomeRevealModifier())
    }
}

/// The place of a held section (M14-T48), in its final size, so nothing moves when it fills in. Since M14-T76 it is a
/// placeholder card with the loading shimmer (`SkeletonCard`), not an empty row, so the person sees that the section is
/// coming; with Reduce Motion it stays still. Nothing to touch or read.
struct HomePlaceholder: View {
    let height: CGFloat
    @Environment(\.accessibilityReduceMotion) private var systemReduceMotion

    var body: some View {
        SkeletonCard(
            cornerRadius: 14,
            sweeps: !HomeReveal.reduceMotion(system: systemReduceMotion),
            period: BagPopInTiming.shimmerPeriod
        )
        .frame(maxWidth: .infinity)
        .frame(height: max(0, height))
        .allowsHitTesting(false)
        .accessibilityHidden(true)
    }
}
