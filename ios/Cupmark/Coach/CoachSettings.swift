import Foundation
import Observation
import SwiftUI

/// The two coach choices of the profile, as Settings shows them (ADR 0078 point 10 and its addendum of 2026-12-09 section
/// 7): the coach consent (`consent.ai_coach`) and the review of coaching sessions (`consent.coach_review`). Each is a
/// plain switch written to the stored profile through `AccountStore+CoachConsent`, which queues the profile write; one
/// never changes the other. The status (credits and whether the coach can be asked) is read from the server for a person
/// with paid access only, and is never stored.
@MainActor
@Observable
final class CoachSettingsModel {
    let store: AccountStore
    /// The coach consent as stored; false when none was ever given.
    private(set) var isCoachOn = false
    /// The review consent as stored; false when none was ever given.
    private(set) var isReviewOn = false
    /// The store could not be read; the switches are disabled.
    private(set) var loadFailed = false
    /// The last change could not be saved.
    private(set) var saveFailed = false
    /// The review was switched off just now: the one sentence that the reviewed sessions are deleted shows.
    private(set) var showsReviewDeleted = false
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
            isReviewOn = profile?.isAllowingCoachReview ?? false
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

    func setReview(_ value: Bool) {
        saveFailed = false
        do {
            guard try store.setCoachReviewConsent(value) else {
                saveFailed = true
                return
            }
            let wasOn = isReviewOn
            isReviewOn = value
            showsReviewDeleted = wasOn && !value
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

/// The review switch: title, the short text under it and the full text behind the info icon. Used in onboarding and in
/// Settings. One switch, no typed text.
struct CoachReviewSwitch: View {
    let isOn: Binding<Bool>
    var isDisabled = false
    /// `<identifier>` is the switch, `info-<identifier>` the icon.
    let identifier: String

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            RowWithInfo(InfoSpec(L10n.coachReviewFull, identifier: "info-\(identifier)"), subject: L10n.coachReviewTitle) {
                Toggle(isOn: isOn) {
                    Text(L10n.coachReviewTitle)
                        .fixedSize(horizontal: false, vertical: true)
                }
                .tint(Theme.accent)
                .minimumTapTarget()
                .disabled(isDisabled)
                .accessibilityHint(Text(L10n.coachReviewHint))
                .accessibilityIdentifier(identifier)
            }
            Text(L10n.coachReviewShort)
                .font(.footnote)
                .secondaryText()
                .fixedSize(horizontal: false, vertical: true)
                .accessibilityIdentifier("\(identifier)-short")
        }
    }
}

/// The coach rows of Settings: the coach consent with the credits left, then the review switch next to it. The model
/// belongs to the Settings screen, which reads the status once for both parts (a part with no row has no view to do it).
struct CoachSettingsRows: View {
    let model: CoachSettingsModel
    private let part: Part

    enum Part {
        case coach
        case review
    }

    init(model: CoachSettingsModel, part: Part) {
        self.model = model
        self.part = part
    }

    var body: some View {
        Group {
            switch part {
            case .coach: coachRows
            case .review: reviewRows
            }
        }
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
    private var reviewRows: some View {
        CoachReviewSwitch(
            isOn: Binding(get: { model.isReviewOn }, set: { model.setReview($0) }),
            isDisabled: model.loadFailed,
            identifier: "settings-coach-review"
        )
        if model.showsReviewDeleted {
            Text(L10n.coachReviewDeleted)
                .font(.footnote)
                .foregroundStyle(Theme.textPrimary)
                .fixedSize(horizontal: false, vertical: true)
                .accessibilityIdentifier("settings-coach-review-deleted")
        }
        saveFailedLabel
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
