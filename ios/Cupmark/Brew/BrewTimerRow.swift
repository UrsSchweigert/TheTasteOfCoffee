import SwiftUI

/// The brew timer of the brew form (M2-T21, docs/04 Input model "Timer").
///
/// - A countdown (M14-T68): the readout shows the time left while the timer runs, from the target (the method's
///   default, or the time the person chose on the wheel, `BrewCountdownSheet`); before the start it shows the target;
///   once stopped it shows the brew time, the elapsed time that is saved. It is in the large title text style, so it
///   follows Dynamic Type.
/// - Start and Stop share one button; Reset sets the timer back and clears the brew time. The target is chosen from a
///   wheel of values, never typed (invariant 1), and only before the start.
/// - While the timer runs, a `TimelineView` redraws the readout; each redraw reads the time
///   from the start instant, so time in the background or with the phone locked counts.
/// - VoiceOver reads the readout as "Brew time" with the time in words, and the model
///   announces start, stop (with the brew time) and reset.
struct BrewTimerRow: View {
    let timer: BrewTimerModel
    /// `brew_time_s` of the draft, shown while the timer is not running.
    let brewTimeS: API.BrewTimeS?
    let onStart: @MainActor () -> Void
    let onStop: @MainActor () -> Void
    let onReset: @MainActor () -> Void
    /// The explanation of the timer, an icon at the end of the readout's line (M2-T119: the form has no headers).
    var info: InfoSpec?
    @Environment(\.locale) private var locale
    @Environment(\.dynamicTypeSize) private var dynamicTypeSize
    /// Whether the wheel of the countdown's target is open (M14-T68).
    @State private var showsTarget = false

    /// How often the running readout is redrawn, in seconds. Shorter than a second, so the
    /// shown second never lags by more than this.
    private static let redrawInterval: Double = 0.2

    /// What the readout shows: the time left while running, the brew time once stopped, else the target.
    private enum Readout {
        case running(Int)
        case stopped(Int)
        case target(Int)

        var seconds: Int {
            switch self {
            case .running(let seconds), .stopped(let seconds), .target(let seconds):
                seconds
            }
        }
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            RowWithInfo(info, subject: L10n.brewTimer) {
                VStack(alignment: .leading, spacing: 2) {
                    // For the eye only: VoiceOver reads the readout as "Brew time" with the time.
                    Text(L10n.brewTimer)
                        .foregroundStyle(Theme.textSecondary)
                        .accessibilityHidden(true)
                    TimelineView(.animation(minimumInterval: BrewTimerRow.redrawInterval, paused: !timer.isRunning)) { _ in
                        liveReadout()
                    }
                }
            }
            targetRow
            buttons
        }
        .padding(.vertical, 4)
        .sheet(isPresented: $showsTarget) {
            BrewCountdownSheet(start: timer.targetSeconds) { seconds in
                _ = timer.chooseTarget(seconds)
            }
        }
    }

    /// The readout of this redraw. A running countdown that has reached zero announces "time is up" once, here, as the
    /// redraws come every `redrawInterval` while it runs.
    private func liveReadout() -> some View {
        timer.announceEndIfDue()
        return readout(readoutState)
    }

    private var readoutState: Readout {
        if timer.isRunning {
            return .running(timer.remainingSeconds())
        }
        if let brewTimeS {
            return .stopped(brewTimeS)
        }
        return .target(timer.targetSeconds)
    }

    private func readout(_ state: Readout) -> some View {
        let isSet: Bool
        if case .target = state {
            isSet = false
        } else {
            isSet = true
        }
        return Text(verbatim: BrewTimerFormat.readout(state.seconds, locale: locale))
            .font(Theme.titleFont(.largeTitle).monospacedDigit())
            .foregroundStyle(isSet ? Theme.textPrimary : Theme.textSecondary)
            .frame(maxWidth: .infinity, alignment: .leading)
            .accessibilityElement(children: .ignore)
            .accessibilityLabel(Text(L10n.brewTimer))
            .accessibilityValue(spokenValue(state))
            .accessibilityAddTraits(.updatesFrequently)
            .accessibilityIdentifier("brew-timer-readout")
    }

    private func spokenValue(_ state: Readout) -> Text {
        let time = BrewTimerFormat.spoken(state.seconds, locale: locale)
        switch state {
        case .running:
            return Text(verbatim: BrewTimerFormat.remainingSpoken(time))
        case .stopped:
            return Text(verbatim: time)
        case .target:
            return Text(verbatim: BrewTimerFormat.targetSpoken(time))
        }
    }

    /// The target row (M14-T68): the target time and a wheel to change it before the start. Nothing typed.
    private var targetRow: some View {
        let layout = dynamicTypeSize.isAccessibilitySize
            ? AnyLayout(VStackLayout(alignment: .leading, spacing: 4))
            : AnyLayout(HStackLayout(spacing: 12))
        return Button {
            showsTarget = true
        } label: {
            layout {
                Text(L10n.brewTimerTarget)
                    .foregroundStyle(Theme.textPrimary)
                Text(verbatim: BrewTimerFormat.readout(timer.targetSeconds, locale: locale))
                    .monospacedDigit()
                    .foregroundStyle(Theme.textSecondary)
                Image(systemName: "chevron.up.chevron.down")
                    .foregroundStyle(Theme.accent)
                    .accessibilityHidden(true)
            }
            .frame(minHeight: 44)
            .frame(maxWidth: .infinity, alignment: .leading)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .disabled(timer.isRunning)
        .accessibilityLabel(Text(L10n.brewTimerTarget))
        .accessibilityValue(Text(verbatim: BrewTimerFormat.targetSpoken(BrewTimerFormat.spoken(timer.targetSeconds, locale: locale))))
        .accessibilityHint(Text(L10n.brewTimerTargetHint))
        .accessibilityIdentifier("brew-timer-target")
    }

    private var buttons: some View {
        let layout = dynamicTypeSize.isAccessibilitySize
            ? AnyLayout(VStackLayout(alignment: .leading, spacing: 8))
            : AnyLayout(HStackLayout(spacing: 12))
        return layout {
            startStopButton
            Button {
                onReset()
            } label: {
                ThemePillLabel(kind: .dark, icon: Theme.Icon.reset, title: L10n.brewTimerReset)
            }
            // A title pill (M2-T79c): the dark pill for the calm action, the amber one for start and
            // stop. Each pill is its own tap target inside the form row, and 56 points high.
            .buttonStyle(.titlePill(.dark))
            .disabled(!timer.isRunning && brewTimeS == nil)
            .accessibilityHint(Text(L10n.brewTimerResetHint))
            .accessibilityIdentifier("brew-timer-reset")
        }
    }

    @ViewBuilder
    private var startStopButton: some View {
        if timer.isRunning {
            Button {
                onStop()
            } label: {
                ThemePillLabel(kind: .amber, icon: Theme.Icon.stop, title: L10n.brewTimerStop)
            }
            .buttonStyle(.titlePill(.amber))
            .accessibilityHint(Text(L10n.brewTimerStopHint))
            .accessibilityIdentifier("brew-timer-stop")
        } else {
            Button {
                onStart()
            } label: {
                ThemePillLabel(kind: .amber, icon: Theme.Icon.play, title: L10n.brewTimerStart)
            }
            .buttonStyle(.titlePill(.amber))
            .accessibilityHint(Text(L10n.brewTimerStartHint))
            .accessibilityIdentifier("brew-timer-start")
        }
    }
}
