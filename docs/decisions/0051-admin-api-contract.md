# 0051 The admin API contract: a separate document, separate dry-run routes, audit lists outside the vocabulary

- Status: accepted (contract-keeper, M4-T34; no invariant changes; refines ADR 0048 point 6; departs from ADR 0048 point 10.2, which put the audit ids in a vocabulary version, by putting them in `audit/v1` lists)
- Date: 2026-12-01
- Decided by: agent (contract-keeper), under ADR 0014

## Context

ADR 0048 fixes what the admin page shows and does. M4-T34 turns it into a contract. Three points of ADR 0048 and the task left room, or pulled two ways: where the audit ids live (a "vocabulary version if a new one is needed"), how a write is split into a dry run and a confirmed call, and which marker the lint accepts for the feedback message. Vocabulary v5 (feedback topics and counter events) is M4-T6, not done, and a v5 added here would collide with it.

## Decision

- **A separate document and lint.** `contracts/admin.openapi.yaml` with `lib/admin.mjs` and `bin/lint-admin.mjs`. The app's `openapi.yaml`, its generators and its lint are untouched. The admin lint reuses `lintSchemas` of `lib/openapi.mjs` for the generic rules, so a free string, an unbounded number or an open object fails in both documents the same way.
- **The audit lists are `contracts/audit/v1/audit.json`, not a vocabulary version.** They follow the precedent of `contracts/aggregation/` (ADR 0035): not coffee vocabulary, no labels, never picked in the app, so no vocabulary version, no lock file for the five vocabulary files and no change to `VocabularyVersion.maximum`. Ids are stable and never reused; a change is `audit/v2/`. The reasons and the count keys start with the eight plausibility ids of ADR 0035, in order. `feedback_topics` and `placement_events` are held here until vocabulary v5 (M4-T6) publishes them; from then on a test requires equal ids, so the two cannot drift. If M4-T6 prefers one home, the admin lint can bind to v5 and drop these two lists in `audit/v2/`.
- **Dry run and confirmed write are two routes.** ADR 0048 point 6 describes one route whose first call has no `confirmation_id`. The task text asks for a lint that fails any write route without `confirmation_id`. With one route the field must be optional, and then the lint cannot say "required". So each write is `POST /admin/<route>` with a required `confirmation_id` and a sibling `POST /admin/<route>/dry_run` without it. Behaviour is the one ADR 0048 describes (single use, 10 minutes, bound to operator, action and body hash, 409 when refused); only the URL differs. Dry runs write no audit record; applied writes do.
- **Marker `x-free-text: feedback`** (ADR 0043 names it), accepted only on `FeedbackItem.message` of the admin document, read-only, `maxLength` at most 1000. The app contract's marker for the request side is M4-T6's.
- **Thresholds.** `config.ts` holds values, not bounds. The bounds are in `audit.json` (`settings`), conservative, and a test requires each current value to lie inside its bounds. The daily cap cannot exceed 10 (the weights are L / n with L = lcm(1 to 10)). `MIN_RATERS` is invariant 4 and is not a setting.
- **Not settings.** `MAX_AGE_DAYS` and `REFRESH_AFTER_DAYS` are deliberately not settings: they are not plausibility thresholds, `MAX_AGE_DAYS` is the fail-closed promise of ADR 0035 point 7a and the two depend on each other. Making them tunable needs its own ADR changing ADR 0035 7a.
- **Operator reasons.** T37 must restrict the `reason_id` of an operator write to the operator reason ids (`false_positive` to `restored`); the contract types it as the full `reasons` list.
- **No identity lint on the admin document.** The app lint forbids any name containing `user`, `sub` and similar so no client names a user. The operator's own id is the token's subject and never in a body (the admin lint fails `operator_id`, `actor` and other server-owned names in a request); the opaque account id is a lookup path parameter, `lookup_id`, of two read routes.
- **Counters.** The app lint forbids `count` names to stop raw rating aggregates. The admin document has placement counters and audit counts (not ratings), so that rule is not applied; no route returns a rating aggregate (they go through `readAggregate`, ADR 0048 point 10).

## Alternatives

- **A vocabulary v5 holding the audit lists.** Rejected: collides with M4-T6, raises `VocabularyVersion.maximum`, touches the app bundle and needs labels nobody shows.
- **One route with an optional `confirmation_id`.** Rejected: see above.
- **`oneOf` per setting for the threshold value.** Rejected: the generators avoid `oneOf`; one bounded integer plus per-setting bounds checked by the server and by a test.

## Consequences

- Backend (M4-T35 to T37) loads the audit lists from `contracts/audit/v1/audit.json` and generates its zod types from `admin.openapi.yaml`; the backend generator must learn the admin document and the `x-free-text` marker. The page (T40) uses the same ids.
- Routes are contract only until T36 and T37; no infrastructure changes here.
- A new id in `audit.json`, a new route or a new setting is a contract change in this repository first.

## Addendum, 2026-12-04 (M7-T4): brand-to-roaster routes and audit/v2

- Decided by: agent (contract-keeper), under ADR 0014; implements ADR 0053 point 6. Additive, no route or id removed, no cost.
- `audit/v2/audit.json` is v1 with ids appended; v1 is not edited. The admin contract and its lint bind v2. The two matcher reasons are `exact_name_match` and `suffix_name_match`.
- The admin document now also returns catalogue text (`x-free-text-from`: the Open Food Facts brand, a roaster's name and city from CoffeeDB), response-only, in three listed fields. No request carries text.
- The link write takes no `reason_id`: the server records the matched proposal's reason, otherwise `owner_decision`.
- "Exactly one of `roaster_id` and `unlink: true`" is not fully expressible without `oneOf`, which the backend's zod generator does not support: the schema refuses both (`not`), the server refuses neither and `unlink: false` with 400.
- The write has a path parameter, so the confirmation is bound to the `brand_id` as well as to the operator, the action and the body.
- A roaster in the admin API carries `coffeedb_url`, because CoffeeDB's terms ask for the credit next to each record.

