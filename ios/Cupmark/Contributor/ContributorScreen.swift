import SwiftUI

/// The destination of the Settings row "Help build the coffee database". It reads the API client from the environment, so
/// no settings file touches it.
struct ContributorDestination: View {
    let account: AccountID
    let store: AccountStore
    let vocabulary: VocabularyStore
    let language: VocabularyLanguage
    @Environment(\.apiClient) private var client

    var body: some View {
        ContributorScreen(context: client.map { client in
            ContributionContext(client: client, account: account, store: store, vocabulary: vocabulary, language: language)
        })
    }
}

/// "Help build the coffee database" (ADR 0060, ADR 0069 point 4): the account's contributor code, read-only, with what it
/// is for. With the role it asks once for the consent to publication; only after it can coffees be sent, and it can be
/// withdrawn at any time. Nothing is typed on this screen (invariant 1). Opening it is the only thing in the app that asks
/// for the code.
struct ContributorScreen: View {
    let context: ContributionContext?
    @State private var model: ContributorModel
    @State private var isConfirmingWithdrawal = false

    init(context: ContributionContext?) {
        self.context = context
        _model = State(initialValue: ContributorModel(api: context?.client))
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
            if model.asksForConsent {
                consentSection
            }
            if model.maySend {
                sendSection
            }
            if status.publicationConsent {
                withdrawSection
            }
        }
    }

    /// The text to agree to before anything can be sent (ADR 0069 point 4).
    private var consentSection: some View {
        Section {
            VStack(alignment: .leading, spacing: 8) {
                Text(L10n.contributorConsentTitle)
                    .font(.headline)
                    .accessibilityAddTraits(.isHeader)
                Text(L10n.contributorConsentPublished)
                Text(L10n.contributorConsentKept)
                Text(L10n.contributorConsentNever)
                Text(L10n.contributorConsentOwn)
            }
            .fixedSize(horizontal: false, vertical: true)
            .foregroundStyle(Theme.textPrimary)
            .accessibilityElement(children: .contain)
            .accessibilityIdentifier("contributor-consent-text")
            consentProblemRows(for: true)
            Button {
                Task {
                    await model.setConsent(true)
                }
            } label: {
                ThemePillLabel(kind: .amber, title: L10n.contributorConsentAgree, showsProgress: model.isSendingConsent)
            }
            .buttonStyle(.titlePill(.amber))
            .disabled(model.isSendingConsent)
            .accessibilityIdentifier("contributor-consent-agree")
        }
        .surfaceRow()
    }

    @ViewBuilder
    private var sendSection: some View {
        if let context {
            Section {
                Text(L10n.contributorReady)
                    .accessibilityIdentifier("contributor-ready")
                NavigationLink {
                    ContributionScanScreen(context: context)
                } label: {
                    Text(L10n.contributorStartScan)
                        .minimumTapTarget()
                }
                .accessibilityIdentifier("contributor-start-scan")
                NavigationLink {
                    ContributionBagScreen(context: context)
                } label: {
                    Text(L10n.contributorStartBag)
                        .minimumTapTarget()
                }
                .accessibilityIdentifier("contributor-start-bag")
            }
            .surfaceRow()
        }
    }

    private var withdrawSection: some View {
        Section {
            consentProblemRows(for: false)
            Button(role: .destructive) {
                isConfirmingWithdrawal = true
            } label: {
                Text(L10n.contributorWithdraw)
                    .foregroundStyle(Color.red)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .minimumTapTarget()
            }
            .disabled(model.isSendingConsent)
            .accessibilityIdentifier("contributor-withdraw")
            .alert(L10n.contributorWithdrawTitle, isPresented: $isConfirmingWithdrawal) {
                Button(L10n.commonCancel, role: .cancel) {}
                Button(role: .destructive) {
                    Task {
                        await model.setConsent(false)
                    }
                } label: {
                    Text(L10n.contributorWithdrawConfirm)
                }
            } message: {
                Text(L10n.contributorWithdrawMessage)
            }
        }
        .surfaceRow()
    }

    /// What went wrong with sending `given`, with "Try Again" (the same is sent again).
    @ViewBuilder
    private func consentProblemRows(for given: Bool) -> some View {
        if model.failedConsent == given, let problem = model.consentProblem {
            Text(ContributorTexts.message(for: problem))
                .foregroundStyle(Theme.errorText)
                .fixedSize(horizontal: false, vertical: true)
                .accessibilityIdentifier("contributor-consent-problem")
            Button {
                Task {
                    await model.setConsent(given)
                }
            } label: {
                Text(L10n.lookupRetry)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .minimumTapTarget()
            }
            .buttonStyle(.borderless)
            .tint(Theme.accent)
            .accessibilityIdentifier("contributor-consent-retry")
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
