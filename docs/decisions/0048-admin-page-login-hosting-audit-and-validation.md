# 0048 The admin page: hosting, operator login, audit records, what automation decides, and bean validation

- Status: accepted (the owner's answers of 2026-12-01 to decisions 1 to 4 of the M4 planning; the lead's design under ADR 0014 for everything else); superseded in part by ADR 0079 (see the dated lines below)
- Date: 2026-12-01
- Decided by: owner (hosting, operator login, audit store and retention, rules-only validation first, new routes in the existing API); agent (lead) for the rest
- 2026-12-07: superseded in part by [ADR 0079](0079-minimum-of-3-distinct-raters.md): the minimum number of distinct raters is 3, not 5. The text below is unchanged.

## Context

The owner asked on 2026-11-30 for a small web page to manage and administer the service: most work automated, every automated step visible, the owner able to override, scope placements, subscriptions and trials, users and data requests, aggregates and moderation. It adds cloud cost, so the owner answered four cost decisions on 2026-12-01 (below, fifth point recorded too). This ADR fixes the design before the contract (M4-T34), the backend (T35 to T37), the infrastructure (T38, T39) and the page (T40) are written. No code and no contract change are part of it. ADR 0047 is reserved for M4-T4.

The owner's answers (binding):

1. Hosting: a static page in a private S3 bucket behind CloudFront with origin access control, on the CloudFront default domain. No Route 53, no custom domain.
2. Login: a separate Cognito user pool `cupmark-<stage>-operator`, exactly one operator, TOTP multi-factor, no SMS.
3. Audit records and counters as items in the existing on-demand table; audit retention 24 months and feedback retention 12 months, both by the table's TTL attribute.
4. Bean validation: rules only first. The optional model step (M4-T41) is NOT approved.
5. The admin routes (like the other new M4 routes) go into the existing API, pay per request. A deploy still needs the owner's approval each time (CLAUDE.md, "Stop and ask the human").

Facts used, from the repository: the table is on-demand and has a TTL attribute (docs/05; ADR 0017 tombstone, ADR 0016 pending photo); the nightly rebuild, its plausibility reason ids, its log line and the `cupmark-<stage>-alerts` topic are ADR 0035; account deletion, the ids-only deletion log and the export are ADR 0017; the feedback text and counters are ADR 0043; the entitlement and subscription record are ADR 0046; the only read path for aggregates is `readAggregate` (ADR 0035 point 10).

## Decision

### 1. Resources

Every resource is created by this repo's CDK app, named with the `cupmark-` prefix and tagged `project=cupmark` (invariant 9). Nothing is looked up, imported or reused from another project; no new Route 53 hosted zone or record; the shared CDK bootstrap stack is used as is. Region eu-central-1 for everything that holds data (invariant 6).

Cost lines are ESTIMATES at one operator and the sizes of docs/06, not measured, and are to be checked against the first dev bill. I could not check current AWS price tables or free allowances while writing this, so no unit price or allowance figure is quoted below; the owner's planning estimate (about 0 to 1 EUR a month for hosting) is the only number carried over. None is a fixed monthly fee (invariant 5).

