#if DEBUG
import Foundation

/// The launches of the tests that start the app through `RootView` on the stub network (M19-T57). They add to the
/// `shelf`, `onboarding` and `sign-in` launches of `UITestLaunch`; without an argument below nothing changes.
///
/// - `-CupmarkUITestSignInSucceeds`: the fake web sheet answers with a callback and the token endpoint redeems the code,
///   so the real sign-in (`AuthModel.signIn`, `AuthSession.signIn`) ends signed in as the fixture account.
/// - `-CupmarkUITestSessionExpired`: the API client's tokens come from the real `AuthSession`, whose refresh is answered
///   with `invalid_grant`; the first request ends the session and `AuthGate` shows the sign-in screen with its note.
/// - `-CupmarkUITestOffline`: every request of the stub fails the way a phone without a connection does
///   (`URLError.notConnectedToInternet`), so the app shows what it holds locally.
///
/// Debug builds only, like all of `UITestSupport/`: a Release build has neither the arguments nor this code.
enum UITestRootMode {
    static let signInSucceedsArgument = "-CupmarkUITestSignInSucceeds"
    static let sessionExpiredArgument = "-CupmarkUITestSessionExpired"
    static let offlineArgument = "-CupmarkUITestOffline"

    static var signInSucceeds: Bool {
        ProcessInfo.processInfo.arguments.contains(signInSucceedsArgument)
    }

    static var sessionExpired: Bool {
        ProcessInfo.processInfo.arguments.contains(sessionExpiredArgument)
    }

    static var offline: Bool {
        ProcessInfo.processInfo.arguments.contains(offlineArgument)
    }
}
#endif
