import Foundation
import Observation
import SwiftUI

/// The separate choice of ADR 0086 point 4, `contribute_shelf_statistics`: whether the person's shelf is counted in the
/// operator's combined statistics. It is off until the person switches it on, it is never set from another choice, and
/// this code sends no shelf data: the flag rides in the profile (`PUT /profile`) and the server reads the
/// stored shelf.

/// Whether the person was shown the choice once on this phone, kept per account: one flag in the app's defaults (privacy
/// manifest reason `CA92.1`). It is not in the store, the outbox, the sync or an export, and nothing is sent. It says
/// only "shown", never what the person chose. "Remove local data" and the deletion of an account forget it
/// (`SharingNoticeMarker.forget()`).
struct ShelfStatisticsChoiceMarker: @unchecked Sendable {
    // `UserDefaults` is thread-safe; the key prefix is a constant.
    static let keyPrefix = "shelfStatisticsChoiceSeen."
    private static let noAccount = "none"

    /// The device's marker.
    static let standard = ShelfStatisticsChoiceMarker(defaults: .standard)

    private let defaults: UserDefaults

    init(defaults: UserDefaults) {
        self.defaults = defaults
    }

    private static func key(for account: AccountID?) -> String {
        keyPrefix + (account?.rawValue ?? noAccount)
    }

    func hasSeen(account: AccountID?) -> Bool {
        defaults.bool(forKey: ShelfStatisticsChoiceMarker.key(for: account))
    }

    func markSeen(account: AccountID?) {
        defaults.set(true, forKey: ShelfStatisticsChoiceMarker.key(for: account))
    }

    /// Forgets every account's marker, so the choice shows again.
    func forget() {
        for name in defaults.dictionaryRepresentation().keys where name.hasPrefix(ShelfStatisticsChoiceMarker.keyPrefix) {
            defaults.removeObject(forKey: name)
        }
    }
}

/// The switch of the choice as the Settings row and the one-time sheet show it. Writes only the profile's flag, through
/// the store, so the outbox sends it with the next profile write; the same value again writes nothing.
@MainActor
@Observable
final class ShelfStatisticsModel {
    let store: AccountStore
    /// The stored choice; false when none was ever made or the store cannot be read.
    private(set) var isOn = false
    /// The store could not be read; the switch is disabled.
    private(set) var loadFailed = false
    /// The last change could not be saved.
    private(set) var saveFailed = false

    init(store: AccountStore) {
        self.store = store
        reload()
    }

    /// Reads the store again (a pull may bring the server's word).
    func reload() {
        do {
            isOn = try store.profile()?.isContributingShelfStatistics ?? false
            loadFailed = false
        } catch {
            loadFailed = true
        }
    }

    func set(_ value: Bool) {
        saveFailed = false
        do {
            guard let profile = try store.profile() else {
                saveFailed = true
                return
            }
            if profile.isContributingShelfStatistics != value {
                try store.update(profile) { $0.isContributingShelfStatistics = value }
            }
            isOn = value
        } catch {
            saveFailed = true
            reload()
        }
    }
}

/// When the one-time choice is due, as a pure function so the tests need no view. `consentScreenCovers`: the lawyer
/// preview's consent screen asks the same question (`ConsentFlowRules.coversShelfChoice`).
enum ShelfStatisticsChoiceRules {
    /// Due for a person who has a profile (they used the app before this choice existed), was not shown it yet, and when
    /// no other one-time sheet is up. The stored value does not matter: nothing is pre-set, and the server's word may
    /// already be in the store as an explicit off.
    static func isDue(isBuildOn: Bool, hasProfile: Bool, hasSeen: Bool, otherSheetIsDue: Bool, consentScreenCovers: Bool = false) -> Bool {
        isBuildOn && hasProfile && !hasSeen && !otherSheetIsDue && !consentScreenCovers
    }
}

/// Whether the build offers the choice. On in every build; a UI-test launch has it off unless it asks for it
/// by name, so the other tests never meet the sheet.
enum ShelfStatisticsChoiceBuild {
    static var isOn: Bool {
        #if DEBUG
        let arguments = ProcessInfo.processInfo.arguments
        if arguments.contains(UITestLaunch.argument) {
            guard let index = arguments.firstIndex(of: "-CupmarkUITestShelfStatisticsChoice"), index + 1 < arguments.endIndex else {
                return false
            }
            return arguments[index + 1] == "on"
        }
        #endif
        return true
    }
}

/// The switch with its short line, its line underneath and the full text behind the info icon (the wording of ADR 0086's
/// addendum). Not a text field: one switch.
struct ShelfStatisticsSwitch: View {
    let isOn: Binding<Bool>
    var isDisabled = false
    /// The prefix of the identifiers: `<prefix>` is the switch, `info-<prefix>` the icon, `<prefix>-note` the line under it.
    let identifier: String

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            RowWithInfo(InfoSpec(L10n.shelfStatsFull, identifier: "info-\(identifier)"), subject: L10n.shelfStatsSettingsTitle) {
                Toggle(isOn: isOn) {
                    Text(L10n.shelfStatsShort)
                        .fixedSize(horizontal: false, vertical: true)
                }
                .tint(Theme.accent)
                .minimumTapTarget()
                .disabled(isDisabled)
                .accessibilityHint(Text(L10n.shelfStatsSettingsHint))
                .accessibilityIdentifier(identifier)
            }
            Text(L10n.shelfStatsUnderSwitch)
                .font(.footnote)
                .secondaryText()
                .fixedSize(horizontal: false, vertical: true)
                .accessibilityIdentifier("\(identifier)-note")
        }
    }
}

