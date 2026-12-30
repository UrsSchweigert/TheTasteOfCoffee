import SwiftUI

/// The consent screen of the lawyer preview (ADR 0112 point 1, ADR 0113; the texts are `docs/design/lawyer-preview-texts.md`):
/// the title, the mission, five lines, three separate boxes (all unticked), the offers switch (off) and a Continue button that is
/// always enabled. There is no "agree to all", no Skip and nothing preselected; ticking one box never ticks another. No
/// control takes typed text. `step` shows "Step n of m" above the card where the screen is one page of a longer flow.
struct ConsentScreen: View {
    @Bindable var model: ConsentScreenModel
    var step: (number: Int, count: Int)?
    /// True when the last attempt to store the choice failed.
    var saveFailed = false
    let onContinue: () -> Void

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 20) {
                if let step {
                    HStack(spacing: 12) {
                        ThemeBeanBadge()
                        Text(L10n.onboardingStep(step.number.formatted(), of: step.count.formatted()))
                            .font(.subheadline)
                            .foregroundStyle(Theme.cream)
                            .padding(.horizontal, 12)
                            .padding(.vertical, 8)
                            .marblePlate()
                    }
                }
                VStack(alignment: .leading, spacing: 20) {
                    Text(L10n.consentTitle)
                        .themeTitle(.title2)
                        .fixedSize(horizontal: false, vertical: true)
                        .accessibilityAddTraits(.isHeader)
                        .accessibilityIdentifier("consent-title")
                    Text(L10n.consentMission)
                        .foregroundStyle(Theme.textPrimary)
                        .fixedSize(horizontal: false, vertical: true)
                        .accessibilityIdentifier("consent-mission")
                    VStack(alignment: .leading, spacing: 14) {
                        line(L10n.consentLineAddTitle, L10n.consentLineAddBody, identifier: "consent-line-add")
                        line(L10n.consentLineShelfTitle, L10n.consentLineShelfBody, identifier: "consent-line-shelf")
                        line(L10n.consentLineWhoTitle, L10n.consentLineWhoBody, identifier: "consent-line-who")
                        line(L10n.consentLineUseTitle, L10n.consentLineUseBody, identifier: "consent-line-use")
                        line(L10n.consentLineChangeTitle, L10n.consentLineChangeBody, identifier: "consent-line-change")
                    }
                    VStack(alignment: .leading, spacing: 4) {
                        ForEach(ConsentBox.allCases, id: \.self) { box in
                            ConsentBoxRow(box: box, isTicked: model.isTicked(box)) {
                                model.toggle(box)
                            }
                        }
                    }
                    Text(L10n.consentNoteAllThree)
                        .font(.footnote)
                        .secondaryText()
                        .fixedSize(horizontal: false, vertical: true)
                        .accessibilityIdentifier("consent-note-all-three")
                    VStack(alignment: .leading, spacing: 8) {
                        Toggle(isOn: $model.offers) {
                            Text(L10n.consentOffersSwitch)
                                .fixedSize(horizontal: false, vertical: true)
                        }
                        .tint(Theme.accent)
                        .minimumTapTarget()
                        .accessibilityIdentifier("consent-offers")
                        Text(L10n.consentOffersDealsNote)
                            .font(.footnote)
                            .secondaryText()
                            .fixedSize(horizontal: false, vertical: true)
                            .accessibilityIdentifier("consent-offers-deals-note")
                        Text(L10n.consentOffersNote)
                            .font(.footnote)
                            .secondaryText()
                            .fixedSize(horizontal: false, vertical: true)
                            .accessibilityIdentifier("consent-offers-note")
                    }
                }
                .frame(maxWidth: .infinity, alignment: .leading)
                .themeCardPanel()
            }
            .frame(maxWidth: ThemeBlockMetrics.readableWidth + 2 * ThemeBlockMetrics.screenPadding)
            .frame(maxWidth: .infinity)
            .padding()
        }
        .marbleScreen()
        .accessibilityIdentifier("consent")
        .safeAreaInset(edge: .bottom) {
            controls
        }
    }

    /// One explanation line: its title and its text read as one element.
    private func line(_ title: LocalizedStringKey, _ body: LocalizedStringKey, identifier: String) -> some View {
        VStack(alignment: .leading, spacing: 2) {
            Text(title)
                .font(.subheadline.weight(.semibold))
                .foregroundStyle(Theme.textPrimary)
            Text(body)
                .foregroundStyle(Theme.textPrimary)
        }
        .fixedSize(horizontal: false, vertical: true)
        .frame(maxWidth: .infinity, alignment: .leading)
        .accessibilityElement(children: .combine)
        .accessibilityIdentifier(identifier)
    }

    private var controls: some View {
        VStack(spacing: 12) {
            if saveFailed {
                Label {
                    Text(L10n.consentSaveFailed)
                } icon: {
                    ThemeGlyph(Theme.Icon.warning)
                        .accessibilityHidden(true)
                }
                .foregroundStyle(Theme.errorText)
                .accessibilityIdentifier("consent-save-failed")
            }
            Button {
                onContinue()
            } label: {
                ThemePillLabel(kind: .amber, title: L10n.consentButtonContinue)
            }
            .buttonStyle(.titlePill(.amber))
            .disabled(!model.canContinue)
            .accessibilityIdentifier("consent-continue")
        }
        .padding()
        // A solid colour: the contrast audit measures against what shows through a material.
        .background(Theme.listBackground)
    }
}

/// One box of the consent screen: a tappable control with its own sentence, at least 44 points high. VoiceOver reads the
/// sentence and its state ("Ticked" or "Not ticked"); the picture of the box is decoration.
struct ConsentBoxRow: View {
    let box: ConsentBox
    let isTicked: Bool
    let toggle: () -> Void

    var body: some View {
        Button(action: toggle) {
            HStack(alignment: .top, spacing: 12) {
                Image(systemName: isTicked ? "checkmark.square.fill" : "square")
                    .font(.title3)
                    .foregroundStyle(Theme.accent)
                    .padding(.top, 2)
                    .accessibilityHidden(true)
                Text(text)
                    .foregroundStyle(Theme.textPrimary)
                    .multilineTextAlignment(.leading)
                    .fixedSize(horizontal: false, vertical: true)
                    .frame(maxWidth: .infinity, alignment: .leading)
            }
            .frame(minHeight: 44)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityElement(children: .combine)
        .accessibilityAddTraits(.isToggle)
        .accessibilityValue(Text(isTicked ? L10n.consentBoxTicked : L10n.consentBoxNotTicked))
        .accessibilityHint(Text(L10n.consentBoxHint))
        .accessibilityIdentifier(identifier)
    }

    private var text: LocalizedStringKey {
        switch box {
        case .community: L10n.consentBoxCommunity
        case .shelf: L10n.consentBoxShelf
        case .roasters: L10n.consentBoxRoasters
        }
    }

    /// The identifier of the box, also used by the UI tests.
    var identifier: String {
        switch box {
        case .community: "consent-box-community"
        case .shelf: "consent-box-shelf"
        case .roasters: "consent-box-roasters"
        }
    }
}
