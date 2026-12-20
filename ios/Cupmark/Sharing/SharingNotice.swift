import Observation
import SwiftUI

/// The one-time notice of ADR 0102 point 4: which of the two texts the person sees, if any.
enum SharingNotice: Equatable, Sendable {
    /// The subscription ended after an opt-out, so the ratings count in the combined numbers again.
    case lapse
    /// The rule changed for a person who used the app before: their ratings now count.
    case tester

    /// The version of the notice a phone records when the person confirmed it. Bump it only for a new notice that
    /// every person must see again.
    static let version = 1
}

/// When the notice shows, as a pure function so the tests need no view.
enum SharingNoticeRules {
    /// What the person has and what the app knows, from the store, the marker and the sync's state.
    struct Situation: Equatable, Sendable {
        /// The build switch (`SharingAlwaysOn`).
        var isBuildSwitchOn: Bool
        /// The server's `sharing` object reached the phone, so the server switch is on (`SharingSyncState.isActive`).
        var isServerSwitchOn: Bool
        /// The sync raised the "subscription ended" flag and the notice was not confirmed yet.
        var isLapseDue: Bool
        /// The store holds a profile: the person went through onboarding, here or on another phone.
        var hasProfile: Bool
        /// The stored `contribute_to_aggregates`, false when the person never agreed or turned it off.
        var storedContribution: Bool
        /// The phone's marker says the person confirmed the notice (`SharingNoticeMarker`, per account).
        var hasSeenNotice: Bool
    }

    /// The notice to show now, nil for none.
    /// - Never with a switch off.
    /// - A lapse wins over the tester text when both apply.
    /// - The tester text is for a person who existed before the change and whose stored sharing was off or unset. A
    ///   person who just finished onboarding in this build has the marker set by onboarding, which showed the same
    ///   facts on its second screen, so they never see it.
    static func notice(for situation: Situation) -> SharingNotice? {
        guard situation.isBuildSwitchOn, situation.isServerSwitchOn else {
            return nil
        }
        if situation.isLapseDue {
            return .lapse
        }
        if situation.hasProfile, !situation.storedContribution, !situation.hasSeenNotice {
            return .tester
        }
        return nil
    }
}

/// The notice of one account's store: decides when to show, and records the confirmation.
@MainActor
@Observable
final class SharingNoticeModel {
    let store: AccountStore
    /// The notice on screen, nil for none. Once set it stays until `confirm()`, whatever the state does meanwhile.
    private(set) var current: SharingNotice?

    /// Posted when the notice sheet has finished closing, so the one-time shelf statistics choice, which waits for it, can come.
    static let didConfirmNotification = Notification.Name("CupmarkSharingNoticeConfirmed")

    @ObservationIgnored private let marker: SharingNoticeMarker

    @ObservationIgnored private var observers: NotificationObservers?

    init(store: AccountStore, marker: SharingNoticeMarker = .standard) {
        self.store = store
        self.marker = marker
    }

    /// Reads the state again whenever the sync's state or the store changes, for as long as the model lives (also while
    /// the shelf is covered by another screen). Safe to call twice.
    func startObserving() {
        guard observers == nil else {
            return
        }
        let center = NotificationCenter.default
        observers = NotificationObservers([
            center.addObserver(forName: SharingSyncState.didChangeNotification, object: store.shared.sharing, queue: .main) { [weak self] _ in
                MainActor.assumeIsolated { self?.refresh() }
            },
            center.addObserver(forName: AccountStore.didSaveNotification, object: store, queue: .main) { [weak self] _ in
                MainActor.assumeIsolated { self?.refresh() }
            },
        ])
    }

    /// Reads the state again and sets `current` when a notice is due. Called at the start of the screen, when the app
    /// comes to the foreground, and after every change of the sync's state or the store.
    func refresh() {
        guard current == nil else {
            return
        }
        let sharing = store.shared.sharing
        // Both switches off is the common case: no read of the store for nothing.
        guard sharing.isActive else {
            return
        }
        let profile = try? store.profile()
        current = SharingNoticeRules.notice(for: SharingNoticeRules.Situation(
            isBuildSwitchOn: sharing.isSwitchOn,
            isServerSwitchOn: sharing.isActive,
            isLapseDue: sharing.isLapseNoticeDue,
            hasProfile: profile != nil,
            storedContribution: profile?.contributeToAggregates ?? false,
            hasSeenNotice: marker.hasSeen(SharingNotice.version, account: store.shared.accountID)
        ))
    }

