import Foundation

/// Gathers the store's save notifications into few reloads of the Home screen (M19-T15).
///
/// The sync engine saves several times per operation, and each save used to read every bag and brew again. Now:
/// - saves within `interval` of the first one cause one reload (the first save starts the timer, the later ones are
///   absorbed, so a steady stream of saves cannot hold the reload back for ever);
/// - nothing is read while the Home screen is not on screen; a save missed that way causes one reload when it returns;
/// - a save that only touched outbox operations changes nothing the Home screen shows, so it causes no reload.
@MainActor
final class HomeReloadCoalescer {
    /// The wait after the first save of a burst, the same for every caller.
    static let interval: Duration = .milliseconds(300)

    /// Starts `action` after the delay and returns what cancels it. The app's is a sleeping `Task`; tests use a manual clock.
    typealias Scheduler = @MainActor (Duration, @escaping @MainActor () -> Void) -> () -> Void

    static let taskScheduler: Scheduler = { delay, action in
        let task = Task { @MainActor in
            try? await Task.sleep(for: delay)
            guard !Task.isCancelled else {
                return
            }
            action()
        }
        return { task.cancel() }
    }

    /// The reload; the screen sets it (it reads the screen's models).
    var reload: () -> Void
    private let scheduler: Scheduler
    private var cancelTimer: (() -> Void)?
    private var isVisible = false
    private var missedWhileHidden = false

    init(scheduler: @escaping Scheduler = HomeReloadCoalescer.taskScheduler, reload: @escaping () -> Void = {}) {
        self.scheduler = scheduler
        self.reload = reload
    }

    /// A save of the store happened; `outboxOnly` is true when it wrote nothing but outbox operations.
    func saved(outboxOnly: Bool) {
        guard !outboxOnly else {
            return
        }
        guard isVisible else {
            missedWhileHidden = true
            return
        }
        guard cancelTimer == nil else {
            return
        }
        cancelTimer = scheduler(Self.interval) { [weak self] in
            self?.fire()
        }
    }

    /// The Home screen is on screen. It reloads now when a save was missed, or when `force` says it has not read yet.
    func show(force: Bool = false) {
        isVisible = true
        if missedWhileHidden || force {
            fire()
        }
    }

    /// The Home screen left the screen: a waiting reload is dropped and counted as missed.
    func hide() {
        isVisible = false
        if cancelTimer != nil {
            cancelTimer?()
            cancelTimer = nil
            missedWhileHidden = true
        }
    }

    private func fire() {
        cancelTimer?()
        cancelTimer = nil
        missedWhileHidden = false
        reload()
    }
}
