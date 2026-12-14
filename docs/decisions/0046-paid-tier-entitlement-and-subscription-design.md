# 0046 The paid tier: entitlement states, the free and paid matrix, give-to-get and the subscription flow

- Status: accepted (the lead's design under ADR 0014; it builds on the owner's decisions of ADR 0039, 0043 and 0044; nothing in it adds cloud cost); superseded in part by ADR 0079 and ADR 0077 (see the dated lines below)
- Date: 2026-12-01
- Decided by: owner (prices, what is paid, the first-month trial: ADR 0039; the two typed-text exceptions: ADR 0043 and 0044); agent (lead) for everything else, as recommended in the M4 planning of 2026-11-30
- 2026-12-07: superseded in part by [ADR 0079](0079-minimum-of-3-distinct-raters.md): the minimum number of distinct raters is 3, not 5. The text below is unchanged.
- 2026-12-08: price superseded by [ADR 0077](0077-prices-3-99-a-month-29-99-a-year.md): 3.99 EUR a month and 29.99 EUR a year. The text below is unchanged.

## Context

M4 builds the paid tier. ADR 0039 fixed the prices, what is paid and a 30-day trial counted by the backend. docs/04 F4 says the mechanism of give-to-get is "decided in M4"; docs/05 (Subscriptions) has four sentences on StoreKit 2 and the notification route; docs/08 is the adopted plan and disagrees with ADR 0039 in places (below). The owner asked on 2026-11-27 for community numbers on the bag screen and the confirm-a-bag screen before the user has rated. Before any contract (M4-T2, T3) or code is written this ADR settles the states, the matrix, the rules of the read routes and the subscription flow. No code and no contract change are part of it.

Findings from the repository, checked on 2026-12-01:

- **Account creation time.** There is no account creation time in the contract or in the data the API already holds. The `Profile` of the contract has only `locale` and `consent`. The profile item `USER#<sub>` / `PROFILE` is written only by `PUT /profile` (`putProfile` in `backend/src/repository/repository.ts`), with `createdAt = if_not_exists(createdAt, :now)`, so the item has a server-time `createdAt` that is set once, at the first write, and never changed by later writes. The item does not exist until that first write (`GET /profile` is 404, docs/05), and the first write is the end of onboarding (M2 onboarding task: a 404 starts onboarding, which ends with `PUT /profile`, through the outbox when offline). The Cognito sign-up date is not on the token and reading it would need an admin call per request; this was not checked against the Cognito documentation and is not used. So "account age" in ADR 0039 means the age of this `createdAt`: the time of the first successful `PUT /profile`, normally minutes after the first sign-in, later if the app was offline at the end of onboarding. This is accepted (point 1).
- **Price conflict.** ADR 0039 says 19.99 EUR a year and 2.99 EUR a month; docs/08 recommends 29.99 and 3.99 with a first-year offer of 19.99. ADR 0039 is the owner's decision and prevails for the launch build. No code reads a price (point 8).
- **Trial conflict.** docs/08 recommends no free trial at launch and lists "free trial" under "M4: do not build" (it means an App Store free trial). ADR 0039, later and decided by the owner, has the app-side 30-day trial without a card and no App Store introductory offer. ADR 0039 prevails; the "do not build" list of docs/08 still holds for the App Store trial.
- **Reference ranges.** docs/08 section 4 says reference recipes are "not part of the paid offer"; ADR 0034 point 8 and M4-T26 show the typical ranges inside the paid Explore screens, labelled reference, while the "Starting points" of M2-T47 stay free. This ADR follows ADR 0034 (point 3 of the matrix).

## Decision

### 1. Entitlement states and how each is computed

Four states, computed only on the server, from server time read once per request (never a client date; the user id comes from the token, invariant 3). The client never sends or sets an entitlement: the `Profile` returned by `GET /profile` carries it read-only, and `PUT /profile` has no field for it.

Evaluation order, first match wins:

