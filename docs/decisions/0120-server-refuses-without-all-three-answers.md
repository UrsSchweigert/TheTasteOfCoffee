# 0120 The server refuses uploads and community reads without all three sharing answers

- Status: accepted (owner, 2026-12-25); contract 0.58.0
- Date: 2026-12-25
- Decided by: owner (refusal, 403 `consent_required`, cost accepted, the order below and older dev builds no longer sending); the list of operations and the client rules are the contract keeper's recommendation under ADR 0014
- Extends: ADR [0112](0112-voluntary-sharing-three-answers-local-only.md) point 4 (follow-up M22-F1)

## Context
In the preview only the app enforces local-only mode. A modified client can upload; the data counts nowhere. The owner wants the server to refuse too.

## Decision
1. **When.** Only while `/cupmark/<stage>/sharing-enabled` is on. Off (prod today): nothing changes and no profile is read for this. The switch cannot be read: 503, no body, nothing written (as `ProfileUnavailable`, contract 0.53.0); never a 403 and never a pass.
2. **Who.** A caller whose stored profile does not have `contribute_to_aggregates`, `contribute_shelf_statistics` and `contribute_roaster_talks` all true. No profile is a refusal. The user id is from the token; the read is strongly consistent, so the first upload after `PUT /profile` is not refused.
3. **Answer.** 403 with the body `{"code": "consent_required"}` (a closed enum, one value, as `CoachError`). A body is needed: the existing 403 `entitlement_required` has none, and the app must tell them apart. Nothing is read further, written, counted or stored for idempotency.
4. **Order of checks.** Token, rate limit, switch, consent, then entitlement and the route's own checks. A route's own CoffeeDB switch stays first.
5. **Refused writes** (they add to or change what others can see or count): `POST /beans`, `POST /beans/{bean_id}/label_photos`, `POST /label_photos/{photo_id}/complete`, `POST /shelf`, `PUT /shelf/{shelf_entry_id}`, `POST /brews`, `PUT /brews/{brew_id}`.
6. **Refused community reads:** `GET /beans/{bean_id}/community`, `GET /beans/{bean_id}/recipes/top`, `GET /rankings`, `GET /shelf_community`.
7. **Never refused:** every `DELETE` (taking data back must always work, `DELETE /account` included); `GET` and `PUT /profile`; `GET /export`; the person's own `GET /shelf`, `/brews`, `/recipes`; `POST` and `PUT /recipes` (no aggregate reads a recipe); catalogue and barcode reads, lists, deals, offers, tutorials; subscription; feedback; placement counters; the coach routes (their own terms, ADR 0114); the contributor routes (their own consent, ADR 0060); `PUT /catalogue_coffees/{id}/look_result` (a fact about a picture, no user data).

## What the app did when this was decided
`APIError(status: 403)` is `entitlementRequired`; the body is not read. In `SyncEngine.failure` it is not retryable and falls to `park(.unexpectedResponse)`: the operation is never sent again unless the person taps "redo" under sync issues, and brews of a parked bag are parked as `missing_reference`. Nothing is deleted from the phone and nothing is hammered, but the upload silently stops. A refused community read shows the subscription offer.

Who would get the answer (prod: nobody, the switch is off):
- **Dev builds from before the consent screens** (before 2026-12-22). They have no local-only mode, so every upload of a person without three answers would be parked. The switch is on in dev, so "a build without the consent screens is not locked out" holds only for stages with the switch off.
- **The current dev build** keeps its outbox in local-only mode, but drains it before it pulls. After an answer is turned off on a second phone, this phone still sends and parks what it sends.

## Order (no data lost)
1. This contract change.
2. The app (M22-T38): a 403 `consent_required` keeps the operation, holds uploads and pulls the profile. A dev TestFlight build with it is on every tester's phone.
3. The server (M22-T39), deployed after that build.

The owner accepted on 2026-12-25 that dev builds older than step 2, still installed at step 3, no longer send: they keep the entries on the phone, parked, until redone under sync issues in a newer build.

## Alternatives
- 503 instead of 403: today's apps would keep the data, but retry without end, and while they retry they never pull, so they never learn why. Against the owner's 403.
- Refuse only clients that announce they understand it: a modified client leaves the announcement out, so nothing is enforced.
- 403 without a body: the app cannot tell it from `entitlement_required`.

## Privacy trade-off
Stronger than ADR 0112: data of a person who did not agree does not arrive at all. The person's own export, deletion and profile stay open.

## Consequences
One strongly consistent profile read per refused-eligible request while the switch is on (paid routes read it already); accepted by the owner. No new resource, no new text field, no invariant changed. Not breaking while the switch is off; while it is on, it changes behaviour for clients, so steps 2 and 3 keep their order.

## Addendum 2026-12-25: how the app handles it (step 2)
- `APIError.consentRequired` is a 403 whose body decodes as `ConsentError`; every other 403 stays `entitlementRequired`. No other error body is read.
- The outbox: the refused operation stays queued as it was (not parked, attempt not counted, `sentWithoutAnswer` cleared, not counted as finished). Uploads are held (`OutboxGate.profileAndDeletes`): a waiting profile write goes first, then deletes in their order. A delete waits while an earlier operation of its own item is queued (a create that went out without an answer may have made the item on the server, and the delete must reach it), and a bag's delete waits behind any other waiting operation, because that operation may still name the bag. The label photo queue waits. A pull is due at once, at most one per `drainPullInterval`, so a server that contradicts its own profile answer costs one refused request per interval, not a loop. A profile write or a delete answered with the refusal (the contract never does) backs off instead.
- The hold ends with the first profile answer (pull or `PUT /profile`) whose three answers are all true, whatever it says about the switch. It is kept in memory, like the server's switch: after a restart the first upload may be refused once more, and nothing is lost.
- While held the sharing mode is local-only, also with the build switch off: the three direct `POST /beans` paths keep the bean on the phone with its queued create (a refused one too), and the community screens show the local-only note. A refused confirmed scan keeps the barcode for later as in local-only mode, so the picks made on the confirm screen are lost, as they are there; the outbox looks the barcode up again later. A refused community read shows the local-only note, never the subscription offer; a refused shelf community read hides the row of tags.

## Clarification 2026-12-26: completing a submission photo (lead, ADR 0014)
Points 5 and 7 overlap: submission photos are completed through `POST /label_photos/{photo_id}/complete`, which point 5 refuses. The refusal stays. Point 7's "never refused" covers the routes under `/contributor` and `/contributions` only, not this completion. So a trusted contributor without all three sharing answers can submit a coffee and start a photo upload, but gets 403 `consent_required` when completing it: the photo is not recorded until the three answers are given. Nothing changes in the contract's operations.
