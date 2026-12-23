import SwiftUI

/// The "AI coach terms" rows of Settings, group "Privacy", while the lawyer preview is on (ADR 0114 point 4): a row that
/// opens the terms, the date of the person's answer (formatted for this phone) and a switch to agree or withdraw. Turning
/// the switch on shows the terms with their box first, so the answer is always given on the sheet; turning it off applies
/// at once. While the coach is off, the short note and the fixed description of what is off stand under the switch. The
/// credits left show as before, for a person with paid access while the coach can be asked. Identifiers:
/// `settings-aiterms-row`, `settings-aiterms-switch`, `settings-aiterms-date`, `settings-aiterms-off-note`,
/// `settings-coach-credits`.
struct AITermsSettingsRows: View {
    let model: CoachSettingsModel
    @State private var sheet: AITermsSheet.Mode?

    var body: some View {
        Group {
            Button {
                sheet = model.isCoachOn ? .review : .ask
            } label: {
                Label {
                    Text(L10n.settingsAitermsRow)
                } icon: {
                    ThemeIcon(.system("sparkles"), family: .row)
                }
                .foregroundStyle(Theme.textPrimary)
                .frame(maxWidth: .infinity, alignment: .leading)
                .minimumTapTarget()
                .contentShape(Rectangle())
            }
            .accessibilityHint(Text(L10n.settingsAitermsRowHint))
            .accessibilityIdentifier("settings-aiterms-row")
            // One sheet for the whole group, on its first row (a modifier on a group lands on every row).
            .sheet(item: $sheet) { mode in
                AITermsSheet(
                    mode: mode,
                    agree: {
                        model.setCoach(true)
                        sheet = nil
                    },
                    close: { sheet = nil }
                )
            }
            Toggle(isOn: Binding(
                get: { model.isCoachOn },
                set: { value in
                    if value {
                        // The yes is given on the sheet, with its box.
                        sheet = .ask
                    } else {
                        model.setCoach(false)
                    }
                }
            )) {
                Text(L10n.settingsAitermsSwitch)
                    .fixedSize(horizontal: false, vertical: true)
            }
            .tint(Theme.accent)
            .minimumTapTarget()
            .disabled(model.loadFailed)
            .accessibilityHint(Text(model.isCoachOn ? L10n.settingsAitermsHintWithdraw : L10n.settingsAitermsHintAgree))
            .accessibilityIdentifier("settings-aiterms-switch")
            if let date = model.termsAnsweredAt {
                HStack(spacing: 4) {
                    Text(L10n.settingsAitermsDate)
                    Text(date.formatted(date: .long, time: .omitted))
                }
                .font(.footnote)
                .secondaryText()
                .accessibilityElement(children: .combine)
                .accessibilityIdentifier("settings-aiterms-date")
            }
            if !model.isCoachOn {
                AITermsOffNote(identifier: "settings-aiterms-off-note")
            }
            if let credits = model.credits {
                Text(verbatim: CoachCreditsText.left(credits.left, of: credits.allowance))
                    .font(.footnote)
                    .secondaryText()
                    .fixedSize(horizontal: false, vertical: true)
                    .accessibilityIdentifier("settings-coach-credits")
            }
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
}

extension AITermsSheet.Mode: Identifiable {
    var id: Int { self == .ask ? 0 : 1 }
}