1. `subscribed`: the profile item holds a subscription record that was written from a verified Apple transaction (point 7), whose `revoked_at` is unset and whose effective expiry is later than now. The effective expiry is the transaction's `expiresDate`, or the renewal's `gracePeriodExpiresDate` when that is later (the billing grace period that docs/08 asks the owner to switch on in App Store Connect). The record is product-agnostic, as docs/08 asks: `product_id` (a closed list in the contract), `expires_at`, `source` (a closed list, `apple_transaction` at launch), `environment`, `revoked_at`.
2. `trial`: not subscribed, the profile exists, and now is earlier than `createdAt` plus 30 days (30 x 24 hours, exact to the second; `trial_ends_on` is the UTC date of that instant, shown to the user as the last day). ADR 0039.
3. `expired`: not subscribed, not in trial, and the profile holds a subscription record (a lapsed, refunded or revoked subscriber).
4. `free`: everything else, including a user whose trial ended without a subscription and a user with no profile yet (no profile means no trial clock; such a user is still in onboarding and cannot reach a paid screen).

Consequences of the order: a subscriber within their first 30 days is `subscribed`; a user who subscribes, lapses and is older than 30 days is `expired`; `expired` and `free` are equal for access and differ only in the words the app shows (win-back or subscribe). Paid access means `trial` or `subscribed`.

The paid routes read the entitlement from the profile item on every call and compute the state (no cached state, no stored `trial` flag: a stored value could go stale and the trial needs no write). The app shows `Profile.entitlement` (state, `trial_ends_on`, `expires_on`) from `GET /profile`, which the app reads at launch and after a purchase. Device-only paid features (the private notes of ADR 0044) use the last entitlement the app read together with StoreKit 2's current entitlements; offline the device clock decides against the stored dates. This is the one place a client clock is used. It gates only a local feature with no server data behind it, and the owner accepted a device-side check for notes (ADR 0044) and a bypass by a determined user for local-only features (the same reasoning as the nearby list in the backlog). It never gates an API response.

### 2. The free and paid matrix

| Feature | free, `expired` | `trial`, `subscribed` |
| --- | --- | --- |
| Scan, shelf, brew, rate, recipes and starting points (M2-T47), own statistics, CSV export, offline, nearby roasters and coffee shops (ADR 0045), feedback (ADR 0043), account deletion | yes | yes |
| Give-to-get: the community overall and the number of raters of a bean the user has rated, when the bean has 5 raters | yes | yes (part of the full view) |
| Community numbers for any bean: overall, the eight criteria with mean and spread, intensities, buy-again share, flavour notes | no (teaser, point 4) | yes |
| Community markers per criterion on the bag screen and the rating form | no | yes |
| Community numbers on the bag screen and the confirm-a-bag screen before the user has rated | no (teaser) | yes |
| Method breakdown, top recipes (the community ranges), rankings with filters | no | yes |
| Reference ranges inside the Explore screens (ADR 0034 point 8, M4-T26), labelled reference | no | yes |
| Private notes (ADR 0044): add and edit | no | yes |
| Private notes: read and delete what is already written | yes | yes |
| Place averages (ADR 0039 point 1), when that idea is built | no | yes |

Rules:

- **A lapsed subscriber loses paid features only.** Nothing in the first rows moves behind the paywall, ever (docs/08). Own data, export, statistics, give-to-get, the nearby list and notes already written stay. A user whose trial ended without subscribing is in the same position. Notes written during the trial are kept, readable and deletable (ADR 0044 says the same for an ended subscription; this applies it to the trial).
- Placements (docs/08, ADR 0043) are not in the matrix: they are decided later and are not a reason to withhold aggregates.
- Aggregate rules do not change for trial users: five distinct raters (invariant 4).

### 3. The open points of the owner's requests of 2026-11-27

- **(a) Bag screen and confirm screen: paid.** ADR 0039 point 2 is confirmed as read there: both are paid features shown to `trial` and `subscribed` users. A free user sees the give-to-get teaser in their place. The owner's request is met for paid users: the numbers are on the bag screen as soon as it opens, before any rating.
- **(b) A user-added (unverified) bean gets community numbers.** The 5-rater rule is the only gate. The response says whether the bean is verified (a boolean in the answer), and the app labels an unverified bean "not verified" next to the numbers. The attribute-based rankings keep their own rule (ADR 0035 point 14): only operator-verified attributes are ranked. Accepted risk: a person could create an unverified bean and have it rated by five accounts of their own; the plausibility rules, the daily one-vote weights and the cap of ADR 0035 limit it, and the operator's review queue verifies or rejects the bean.
- **(c) The confirm screen reads by bean id, through the same route** as the bag screen (`GET /beans/{bean_id}/community`, M4-T3). When a lookup returns a bean that is already in the catalogue, the screen reads that id. A bean that is not in the catalogue yet (an Open Food Facts hit before `POST /beans`, ADR 0005) has no id and no raters, so the app shows "not enough ratings yet" without a request.
- **The rating form keeps "markers only after the user has set their own score"** (M2-T48), so a marker does not anchor the rating. The bag screen shows them at once.

