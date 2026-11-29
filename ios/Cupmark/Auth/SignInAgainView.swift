import SwiftUI

/// Shown in the scan flow when the server refused the token, also after a refresh
/// (`APIError.unauthorized`, M2-T18): a sign-in message instead of a retry that would fail the
/// same way. "Sign In" signs out, like a sign-in-required stop of the sync engine
/// (`SyncHostModifier`), so `AuthGate` shows the sign-in screen with the note that the account
/// was deleted or its session ended (`AuthModel.Failure.signInRequired`). Nothing local is lost: the
/// account's store and outbox stay on the device (ADR 0025).
struct SignInAgainView: View {
    var body: some View {
        ThemeMessageCard(systemImage: "person.crop.circle.badge.exclamationmark", title: L10n.signInAgainTitle) {
            Text(L10n.signInAgainMessage)
        } actions: {
            SignInAgainButton(isPill: true)
        }
        .accessibilityIdentifier("sign-in-again")
    }
}

/// The button of `SignInAgainView`, also for forms that show the message in a section. On the
/// message card (`isPill`) it is the amber title pill; in a form it keeps the accent button.
struct SignInAgainButton: View {
    var isPill = false
    @Environment(AuthModel.self) private var auth: AuthModel?

    var body: some View {
        if isPill {
            Button {
                signIn()
            } label: {
                ThemePillLabel(kind: .amber, title: L10n.signInAgainButton)
            }
            .buttonStyle(.titlePill(.amber))
            .disabled(auth == nil)
            .accessibilityIdentifier("sign-in-again-button")
        } else {
            Button {
                signIn()
            } label: {
                Text(L10n.signInAgainButton)
            }
            .buttonStyle(.prominent)
            .disabled(auth == nil)
            .accessibilityIdentifier("sign-in-again-button")
        }
    }

    private func signIn() {
        Task {
            await auth?.signOut(reason: .signInRequired)
        }
    }
}
