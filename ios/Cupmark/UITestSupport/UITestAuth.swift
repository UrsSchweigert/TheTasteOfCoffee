#if DEBUG
import Foundation

/// The sign-in of a UI-test launch (M2-T33): a real `AuthModel` and `AuthSession` on fakes, so
/// `RootView` and `AuthGate` run as in the app, without the Keychain, Cognito or the web sheet.
enum UITestAuth {
    /// A stage configuration of the dev shape with made-up ids. Only `RootView`'s check for a
    /// configured stage and the hosted UI's URLs use it; nothing is ever sent to it.
    static func stageConfig() -> StageConfig? {
        try? StageConfig(info: [
            StageConfig.InfoKey.stage.rawValue: "dev",
            StageConfig.InfoKey.hostedDomain.rawValue: "https://cupmark-dev.auth.eu-central-1.amazoncognito.com",
            StageConfig.InfoKey.appClientID.rawValue: "uitestclient",
            StageConfig.InfoKey.apiURL.rawValue: "https://uitest0000.execute-api.eu-central-1.amazonaws.com",
            StageConfig.InfoKey.redirectURL.rawValue: StageConfig.redirectURLString,
            StageConfig.InfoKey.signOutURL.rawValue: StageConfig.signOutURLString,
        ])
    }

    /// Signed in as `account`, or signed out for nil. Signing in again is cancelled at once, unless the launch says
    /// `UITestRootMode.signInSucceedsArgument`.
    static func model(config: StageConfig, signedInAs account: AccountID?) -> AuthModel {
        model(config: config, session: session(signedInAs: account))
    }

    /// The session of a launch (M19-T57): a real `AuthSession` on an in-memory credential and the fake token endpoint.
    static func session(signedInAs account: AccountID?) -> AuthSession {
        let credential = account.map { StoredCredential(refreshToken: "ui-test-refresh-token", accountID: $0) }
        return AuthSession(endpoint: UITestTokenEndpoint(), store: UITestCredentialStore(credential))
    }

    /// The model over `session`, so a launch can give the API client the same session.
    static func model(config: StageConfig, session: AuthSession) -> AuthModel {
        AuthModel(hostedUI: HostedUI(config: config), session: session, authenticator: UITestWebAuthenticator())
    }

    /// An id token of the shape the app reads (`IDTokenClaims`): header, payload with `sub`, signature. The app reads
    /// the `sub` only and verifies nothing; nothing here is a secret, and no server ever sees it.
    static func idToken(subject: String) -> String {
        func part(_ text: String) -> String {
            Data(text.utf8).base64EncodedString()
                .replacingOccurrences(of: "+", with: "-")
                .replacingOccurrences(of: "/", with: "_")
                .replacingOccurrences(of: "=", with: "")
        }
        return [part("{\"alg\":\"none\"}"), part("{\"sub\":\"\(subject)\"}"), "signature"].joined(separator: ".")
    }
}

/// The saved sign-in, in memory.
final class UITestCredentialStore: CredentialStore, @unchecked Sendable {
    private let lock = NSLock()
    private var credential: StoredCredential?

    init(_ credential: StoredCredential?) {
        self.credential = credential
    }

    func load() throws -> StoredCredential? {
        lock.withLock { credential }
    }

    func save(_ credential: StoredCredential) throws {
        lock.withLock { self.credential = credential }
    }

    func delete() throws {
        lock.withLock { credential = nil }
    }
}

/// Cognito's token endpoint, refusing every exchange and refresh. Signing out revokes nothing. Two launches of
/// `RootView` change it (M19-T57): `signInSucceedsArgument` redeems a code for the fixture account's tokens, and
/// `sessionExpiredArgument` answers every refresh with `invalid_grant`, as Cognito does for an ended session.
struct UITestTokenEndpoint: TokenEndpoint {
    func exchange(code: String, verifier: String) async throws -> TokenResponse {
        guard UITestRootMode.signInSucceeds else {
            throw AuthError.authorizationFailed
        }
        return TokenResponse(
            accessToken: "ui-test-access-token",
            idToken: UITestAuth.idToken(subject: UITestFixtures.subject),
            refreshToken: "ui-test-refresh-token",
            expiresIn: 3_600
        )
    }

    func refresh(refreshToken: String) async throws -> TokenResponse {
        if UITestRootMode.sessionExpired {
            throw AuthError.invalidGrant
        }
        throw AuthError.invalidResponse
    }

    func revoke(refreshToken: String) async throws {}
}

/// The web sheet, closed by the user before it opens; with `signInSucceedsArgument` it answers at once with the
/// callback of the app's redirect, carrying the request's own `state` and a made-up code.
struct UITestWebAuthenticator: WebAuthenticator {
    @MainActor
    func authenticate(url: URL, callbackScheme: String) async throws -> URL {
        guard UITestRootMode.signInSucceeds,
              let state = URLComponents(url: url, resolvingAgainstBaseURL: false)?.queryItems?.first(where: { $0.name == "state" })?.value,
              var callback = URLComponents(string: StageConfig.redirectURLString) else {
            throw AuthError.cancelled
        }
        callback.queryItems = [URLQueryItem(name: "code", value: "ui-test-code"), URLQueryItem(name: "state", value: state)]
        guard let result = callback.url else {
            throw AuthError.cancelled
        }
        return result
    }
}
#endif
