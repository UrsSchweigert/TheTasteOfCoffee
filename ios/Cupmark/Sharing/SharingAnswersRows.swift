import SwiftUI

/// The sharing group of Settings, group "Privacy", while the lawyer preview is on (ADR 0112, 0113; keys `settings.consent.*`):
/// the heading "Sharing", the three sharing switches with the plain words of what turning one off does, and the offers
/// switch with its "Werbung" note. A switch that is off asks first (`SharingTurnOnSheet`); one that is on turns off at once.
/// VoiceOver reads each switch with its state and says in the hint what the tap does. Identifiers: `settings-sharing-heading`,
/// `settings-sharing-community`, `-shelf`, `-roasters`, `-offers` (`SharingSwitch.identifier`), `settings-sharing-note`,
/// `info-settings-sharing` (the plain words of what turning off does), `settings-sharing-date`, `settings-offers-note`, `settings-sharing-save-failed`.
struct SharingAnswersRows: View {
    @Bindable var model: SharingAnswersModel

    var body: some View {
        Group {
            // What turning a switch off does is in plain words behind the icon of the heading (it is four lines on the
            // smallest phone, M2-T114).
            RowWithInfo(InfoSpec(L10n.consentTurnoffNote, identifier: "info-settings-sharing"), subject: L10n.settingsConsentGroup) {
                Text(L10n.settingsConsentGroup)
                    .font(.subheadline.weight(.semibold))
                    .foregroundStyle(Theme.textPrimary)
                    .accessibilityAddTraits(.isHeader)
                    .accessibilityIdentifier("settings-sharing-heading")
            }
            // One sheet for the whole group, on its first row (a modifier on a group lands on every row).
            .sheet(item: Binding(get: { model.pending }, set: { shown in
                if shown == nil { model.cancelPending() }
            })) { item in
                SharingTurnOnSheet(item: item, confirm: { model.confirmPending() }, cancel: { model.cancelPending() })
            }
            ForEach([SharingSwitch.community, .shelf, .roasters]) { item in
                switchRow(item)
            }
            Text(L10n.consentNoteAllThree)
                .font(.footnote)
                .secondaryText()
                .fixedSize(horizontal: false, vertical: true)
                .accessibilityIdentifier("settings-sharing-note")
            if let date = model.answeredAt {
                HStack(spacing: 4) {
                    Text(L10n.settingsConsentRowDate)
                    Text(date.formatted(date: .long, time: .omitted))
                }
                .font(.footnote)
                .secondaryText()
                .accessibilityElement(children: .combine)
                .accessibilityIdentifier("settings-sharing-date")
            }
            switchRow(.offers)
            OfferCommissionNote(identifier: "settings-offers-note")
            if model.loadFailed {
                Text(L10n.settingsLoadFailed)
                    .secondaryText()
            }
            if model.saveFailed {
                Label {
                    Text(L10n.settingsConsentSaveFailed)
                } icon: {
                    ThemeGlyph(Theme.Icon.warning)
                        .accessibilityHidden(true)
                }
                .foregroundStyle(Theme.errorText)
                .accessibilityIdentifier("settings-sharing-save-failed")
            }
        }
    }

    private func switchRow(_ item: SharingSwitch) -> some View {
        let isOn = model.isOn(item)
        return Toggle(isOn: Binding(
            get: { model.isOn(item) },
            set: { value in model.request(item, on: value) }
        )) {
            Label {
                Text(title(item))
                    .fixedSize(horizontal: false, vertical: true)
            } icon: {
                ThemeIcon(.art(item == .offers ? .lock : .group), family: .row)
            }
        }
        .tint(Theme.accent)
        .minimumTapTarget()
        .disabled(model.loadFailed)
        .accessibilityHint(Text(isOn ? L10n.settingsConsentHintTurnOff : L10n.settingsConsentHintTurnOn))
        .accessibilityIdentifier(item.identifier)
    }

    private func title(_ item: SharingSwitch) -> LocalizedStringKey {
        switch item {
        case .community: L10n.settingsConsentRowCommunity
        case .shelf: L10n.settingsConsentRowShelf
        case .roasters: L10n.settingsConsentRowRoasters
        case .offers: L10n.settingsConsentRowOffers
        }
    }
}

/// The sheet shown when a switch is turned on again (ADR 0112 point 2): the same sentence as the box on the consent screen
/// and the explanation lines that belong to it, with "Turn on" and "Not now". For the offers switch it is the switch's name
/// and its note. Nothing is stored before "Turn on". Identifiers: `sharing-turn-on`, `sharing-turn-on-title`,
/// `sharing-turn-on-text`, `sharing-turn-on-confirm`, `sharing-turn-on-cancel`.
struct SharingTurnOnSheet: View {
    let item: SharingSwitch
    let confirm: () -> Void
    let cancel: () -> Void

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 16) {
                Text(L10n.consentTurnonTitle)
                    .themeTitle(.title2)
                    .fixedSize(horizontal: false, vertical: true)
                    .accessibilityAddTraits(.isHeader)
                    .accessibilityIdentifier("sharing-turn-on-title")
                VStack(alignment: .leading, spacing: 12) {
                    switch item {
                    case .community:
                        Text(L10n.consentBoxCommunity).font(.body.weight(.semibold))
                        line(L10n.consentLineAddTitle, L10n.consentLineAddBody)
                        line(L10n.consentLineWhoTitle, L10n.consentLineWhoBody)
                    case .shelf:
                        Text(L10n.consentBoxShelf).font(.body.weight(.semibold))
                        line(L10n.consentLineShelfTitle, L10n.consentLineShelfBody)
                    case .roasters:
                        Text(L10n.consentBoxRoasters).font(.body.weight(.semibold))
                        line(L10n.consentLineUseTitle, L10n.consentLineUseBody)
                    case .offers:
                        Text(L10n.consentOffersSwitch).font(.body.weight(.semibold))
                        Text(L10n.consentOffersNote)
                    }
                }
                .foregroundStyle(Theme.textPrimary)
                .fixedSize(horizontal: false, vertical: true)
                .frame(maxWidth: .infinity, alignment: .leading)
                .accessibilityElement(children: .combine)
                .accessibilityIdentifier("sharing-turn-on-text")
                Button {
                    confirm()
                } label: {
                    ThemePillLabel(kind: .amber, title: L10n.consentTurnonConfirm)
                }
                .buttonStyle(.titlePill(.amber))
                .accessibilityIdentifier("sharing-turn-on-confirm")
                Button {
                    cancel()
                } label: {
                    ThemePillLabel(kind: .dark, title: L10n.consentTurnonCancel)
                }
                .buttonStyle(.titlePill(.dark))
                .accessibilityIdentifier("sharing-turn-on-cancel")
            }
            .padding(20)
        }
        .marbleScreen()
        .presentationDetents([.medium, .large])
        .accessibilityIdentifier("sharing-turn-on")
    }

    private func line(_ title: LocalizedStringKey, _ body: LocalizedStringKey) -> some View {
        VStack(alignment: .leading, spacing: 2) {
            Text(title).font(.subheadline.weight(.semibold))
            Text(body)
        }
    }
}
