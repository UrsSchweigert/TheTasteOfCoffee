import AppIntents

/// The App Shortcut "Log my usual": it runs on the device, with no network and no typed words, and calls the same
/// function as the "Same again" button (`UsualBrew.save`, through the home screen). With no earlier brew it saves
/// nothing and says so. The app opens, so the person can rate the brew.
struct LogUsualBrewIntent: AppIntent {
    static let title: LocalizedStringResource = "usual_brew.intent.title"
    static let description = IntentDescription("usual_brew.intent.description")
    static let openAppWhenRun = true

    @MainActor
    func perform() async throws -> some IntentResult & ProvidesDialog {
        let outcome = await UsualBrewCoordinator.shared.request()
        return .result(dialog: IntentDialog(stringLiteral: UsualBrewMessage.text(for: outcome)))
    }
}

/// The phrases of the shortcut. The English phrase is written here; the German one is in `AppShortcuts.xcstrings`.
struct CupmarkShortcuts: AppShortcutsProvider {
    static var appShortcuts: [AppShortcut] {
        AppShortcut(
            intent: LogUsualBrewIntent(),
            phrases: ["Log my usual in \(.applicationName)"],
            shortTitle: "usual_brew.intent.title",
            systemImageName: "arrow.clockwise"
        )
    }
}

/// What the shortcut says for each outcome, from the catalogue. Pure, so it is tested.
enum UsualBrewMessage {
    static func text(for outcome: UsualBrew.Outcome, bundle: Bundle = .main) -> String {
        switch outcome {
        case .saved:
            return L10n.usualBrewIntentDone(bundle: bundle)
        case .noEarlierBrew:
            return L10n.usualBrewIntentNone(bundle: bundle)
        case .failed:
            return L10n.usualBrewIntentFailed(bundle: bundle)
        case .notReady:
            return L10n.usualBrewIntentNotReady(bundle: bundle)
        }
    }
}
