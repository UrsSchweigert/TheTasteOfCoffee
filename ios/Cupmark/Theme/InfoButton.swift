import SwiftUI

/// The one component for an explanation that is longer than two small lines (M2-T109): a small info icon, and the full
/// text in an overlay that opens on a tap and closes on a tap outside it. Used in the place of a footer, a hint or a
/// sub-line, so the screen stays calm and every explanation looks and works the same.
///
/// Not for a text the law requires to be visible (the paywall's renewal and cancellation terms, the consent text):
/// those stay on the screen (`scripts/check-ios-strings.mjs` keeps the list and checks the rest). Onboarding's consent
/// screen is layered (M14-T21, owner 2026-12-07): three short lines stay on the screen and the full text is behind one.
///
/// - The icon is 44 x 44 points, has the label "More about <subject>" and a hint, and an identifier of the caller's.
/// - The overlay is a popover that grows with the text and scrolls; at the accessibility text sizes it is a sheet, so
///   it has the whole width. It has a "Close" button as well as the tap outside, which VoiceOver and Full Keyboard
///   Access use. The text is selectable by VoiceOver like any other. Strings stay in the catalogue; nothing is typed.
/// - Identifiers: the icon is `<identifier>`, the overlay's text `<identifier>-text`, its button `<identifier>-close`.
struct InfoButton: View {
    let text: Text
    let identifier: String
    /// What the icon explains, in words that are on the screen: the header or the row it sits in (M2-T115, M2-T122).
    /// VoiceOver says "More about <subject>".
    let subject: LocalizedStringKey
    /// Further paragraphs under `text` (M2-T183): notes that stood on the screen and moved behind the icon.
    let more: [Text]
    @State private var isShowing = false
    @Environment(\.dynamicTypeSize) private var dynamicTypeSize

    init(_ text: LocalizedStringKey, identifier: String, subject: LocalizedStringKey, more: [LocalizedStringKey] = []) {
        self.text = Text(text)
        self.identifier = identifier
        self.subject = subject
        self.more = more.map { Text($0) }
    }

    /// For a text that is already in the reader's language and is not a key of the main catalogue (M7-T114: the
    /// explanation of a vocabulary value, from its own table). Shown as it is.
    init(verbatim text: String, identifier: String, subject: LocalizedStringKey) {
        self.text = Text(verbatim: text)
        self.identifier = identifier
        self.subject = subject
        self.more = []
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
        .accessibilityLabel(L10n.infoLabel(subject: subject))
        .accessibilityHint(Text(L10n.infoHint))
        .accessibilityIdentifier(identifier)
        .popover(isPresented: $isShowing) {
            InfoOverlay(text: text, more: more, identifier: identifier) {
                isShowing = false
            }
            // A bubble where it fits; a sheet at the accessibility sizes, where the text needs the width.
            .presentationCompactAdaptation(dynamicTypeSize.isAccessibilitySize ? .sheet : .popover)
        }
    }
}

extension View {
    /// For a button that is off for a reason (M2-T147): it is drawn greyed out but stays tappable, and a tap
    /// shows `text` in the overlay of an `InfoButton` (identifiers `<identifier>-text` and
    /// `<identifier>-close`). The caller sets `isShowing` in the button's action instead of acting, and gives
    /// the button the reason as its accessibility value (`L10n.buttonOffValue`).
    func offReason(isShowing: Binding<Bool>, text: LocalizedStringKey, identifier: String) -> some View {
        modifier(OffReason(isShowing: isShowing, text: text, identifier: identifier))
    }
}

private struct OffReason: ViewModifier {
    @Binding var isShowing: Bool
    let text: LocalizedStringKey
    let identifier: String
    @Environment(\.dynamicTypeSize) private var dynamicTypeSize

    func body(content: Content) -> some View {
        content.popover(isPresented: $isShowing) {
            InfoOverlay(text: Text(text), identifier: identifier) {
                isShowing = false
            }
            .presentationCompactAdaptation(dynamicTypeSize.isAccessibilitySize ? .sheet : .popover)
        }
    }
}

