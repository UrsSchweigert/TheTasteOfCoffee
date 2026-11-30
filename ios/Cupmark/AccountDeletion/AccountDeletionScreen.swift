import SwiftUI

/// Settings, then Delete Account (M2-T31). Kept out of `Settings/`, like `ExportDestination`: it
/// reads the app's `AccountDeletionModel` from the environment, which holds the API client, so
/// no settings file ever touches the API (the profile goes through the outbox only). Without a
/// model (no configured stage) it shows the not-configured view.
struct AccountDeletionDestination: View {
    @Environment(AccountDeletionModel.self) private var deletion: AccountDeletionModel?

    var body: some View {
        if let deletion {
            AccountDeletionScreen(model: deletion)
        } else {
            NotConfiguredView()
        }
    }
}

/// The two confirmation steps, with buttons only (M2-T31). Both say what is deleted: the data,
/// the label photos of unverified beans, and the sign-in.
///
/// 1. This screen lists what goes and offers "Continue to Deletion".
/// 2. A confirmation dialog says it once more and offers "Delete Account", which starts the
///    deletion (`AccountDeletionModel.start()`); its Cancel keeps everything.
///
/// From the shelf: Settings, Delete Account, Continue to Deletion, Delete Account (4 taps).
struct AccountDeletionScreen: View {
    let model: AccountDeletionModel
    @State private var isConfirming = false

    var body: some View {
        List {
            Section {
                AccountDeletionItem(text: L10n.accountDeletionWhatData, icon: .art(Theme.Art.iconBeanAmber))
                AccountDeletionItem(text: L10n.accountDeletionWhatPhotos, icon: .art(Theme.Art.iconCupShot))
                // No sign-in picture in the art set (recorded gap): the SF Symbol stays.
                AccountDeletionItem(text: L10n.accountDeletionWhatSignIn, icon: .symbol("person.crop.circle.badge.xmark"))
            } header: {
                ThemeBeanFormHeader(title: L10n.accountDeletionWhatHeader)
            } footer: {
                Text(L10n.accountDeletionWhatFooter)
                    .sectionNotePlate()
            }
            .cardRow()
            Section {
                Button(role: .destructive) {
                    isConfirming = true
                } label: {
                    ThemePillLabel(kind: .dark, title: L10n.accountDeletionContinue)
                }
                .buttonStyle(.titlePill(.dark))
                .disabled(model.isActive)
                .accessibilityHint(Text(L10n.accountDeletionContinueHint))
                .accessibilityIdentifier("account-deletion-continue")
                if model.state == .couldNotStart {
                    Label {
                        Text(L10n.accountDeletionCouldNotStart)
                    } icon: {
                        Image(systemName: "exclamationmark.triangle")
                            .accessibilityHidden(true)
                    }
                    .foregroundStyle(Theme.errorText)
                }
            } footer: {
                Text(L10n.accountDeletionExportHint)
                    .sectionNotePlate()
            }
            .cardRow()
        }
        .listSectionSpacing(.compact)
        .marbleScreen()
        .navigationTitle(Text(L10n.accountDeletionTitle))
        .navigationBarTitleDisplayMode(.inline)
        .accessibilityIdentifier("account-deletion")
        .confirmationDialog(L10n.accountDeletionConfirmTitle, isPresented: $isConfirming, titleVisibility: .visible) {
            Button(role: .destructive) {
                model.start()
            } label: {
                Text(L10n.accountDeletionConfirm)
            }
            .accessibilityIdentifier("account-deletion-confirm")
        } message: {
            Text(L10n.accountDeletionConfirmMessage)
        }
    }
}

/// One thing that is deleted, with its icon.
private struct AccountDeletionItem: View {
    /// An art picture (drawn in the accent colour) or, where the art set has none, an SF Symbol.
    enum Icon {
        case art(String)
        case symbol(String)
    }

    let text: LocalizedStringKey
    let icon: Icon

    var body: some View {
        Label {
            Text(text)
        } icon: {
            switch icon {
            case .art(let name):
                ThemeRowIcon(icon: name)
            case .symbol(let name):
                Image(systemName: name)
                    .accessibilityHidden(true)
            }
        }
    }
}

/// Shown instead of every signed-in screen while a deletion runs (M2-T31), so nothing can be
/// changed or sent and there is no sign-out before the 204. It follows the model's state:
/// deleting, waiting to retry (with "Try Now"), sign in again (with "Sign In Again", which
/// renews the sign-in without signing out, and the warning about another account), the
/// confirmation for another or an unknown account ("Delete This Account" or "Sign Out",
/// ADR 0031), and a failed cleanup (with "Try Now").
struct AccountDeletionProgressView: View {
    let model: AccountDeletionModel
    @Environment(AuthModel.self) private var auth: AuthModel?

