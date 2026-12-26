import SwiftUI

/// The two typed fields of a trusted contributor's submission, a coffee's name and its maker (ADR 0060, ADR 0069 point 4,
/// the exception to invariant 1 that reaches the API). `scripts/check-no-free-text.sh` allows a `TextField` in exactly
/// this file of this directory, and only the contributor's entry screen uses it.
///
/// The text is held on screen while it is edited and goes only into the submission's `name` and `maker`: never into the
/// store, the outbox, a log or a file. One line each; a longer text is never cut, the counter says so and nothing is
/// sent until it fits.
///
/// Identifiers: `contributor-name`, `contributor-maker`, each with `-counter` and `-problem`.
struct ContributorTextFields: View {
    @Binding var name: String
    @Binding var maker: String
    /// False while a maker of the list was picked instead.
    var showsMaker = true

    var body: some View {
        field(
            text: $name, limit: ContributorTextRules.maxName, label: L10n.contributorFieldName,
            identifier: "contributor-name"
        )
        if showsMaker {
            field(
                text: $maker, limit: ContributorTextRules.maxMaker, label: L10n.contributorFieldMaker,
                identifier: "contributor-maker"
            )
        }
    }

    private func field(text: Binding<String>, limit: Int, label: LocalizedStringKey, identifier: String) -> some View {
        let count = ContributorTextRules.length(text.wrappedValue)
        let problem = ContributorTextRules.problem(text.wrappedValue, limit: limit)
        let counted = count.formatted(.number)
        let most = limit.formatted(.number)
        return VStack(alignment: .leading, spacing: 4) {
            Text(label)
                .font(.footnote)
                .secondaryText()
                .accessibilityHidden(true)
            TextField(label, text: text)
                .privacySensitive()
                .autocorrectionDisabled()
                .textInputAutocapitalization(.words)
                .submitLabel(.done)
                .foregroundStyle(Theme.textPrimary)
                .frame(minHeight: 44)
                .accessibilityLabel(Text(label))
                .accessibilityIdentifier(identifier)
            Text(verbatim: L10n.bagNameCounter(counted, most))
                .font(.footnote.monospacedDigit())
                .foregroundStyle(problem == .tooLong ? Theme.errorText : Theme.textSecondary)
                .frame(maxWidth: .infinity, alignment: .trailing)
                .accessibilityLabel(Text(L10n.bagNameCounterLabel))
                .accessibilityValue(Text(verbatim: L10n.bagNameCounterSpoken(counted, most)))
                .accessibilityIdentifier("\(identifier)-counter")
            if let problem {
                Text(problem == .tooLong ? L10n.contributorFieldTooLong : L10n.contributorFieldForbidden)
                    .font(.footnote)
                    .foregroundStyle(Theme.errorText)
                    .fixedSize(horizontal: false, vertical: true)
                    .accessibilityIdentifier("\(identifier)-problem")
            }
        }
    }
}