| Resource | Name | Cost model | Estimate |
| --- | --- | --- | --- |
| S3 bucket for the page's files, private, versioned off, SSE-S3, block public access, eu-central-1 | `cupmark-<stage>-admin-<account>` | storage and requests, a few small files | cents or less |
| CloudFront distribution with origin access control, default domain only, no WAF, no logging bucket, no custom certificate | `cupmark-<stage>-admin` (comment and tag) | per request and per GB transfer, no fixed fee | 0 to about 1 EUR a month, possibly 0 inside the monthly free allowance (allowance figure not verified) |
| CloudFront origin access control and response headers policy (content security policy) | `cupmark-<stage>-admin-oac`, `cupmark-<stage>-admin-headers` | no charge expected (not verified) | 0 |
| Cognito user pool, one app client (no secret, authorization code with PKCE), one user, TOTP | `cupmark-<stage>-operator` | per monthly active user; one user | 0 if inside the free allowance (figure and the feature plan's price not verified) |
| Cognito hosted sign-in domain (a `cupmark-<stage>-operator` prefix on the Cognito domain, not a custom domain) | `cupmark-<stage>-operator` | see the pool line; whether the managed sign-in page is priced separately was not verified | to check before T38 is deployed |
| Admin routes on the existing HTTP API, a JWT authorizer for the operator pool, and one Lambda per route group (read, write, validation run) | `cupmark-<stage>-admin-*` | per request and per millisecond | cents |
| Audit, counter, feedback, confirmation items in the existing table | none new | on-demand writes and storage, TTL deletes | a few cents (owner's estimate) |
| Log groups of the new Lambdas | `/aws/lambda/cupmark-<stage>-admin-*` | per GB ingested | cents; retention set |

Total expected: about 1 to 3 EUR a month for all of M4 at launch scale, of which this page is a small part (the owner's planning figure, ESTIMATE). Not used: WAF, Shield Advanced, NAT gateway, Secrets Manager, KMS customer keys, provisioned concurrency, CloudFront functions or Lambda@Edge, a custom domain or certificate, Route 53, access logging buckets, SMS.

Region note (invariant 6): the page's files are public-by-design static code with no user data, and CloudFront caches them at edge locations worldwide, as any CDN does. No personal data passes through CloudFront: the page calls the regional API in eu-central-1 and the Cognito sign-in in eu-central-1 directly. The distribution price class is set to the narrowest class that serves the operator's region; the operator's own IP address is seen by CloudFront as for any website, which the owner accepts as the operator. No CloudFront access logs are written (they would hold addresses and cost a bucket).

### 2. Operator login and its separation from the app's users

- A user pool `cupmark-<stage>-operator`, separate from the app's pool. Sign-up is disabled; the one operator user is created by the owner as a human step at deploy time (an admin-created user, a temporary password the owner sets and changes at first sign-in; nothing in the repo, invariant 8). MFA is required and TOTP only (software token); SMS is not enabled. Self-service account recovery is off. Advanced security features are not enabled (they are priced per user).
- The page signs in with the authorization code flow with PKCE against the pool's sign-in domain; no client secret exists; no third-party script (invariant 7). Tokens are kept in memory (and in `sessionStorage` at most for a reload), never in `localStorage`; a short access token life (60 minutes at most).
- The API has two authorizers: the existing one for the app's pool (untouched) and a new one that accepts only the operator pool's issuer and the operator app client id. The admin routes use only the new one; the app's routes keep theirs. A token of one pool is refused by the other authorizer (tests in T36 and T38). The pool holds exactly one user, so no `sub` is configured; one shared guard in the handlers additionally requires the token's `token_use` to be `access` and its `client_id` to be the operator client (a test pins this single guard), so a token of any other client of the pool is refused.
- The operator is not an app user: the operator pool `sub` is a different id space and never appears as a `USER#<id>`. The app's profile, shelf and entitlement items are reachable by the admin Lambdas only through the narrow routes below, and the app's routes never accept the operator pool token. The admin Lambdas use their own execution roles (least privilege, `Cupmark` IAM prefix, within the existing permissions boundary of ADR 0009/0017); the app's Lambdas get no admin permissions and the admin Lambdas get no `AdminDeleteUser`, no photo bucket write and no deletion log write.
- CORS: the admin routes allow only the page's CloudFront origin. The distribution's domain is known only after it exists, so T39 must order the stacks or pass the origin so there is no cyclic reference (an infra detail, not a design change); the app's routes keep their CORS as they are (the app is native and needs none).
- Lost TOTP device: recovery is a human step (the owner resets the user's MFA in the console, or recreates the user); there is no email or SMS recovery to attack. Recorded as an operations note for the runbook.

### 3. What an automated process may decide alone, and what it only proposes

The rule: automation decides alone only what it already decides today, what is bounded by a published rule, and what is undone by the next run or by the user; anything that changes what other users see of a bean, removes a bean, or writes to the catalogue is a proposal until the operator confirms it on the page.

Decides alone (an audit record each, `mode = decided`):

- The nightly rebuild (ADR 0035): the run and its outcome, and its plausibility exclusions as counts per reason id (numbers, never a brew id or user id in the record). Reversible by the next run and by changing a threshold.
- User requests, exactly as the user asked and with no person in the loop: account deletion (ADR 0017), export, consent withdrawal. The page shows them and gates nothing (point 7).
- Subscription records written from a verified Apple payload (ADR 0046 point 7): applied, ignored (wrong environment, unknown user, older `signedDate`), rejected (bad signature, counted only, no payload kept). Refunds and revocations follow the payload; the operator cannot invent an entitlement (no write route for it).
- Rate-limit and abuse caps already in the routes: not audited per request (volume); the page shows their totals only if a route already counts them (none is added for this).

Only proposes (an audit record each, `mode = proposed`; nothing changes until the operator confirms on the page, which writes a second record `mode = decided`, actor operator, that points at the proposal):

- Rules-only bean validation (point 8): flagging an unverified bean, suggesting to hide, block or verify it.
- Any future model step (not approved; a later ADR, point 9).
- Any suggested change to a plausibility threshold.

Never automatic: hiding or blocking a bean, verifying a bean, changing a threshold, editing the placement registry, deleting anything on a user's behalf other than that user's own request. These are operator writes only.

### 4. The audit record: shape (ids only)

One item per record, append-only (an item is never edited or deleted before its TTL). It lives in the existing on-demand table; the partition design (for example a partition per UTC month for the log and a lookup item per subject if reads need it, no new index unless T35 shows it is needed) is for T35 and `docs/05`, within the rules here.

| Field | Value |
| --- | --- |
| `audit_id` | server-generated ULID |
| `at` | server timestamp (UTC), never a client time |
| `actor` | closed list: `job`, `rule`, `user_request`, `payload` (verified Apple payload), `operator` |
| `process_id` | closed list, for example `nightly_rebuild`, `account_deletion`, `export`, `consent_withdrawal`, `subscription_transaction`, `subscription_notification`, `bean_rules_validation`, `operator_write` (the list is the contract's, T34) |
| `subject_kind` and `subject_id` | closed kind (`user`, `bean`, `placement`, `run`, `setting`) and a server-generated id (the opaque user id, bean id, placement id, run id) or a vocabulary id for a setting name |
| `mode` | `decided` or `proposed` |
| `decision_id`, `reason_id` | closed lists (vocabulary version of T34); the nightly reason ids are ADR 0035's |
| `version` | the rule or model version that decided, pattern-bounded, for example `^[a-z0-9._-]{1,32}$`; `none` for operator writes |
| `counts` | optional map from a closed key to a non-negative integer (plausibility counts, items seen) |
| `overrides` | optional `audit_id` of the record this one overrides or confirms |
| `operator_id` | for `actor = operator`: the operator pool `sub` (server-generated, not a person's name or email) |
| `expires_at` | the TTL attribute, 24 months after `at` |

No message, name, email, address, label text, device id, feedback text or other free text, ever; a test in T35 asserts that every string value of every audit item is in a closed list, matches a server-id pattern or is a timestamp. A record never holds a brew id (so a user's brews are not individually listed) and never holds a user's content. Failing to write an audit record never fails the user's request (it raises a metric on the existing alerts topic; T35), because user requests must stay automatic and the audit must not become a gate.

Overrides: the original record is not changed. The operator's override is a new record with `actor = operator`, `mode = decided`, `process_id = operator_write`, a `decision_id` such as `override`, a `reason_id` chosen from a closed list on the page, and `overrides` pointing at the original. The page shows a decision's current state as the newest record in its chain. An override of an override works the same way. The owner's own overrides are therefore as visible and as permanent (24 months) as the automatic steps.

### 5. Retention

- Audit records: 24 months (owner, answer 3), by the table's TTL attribute. The TTL deletion is best-effort and may lag; reads do not return an expired item (T35 filters on `expires_at`).
- Feedback: 12 months (owner, answer 3; ADR 0043's default), by TTL, also deleted with the account and part of the user's export.
- Confirmation items for the dry-run flow (point 6): 10 minutes of validity, TTL after.
- Counters: the placement counters (ADR 0043) keep their own retention, to be set in T15; this ADR sets no counter retention beyond "no longer than the audit records".
- Account deletion does not delete audit records that name the user's opaque id. They hold no content, and a record that "account X was deleted" would otherwise have to be deleted with the thing it proves. They expire at 24 months. The privacy policy and consent texts (M6) must disclose it. The lead's default under ADR 0014; the owner may ask for the alternative (a user-id-free record at deletion time), which is a change to T35 only.

### 6. Writes: dry run, confirmation, audit

- Every write route takes a `confirmation_id`. A first call without it is a dry run: it validates the request, changes nothing, and returns the exact effect (for example how many placements or beans would change and from which value to which) and a `confirmation_id`. The second call with the same body and that id applies it.
- A `confirmation_id` is server-generated, single use, valid for 10 minutes, bound to the operator `sub`, the action and a hash of the request body; a replayed, expired or mismatched one is refused (T37). A dry run itself writes no audit record; every applied write does (point 4).
- Writes the page may make, and only these: hide or unhide a bean (and block it, a stronger form that also stops new shelf entries; the exact states are T34's), confirm or reject a rules proposal, override an automated decision, change a plausibility threshold within the bounds of `backend/src/aggregation/config.ts` (a number inside its published bounds; out of bounds is a 400), and edit the placement registry. Hiding removes the bean from rankings and community reads at the next read and deletes no user data. All request fields are ids, numbers or booleans: no field of an admin write accepts a string outside the closed lists and server ids (invariant 1; the lint of T34 enforces it).
- No write exists for: a user's entitlement, a user's data, a user's consent, an account deletion, an export (users' requests stay automatic and are theirs), a feedback message, a rating, or a vocabulary list (vocabulary versions are contract changes).

### 7. User requests stay automatic

Deletion, export and consent withdrawal are handled by the existing routes and jobs exactly as before, with no step that waits for the operator. The page shows them: each request as an audit record (process, status id, time) and the data-request status per opaque user id. Nothing on the page triggers, delays, approves or reverses a user's request. The only audit change to those routes is the audit write of T35, which cannot fail them.

### 8. What the page shows, per scope

All views are read first; writes only where named in point 6. Every automated decision shown carries its process id, decision id, reason id, version, time, mode and an override button (a write with confirmation). Labels come from the vocabulary ids (invariant 2), not free text; the one exception is the feedback message.

1. **Placements.** The placement registry (id, kind id, region id where it exists, active flag) with an edit (write). The anonymous counters per placement id and day: shown, tapped, opened in store (ADR 0043), with day totals. No user id, device id or finer time exists to show.
2. **Subscriptions and trials.** Lookup by opaque user id: the computed entitlement state (`trial`, `subscribed`, `expired`, `free`), `trial_ends_on`, subscription record fields (product id, `expires_at`, `environment`, `revoked_at`, `source`), the profile's server `createdAt`. Recent subscription audit records (applied, ignored, rejected counts and reason ids), refunds and revocations. Read only: the page never calls Apple (ADR 0046) and cannot set an entitlement.
3. **Users and data requests.** Lookup by opaque user id only: no search by email, name, Apple id or any text; the page has no text search input except the id field (an id from the token's `sub`, a server-generated string, pattern-checked). Shows: whether the profile exists, locale, consent flag, counts of the user's items by kind (numbers), data-request status and history (deletion, export, consent withdrawal as audit records), and nothing the user typed. The feedback message is not on this view. How the operator learns an id (for example from a user who quotes it) is a proposed addition, not scope here.
4. **Aggregates and moderation.** Nightly rebuild status and health from the audit log (last run, outcome, duration, the plausibility counts per reason id, beans with aggregates and ranked, alarm state as read from the run's own records, not the AWS console); the plausibility thresholds with their bounds and an edit (write); lists of hidden and blocked beans with unhide (write); the proposals queue of the rules validation (point 9) with confirm, reject and override; aggregate data for a bean only through `readAggregate`, so a bean below 5 distinct raters shows nothing, even to the operator (invariant 4).
5. **Feedback view** (the requirement of ADR 0043): a paged list, newest first, of topic id, satisfaction, app version, timestamp and the message. It is the only route and the only view that returns the message. The page renders it as text content, never as HTML (a test with markup in T40). The user's opaque id is not shown next to the message. Read only: the operator cannot edit or reply (replies would be a separate decision, ADR 0043 Consequences).
6. **Audit log view:** every record, filterable by closed ids (process, decision, actor, subject kind), paged.

### 9. Bean validation: rules only first

- The first step is rules-only: deterministic checks on unverified beans using the catalogue's ids (ids valid against the vocabulary version, attribute combinations possible, duplicate barcode, and similar), each with a reason id and a rule version, run only when the operator presses a button on the page (one button, a dry-run count first), never on a schedule, and writing audit records with `mode = proposed`. It costs nothing beyond a Lambda run and writes. It never changes the catalogue by itself (point 3).
- **The model step (M4-T41's optional part) is not approved.** It is recorded here as a possible later ADR that needs its own cost approval from the owner and these points to be settled first: which model and which inference profile; the owner's confirmation that an EU inference profile counts as "no data leaves the EU" (invariant 6; the region would be eu-central-1 or an EU-only profile); model access enabled in the AWS console (an owner action); the AWS SDK call only, no third-party SDK (invariant 7); a per-run item cap and a stage-configured monthly cost ceiling that stops runs; input limited to ids and catalogue strings from Open Food Facts that no user typed (never the feedback text, label photos or any user text); the output only a decision id and a reason id as a proposal, never a catalogue write. It is estimated by the owner's planning at roughly 1 to 5 EUR per run over a thousand beans, ESTIMATE, unverified. Nothing in M4 may depend on it. M4-T41 builds the rules part only.
- The feedback text is never read by an automated process in this ADR. ADR 0043 permits it under the EU rule; this ADR does not enable it.

### 10. Invariants, checked

1. **No free text.** The admin API has exactly one free-text field in a response, the feedback message, on the feedback route, marked `x-free-text: feedback` and read-only (ADR 0043's marker; the lint of T34 fails if it appears in any other schema or in a request). Audit records, counters, confirmation ids, filters, thresholds and the placement registry hold ids, numbers, booleans and timestamps only. The page has no typed control except the id lookup field, a pattern-checked id (no search box, no notes); `scripts/check-no-free-text.sh` is extended in T40 to cover `admin/` and must pass with no allowance there, because the admin page has no typed-text control that accepts anything but a pattern-bounded id. (The lookup field is the page's one input; it is not user text: it takes a server-generated id and the page refuses anything else.)
2. **Vocabulary in one place.** Audit process, decision, reason, actor and subject-kind ids are a closed list in a vocabulary version added by contract-keeper (T34), never edited later; the page and the backend load them from there.
3. **User id from the token.** The operator's id is the operator pool token's `sub`. A user id that the operator types is a lookup key for the operator's read routes and is not an identity claim for any app route; the app's routes never read an id from a request, and never accept an operator token.
4. **Five distinct raters.** Every aggregate on the page goes through `readAggregate`; there is no admin route that reads aggregate keys directly (the existing structural test covers `admin` code too). Counters are not ratings (ADR 0043).
5. **Pay per use.** Every resource in point 1 is on-demand or per request; none has a fixed monthly fee. Template tests (T38, T39) assert no WAF, no NAT gateway, no fixed-fee resource, no provisioned concurrency, no customer-managed key, no Secrets Manager.
6. **eu-central-1.** The bucket, pool, Lambdas and table are in eu-central-1. The only global service is CloudFront, which serves static code and no user data (point 1). No model call exists in M4.
7. **No third-party SDK.** The page is plain HTML and TypeScript built by the existing toolchain, no framework, no analytics, no third-party script or font; the content security policy forbids any other origin; a test of T40 asserts the built page loads nothing external. Sign-in uses the hosted flow with PKCE and `fetch`, not an SDK.
8. **No secrets in the repo.** The operator user, password and TOTP seed are created by the owner and never enter the repo or the page; the page has no client secret.
9. **Existing infrastructure untouched.** All new resources are `cupmark-` named and tagged, created by this repo, no `fromLookup`, `fromBucketName`, import or `CfnInclude` against anything else; no Route 53; the app's pool, authorizer, routes and table configuration are not changed (the table gains items only; its TTL attribute already exists). Template tests assert the app pool is unchanged.

## Alternatives

- **Serve the page from the existing API Gateway.** Rejected by the owner's answer 1: it mixes the operator page with the public API and a Lambda would serve files. It would have cost less in services.
- **A group in the app's user pool for the operator.** Rejected by the owner's answer 2: weaker separation, one token issuer for operator and users, and an app route bug could reach admin routes.
- **A separate table or a separate audit bucket.** Rejected by the owner's answer 3: a new resource to guard and restore; the table already has TTL and on-demand capacity. The restore procedure (M5) must note that audit items are in the table and so follow point-in-time recovery.
- **Audit records without TTL, or retention beyond 24 months.** Not chosen (owner answer 3); a longer period is a later one-line change.
- **A model on Bedrock for validation now.** Not approved (owner answer 4); possible later ADR (point 9).
- **A custom domain on Route 53.** Rejected by the owner's answer 1 and invariant 9 (no new hosted zone).
- **A user search by email or name.** Rejected: the table holds neither (invariant 1), and the opaque id is enough.
- **Letting the operator approve user requests.** Rejected by the owner: they stay automatic.
- **Showing feedback inside the user view.** Rejected: the message appears on the feedback view only, so a user lookup never carries typed text.
- **The model or rules deciding alone to hide a bean.** Rejected: hiding changes what every user sees, so it is a proposal until the operator confirms.

## Consequences

- Tasks follow: M4-T34 (the contract `contracts/admin.openapi.yaml`, a vocabulary version with the audit ids; the lint rule that no write is accepted without `confirmation_id` and no response but the feedback route holds a free-text field), T35 (audit writer, TTL), T36 and T37 (routes, operator authorizer guard, confirmations), T38 (operator pool and authorizer), T39 (bucket and distribution), T40 (the page), T41 (rules-only validation; the model part stays unbuilt).
- docs/05 gains the audit, confirmation and feedback item shapes and the admin routes in T35's pull request; `docs/06` gains the admin cost lines in the same pull request or in T39's.
- The owner's human steps: create the operator user and set up TOTP after the first deploy; approve each deploy (T38, T39); check the Cognito price table and the CloudFront allowance before the deploy (not verified here).
- The privacy policy (M6) discloses audit retention (24 months, ids only, kept after account deletion) and feedback retention (12 months); the account deletion text is unchanged.
- The page's address is the CloudFront default domain, unknown until the first deploy; the operator pool's callback and sign-out URLs and the API's CORS origin depend on it (T38 and T39 order).
- Risks accepted: a single operator and a lost TOTP device is a human recovery; the page is a single point of operator access protected by one pool and MFA only (no WAF, by the rules); CloudFront default-domain addresses are not secret, the login is the protection.
- Revisit: the model step with its own ADR and cost approval; a second operator (a pool change and a new guard); audit retention; counter retention; a per-user lookup aid in the app (proposed addition); alarms on admin routes if abuse is seen.

## Addendum 2026-12-04: alarm for a failed audit write deferred

Owner decision: until the admin page exists, a failed audit write is one fixed log line (`{"operation":"audit","status":"FAILED","process_id":...,"error":...}`) with no metric and no alarm. This replaces, for now, the sentence of the decision above that such a failure raises a metric on the alerts topic. The metric and alarm are an acceptance criterion of M4-T40.

## Addendum 2026-12-07: the operator pool, its API and the group (M4-T38)

- The admin routes are on their own HTTP API `cupmark-<stage>-admin-api`, not on the app's API (a refinement of answer 5 of 2026-12-01: same Lambda-per-route-group, no new fee). Reasons: its own authorizer, throttle and CORS origin (T39), and no change to the app's API, authorizer or its tests. An app-pool token fails the operator authorizer (wrong issuer and audience) and an operator token fails the app's.
- Who may use the routes: every user of the operator pool. The pool is the gate: no sign-up, users created only by the owner or a named deputy (ADR 0060 addendum), TOTP for all. The group `admins` lists them. The authorizer cannot check a group, and the backend guard checks `token_use`, `client_id` and `sub`, not `cognito:groups`; this is accepted because the pool holds only admins. If a non-admin were ever added to the pool, a `cognito:groups` check in `admin/operator.ts` would be the second gate; it is not needed now, and is a small backend change if the owner wants defence in depth.
- No access logs on the admin API at first: API Gateway log delivery needs account-wide CloudWatch Logs permissions (`PutResourcePolicy` and others on `*`) that would widen the execution policy of a shared account. The Lambda's own log group has the app-level lines. Reopen if the owner approves such a policy change.
- No policy change is needed for this change.

## Addendum 2026-12-07 (M4-T37)

- A threshold change is stored and audited by `POST /admin/thresholds` and shown by `GET /admin/thresholds`, but the nightly rebuild reads the constants of `aggregation/config.ts` until the task that wires `CONFIG#THRESHOLDS` into it lands (M4-T51). "Reversible by changing a threshold" holds from that task on.
- The write routes are served by their own Lambda (`admin-write`) with its own role (M4-T50); the read Lambda stays read only.
- Confirming a `suggest_verify` proposal is added with M4-T41; M4-T37 answers 400 for it.

## Addendum 2026-12-09 (M4-T39: hosting built)

- No personal data passes through CloudFront: the distribution serves only the static files, and the page calls the regional admin API directly (point 1 and the region note stand). A design where the distribution forwarded `/admin/*` to the API was rejected for this reason.
- The CORS cycle (point 5, "T39 must order the stacks") is broken on the policy side: the content security policy's `connect-src` names the host wildcard `https://*.execute-api.eu-central-1.amazonaws.com` (plus this origin, the operator pool's sign-in endpoint and the photo bucket's regional endpoint), so the distribution does not depend on the API; the admin API's CORS names exactly the distribution's origin. The wildcard admits any API Gateway host of the region for script connections; the access token, not the origin, is the gate.
- The page bucket is versioned (the stateful guard requires it for every bucket) with noncurrent versions expiring after 30 days; the cost table's "versioned off" no longer holds.
- The origin access control and the response headers policy cannot be tagged, so `project=cupmark` is on the bucket and the distribution only; they carry the `cupmark-` name. A known limit under invariant 9.
- CloudFront needs a human change of `CupmarkCfnExecution` before the first deploy (docs/05, "Deploy blocker and proposed policy change").

## Addendum 2026-12-09: guardrail change for CloudFront

`CupmarkCfnExecution` (`scripts/aws/cupmark-cfn-execution-policy.json`) no longer denies `cloudfront:*`. It now allows exactly 20 CloudFront actions: create, get, get-config, update, delete of a distribution, an origin access control and a response headers policy, tag, untag and list tags of a distribution, and `GetCachePolicy` and `GetOriginRequestPolicy` (to reference AWS managed policies). Create actions are on `*` (they take no resource ARN); the others are scoped to this account's resources. Fee-bearing and foreign actions (functions, anycast IP lists, monitoring subscriptions, alias association, real-time logs, key value stores, streaming distributions) stay explicitly denied. Exactly the 20 actions are exempt from the eu-central-1 region deny, because CloudFront requests carry us-east-1.

Invariant 9 tag denies: creating a distribution without request tag `project=cupmark` is denied; update, delete, tag and untag of a distribution not tagged `project=cupmark` is denied.

Known limits: origin access controls and response headers policies support no tag condition keys, so only the account and the action list limit them. Get and GetConfig of a distribution are not tag-scoped (size). The policy has about 90 characters left under the 6144 limit of a managed policy, so the next change needs a split into two managed policies, and `apply-guardrails.sh` attaches only one, so the script must change first. A human applies it: `scripts/aws/apply-guardrails.sh` (dry run), then `--apply`.

## Addendum 2026-12-20: alarm for a failed audit write built (M4-T40e)

Owner decision of 2026-12-20: one billed custom metric is approved for this. It replaces the deferral of the addendum of 2026-12-04. A metric filter on the log group of each function whose handler builds the audit writer with its log going to that group (api, nightly-aggregates, admin-capture, admin-capture-worker) counts the fixed line `{"operation":"audit","status":"FAILED",...}` (plain-text pattern of two terms, as for the coach filter). All four filters write to the same namespace and name (`Cupmark/<stage>/Audit`, `AuditWriteFailed`, no dimensions), so it is ONE custom metric per stage: about 0.30 USD a month (ESTIMATE), billed only in a month in which it receives a data point. One alarm `cupmark-<stage>-audit-write-failed` (Sum >= 1 in 5 minutes, so a lost audit record notifies at once; missing data not breaching) sends to the existing alerts topic. Both exist only while the stage flag `failureAlarms.enabled` is on: the alarms and both log metrics exist only with that flag, which is off in dev and prod today (turned on by M19-T12), so nothing is billed until then. The admin write, tutorial and highlight functions write the audit record in the same transaction as the change, so a failed audit write fails the action itself and needs no filter. The line holds the process id and an error name, no user and no text.
