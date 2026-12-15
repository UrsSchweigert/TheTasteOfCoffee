# 0101 A change cursor, an idempotency key and Retry-After in the contract

- Status: accepted (lead, ADR 0014; quality plan 2026-12, tasks M19-T59, M19-T62, M19-T89)
- Date: 2026-12-15
- Decided by: contract-keeper, task batch `q-sync-1` (contract part)

## Context

Every sync pull downloads the whole account (assessment C1). A create that lost its answer is recovered by listing and matching (assessment C3). The shared 429 documents no `Retry-After`, and the feedback 429 means "daily limit" while the write rate limit (M19-T28) would also answer 429 on that route (review of M19-T28).

## Decision

1. **Change cursor, not an account revision with `If-None-Match`.** A cursor per list can also carry deleted ids and a stale signal, an ETag only says "changed". The query is `updated_since` (type `SyncCursor`, the same closed pattern as `Cursor`, issued and signed by the server, 400 if not issued). The answer adds `sync_cursor`, `deleted_ids` and `full_resync`. It is deliberately not `next_cursor`: that field is the page cursor of the same response and one name for two meanings would make a client stop paging too early. Without `updated_since` nothing changes.
2. **Idempotency.** An optional `Idempotency-Key` header (UUID pattern, made by the app, never typed) on createBean, createShelfEntry, createBrew and createRecipe. Same key and body: the first result, 200. Same key, other body: 409. The key lives 24 hours per user and route. It is not an id of a record and not a user id (invariant 3); it is not free text (invariant 1) because its pattern is closed. A client-made record id was rejected: the server makes ids (ULID) and the key needs no new field in the bodies. The contract keeps one documented 2xx per route (201); the 200 is described in its text, because the iOS generator requires exactly one 2xx and clients accept both.
3. **Retry-After.** The shared `TooManyRequests` and `CatalogueTooManyRequests` document an optional `Retry-After` of 1 to 60 whole seconds.
4. **Feedback 429 (option b of M19-T89).** `POST /feedback` leaves the per-minute write rate limit, so its 429 means the daily limit only (with `Retry-After` up to a day). It already has its own per-day limit of 5 and no sync need; this needs no app change, where option (c) would. A 429 without `Retry-After` is the stage throttle.

## Consequences

Minor version 0.41.0, backward compatible: every new field, query and header is optional. The backend serves the cursor (M19-T60) and the keys (M19-T63) and drops `rateLimited` from the feedback route; until then old behaviour holds. The iOS app uses them in M19-T61 and M19-T64. API Gateway CORS, if used, must allow the `Idempotency-Key` header (infra, with M19-T63). Idempotency key items are deleted with the account (M19-T63).

## Alternatives

- One account revision with `If-None-Match`: simpler for the server, but no deletes and a full pull whenever anything changed.
- Option (a), a distinct per-minute 429 meaning: needs a body or a second header; option (c): an app change for no gain.