    var body: some View {
        ScrollView {
            // The bean badge is on the marble, above the card, like Sign in: amber on its plate over the
            // cream `Surface` card would be 3.2:1 in light mode (M2-T79b review).
            VStack(spacing: 24) {
                ThemeBeanBadge()
                VStack(spacing: 20) {
                    Text(L10n.accountDeletionProgressTitle)
                        .themeTitle(.title2)
                        .multilineTextAlignment(.center)
                        .accessibilityAddTraits(.isHeader)
                    status
                }
                // A card on the marble (M2-T79): the text is on `Surface`, never on the veins.
                .padding(ThemeBlockMetrics.cardPadding)
                .themeCard()
            }
            .padding(24)
            .frame(maxWidth: 480)
            .frame(maxWidth: .infinity)
        }
        .marbleScreen()
        .accessibilityIdentifier("account-deletion-progress")
    }

    @ViewBuilder
    private var status: some View {
        switch model.state {
        case .idle, .deleting, .couldNotStart:
            ProgressView()
                .accessibilityHidden(true)
            message(L10n.accountDeletionProgressMessage)
        case .waitingToRetry:
            message(L10n.accountDeletionRetrying)
            Button {
                model.resume()
            } label: {
                ThemePillLabel(kind: .dark, title: L10n.accountDeletionRetryNow)
            }
            .buttonStyle(.titlePill(.dark))
            .accessibilityIdentifier("account-deletion-retry")
        case .signInRequired:
            message(L10n.accountDeletionSignInRequired)
            // The same warning as the sign-in screen: which account a sign-in deletes.
            message(L10n.accountDeletionSignInNote)
            if let failure = model.signInAgainFailure {
                Text(failure.message)
                    .font(.callout)
                    .foregroundStyle(Theme.errorText)
                    .multilineTextAlignment(.center)
                    .accessibilityIdentifier("account-deletion-sign-in-failure")
            }
            Button {
                Task {
                    await model.signInAgain()
                }
            } label: {
                ThemePillLabel(kind: .amber, title: L10n.accountDeletionSignInAgain, showsProgress: auth?.isSigningInAgain ?? false)
            }
            .buttonStyle(.titlePill(.amber))
            .disabled(auth?.isSigningInAgain ?? false)
            .accessibilityIdentifier("account-deletion-sign-in-again")
        case .confirmDifferentAccount, .confirmUnreadableRecord:
            Image(systemName: "exclamationmark.triangle.fill")
                .font(.title)
                .foregroundStyle(Theme.errorText)
                .accessibilityHidden(true)
            Text(model.state == .confirmDifferentAccount ? L10n.accountDeletionDifferentAccountMessage : L10n.accountDeletionUnreadableRecordMessage)
                .font(.body)
                .multilineTextAlignment(.center)
                .accessibilityIdentifier("account-deletion-confirm-account")
            Button(role: .destructive) {
                model.deleteSignedInAccount()
            } label: {
                ThemePillLabel(kind: .dark, title: L10n.accountDeletionDeleteThisAccount)
            }
            .buttonStyle(.titlePill(.dark))
            .accessibilityHint(Text(L10n.accountDeletionDeleteThisAccountHint))
            .accessibilityIdentifier("account-deletion-delete-this-account")
            Button {
                Task {
                    await model.signOutOfSignedInAccount()
                }
            } label: {
                ThemePillLabel(kind: .amber, title: L10n.accountDeletionSignOutInstead)
            }
            .buttonStyle(.titlePill(.amber))
            .accessibilityHint(Text(L10n.accountDeletionSignOutInsteadHint))
            .accessibilityIdentifier("account-deletion-sign-out-instead")
        case .cleanupFailed:
            message(L10n.accountDeletionCleanupFailed)
            Button {
                model.resume()
            } label: {
                ThemePillLabel(kind: .dark, title: L10n.accountDeletionRetryNow)
            }
            .buttonStyle(.titlePill(.dark))
            .accessibilityIdentifier("account-deletion-retry")
        }
    }

    private func message(_ key: LocalizedStringKey) -> some View {
        Text(key)
            .font(.body)
            .secondaryText()
            .multilineTextAlignment(.center)
            .accessibilityIdentifier("account-deletion-status")
    }
}

/// Connects the app's `AccountDeletionModel` to the sign-in state (M2-T31): a recorded deletion
/// goes on at launch, after every change of the signed-in account (a new sign-in after the
/// token could not be refreshed) and when the app comes back to the foreground.
struct AccountDeletionModifier: ViewModifier {
    let deletion: AccountDeletionModel?
    let auth: AuthModel?
    @Environment(\.scenePhase) private var scenePhase

    func body(content: Content) -> some View {
        content
            .onChange(of: auth?.accountID, initial: true) { _, _ in
                deletion?.resume()
            }
            .onChange(of: scenePhase) { _, phase in
                if phase == .active {
                    deletion?.resume()
                }
            }
    }
}

extension View {
    /// Resumes a recorded account deletion (M2-T31).
    func accountDeletion(_ deletion: AccountDeletionModel?, auth: AuthModel?) -> some View {
        modifier(AccountDeletionModifier(deletion: deletion, auth: auth))
    }
}