/// The text of an `InfoButton` in its overlay, with a Close button. A popover takes its height from the text at the
/// overlay's ideal width, and on the smallest phone it is not much wider than 280 points: a wider ideal made it too
/// low and left the end of the text out of sight (M2-T147, M2-T162). So the ideal width is the least one.
private struct InfoOverlay: View {
    private static let width: CGFloat = 280

    let text: Text
    /// Further paragraphs under `text`; with any, VoiceOver and the UI tests read all of them as the one element
    /// `<identifier>-text`.
    var more: [Text] = []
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
                if more.isEmpty {
                    paragraph(text)
                        .accessibilityIdentifier("\(identifier)-text")
                } else {
                    VStack(alignment: .leading, spacing: 10) {
                        paragraph(text)
                        ForEach(Array(more.enumerated()), id: \.offset) { _, extra in
                            paragraph(extra)
                        }
                    }
                    .accessibilityElement(children: .combine)
                    .accessibilityIdentifier("\(identifier)-text")
                }
            }
        }
        .padding(.horizontal, 16)
        .padding(.bottom, 12)
        .frame(minWidth: Self.width, idealWidth: Self.width, maxWidth: 400)
        .presentationBackground(Theme.surface)
        .accessibilityAddTraits(.isModal)
    }

    private func paragraph(_ text: Text) -> some View {
        text
            .font(.callout)
            .foregroundStyle(Theme.textPrimary)
            .fixedSize(horizontal: false, vertical: true)
            .frame(maxWidth: .infinity, alignment: .leading)
    }
}

/// The text and identifier of an `InfoButton`. The one placement rule (M2-T114, M2-T116, M2-T122): an explanation
/// icon is in the header plate of what it explains (`ThemeFormHeader(info:)`, `ThemeBeanFormHeader(info:)`,
/// `CollapsibleFormSection(info:)`; in a header with a glyph it is to the glyph's right, M2-T120), or, where there is
/// no header (Settings, the describe screen, the rating's "use last"), at the right end of the row it explains
/// (`RowWithInfo`). It is never alone in a row.
struct InfoSpec {
    let text: LocalizedStringKey
    let identifier: String
    /// What the icon explains, where the header's own title does not say it: beside a second icon of the same
    /// header, which VoiceOver could not tell apart otherwise (M2-T163).
    let subject: LocalizedStringKey?
    /// Further paragraphs under `text` (M2-T183).
    let more: [LocalizedStringKey]

    init(_ text: LocalizedStringKey, identifier: String, subject: LocalizedStringKey? = nil, more: [LocalizedStringKey] = []) {
        self.text = text
        self.identifier = identifier
        self.subject = subject
        self.more = more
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
            InfoButton(spec.text, identifier: spec.identifier, subject: spec.subject ?? section, more: spec.more)
        }
    }
}

/// A row with the explanation icon at its right end (M2-T122): the row keeps its own taps, the icon takes its own.
/// A button given as the row needs `.ownTapInSharedRow()`, so that a tap on the list row is not both of them. With
/// no `info` it is the row alone.
struct RowWithInfo<Row: View>: View {
    let info: InfoSpec?
    /// The row's own title, which the icon's VoiceOver label names.
    let subject: LocalizedStringKey
    private let row: Row

    init(_ info: InfoSpec?, subject: LocalizedStringKey, @ViewBuilder row: () -> Row) {
        self.info = info
        self.subject = subject
        self.row = row()
    }

    var body: some View {
        HStack(alignment: .center, spacing: 4) {
            row
                .frame(maxWidth: .infinity, alignment: .leading)
            if let info {
                InfoButton(info.text, identifier: info.identifier, subject: subject, more: info.more)
            }
        }
    }
}

extension View {
    /// For a button that shares its list row with the info icon (`RowWithInfo`) or with a link (the bag row's Repeat): without a button style of its own,
    /// a tap anywhere in the row fires every button in it. `.borderless` is used for the hit area only; the button's
    /// label names its colours, frame and 44-point height itself.
    func ownTapInSharedRow() -> some View {
        buttonStyle(.borderless)
    }

    /// Marks a header plate as the frame an info icon must lie inside (M2-T116): a container element with the
    /// identifier `header-frame`, which the small-phone UI tests measure. Children keep their own elements.
    func headerFrame() -> some View {
        accessibilityElement(children: .contain)
            .accessibilityIdentifier("header-frame")
    }
}
