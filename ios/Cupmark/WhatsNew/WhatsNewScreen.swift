import SwiftUI

/// "What's new" (M7-T136): two to four short lines in plain words. It opens once after an update, as a sheet with a "Got
/// it" button, and from the row "What's new" in Settings, pushed there without the button. The lines are read as one
/// list; each line is a card row that wraps at every text size. Nothing is typed and nothing is sent.
///
/// Identifiers: `whats-new`, `whats-new-line`, `whats-new-close`.
struct WhatsNewScreen: View {
    let lines: [String]
    /// The "Got it" action of the sheet; nil where the screen is pushed from Settings.
    var onClose: (() -> Void)?

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 12) {
                ForEach(Array(lines.enumerated()), id: \.offset) { _, line in
                    HStack(alignment: .firstTextBaseline, spacing: 12) {
                        Image(systemName: "sparkle")
                            .foregroundStyle(Theme.accent)
                            .accessibilityHidden(true)
                        Text(verbatim: line)
                            .font(.body)
                            .foregroundStyle(Theme.textPrimary)
                            .multilineTextAlignment(.leading)
                            .fixedSize(horizontal: false, vertical: true)
                            .frame(maxWidth: .infinity, alignment: .leading)
                    }
                    .padding(14)
                    .themeCard(cornerRadius: 16)
                    .accessibilityElement(children: .combine)
                    .accessibilityIdentifier("whats-new-line")
                }
                if let onClose {
                    Button(action: onClose) {
                        Text(L10n.whatsNewGotIt)
                            .font(.headline)
                            .frame(maxWidth: .infinity)
                            .minimumTapTarget()
                    }
                    .buttonStyle(.borderedProminent)
                    .tint(Theme.accent)
                    .padding(.top, 8)
                    .accessibilityIdentifier("whats-new-close")
                }
            }
            .padding(16)
        }
        .marbleScreen()
        .navigationTitle(Text(L10n.whatsNewTitle))
        .navigationBarTitleDisplayMode(.inline)
        .accessibilityIdentifier("whats-new")
    }
}

/// The sheet over the home screen: the same screen in its own navigation stack, with "Got it".
struct WhatsNewSheet: View {
    let lines: [String]
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        NavigationStack {
            WhatsNewScreen(lines: lines) {
                dismiss()
            }
        }
    }
}
