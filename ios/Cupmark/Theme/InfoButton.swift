import SwiftUI

/// The one component for an explanation that is longer than two small lines (M2-T109): a small info icon, and the full
/// text in an overlay that opens on a tap and closes on a tap outside it. Used in the place of a footer, a hint or a
/// sub-line, so the screen stays calm and every explanation looks and works the same.
///
/// Not for a text the law requires to be visible (the paywall's renewal and cancellation terms, the consent text):
/// those stay on the screen (`scripts/check-ios-strings.mjs` keeps the list and checks the rest).
///
/// - The icon is 44 x 44 points, has the label "More about <section>" and a hint, and an identifier of the caller's.
/// - The overlay is a popover that grows with the text and scrolls; at the accessibility text sizes it is a sheet, so
///   it has the whole width. It has a "Close" button as well as the tap outside, which VoiceOver and Full Keyboard
///   Access use. The text is selectable by VoiceOver like any other. Strings stay in the catalogue; nothing is typed.
/// - Identifiers: the icon is `<identifier>`, the overlay's text `<identifier>-text`, its button `<identifier>-close`.
struct InfoButton: View {
    let text: LocalizedStringKey
    let identifier: String
    /// The title of the section the icon explains; VoiceOver says "More about <section>" (M2-T115).
    let section: LocalizedStringKey
    @State private var isShowing = false
    @Environment(\.dynamicTypeSize) private var dynamicTypeSize

    init(_ text: LocalizedStringKey, identifier: String, section: LocalizedStringKey) {
        self.text = text
        self.identifier = identifier
        self.section = section
    }

    var body: some View {
        Button {
            isShowing = true
        } label: {
            Image(systemName: "info.circle")
                .font(.body)
                .foregroundStyle(Theme.accent)
                .frame(minWidth: 44, minHeight: 44)
                .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityLabel(L10n.infoLabel(section: section))
        .accessibilityHint(Text(L10n.infoHint))
        .accessibilityIdentifier(identifier)
        .popover(isPresented: $isShowing) {
            InfoOverlay(text: text, identifier: identifier) {
                isShowing = false
            }
            // A bubble where it fits; a sheet at the accessibility sizes, where the text needs the width.
            .presentationCompactAdaptation(dynamicTypeSize.isAccessibilitySize ? .sheet : .popover)
        }
    }
}

/// The text of an `InfoButton` in its overlay, with a Close button.
private struct InfoOverlay: View {
    let text: LocalizedStringKey
    let identifier: String
    let close: () -> Void

    var body: some View {
        VStack(alignment: .trailing, spacing: 0) {
            Button {
                close()
            } label: {
                Text(L10n.infoClose)
                    .font(.body.weight(.semibold))
                    .foregroundStyle(Theme.accent)
                    .frame(minWidth: 44, minHeight: 44)
                    .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .accessibilityIdentifier("\(identifier)-close")
            ScrollView {
                Text(text)
                    .font(.callout)
                    .foregroundStyle(Theme.textPrimary)
                    .fixedSize(horizontal: false, vertical: true)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .accessibilityIdentifier("\(identifier)-text")
            }
        }
        .padding(.horizontal, 16)
        .padding(.bottom, 12)
        .frame(minWidth: 280, idealWidth: 340, maxWidth: 400)
        .presentationBackground(Theme.surface)
        .accessibilityAddTraits(.isModal)
    }
}

/// An explanation in the place of a footer: the info icon alone, on the leading edge (`InfoButton`). For the
/// `footer:` of a `Section`.
struct InfoNote: View {
    let text: LocalizedStringKey
    let identifier: String
    let section: LocalizedStringKey

    init(_ text: LocalizedStringKey, identifier: String, section: LocalizedStringKey) {
        self.text = text
        self.identifier = identifier
        self.section = section
    }

    var body: some View {
        HStack {
            InfoButton(text, identifier: identifier, section: section)
            Spacer(minLength: 0)
        }
        .textCase(nil)
    }
}

/// The text and identifier of an `InfoButton` that sits at the trailing end of a section header (M2-T114): the one
/// placement rule is that an explanation icon is inside what it explains, in the header of its section or in its row,
/// never alone under a card. Passed to `ThemeFormHeader(info:)` and `ThemeBeanFormHeader(info:)`.
struct InfoSpec {
    let text: LocalizedStringKey
    let identifier: String

    init(_ text: LocalizedStringKey, identifier: String) {
        self.text = text
        self.identifier = identifier
    }
}

/// The trailing view of a header: the info icon, or nothing. On the dark plate of a header the icon is drawn in the
/// accent colour of the other header controls (the chevron of `CollapsibleSectionHeader`).
struct HeaderInfoButton: View {
    let spec: InfoSpec?
    /// The header's own title, which the icon's VoiceOver label names.
    let section: LocalizedStringKey

    var body: some View {
        if let spec {
            InfoButton(spec.text, identifier: spec.identifier, section: section)
        }
    }
}

/// The info icon as the last row of a card, for a section with no header to carry it (M2-T114): inside the card it
/// explains, on the leading edge, never under the card.
struct InfoRow<Extra: View>: View {
    let text: LocalizedStringKey
    let identifier: String
    let section: LocalizedStringKey
    @ViewBuilder var extra: () -> Extra

    var body: some View {
        HStack(spacing: 0) {
            InfoButton(text, identifier: identifier, section: section)
            extra()
            Spacer(minLength: 0)
        }
    }
}

extension InfoRow where Extra == EmptyView {
    init(_ text: LocalizedStringKey, identifier: String, section: LocalizedStringKey) {
        self.init(text: text, identifier: identifier, section: section) {
            EmptyView()
        }
    }
}