### 4. Give-to-get, exactly

A user who is not `trial` or `subscribed` may read the community overall mean and the number of raters of a bean when both hold:

1. **The user has at least one rated brew of that bean in their own log.** The server derives this from the caller's own items (their shelf entries for the bean and their brews that reference those entries and carry a rating; the user id from the token, invariant 3). It reads no other user's items and stores no per-bean rater list (ADR 0035 point 14). It is never a client claim: no request field says "I rated this".
2. **The bean has at least 5 distinct raters** (invariant 4, through `readAggregate`).

It is not tied to consent: a user who rates and does not share still sees it (docs/08, GDPR Art. 7(4), App Review 5.1.1). One rated brew is enough (the threshold stays 1, docs/08). A shelf entry alone, or an unrated brew, does not unlock it, because that would let a user unlock without giving data. A removed brew counts nowhere (docs/04).

Outcomes of the community route for a user without paid access: the give-to-get condition 1 holds and the bean has 5 raters: the overall and the rater count only. Condition 1 holds and the bean has fewer than 5 raters: "not enough ratings" (no purchase prompt). Condition 1 does not hold: `403 entitlement_required`, whose body says nothing about the bean, so the response reveals nothing about whether data exists. The app shows the teaser from what it knows locally: "rate this coffee to see what the community thinks", plus a way to the paywall. The purchase prompt appears on a bean only where the user has just been shown that data exists (a locked outline of the full view under the overall), never at onboarding and never in the logging flow (docs/08).

### 5. What a paid read returns, and what it says when it has nothing

- **One read path.** Paid reads go only through `readAggregate` (`backend/src/repository/aggregate-read.ts`, ADR 0035 point 10, invariant 4). A structural test already fails if another file mentions the key builders; M4 routes use only that function.
- **Rounded means, spreads and shares only.** Means and spreads in points on the 0 to 10 scale, rounded to one decimal; buy-again as a share; intensities as per-level shares (contract 0.11.0); flavour notes as ids in rank order. Never a sum, a sum of squares, a weighted count or a number of cups. The one count that is served is the number of distinct raters of the item (F4 asks for "number of raters"; it counts users, never cups, so it does not reveal how many cups one user logged). It is served only when it is 5 or more. Accepted risk (M4-T11 review): the full view serves the all-ratings numbers next to per-method overalls that each need 5 raters, and rater counts change from night to night, so a determined paid user could roughly estimate one added rater's overall; the nightly rebuild, the weighting and the one-decimal rounding blur this, and the numbers are never an individual's.
- **"Not enough ratings yet".** When `readAggregate` returns `not_enough_raters` (the item is missing or has fewer than 5 raters) the route answers 200 with a typed status `not_enough_ratings` and no number at all, not even a count below 5.
- **A withheld part.** A part (buy-again, an intensity dimension, the notes, a recipe histogram) whose own distinct-rater count is below 5 is left out of the answer; the schema makes every such part optional. The response does not say which part was withheld or why; the app shows "not enough ratings yet" for an absent part.
- **"Not available".** When `readAggregate` returns `not_available` (the item is older than `MAX_AGE_DAYS`, ADR 0035 point 7a) the route answers 200 with a typed status `not_available`; the app says community numbers are not available right now. It is distinct from "not enough ratings".
- The answers are rebuilt nightly and up to a day old (ADR 0035); the app says so. Reference recipes are never read by any of these routes (ADR 0034, ADR 0035 point 11).

### 6. Entitlement is checked in one place per route

