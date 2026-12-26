import SwiftUI

/// The destination of the Settings row "Help build the coffee database". It reads the API client from the environment, so
/// no settings file touches it.
struct ContributorDestination: View {
    @Environment(\.apiClient) private var client

    var body: some View {
        ContributorScreen(client: client)
    }
}

/// "Help build the coffee database" (ADR 0060, ADR 0069 point 4): the account's contributor code, read-only, with what it
/// is for. Nothing is typed here (invariant 1). Opening it is the only thing in the app that asks for the code.
struct ContributorScreen: View {
    @State private var model: ContributorModel

    init(client: APIClient?) {
        _model = State(initialValue: ContributorModel(api: client))
    }

    var body: some View {
        List {
            content
        }
        .marbleScreen()
        .navigationTitle(Text(L10n.contributorTitle))
        .navigationBarTitleDisplayMode(.inline)
        .task {
            await model.load()
        }
    }

    @ViewBuilder
    private var content: some View {
        switch model.state {
        case .loading:
            Section {
                ProgressView {
                    Text(L10n.contributorLoading)
                }
                .frame(maxWidth: .infinity, minHeight: 44)
            }
            .surfaceRow()
        case .failed(.signInRequired):
            Section {
                Text(L10n.signInAgainMessage)
            }
            .surfaceRow()
        case .failed(let problem):
            ContributorProblemSection(message: ContributorTexts.message(for: problem)) {
                Task {
                    await model.load()
                }
            }
        case .loaded(let status):
            codeSection(status)
        }
    }

    private func codeSection(_ status: API.ContributorStatus) -> some View {
        Section {
            VStack(alignment: .leading, spacing: 4) {
                Text(L10n.contributorCodeLabel)
                    .font(.footnote)
                    .secondaryText()
                // Server-made code of 10 letters and digits; not translatable text.
                Text(verbatim: status.contributorCode)
                    .font(.title2.monospaced().weight(.semibold))
                    .foregroundStyle(Theme.textPrimary)
                    .textSelection(.enabled)
                    .accessibilityLabel(Text(verbatim: ContributorTexts.spoken(status.contributorCode)))
                    .accessibilityIdentifier("contributor-code")
            }
            .accessibilityElement(children: .contain)
            Text(L10n.contributorCodePurpose)
                .font(.footnote)
                .secondaryText()
                .fixedSize(horizontal: false, vertical: true)
        }
        .surfaceRow()
    }
}

/// A sentence about a failed call, with "Try Again".
struct ContributorProblemSection: View {
    let message: LocalizedStringKey
    let onRetry: @MainActor () -> Void

    var body: some View {
        Section {
            Text(message)
                .fixedSize(horizontal: false, vertical: true)
                .accessibilityIdentifier("contributor-problem")
            Button {
                onRetry()
            } label: {
                Text(L10n.lookupRetry)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .minimumTapTarget()
            }
            .buttonStyle(.borderless)
            .tint(Theme.accent)
            .accessibilityIdentifier("contributor-retry")
        }
        .surfaceRow()
    }
}

/// The sentences of the contributor screens.
enum ContributorTexts {
    /// The code letter by letter, so VoiceOver does not read it as a word.
    static func spoken(_ code: API.ContributorCode) -> String {
        code.map { String($0) }.formatted(.list(type: .and, width: .narrow))
    }

    static func message(for problem: ContributorProblem) -> LocalizedStringKey {
        switch problem {
        case .notAvailable: L10n.contributorProblemNotAvailable
        case .signInRequired: L10n.signInAgainMessage
        case .tooManyRequests: L10n.contributorProblemTooMany
        case .failed: L10n.contributorProblemFailed
        }
    }
}
