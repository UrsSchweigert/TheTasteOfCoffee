import Foundation

extension API.Profile {
    /// What a client may write to its profile and compares with the server's: locale and consent,
    /// without the entitlement the server computes on every read (ADR 0046). `PUT /profile` sends
    /// this, since the contract's `ProfileInput` is strict and has no entitlement field.
    var input: API.ProfileInput {
        API.ProfileInput(locale: locale, consent: consent)
    }
}
