import Foundation
import Observation
import SwiftUI

/// The coach choice of the profile, as Settings shows it (ADR 0078 point 10): the coach consent (`consent.ai_coach`), a
/// plain switch written to the stored profile through `AccountStore+CoachConsent`, which queues the profile write. The
/// status (credits and whether the coach can be asked) is read from the server for a person with paid access only, and is
/// never stored.
@MainActor
@Observable
final class CoachSettingsModel {
    let store: AccountStore
    /// The coach consent as stored; false when none was ever given.
    private(set) var isCoachOn = false
    /// The store could not be read; the switch is disabled.
    private(set) var loadFailed = false
    /// The last change could not be saved.
    private(set) var saveFailed = false
    /// The status, nil until it was read or when it could not be.
    private(set) var status: API.CoachStatus?
    /// The person has paid access (the trial counts), as the entitlement said.
    private(set) var hasPaidAccess = false
    /// The time the server set for the person's last answer to the AI usage terms; nil until it has stated one, and always
    /// nil while the build switch is off.
    private(set) var termsAnsweredAt: Date?

    init(store: AccountStore) {
        self.store = store
        reload()
    }

    /// Reads the store again (a pull may bring the other device's word).
    func reload() {
        do {
            let profile = try store.profile()
            isCoachOn = AITermsRule.isGiven(profile, previewSwitch: store.previewSwitch)
            termsAnsweredAt = store.previewSwitch.isOn && isCoachOn ? profile?.aiTermsAt : nil
            loadFailed = false
        } catch {
            loadFailed = true
        }
    }

    /// The coach row shows for a person with paid access while the coach can be asked, and for anyone who has agreed (so a
    /// withdrawal is always possible, also while the coach is switched off).
    var showsCoachRow: Bool {
        // The AI coach terms row stands for everyone while the lawyer preview is on (ADR 0114 point 4).
        if isCoachOn || usesTerms {
            return true
        }
        return hasPaidAccess && status?.available == true
    }

    /// The credits line: left out of the allowance, only while the status says available.
    var credits: (left: Int, allowance: Int)? {
        guard hasPaidAccess, let status, status.available else {
            return nil
        }
        return (status.creditsLeftThisMonth, status.creditsAllowanceThisMonth)
    }

    /// The Settings row is the AI coach terms row (ADR 0114), not the older coach consent switch.
    var usesTerms: Bool { store.previewSwitch.isOn }

    func setCoach(_ value: Bool) {
        saveFailed = false
        do {
            guard try (value ? store.giveAICoachAnswer() : store.withdrawAICoachAnswer()) else {
                saveFailed = true
                return
            }
            isCoachOn = value
            reload()
        } catch {
            saveFailed = true
            reload()
        }
    }

    /// Reads the status for a person with paid access; a free person asks nothing. A failed read leaves no status (no
    /// credits line, no error).
    func loadStatus(hasPaidAccess: Bool, service: (any CoachService)?) async {
        self.hasPaidAccess = hasPaidAccess
        guard hasPaidAccess, let service else {
            status = nil
            return
        }
        do {
            let read = try await service.coachStatus()
            CoachAvailability.shared.set(read.available)
            status = read
        } catch is CancellationError {
            return
        } catch {
            status = nil
        }
    }
}

/// The coach rows of Settings: the coach consent with the credits left. The model belongs to the Settings screen, which
/// reads the status once (a row that is not shown has no view to do it).
struct CoachSettingsRows: View {
    let model: CoachSettingsModel

    var body: some View {
        coachRows
    }

    @ViewBuilder
    private var coachRows: some View {
        if model.usesTerms {
            AITermsSettingsRows(model: model)
        } else if model.showsCoachRow {
            RowWithInfo(InfoSpec(L10n.coachSettingsFull, identifier: "info-settings-coach"), subject: L10n.coachSettingsTitle) {
                Toggle(isOn: Binding(get: { model.isCoachOn }, set: { model.setCoach($0) })) {
                    Label {
                        VStack(alignment: .leading, spacing: 2) {
                            Text(L10n.coachSettingsToggle)
                            Text(L10n.coachSettingsSummary)
                                .font(.footnote)
                                .secondaryText()
                        }
                    } icon: {
                        ThemeIcon(.system("sparkles"), family: .row)
                    }
                }
                .tint(Theme.accent)
                .minimumTapTarget()
                .disabled(model.loadFailed)
                .accessibilityHint(Text(L10n.coachSettingsHint))
                .accessibilityIdentifier("settings-coach")
            }
            if let credits = model.credits {
                Text(verbatim: CoachCreditsText.left(credits.left, of: credits.allowance))
                    .font(.footnote)
                    .secondaryText()
                    .fixedSize(horizontal: false, vertical: true)
                    .accessibilityIdentifier("settings-coach-credits")
            }
            saveFailedLabel
        }
    }

    @ViewBuilder
    private var saveFailedLabel: some View {
        if model.saveFailed {
            Label {
                Text(L10n.settingsConsentSaveFailed)
            } icon: {
                ThemeGlyph(Theme.Icon.warning)
                    .accessibilityHidden(true)
            }
            .foregroundStyle(Theme.errorText)
        }
    }
}