The route handler for every paid route calls one shared check that reads the profile, computes the state of point 1 and returns `403 entitlement_required` when the route is paid and the state is not `trial` or `subscribed`. The give-to-get exception of point 4 is the only exemption and lives in the community route. A test per paid route pins the 403 for `free` and `expired` and the 200 for `trial` and `subscribed`, with a fixed clock.

### 7. The subscription flow without a third-party SDK (invariant 7)

- **Purchase.** The app buys and restores through StoreKit 2 only. After a purchase, at launch, and when `Transaction.updates` yields a transaction, the app posts the signed transaction (the JWS string StoreKit gives the app) to an authenticated route (`POST /subscription/transactions`, M4-T2). The user id is the token's. The response is the new entitlement.
- **Verification on the server, with the platform crypto library.** The backend verifies the JWS with Node's `node:crypto` (no dependency): the header's certificate chain (`x5c`) must lead from the leaf through the intermediate to Apple's root certificate, which is Apple's public root (Apple Root CA - G3) kept in the repository as a public file and compared by its fingerprint to the value Apple publishes; each certificate must be valid at the verification time and each must be signed by the next; the leaf and intermediate must carry Apple's App Store signing extension identifiers; the ES256 signature of the JWS must verify with the leaf's key. The payload's `bundleId` must equal the app's bundle id (a stage constant). A payload that fails any check is rejected with 400 and never echoed. The exact extension object ids and the root's fingerprint are looked up in Apple's documentation by the backend task and pinned in tests; this ADR does not list them because they could not be checked in the session that wrote it.
- **No App Store Server API calls and no key.** The backend never calls Apple. A call needs an in-app purchase key (a credential, stop rule in CLAUDE.md) and sends data to a third party. The entitlement comes only from signed payloads Apple gave to the app or posted to the notification route. If a renewal notification is lost, the stored `expires_at` simply passes and the user reads as `expired` until the app posts the current transaction again, which it does at every launch. Accepted.
- **Notifications, version 2.** `POST /apple/notifications` is unauthenticated (security `[]`, like `/health`, ADR 0007) and accepts only a payload whose signature verifies as above. The signed transaction inside the notification (`signedTransactionInfo`, and the renewal info for the grace expiry) is verified the same way. The record is recomputed from the verified transaction fields (product id, `expiresDate`, `revocationDate`, grace expiry), not from the notification type, so a type the backend does not know cannot change an entitlement wrongly; types that carry no transaction change (for example a change of the renewal setting) are acknowledged and ignored. `REFUND` and `REVOKE` set `revoked_at` through the revocation date. The route answers 200 with an empty body for a verified payload, including one it ignores (a wrong bundle id or environment, an unknown user), so Apple does not retry what cannot succeed, and 400 for a bad signature. The signature check happens before any table access.
- **Which user.** A notification carries no user id. The first successful post of a transaction by an authenticated user writes a lookup item from the transaction's `originalTransactionId` to that user (a plain key lookup in the existing on-demand table, no index, no new resource); the notification route reads that item. The first account to post an `originalTransactionId` owns it: another account posting the same one gets 409. The lookup item and the subscription record are deleted with the account (account deletion, ADR 0017), and a notification for a missing lookup item is acknowledged and ignored. The user is told in the deletion text that deleting the account does not cancel the subscription at Apple.
- **Replay and ordering.** Every signed payload has a `signedDate`; a notification also has a `notificationUUID`. The record keeps the `signedDate` and the notification uuid of the last applied payload. A payload applies only if its `signedDate` is strictly later than the stored one, so a duplicate (same uuid) and an older payload change nothing: newest wins, applying twice equals applying once, and an older posted transaction cannot undo a later refund. A payload whose `signedDate` is more than 5 minutes ahead of server time is rejected (clock skew, the same figure as ADR 0035) so a future date cannot freeze the record. A refund that carries a revocation date is never undone by an older payload.
- **Environments.** Every payload carries `environment` (Sandbox or Production, a closed list). It is stored on the record and compared with a per-stage constant of accepted environments: `dev` accepts Sandbox only; `prod` accepts Production and Sandbox, because App Review and TestFlight purchase in the sandbox against the build that is under review. A payload from an environment the stage does not accept is acknowledged and ignored. The two are never merged: the sandbox and the production transactions of one person have different `originalTransactionId`s and so different records. (App Store Connect has separate notification URLs for the two environments; setting them is the owner's action in M4-T31.)
- **Products.** Two auto-renewing products in one subscription group, annual and monthly (docs/08, Apple recommends one group); their product ids are a closed list in the contract. The paywall shows the price from StoreKit (`Product.displayPrice`), so the app contains no price. The paywall carries the disclosures Apple requires and a "Manage subscription" link to the system sheet (docs/08, section 7).
- **Cost.** One API call per purchase, one per notification. A bean page (`GET /beans/{bean_id}/community`) reads the bean, the profile and `AGG#ALL`, and for the full view also up to 12 `AGG#METHOD#<method>` items (the method breakdown): at most 13 aggregate reads (eventually consistent) and 15 item reads in all (the bean and the profile are strongly consistent); a caller without paid access adds one strongly consistent Query of their own brews (give-to-get), usually one page, and a caller who does not qualify stops there with 403. (Updated in M4-T11; the first version said two item reads, which left out the bean check and the method breakdown.) A ranking page (`GET /rankings`, M4-T12) reads the profile, one Query of the newest `RANK#<facet>` item and up to `limit` (at most 100) `AGG#ALL` items, all pay per request (updated in M4-T12). No fixed-fee resource.

  Later option (M4-T17): `prod` accepts `Sandbox` as well as `Production` because App Review and TestFlight buy in the sandbox; if abuse shows up, `Sandbox` can be dropped from `prod` in `STAGE_SETTINGS` once review builds no longer need it.

### 8. Prices, trial and what is not built

- **Prices.** 19.99 EUR a year and 2.99 EUR a month (ADR 0039, the owner's decision of 2026-11-29). The docs/08 suggestion (29.99 and 3.99, first year 19.99) is not adopted for launch. Nothing reads a price, so changing a price later is an App Store Connect setting, and a new price point for existing subscribers follows Apple's consent rules (docs/08 notes that an increase can need the subscriber's agreement while a decrease applies automatically). The tasks that create the products (M4-T30) use the ADR 0039 prices.
- **Trial.** The app-side 30-day trial of ADR 0039, no App Store introductory offer, so no payment method is asked. An introductory offer could be added later next to it (Apple allows both).
- **Not built in M4** (docs/08, section 7, and the rejected list below): Family Sharing, lifetime, tip jar, an App Store free trial, roaster portal, affiliate links, any client event logging for the paywall, any payment path other than Apple In-App Purchase. Whether the subscription is offered in a storefront only after the coverage gate of docs/08 (200 beans with 5 raters, 30% of active users with 3 shelf beans with data) is a storefront-availability choice of the owner in M6; no code implements the gate.

## Alternatives

- **A third-party subscription service (RevenueCat or similar).** Rejected: invariant 7 (no third-party SDK for subscriptions) and ADR 0039; it would send user data to a third party.
- **Family Sharing at launch.** Rejected: once enabled for a subscription it cannot be switched off (docs/08), and the entitlement on the profile would need shared-member handling. Revisit after a year.
- **A lifetime purchase and a tip jar.** Not at launch; both are cheap to add because the record is product-agnostic. Revisit after 6 to 12 months of retention data (docs/08).
- **An App Store introductory offer instead of the app-side trial.** Rejected in ADR 0039: it asks for a payment method and converts unless cancelled.
- **Trial counted from the Cognito sign-up date.** Not used: it needs an admin call per request and was not checked; the profile's `createdAt` exists, is server time and is set once.
- **Trial counted from a new stored date or the first rating.** Rejected in ADR 0039 (a new stored date, easier to game).
- **Calling Apple's App Store Server API to refresh the state.** Rejected for M4: it needs a private key and a call to a third party; the signed payloads suffice (point 7).
- **Unlocking give-to-get by shelf entry alone, or by sharing ratings.** Rejected: the first lets a user unlock without giving data (docs/08); the second ties a benefit to consent.
- **A stored `trial` flag, or a cached entitlement state.** Rejected: it can go stale; the computation is a comparison on values that exist.
- **Showing the community overall on the bag and confirm screens to free users before they rate.** Rejected: it removes the give-to-get loop (ADR 0039 point 2, docs/08).
- **Serving the rater count in bands.** Not chosen; F4 and M4-T3 ask for the number. Revisit (docs/08, section 8, on differencing).

## Consequences

- M4-T2 adds the read-only `entitlement` object to `Profile` and the two subscription routes (and the 409 for an owned transaction and the closed lists of product ids, environments and sources); M4-T3 adds the community and rankings routes with the three outcomes of point 5; the backend tasks implement the check of point 6, the verification of point 7 and the give-to-get derivation of point 4; M4-T4's ADR must take number 0047.
- The trial clock is the first `PUT /profile`. A user who signs in and never finishes onboarding has no trial and no profile; a user who is offline at the end of onboarding starts the trial when the outbox delivers the write. Pre-launch accounts of the `prod` stage would carry an earlier clock; the dev stage (TestFlight, ADR 0023) is a different user pool, so testers' clocks do not carry over to `prod`.
- Abuse of the trial by a new account is accepted as in ADR 0039 (Sign in with Apple, one account per Apple ID); revisit with real numbers. Deleting an account and signing up again starts a new trial.
- A refund or expiry reaches the server only through a notification or the app's next post; the worst case is a subscriber shown as `expired` until the next launch, not a free subscription for ever, because the expiry date is stored.
- The root certificate and the app's bundle id are pinned in tests; a change of Apple's root is a code change.
- Revisit: the rater count in bands; Family Sharing, lifetime and tip jar after launch data; `appAccountToken` binding if transaction theft is seen; a coverage gate in code if the owner wants the app to enforce it; prices and regional price points with App Store Connect data; the trial length and abuse with the first numbers.

## Addendum (M4-T10, 2026-12-01): how the subscription routes settled the open details

- **Certificate validity** is checked at the server's time of the request, not at the payload's `signedDate`. A cached StoreKit JWS signed with a since-rotated leaf fails until the app posts a current one, which it does at every launch.
- **Statuses.** `POST /subscription/transactions` answers 400 for: a bad signature or chain, another bundle or environment, an unknown product, a type that is not a subscription, no expiry, a `signedDate` more than 5 minutes ahead (clock skew), a caller without a profile item (the record needs the profile's creation time and the update never creates the item; `no_profile`), and a revoked transaction of an original id the caller does not own or that is unknown. `POST /apple/notifications` answers 200 with no write for a verified payload that cannot apply (another bundle or environment, an inner transaction or renewal info of another environment or transaction, an unknown product, no transaction inside, a bad uuid, an unknown account, a replay, an older payload), and 400 for anything that does not verify or is signed more than 5 minutes ahead.
- **Revocation by the app.** A revoked transaction posted by an account that already owns its original id is applied (`revoked_at` set): it only lowers access. It never claims an id.
- **Newest wins after a revoke.** Ordering is Apple's `signedDate`, strictly later. A later payload without a revocation date replaces a revoked record; an older one never undoes it.
- **Grace period keeps.** The app re-posts the transaction as StoreKit has it, without the grace expiry a notification stored. For the same original transaction, when the new payload has no revocation and the stored record is not revoked, the app route keeps the later of the stored and the new `expires_at` (after a refund the new payload's own expiry stands). The write is conditional on the stored `signed_date` still being the one read, so a notification landing in between makes it conflict and repeat. The notification path is plain newest-wins: its expiry is the later of `expiresDate` and the grace expiry of that payload.
- **Known edge.** `signedDate` is compared across original transaction ids (a user who changes Apple ID and claims a second id): the record follows the newer payload, and a notification for the older id is then ignored as stale. The owner item of the older id stays until the account is deleted.

## Addendum (M4-T21, 2026-12-01): the app side of the subscription flow

- **When the app posts.** The store is bound to the signed-in account for the account's whole session (sign-in, a switch, sign-out and an account deletion's hold change it; a screen appearing never does). Each bind posts the unfinished transactions, then `Transaction.currentEntitlements` (each transaction once per pass), then the owed ids below; while bound it also posts every transaction `Transaction.updates` yields and the result of a purchase. It never posts the latest transaction of a product that is not a current entitlement (an old monthly after a change to annual).
- **Finish only after a final answer.** A transaction is finished after the API accepted it (200), or refused it for good: 409 (another account owns the original transaction) or a 400 once the account's profile is on the server. Error bodies are never read, so a 400 before the profile exists is taken as `no_profile` and retried, as are the transient failures (offline, 401, 429, 5xx, an undecodable answer). A refused transaction is not posted again by itself; the current entitlements are still posted at every launch, and refunds reach the server through the notifications.
- **Owed ids.** A transaction StoreKit does not give again (the refund of a finished transaction, which arrives once through the updates) is kept by its transaction id, never its payload, in the app's defaults (manifest reason CA92.1) until a final answer; the next pass finds it by id in `Transaction.all`, and drops it only when a complete read of that history lacks it (a read that stops early keeps it). The ids belong to the device's Apple ID, so account deletion does not clear them.
- **One account at a time.** A send is keyed by account and transaction; a second caller waits for the running send and shares its result. The answer is recorded only into the account still bound, so an answer that lands after a switch never enters another account's cache. The entitlement cache keeps a time with its answer and ignores an answer whose time is earlier, unless the kept time is ahead of the device clock: a `GET /profile` answer carries the start of its request, a post's answer the moment it arrived (the server's write is committed then, so a read that started later sees it). A 400 is judged by whether the profile was on the server when the post was sent.
- **Unverified.** A transaction StoreKit could not verify is not posted, not finished and not recorded (Apple's guidance is not to grant content for it); it never counts as paid.
- **Product ids.** The real ids `cupmpark_explore_yearly` and `cupmpark_explore_monthly` (set by the owner in App Store Connect, 2026-12-02, wired in M4-T30; in `infra/cdk.json` and `SubscriptionProductIDs.current`). The placeholder ids (`placeholder.explore.*`) remain for the local StoreKit configuration file, which sells them in the simulator and the tests only.
- **Revisit: `appAccountToken`.** Not set now. Without it the first Cupmark account to post a transaction owns it: if account A buys while offline, signs out and account B signs in on the device, B's post claims it and A's later post gets 409. Accepted for launch; revisit with the binding of the Revisit list above.

## Addendum (M4-T25, 2026-12-06): where Explore is entered

- **Explore is a row in Settings, under Statistics, for now** (lead's decision, ADR 0014). Reason: the title screen and the shelf stay free of paid entries, so the free logging flow shows no paid door. Revisit when the paid tier launches.
- **Reversed 2026-12-06 by [ADR 0070](0070-offered-coffees-explore-on-the-title-screen-and-roasters-near-me.md)** at the owner's request ("i want the explore that is now in settings as a section in the title screen"): Explore is a section of the title screen; the paid part keeps its locked state and paywall entry.

## Addendum (2026-12-10, ADR 0093): CoffeeDB is paid, curated deals are free

Owner decision of 2026-12-10, designed in [ADR 0093](0093-coffeedb-behind-the-subscription-and-curated-deals.md). The matrix of point 2 gains these rows (the rows above are not edited):

| Feature | free, `expired` | `trial`, `subscribed` |
| --- | --- | --- |
| Everything that reads CoffeeDB: the pick flow from CoffeeDB, browse roasters (the globe), the CoffeeDB roasters in "Roasters near you" and "More Artisans", the coffee page with its picture and the roaster's text, "Add to shelf" from CoffeeDB, "Highlight of the day", CoffeeDB-sourced offers | no (a locked teaser with no CoffeeDB data, never in the logging flow; the pick entry on the scanner is hidden) | yes |
| "Roasters near you" and "More Artisans" from Apple Maps (ADR 0045) | yes | yes |
| A coffee saved from CoffeeDB: its kept name, the bag, its brews and ratings | yes | yes |
| Describing a coffee with the manual pick lists | yes | yes |
| Curated deals (`operator_curated`) in the "Deals" list, and opt-in offers of ADR 0081 that are operator-curated | yes (built dark, behind the offers switch and the lawyer) | yes |

The check is point 6's, on every CoffeeDB route, after the CoffeeDB switch and before any cache read or CoffeeDB call; the answer is `403 entitlement_required` with no body.