/// The one-time choice for people who used the app before: the same switch, off unless the store says otherwise, and
/// one button. Nothing is pre-set; closing it changes nothing but the "shown" marker.
struct ShelfStatisticsChoiceSheet: View {
    @Bindable var model: ShelfStatisticsChoiceModel
    @AccessibilityFocusState private var titleHasFocus: Bool

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 20) {
                VStack(alignment: .leading, spacing: 12) {
                    Text(L10n.shelfStatsChoiceTitle)
                        .themeTitle(.title2)
                        .fixedSize(horizontal: false, vertical: true)
                        .accessibilityAddTraits(.isHeader)
                        .accessibilityFocused($titleHasFocus)
                        .accessibilityIdentifier("shelf-statistics-choice-title")
                    ShelfStatisticsSwitch(
                        isOn: Binding(get: { model.switchModel.isOn }, set: { model.switchModel.set($0) }),
                        isDisabled: model.switchModel.loadFailed,
                        identifier: "shelf-statistics-choice-switch"
                    )
                    if model.switchModel.saveFailed {
                        Label {
                            Text(L10n.settingsConsentSaveFailed)
                        } icon: {
                            ThemeGlyph(Theme.Icon.warning)
                                .accessibilityHidden(true)
                        }
                        .foregroundStyle(Theme.errorText)
                    }
                }
                .frame(maxWidth: .infinity, alignment: .leading)
                .themeCardPanel()
                Button {
                    model.confirm()
                } label: {
                    ThemePillLabel(kind: .amber, title: L10n.shelfStatsChoiceDone)
                }
                .buttonStyle(.titlePill(.amber))
                .accessibilityIdentifier("shelf-statistics-choice-done")
            }
            .padding(16)
        }
        .marbleScreen()
        // Only the button ends it, so the choice is shown once and never half-seen.
        .interactiveDismissDisabled()
        .accessibilityIdentifier("shelf-statistics-choice")
        .task {
            try? await Task.sleep(for: .milliseconds(300))
            titleHasFocus = true
        }
    }
}

/// The one-time choice of one account's store: decides when to show and records that it was shown.
@MainActor
@Observable
final class ShelfStatisticsChoiceModel {
    let store: AccountStore
    let switchModel: ShelfStatisticsModel
    private(set) var isShowing = false

    @ObservationIgnored private let marker: ShelfStatisticsChoiceMarker
    @ObservationIgnored private let isBuildOn: Bool

    init(store: AccountStore, marker: ShelfStatisticsChoiceMarker = .standard, isBuildOn: Bool = ShelfStatisticsChoiceBuild.isOn) {
        self.store = store
        self.switchModel = ShelfStatisticsModel(store: store)
        self.marker = marker
        self.isBuildOn = isBuildOn
    }

    /// Shows the sheet when it is due. Once shown it stays until `confirm()`.
    func refresh() {
        guard !isShowing, isBuildOn else {
            return
        }
        let hasProfile = ((try? store.profile()) ?? nil) != nil
        let seen = marker.hasSeen(account: store.shared.accountID)
        let sharing = store.shared.sharing
        let noticeDue = sharing.isActive && SharingNoticeRules.notice(for: SharingNoticeRules.Situation(
            isBuildSwitchOn: sharing.isSwitchOn,
            isServerSwitchOn: sharing.isActive,
            isLapseDue: sharing.isLapseNoticeDue,
            hasProfile: hasProfile,
            storedContribution: ((try? store.profile()) ?? nil)?.contributeToAggregates ?? false,
            hasSeenNotice: SharingNoticeMarker.standard.hasSeen(SharingNotice.version, account: store.shared.accountID)
        )) != nil
        let agreements = store.shared.agreements
        let covered = ConsentFlowRules.coversShelfChoice(
            previewSwitch: agreements.previewSwitch,
            serverSwitch: agreements.serverSwitch,
            hasAnsweredScreen: ((try? store.profile()) ?? nil)?.hasAnsweredConsentScreen ?? false
        )
        if ShelfStatisticsChoiceRules.isDue(isBuildOn: isBuildOn, hasProfile: hasProfile, hasSeen: seen, otherSheetIsDue: noticeDue, consentScreenCovers: covered) {
            switchModel.reload()
            isShowing = true
        }
    }

    func confirm() {
        marker.markSeen(account: store.shared.accountID)
        isShowing = false
    }
}

private struct ShelfStatisticsChoiceModifier: ViewModifier {
    @State private var model: ShelfStatisticsChoiceModel
    @Environment(\.scenePhase) private var scenePhase

    init(store: AccountStore) {
        _model = State(initialValue: ShelfStatisticsChoiceModel(store: store))
    }

    func body(content: Content) -> some View {
        content
            .task { model.refresh() }
            .onChange(of: scenePhase) { _, phase in
                if phase == .active {
                    model.refresh()
                }
            }
            .onReceive(NotificationCenter.default.publisher(for: AccountStore.didSaveNotification, object: model.store)) { _ in
                model.refresh()
            }
            .onReceive(NotificationCenter.default.publisher(for: SharingNoticeModel.didConfirmNotification)) { _ in
                model.refresh()
            }
            // With the lawyer preview on, the choice waits until the server's switch is known to be off.
            .onReceive(NotificationCenter.default.publisher(for: AgreementsSyncState.didChangeNotification, object: model.store.shared.agreements).receive(on: DispatchQueue.main)) { _ in
                model.refresh()
            }
            .sheet(isPresented: Binding(get: { model.isShowing }, set: { _ in })) {
                ShelfStatisticsChoiceSheet(model: model)
            }
    }
}

extension View {
    /// The one-time shelf statistics choice for people who used the app before (ADR 0086 point 4).
    func shelfStatisticsChoice(store: AccountStore) -> some View {
        modifier(ShelfStatisticsChoiceModifier(store: store))
    }
}
