# 0049 Protocol lists and the notification route in the contract

- Status: accepted (contract-keeper, M4-T2; no invariant changes)
- Date: 2026-12-01
- Decided by: agent (contract-keeper)

## Context

ADR 0046 needs four closed lists in the API: the entitlement states, the subscription products, the sources of a subscription record and the App Store environments. The contract lint (ADR 0004) allows an enum only if it equals a list of the published vocabulary. Those lists are not coffee vocabulary: no user picks them, they have no labels, and they must not wait for a vocabulary version (the next one, v5, is M4-T6, and a vocabulary version raises `VocabularyVersion.maximum`, touches the backend loader and the app bundle). ADR 0046 also needs a second route without the token, `POST /apple/notifications`, which the lint, written for `GET /health` alone, rejected. Apple writes the body of that route, and names its one property `signedPayload`.

## Decision

- A string enum may carry `x-api-enum: <name>` instead of `x-vocabulary`. The names and ids are the constant `API_ENUMS` in `contracts/lib/openapi.mjs`, the only place that defines them; the lint fails if the enum differs in ids or order, or if a list is used by no schema. The generators carry the tag (zod: annotation; Swift: a plain `enum` in `API`). Ids follow the vocabulary rules (lowercase snake_case, stable, never reused; removing or renaming one is breaking and needs an ADR). No vocabulary version, no i18n labels. The lists are `entitlement_state`, `subscription_product`, `subscription_source`, `subscription_environment`. Environment ids are `sandbox` and `production`, so ids stay lowercase snake_case; the backend maps Apple's `Sandbox` and `Production`.
- `UNAUTHENTICATED_ROUTES` gains `POST /apple/notifications` with its own kind: `security: []`, no parameters, `200` (empty), `400`, `429`, a required JSON body that is exactly one property, whose string is bounded by an anchored compact-JWS pattern and a `maxLength`. The signed strings (`SignedTransaction`, `SignedNotification`) are not free text and need no free-text exception; a test pins them as the only strings with a JWS pattern.
- The backend zod generator allows exactly one camelCase property name, `signedPayload`, because Apple writes that body.
- `PUT /profile` takes the new `ProfileInput` (no entitlement field); `Profile` adds the optional read-only `entitlement`. Optional so the backend that computes it can follow without a breaking change.
- The product ids `explore_annual` and `explore_monthly` are placeholders until the owner creates the products (M4-T30).

## Alternatives

- **Vocabulary v5 for these lists.** Rejected: they are not coffee vocabulary, v5 belongs to M4-T6, and the lists would need labels nobody shows. Revisit if the app ever lets a user pick one.
- **Plain strings with a pattern for product and environment.** Rejected: the task and ADR 0046 want closed lists; a pattern would let an unknown product through.
- **A snake_case `signed_payload` in the notification body.** Rejected: Apple posts `signedPayload`, and a strict body would reject every real notification.

## The `subscription` sub-object

`Entitlement` carries an optional `subscription` object (product id, effective expiry, source, environment). It is the caller's own record and nothing about another user, and it holds no transaction id, revocation date or signed date. The paywall and Settings show the plan and the environment, and the four closed lists have to be bound to a schema somewhere because `API_ENUMS` fails a list that no schema uses. The `state` decides access: once a record is revoked or refunded, a future `expires_at` on it does not make the user subscribed (the backend computes `state`; M4-T8 may leave `subscription` out or cap `expires_at` in that case).

Review follow-ups for later tasks: key the zod generator's `signedPayload` allowance to `AppleNotificationRequest` and pin `SignedNotification` to that one reference; tighten the "only new string fields" test to a pinned list of every string schema without an enum or format; the Apple product ids that M4-T30 creates should equal the contract ids, or the map lives in `contracts/`, never in the backend.

## Consequences

- A new product id is a change of `API_ENUMS` and `openapi.yaml` (minor, additive). Environments, states and sources follow the same rule.
- Routes are contract only until M4-T10 (handlers) and M4-T17 (API Gateway routes); the router and infra route tests list them as contract only until then.

## Addendum 2026-12-01: the community and rankings routes (M4-T3)

- Decided by: agent (contract-keeper, lead's decisions under ADR 0014).
- **Lists five and six.** `community_status` (`ok`, `overall_only`, `not_enough_ratings`, `not_available`) and `ranking_status` (`ok`, `not_available`) are `x-api-enum` lists in `API_ENUMS`, on the rules above. A ranking page has its own list because it can never be `overall_only` or `not_enough_ratings`.
- **One object with a status, no `oneOf`.** The generators reject `oneOf`, so `Community` is one object with a required `status` and every other part optional. The server must send exactly the keys of the status: a test of M4-T11 pins the key set per status.
- **`verified` inside `overall_only`.** The give-to-get answer is the overall and the rater count, plus the `verified` boolean, so the app can label an unverified bean "not verified" (ADR 0046 point 3b). It says nothing about other users.
- **Intensity shares, not means.** ADR 0046 point 5 and the M4-T3 acceptance say "intensity means". This is a deliberate departure: the vocabulary has no numeric scale for `intensity_levels`, and the stored data holds a weighted count per level. The contract returns, per dimension, the share of each level (`IntensityShares`, keys from `intensity_levels`, values `Share`, whole percent), which matches what `readAggregate` can compute and invents no scale. Still no sum, count or weighted count.
- **One filter per ranking request.** The nightly rebuild stores one ranked list per single facet (`RankFacet`, ADR 0035 point 14), so `GET /rankings` takes at most one of the five filters; more than one is 400, none ranks all beans. `RankingItem.overall` is the bean's all-methods overall (`AGG#ALL`) for every facet, including the price band, and the order follows the stored list; no rebuild change. Blend, other and unknown origin, and other and unknown process or roast level, return an empty `ok` page.
- **`RankingPage.status`.** `ok`, or `not_available` when the stored list is older than `MAX_AGE_DAYS`, so a stale ranking is not mistaken for an empty one.
- **Forbidden names.** `findAggregateCounters` fails any property named `sum`, `count`, `weighted_count`, `sum_squares`, `sum_of_squares`, `weighted_sum`, `cups`, `brews` or ending in `_count`. The one served count is `raters`.
