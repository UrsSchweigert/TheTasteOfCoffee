import SwiftUI

/// The AI usage terms (ADR 0114; texts `docs/design/lawyer-preview-texts.md`, keys `aiterms.*`): six items, one unticked box
/// and two buttons. In `ask` mode "Agree and continue" is disabled until the box is ticked and "Not now" closes the sheet
/// and leaves the coach off. In `review` mode (Settings, after the person agreed) the terms are only read and one button
/// closes them. Nothing here takes typed text. Identifiers: `aiterms`, `aiterms-title`, `aiterms-item-<name>`,
/// `aiterms-box`, `aiterms-agree`, `aiterms-notnow`, `aiterms-done`.
struct AITermsSheet: View {
    enum Mode: Equatable {
        /// The person has not agreed (or the terms are newer): the box and the two buttons.
        case ask
        /// The person has agreed: the terms to read, and "Done".
        case review
    }

    let mode: Mode
    /// "Agree and continue", enabled only with the box ticked.
    let agree: () -> Void
    /// "Not now" (ask) or "Done" (review).
    let close: () -> Void

    @State private var isTicked = false

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 16) {
                Text(L10n.aitermsTitle)
                    .themeTitle(.title2)
                    .fixedSize(horizontal: false, vertical: true)
                    .accessibilityAddTraits(.isHeader)
                    .accessibilityIdentifier("aiterms-title")
                item(L10n.aitermsWhatTitle, L10n.aitermsWhatBody, name: "what")
                item(L10n.aitermsCoffeeTitle, L10n.aitermsCoffeeBody, name: "coffee")
                item(L10n.aitermsPersonalTitle, L10n.aitermsPersonalBody, name: "personal")
                item(L10n.aitermsSentTitle, L10n.aitermsSentBody, name: "sent")
                item(L10n.aitermsCreditsTitle, L10n.aitermsCreditsBody, name: "credits")
                item(L10n.aitermsChoiceTitle, L10n.aitermsChoiceBody, name: "choice")
                switch mode {
                case .ask:
                    AITermsBoxRow(isTicked: isTicked) {
                        isTicked.toggle()
                    }
                    Button {
                        agree()
                    } label: {
                        ThemePillLabel(kind: .amber, title: L10n.aitermsButtonAgree)
                    }
                    .buttonStyle(.titlePill(.amber))
                    .disabled(!isTicked)
                    .accessibilityIdentifier("aiterms-agree")
                    Button {
                        close()
                    } label: {
                        ThemePillLabel(kind: .dark, title: L10n.aitermsButtonNotnow)
                    }
                    .buttonStyle(.titlePill(.dark))
                    .accessibilityIdentifier("aiterms-notnow")
                case .review:
                    Button {
                        close()
                    } label: {
                        ThemePillLabel(kind: .dark, title: L10n.aitermsButtonDone)
                    }
                    .buttonStyle(.titlePill(.dark))
                    .accessibilityIdentifier("aiterms-done")
                }
            }
            .padding(20)
        }
        .marbleScreen()
        .presentationDetents([.large])
        .accessibilityIdentifier("aiterms")
    }

    /// One item: its title and its text read as one element.
    private func item(_ title: LocalizedStringKey, _ body: LocalizedStringKey, name: String) -> some View {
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
        .accessibilityIdentifier("aiterms-item-\(name)")
    }
}

/// The one box of the terms: a tappable control with its sentence, at least 44 points high. VoiceOver reads the sentence
/// and its state ("Ticked" or "Not ticked"); the picture of the box is decoration.
struct AITermsBoxRow: View {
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
                Text(L10n.aitermsBox)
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
        .accessibilityIdentifier("aiterms-box")
    }
}

/// What the person sees after "Not now" and in Settings while the coach is off: the short note of the draft and the fixed
/// description of the features that are off (ADR 0114 points 2 and 3). It never says a function broke.
struct AITermsOffNote: View {
    let identifier: String

    var body: some View {
        VStack(alignment: .leading, spacing: 4) {
            Text(L10n.aitermsNotnowNote)
            Text(L10n.aitermsOffFeatures)
        }
        .font(.footnote)
        .foregroundStyle(Theme.textPrimary)
        .fixedSize(horizontal: false, vertical: true)
        .frame(maxWidth: .infinity, alignment: .leading)
        .accessibilityElement(children: .combine)
        .accessibilityIdentifier(identifier)
    }
}