    /// The person confirmed: the phone remembers it, and a lapse flag goes, so neither comes back.
    func confirm() {
        marker.markSeen(SharingNotice.version, account: store.shared.accountID)
        store.shared.sharing.clearLapseNotice()
        current = nil
    }
}

/// The sheet: a title, one text and one button. No typed text, nothing is sent.
/// Identifiers: `sharing-notice`, `sharing-notice-title`, `sharing-notice-confirm`.
struct SharingNoticeSheet: View {
    let notice: SharingNotice
    let onConfirm: () -> Void
    @AccessibilityFocusState private var titleHasFocus: Bool

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 20) {
                VStack(alignment: .leading, spacing: 12) {
                    Text(title)
                        .themeTitle(.title2)
                        .fixedSize(horizontal: false, vertical: true)
                        .accessibilityAddTraits(.isHeader)
                        .accessibilityFocused($titleHasFocus)
                        .accessibilityIdentifier("sharing-notice-title")
                    Text(message)
                        .foregroundStyle(Theme.textPrimary)
                        .fixedSize(horizontal: false, vertical: true)
                        .accessibilityIdentifier("sharing-notice-message")
                }
                .frame(maxWidth: .infinity, alignment: .leading)
                .themeCardPanel()
                Button(action: onConfirm) {
                    ThemePillLabel(kind: .amber, title: L10n.sharingNoticeConfirm)
                }
                .buttonStyle(.titlePill(.amber))
                .accessibilityIdentifier("sharing-notice-confirm")
            }
            .padding(16)
        }
        .marbleScreen()
        // Only the button ends it: a swipe down would bring the notice back at the next start.
        .interactiveDismissDisabled()
        .accessibilityIdentifier("sharing-notice")
        .task {
            // After the sheet is on screen, so VoiceOver lands on the title and reads it first.
            try? await Task.sleep(for: .milliseconds(300))
            titleHasFocus = true
        }
    }

    private var title: LocalizedStringKey {
        switch notice {
        case .lapse: return L10n.sharingNoticeLapseTitle
        case .tester: return L10n.sharingNoticeTesterTitle
        }
    }

    private var message: LocalizedStringKey {
        switch notice {
        case .lapse: return L10n.sharingNoticeLapseMessage
        case .tester: return L10n.sharingNoticeTesterMessage
        }
    }
}

/// Shows the notice over the shelf: at the start, when the app comes to the foreground and when the sync's state or
/// the store changes.
private struct SharingNoticeModifier: ViewModifier {
    @State private var model: SharingNoticeModel
    @Environment(\.scenePhase) private var scenePhase

    init(store: AccountStore, marker: SharingNoticeMarker) {
        _model = State(initialValue: SharingNoticeModel(store: store, marker: marker))
    }

    func body(content: Content) -> some View {
        content
            .task {
                // The observers are in place before the first read, so a change that lands between the two is not lost.
                model.startObserving()
                model.refresh()
            }
            .onChange(of: scenePhase) { _, phase in
                if phase == .active {
                    model.refresh()
                }
            }
            .sheet(item: Binding(get: { model.current.map(SharingNoticeItem.init) }, set: { _ in }), onDismiss: {
                // After the dismissal finished, so a second sheet (the shelf statistics choice) is not dropped.
                NotificationCenter.default.post(name: SharingNoticeModel.didConfirmNotification, object: nil)
            }) { item in
                SharingNoticeSheet(notice: item.notice) {
                    model.confirm()
                }
            }
    }
}

private struct SharingNoticeItem: Identifiable {
    let notice: SharingNotice
    var id: String { notice == .lapse ? "lapse" : "tester" }
}

extension View {
    /// The one-time sharing notice of `store`'s account (ADR 0102). It is built only while both switches are on.
    func sharingNotice(store: AccountStore, marker: SharingNoticeMarker = .standard) -> some View {
        modifier(SharingNoticeModifier(store: store, marker: marker))
    }
}

/// Holds notification observers and removes them when it goes away. A plain `deinit` is enough here: removing an
/// observer is thread safe, and the older Swift of the CI toolchain has no `isolated deinit`.
private final class NotificationObservers: @unchecked Sendable {
    private let tokens: [any NSObjectProtocol]

    init(_ tokens: [any NSObjectProtocol]) {
        self.tokens = tokens
    }

    deinit {
        tokens.forEach { NotificationCenter.default.removeObserver($0) }
    }
}
