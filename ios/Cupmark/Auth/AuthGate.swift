import SwiftUI

/// Shows `content` only while someone is signed in (ADR 0020: no local-only mode), the
/// sign-in screen otherwise. Reads the `AuthModel` from the environment and passes the
/// signed-in `AccountID` to `content`, for the local store (M2-T15).
///
/// Sign-out is in Settings (`SettingsScreen`, M2-T51), not on any screen's toolbar.
///
/// While an account deletion runs (M2-T31, `AccountDeletionModel.isActive`), the signed-in
/// content is replaced by the deletion's progress, so nothing can be
/// changed and nobody signs out before the 204; signed out, the sign-in screen says that
/// signing in finishes the deletion.
struct AuthGate<Content: View>: View {
    @Environment(AuthModel.self) private var auth: AuthModel?
    @Environment(AccountDeletionModel.self) private var deletion: AccountDeletionModel?
    private let content: (AccountID) -> Content
    /// Set when the consent screen before sign-in was left in this run, so the sign-in screen follows at once.
    @State private var consentLeft = false

    init(@ViewBuilder content: @escaping (AccountID) -> Content) {
        self.content = content
    }

    var body: some View {
        Group {
            if let auth {
                gated(auth)
            } else {
                NotConfiguredView()
            }
        }
        .task {
            // The deletion record first, so a deletion that was running is shown, not the shelf.
            deletion?.load()
            await auth?.start()
            // A cold start signed out with a record (the server answered 204, the cleanup did
            // not finish) changes no account, so the modifier's resume would not run again.
            deletion?.resume()
        }
    }

    @ViewBuilder
    private func gated(_ auth: AuthModel) -> some View {
        switch auth.phase {
        case .restoring:
            ProgressView()
                .accessibilityLabel(Text(L10n.authRestoring))
        case .signedOut, .signingIn:
            if showsConsentBeforeSignIn {
                // The lawyer preview (ADR 0112 point 1): the screen comes before Sign in with Apple, and no sign-in
                // request is made until it is left.
                PreSignInConsentFlow(store: .standard) {
                    consentLeft = true
                }
            } else {
                SignInView(
                    isSigningIn: auth.phase == .signingIn,
                    failure: auth.failure,
                    finishesDeletion: deletion?.awaitsServerDeletion ?? false
                ) {
                    Task {
                        await auth.signIn()
                    }
                }
            }
        case .signedIn(let account):
            if let deletion, deletion.isActive {
                AccountDeletionProgressView(model: deletion)
            } else {
                signedIn(account, auth: auth)
            }
        }
    }

    /// Whether the consent screen shows before the sign-in screen: the build switch is on and the person has not left it
    /// on this phone (`ConsentFlowRules`).
    private var showsConsentBeforeSignIn: Bool {
        !consentLeft && ConsentFlowRules.showsBeforeSignIn(
            previewSwitch: .live,
            hasLeftScreen: PendingConsentStore.standard.hasLeftScreen,
            awaitsDeletion: deletion?.awaitsServerDeletion ?? false
        )
    }

    /// No sign-out control here (M2-T51): it lives in Settings, in the account section, so no
    /// screen's navigation bar carries one.
    private func signedIn(_ account: AccountID, auth: AuthModel) -> some View {
        content(account)
    }
}
