# 0119 Account deletion revokes the Sign in with Apple tokens

- Status: accepted (owner, 2026-12-24: the field); built from M6-T5 on
- Date: 2026-12-24
- Decided by: owner (the app may send Apple's one-time code to the API as machine data); lead under ADR 0014 (the flow; no fixed cost)
- Task: M6-T4, built by M6-T5 to M6-T7
- Read with: ADR 0015 (the Apple key in Parameter Store), ADR 0017 (account deletion), ADR 0031 (the app's side)

## Context

Apple's App Review guideline 5.1.1(v) asks an app with Sign in with Apple to revoke Apple's tokens when the account is deleted. `DELETE /account` removes the Cognito user and calls nothing at Apple. Cognito keeps Apple's tokens to itself. The way to get a token to revoke is to ask Apple for a fresh authorization in the app and send its one-time code to the server.

## Decision

1. **The owner's decision.** The code is machine data, like Apple's signed purchase payload: it has a length limit and a fixed character pattern, nobody types it, and it is **no free-text exception** and gets no register entry. It is used once and is never stored or logged.
2. **The field (contract 0.57.0).** `DELETE /account` takes the optional request header `Apple-Authorization-Code` (component `AppleAuthorizationCode`, `^[A-Za-z0-9._-]{1,1024}$`). A header, not a body: the contract lint refuses a body on DELETE and stays as it is. Builds without it delete as before.
3. **A bad value is ignored.** A value outside the pattern or the limit is treated as absent. It is never a 400: nothing about Apple may block a deletion.
4. **The flow.** The server signs a client secret (ES256 JWT) with the stage's `.p8` key, exchanges the code at `https://appleid.apple.com/auth/token`, and sends the returned refresh token to `https://appleid.apple.com/auth/revoke`. The client id is the one the code was issued to: the app's bundle id `app.cupmark.Cupmark`, not the web sign-in's Services ID. It runs in the deletion request, after the data and the deletion log, and before the Cognito user is deleted. Nothing of the code, the secret or Apple's answer is stored, logged, audited, exported or returned.
5. **Apple unreachable, slow or refusing.** Deletion still completes and answers 204. All Apple calls of one request share a short deadline (3 seconds proposed, inside the function's 10). The failure is logged with a fixed id only. There is no queue and no later retry, because that would mean keeping the code or a token. The person can still remove the app under "Sign in with Apple" in their Apple Account.
6. **Cost.** No new resource with a fixed monthly fee: the key stays the SSM SecureString `/cupmark/<stage>/apple-sign-in-key` (ADR 0015), never Secrets Manager. The deletion function gets `ssm:GetParameter` on that parameter only.
7. **The app.** At deletion it asks Apple for an authorization and sends the code. If the sheet is cancelled or fails, or the code does not fit the pattern, the app deletes without the header. The code is not kept for a later attempt: a retry after a 500 may send the same code again, and Apple refusing it is harmless.

## Alternatives

- **A request body on DELETE:** needs two lint rules loosened.
- **A separate revoke route before the deletion:** a second request and a second route for the same act.
- **Storing Apple's tokens at sign-in:** Cognito does the sign-in and does not hand them out; storing them would keep a credential for every account.
- **Leaving it to the person:** does not meet the guideline.

## Consequences

- The app needs the native Sign in with Apple capability on its App ID (today it signs in through Cognito's web page). This is a provisioning step for the owner (M6-T7).
- To check on a phone (M6-T7): that the existing key may act for the bundle id, and that after deletion the app is gone from the Apple Account's "Sign in with Apple" list although the sign-in went through the Services ID.
- The App Privacy and privacy policy work lists the code as data sent to the server and on to Apple, used once and not kept.

## Accepted limits (lead, 2026-12-24, from the review)

- The server does not check that the code belongs to the caller's own Apple account. Using another person's code needs a fresh, single-use code for this app; the worst outcome is that their Apple authorization for the app ends. Comparing the id token's subject with the Cognito user name would close this and may be added later.
- The Apple step adds up to 3 s inside the function's timeout. For a very large account the request could time out; the retry finishes the deletion, but Apple refuses the used code, so the revocation is then lost.
