import SwiftUI
import Observation

/// The text of the reason a person may type after rating a coaching conversation as not helpful (ADR 0117, the eleventh
/// exception to invariant 1). It lives in memory in this object only, for as long as the sheet is open: it is cleared
/// when the sheet ends and when the app goes to the background. It is never stored, restored, logged, counted in
/// analytics or exported by the phone; it goes into one request (`POST /coach/ratings`) and nowhere else.
@MainActor
@Observable
final class CoachRatingReasonDraft {
    static let maximumLength = 300
    /// From this many characters on, the counter is announced.
    static let nearLimit = 280

    private(set) var text = ""

    /// The number of characters as the contract counts them: Unicode code points, not graphemes.
    var count: Int { text.unicodeScalars.count }

    /// The reason to send, trimmed; nil when there is nothing to send.
    var usable: String? {
        // As the server's trim, which also takes U+FEFF off the ends.
        let trimmed = text.trimmingCharacters(in: .whitespacesAndNewlines.union(CharacterSet(charactersIn: "\u{FEFF}")))
        return trimmed.isEmpty || trimmed.unicodeScalars.count > Self.maximumLength ? nil : trimmed
    }

    /// Takes what the field now holds: every kind of line break becomes a new line, a tab a space, the other code points
    /// the server refuses are dropped, and the text stops at the limit, cut after the last whole code point that fits.
    func replace(with newValue: String) {
        let lines = newValue.replacingOccurrences(of: "\r\n", with: "\n")
        var kept = String.UnicodeScalarView()
        for scalar in lines.unicodeScalars {
            guard kept.count < Self.maximumLength else { break }
            switch scalar.value {
            case 0x0A, 0x0D, 0x2028, 0x2029:
                kept.append("\n")
            case 0x09:
                kept.append(" ")
            default:
                if !Self.isRefused(scalar) {
                    kept.append(scalar)
                }
            }
        }
        let clipped = String(kept)
        if clipped != text {
            text = clipped
        }
    }

    /// Nothing typed is kept once the app is not in front.
    func scenePhaseChanged(to phase: ScenePhase) {
        if phase != .active {
            clear()
        }
    }

    func clear() {
        if !text.isEmpty {
            text = ""
        }
    }

    /// What the server refuses besides new lines: controls, noncharacters and the bidirectional controls.
    private static func isRefused(_ scalar: Unicode.Scalar) -> Bool {
        let value = scalar.value
        return scalar.properties.generalCategory == .control || scalar.properties.isNoncharacterCodePoint
            || (0x202A...0x202E).contains(value) || (0x2066...0x2069).contains(value)
    }
}

/// The reason field: several lines, at most 300 characters with a counter, and the four notes on where the text goes. No
/// suggestions, no autocorrection, no autocapitalisation beyond the start of a sentence. At the accessibility text sizes
/// the notes stand above the field, so that the field and the buttons under it stay free above the keyboard.
/// This is the only file of the app that holds this text control (`contracts/free-text-exceptions.json`,
/// `coach_rating_reason`). Identifiers: `rating-reason`, `rating-reason-count`, `rating-reason-note-team`,
/// `rating-reason-note-community`, `rating-reason-note-personal`, `rating-reason-note-retention`.
struct CoachRatingReasonField: View {
    /// The text control, so the sheet can bring its top into view above the keyboard.
    static let fieldID = "coach-rating-reason-field"

    @Bindable var draft: CoachRatingReasonDraft
    let focus: FocusState<Bool>.Binding

    @Environment(\.dynamicTypeSize) private var dynamicTypeSize
    @ScaledMetric(relativeTo: .body) private var scaledHeight: CGFloat = 120

    /// The field grows with the text size, up to what still fits above the keyboard.
    private var fieldHeight: CGFloat { min(scaledHeight, 220) }

    /// What the field shows. It mirrors the draft and goes through the draft's limit.
    @State private var shown = ""

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            if dynamicTypeSize.isAccessibilitySize {
                notes
            }
            Text(L10n.coachFeedbackReasonLabel)
                .font(.subheadline.weight(.semibold))
                .foregroundStyle(Theme.textPrimary)
                .fixedSize(horizontal: false, vertical: true)
                .accessibilityHidden(true)
            TextEditor(text: $shown)
                .id(Self.fieldID)
                .focused(focus)
                .autocorrectionDisabled(true)
                .privacySensitive()
                .font(.body)
                .foregroundStyle(Theme.textPrimary)
                .scrollContentBackground(.hidden)
                .padding(8)
                .frame(height: max(fieldHeight, 120))
                .background(Theme.formBackground, in: RoundedRectangle(cornerRadius: 10, style: .continuous))
                .overlay {
                    RoundedRectangle(cornerRadius: 10, style: .continuous)
                        .strokeBorder(Theme.accent, lineWidth: 1)
                        .allowsHitTesting(false)
                }
                .accessibilityLabel(Text(L10n.coachFeedbackReasonLabel))
                .accessibilityHint(Text(L10n.coachFeedbackReasonHint))
                .accessibilityIdentifier("rating-reason")
            Text(verbatim: L10n.coachFeedbackReasonCount(draft.count.formatted(), CoachRatingReasonDraft.maximumLength.formatted()))
                .font(.footnote)
                .secondaryText()
                .fixedSize(horizontal: false, vertical: true)
                .accessibilityIdentifier("rating-reason-count")
            if !dynamicTypeSize.isAccessibilitySize {
                notes
            }
        }
        .onAppear { shown = draft.text }
        .onChange(of: shown) { _, typed in
            draft.replace(with: typed)
            if draft.text != typed {
                shown = draft.text
            }
        }
        .onChange(of: draft.text) { _, text in
            if shown != text {
                shown = text
            }
        }
        .onChange(of: draft.count) { _, count in
            guard count >= CoachRatingReasonDraft.nearLimit, count % 10 == 0 else { return }
            UIAccessibility.post(
                notification: .announcement,
                argument: L10n.coachFeedbackReasonCount(count.formatted(), CoachRatingReasonDraft.maximumLength.formatted())
            )
        }
    }

    private var notes: some View {
        VStack(alignment: .leading, spacing: 4) {
            note(L10n.coachFeedbackNoteTeam, identifier: "rating-reason-note-team")
            note(L10n.coachFeedbackNoteCommunity, identifier: "rating-reason-note-community")
            note(L10n.coachFeedbackNotePersonal, identifier: "rating-reason-note-personal")
            note(L10n.coachFeedbackNoteRetention, identifier: "rating-reason-note-retention")
        }
    }

    private func note(_ key: LocalizedStringKey, identifier: String) -> some View {
        Text(key)
            .font(.footnote)
            .secondaryText()
            .fixedSize(horizontal: false, vertical: true)
            .frame(maxWidth: .infinity, alignment: .leading)
            .accessibilityIdentifier(identifier)
    }
}
