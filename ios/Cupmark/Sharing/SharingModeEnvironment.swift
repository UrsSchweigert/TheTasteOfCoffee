import Observation
import SwiftUI

/// Keeps the account's `SharingMode` for the screens (ADR 0112 point 3), read from the open store: its profile's answers
/// under the build switch, and a refusal the sync learned (ADR 0120). It reads again when the store saves (an answer
/// changed) and when the sync's state changes. With the build switch off (a UI-test launch only) the mode is always
/// `community`, so nothing changes.
@MainActor
@Observable
final class SharingModeModel {
    private(set) var mode: SharingMode = .community
    @ObservationIgnored private let read: @MainActor () -> SharingMode

    init(read: @escaping @MainActor () -> SharingMode) {
        self.read = read
        mode = read()
    }

    /// Reads the mode again; screens that read it change only when the value did.
    func refresh() {
        let next = read()
        if next != mode {
            mode = next
        }
    }
}

private struct SharingModeKey: EnvironmentKey {
    static var defaultValue: SharingMode { .community }
}

extension EnvironmentValues {
    /// The account's sharing mode, set by `RootView` above the navigation stack (the lesson of the entitlement provider:
    /// never inside the stack). `community` where nothing sets it, so a screen shown on its own is as it was.
    var sharingMode: SharingMode {
        get { self[SharingModeKey.self] }
        set { self[SharingModeKey.self] = newValue }
    }
}

/// Sets `\.sharingMode` from the host's open store.
private struct SharingModeProvider: ViewModifier {
    let host: SyncHost?
    @State private var model: SharingModeModel

    init(host: SyncHost?) {
        self.host = host
        _model = State(initialValue: SharingModeModel { host?.store?.sharingMode() ?? .community })
    }

    func body(content: Content) -> some View {
        content
            .environment(\.sharingMode, model.mode)
            .onReceive(NotificationCenter.default.publisher(for: AccountStore.didSaveNotification)) { _ in
                model.refresh()
            }
            .onReceive(NotificationCenter.default.publisher(for: AgreementsSyncState.didChangeNotification)) { _ in
                model.refresh()
            }
            .onChange(of: host?.account) { _, _ in
                model.refresh()
            }
            .task(id: host?.account) {
                model.refresh()
            }
    }
}

extension View {
    /// Sets the account's sharing mode in the environment (`SharingModeModel`).
    func sharingMode(host: SyncHost?) -> some View {
        modifier(SharingModeProvider(host: host))
    }
}

/// The short note that stands where a community feature would be while the app is in local-only mode (ADR 0112 point 3,
/// the text of `consent.localonly.note`), with a button to the sharing choices in Settings. It never says a function
/// broke: the person's coffees and ratings are on the phone and everything else works.
struct LocalOnlyNote: View {
    /// The identifier of the note; the button is `<identifier>-action`.
    let identifier: String
    @Environment(\.rootNavigationPath) private var rootPath

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            Text(L10n.consentLocalonlyNote)
                .font(.footnote)
                .secondaryText()
                .fixedSize(horizontal: false, vertical: true)
                .accessibilityIdentifier(identifier)
            if let rootPath {
                Button {
                    rootPath.wrappedValue.append(SettingsRoute())
                } label: {
                    Text(L10n.consentLocalonlyAction)
                        .font(.subheadline.weight(.semibold))
                        .foregroundStyle(Theme.accent)
                        .multilineTextAlignment(.leading)
                        .frame(minHeight: 44, alignment: .leading)
                        .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .accessibilityHint(Text(L10n.consentLocalonlyHint))
                .accessibilityIdentifier("\(identifier)-action")
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }
}
