# 0103 Brews are keyed by their id, with no pointer and no extra index

- Status: accepted (the owner chose the variant on 2026-12-16; the whole design is reviewed). The owner said on 2026-12-16 that the brew storage migration is no longer blocked by them and asked for the work to go ahead on dev behind the switch `brewKeyLayout`, off by default. On the same day the owner chose the variant without an extra index (lists in id order; the date index is under Alternatives). Every prod step and every delete of old items still needs the owner's explicit yes (sections "Prod" and "Stop points").
- Date: 2026-12-16
- Decided by: agent (backend-engineer), task M19-T76 (batch `q-data-1`); the choice of no index by the owner, 2026-12-16. Amends, once accepted, ADR 0010 (brew keys and the brew list order), the scan note of ADR 0035 and ADR 0100, and the brew part of the change cursor of ADR 0101

## Context

ADR 0010 put `brewed_at` into the brew's sort key, `BREW#<brewedAt UTC>#<brewId>`, so that one Query lists a user's brews newest `brewed_at` first. `brewed_at` can be changed by a replace, so the key is not stable. The quality assessment (C5) lists what that costs today:

- A pointer item `BREWID#<brewId>` (attribute `brewSk`) exists only to find a brew by id. `GET /brews/{id}`, replace and delete read the pointer, then the brew: two strongly consistent reads, and a retry loop when a move lands between them (`backend/src/repository/repository-brews.ts`, `getBrew` and `brewWithRef`).
- A replace that changes `brewed_at` is a move: delete the old item, put the new one, repoint the pointer, plus the shelf count and the change marker, five or more items in one transaction (`replaceBrew`).
- The nightly Scan is not a snapshot. A brew moved during the Scan can be seen twice, and the plausibility judge then fails the whole night (closed), or it can be missed for a night (`backend/src/repository/scan.ts`, header lines 9 to 12; `backend/src/aggregation/plausibility/judge.ts`).
- A paged list or a paged sync pull (newest `brewed_at` first) can skip a brew that moves from an unread page to a read one, or return it twice. The app's full pull removes a synced local item the server did not list (`ios/Cupmark/Sync/Puller.swift`), so a skipped brew disappears from that phone until the next pull.
- The give-to-get fallback (`backfillRatedMarker`) has to look a second time because a found brew may have moved.

Facts this design relies on:

- Brew ids are ULIDs made by the server (`backend/src/ids/ulid.ts`): the first 10 characters are the creation time in milliseconds, so ids sort by the time the server created the brew. Inside one millisecond the order is random (not monotonic). The creation time is not `brewed_at`: brews are logged offline and can be back-dated or edited, so id order is "newest created first", not "newest brewed first".
- The app does not use the server's order. The pull reads every page of `GET /brews` and merges by id (`ios/Cupmark/Sync/Puller.swift`). Every screen that shows brews sorts them on the phone by `brewed_at`: `AccountStore.brewsNewestFirst()` and the recipe fetch (`SortDescriptor(\StoredBrew.brewedAtMilliseconds, order: .reverse)`), `StoredShelfEntry.liveBrewsNewestFirst`, the sync issues list, the dial-in advisor, Brew Shot (`CupShotModel.recentIDs`), "Your week" and the statistics, which filter by time. So the app needs no change.
- The table (`infra/src/data.ts`) is on demand (`PAY_PER_REQUEST`), has one global secondary index `gsi1` (review queue, feedback and contribution lists) and no local secondary index. A local secondary index can only be defined when a table is created.
- Dev holds about 3,300 to 3,400 items in total (restore drill, `docs/design/restore-drill.md` section 6: 3,392 live, 1.5 to 1.9 MB). Each brew has a pointer item, so dev has at most about 1,700 brews; the real number was not read for this ADR (no AWS reads in this task).

## Decision

1. **New brew key (layout v2).** A brew is one item: `USER#<sub>` / `BREW#<brewId>`. No pointer item and no new index. A read by id is one strongly consistent `GetItem`. Changing `brewed_at` is an `UpdateItem` of that one item. The old layout (v1: `BREW#<brewedAt UTC>#<brewId>` plus `BREWID#<brewId>`) is read until it is gone. The two layouts share the prefix `BREW#` and are told apart only by the exact patterns in `keys.ts` (`BREW#` + 26-character ULID, against `BREW#` + 24-character UTC time + `#` + ULID); a key that matches neither is a corrupt item as today. `keys.ts` stays the only code that knows these formats.
2. **Lists in id order, strongly consistent.** `GET /brews`, with and without `updated_since`, reads the base table, `begins_with(sk, BREW#)`, `ConsistentRead`, descending: newest created first. A brew's key never changes, so a paged list or pull can neither skip nor repeat a brew, and a write that returned is in the next read. The server no longer orders brews by `brewed_at`; the app already sorts by `brewed_at` itself and merges by id, so the order of the answer does not matter to it. The page cursor carries the base-table sort key, as today; it is accepted in either layout.
3. **Every other reader reads the base table as well:** `GET`, `PUT` and `DELETE /brews/{id}`, the idempotent replay of `POST /brews` (ADR 0101), give-to-get, the export, account deletion, the admin item counts and the nightly Scan.
4. **A switch per stage, off by default.** `brewKeyLayout: 'v1' | 'v2'` in `infra/src/config.ts`, default `'v1'` in both stages, passed to the API function as an environment variable. It decides only how the API writes a brew; every reader reads both layouts while the migration lasts. Turning it on or off is a deploy (dev: the lead; prod: a deploy the owner approves).
5. **One truth per brew while both layouts exist.** For any brew id exactly one of three states holds: only a v1 item (with its pointer), only a v2 item, or a "twin": both, with equal content, the v1 item marked `migratedAt` and the v2 item carrying `migratedFrom` (the v1 sort key). Only the migration copy makes a twin, and it makes both marks in the same transaction. Every write keeps this true by the rules below, which M19-T77 implements and tests.

   **States and the marks that tell them apart.** A v1 item without `migratedAt` has no v2 item (the copy is the only writer that puts a v2 item next to an existing v1 item, and it marks the v1 item in the same transaction). A v2 item without `migratedFrom` has no v1 item (every write that puts a v1 item for an existing id deletes the v2 item in the same transaction). So a writer learns the state from the item it read, and its condition on that item's mark proves the state did not change before the commit.

   **The read before a write (replace, delete; the same for `GET`).** One strongly consistent `GetItem` of `BREW#<id>` (v2). On a miss: the pointer, then the v1 item, as today. If the v1 item read carries `migratedAt`, the copy has run since the miss: the v2 item is read again and the brew is a twin.

   **Conditions per write.** Every condition below is in addition to today's (`shelfEntryId` as read, rating present or absent as read, which decides the `RATED#` marker action; the shelf entry's count conditions; the tombstone check).

   | Write | State read | Switch `v1` | Switch `v2` |
   | --- | --- | --- | --- |
   | Create (and the replay of `POST /brews`) | none (a new id) | Put v1 and pointer, `attribute_not_exists(pk)`, as today | Put v2, `attribute_not_exists(pk)` |
   | Replace or delete | v1 only | v1 item: `attribute_exists(pk) AND attribute_not_exists(migratedAt)` (same `brewed_at`: Update; new `brewed_at`: Delete old plus Put new at `attribute_not_exists(pk)`, which never carries `migratedAt`, plus the pointer Update `brewSk = :old`; delete: Delete v1 and pointer) | Delete v1 with `attribute_exists(pk) AND attribute_not_exists(migratedAt)`, Delete pointer with `brewSk = :old`; replace: Put v2 with `attribute_not_exists(pk)` |
   | Replace or delete | twin | Delete v2 with `migratedFrom = :sk AND updatedAt = :read`; replace: the v1 item with `migratedAt` present and `updatedAt = :read`, written (Update, or Delete plus Put at a new key) without `migratedAt`; delete: Delete v1 with the same condition and the pointer with `brewSk = :sk` | v2 item with `migratedFrom = :sk AND updatedAt = :read` (replace: Update that also `REMOVE migratedFrom`; delete: Delete); Delete v1 with `attribute_exists(migratedAt)`; Delete pointer with `brewSk = :sk` |
   | Replace or delete | v2 only | Delete v2 with `attribute_not_exists(migratedFrom) AND updatedAt = :read`; replace: Put v1 and pointer at `attribute_not_exists(pk)`; delete: nothing else | v2 item with `attribute_not_exists(migratedFrom)` (replace: one Update; delete: Delete) |
   | Copy (`--apply`) | v1 only | Put v2 with `attribute_not_exists(pk)` and `migratedFrom`; Update v1 `SET migratedAt` with `attribute_not_exists(migratedAt) AND updatedAt = :read` | same |

   The rating marker (`RATED#<beanId>`) is put or deleted in the same transaction as the brew write in every row, decided by the rating state read and guarded by the rating condition on whichever brew item is written; nothing about it depends on the layout.

   **A failed condition** (`TransactionCanceledException` with a `ConditionalCheckFailed` reason on a brew item or pointer) means the brew changed state or content between the read and the commit. The writer reads both layouts again (the read above) and tries once more with the new state; a second failure is a `WriteConflictError`, answered as a raced write is today. If the second read finds no brew in either layout the answer is 404, as today. This is the same one-retry rule give-to-get already uses (`backfillRatedMarker`). A failed condition on the shelf entry, the idempotency key or the tombstone keeps today's meaning. Because the pointer leaves the v2 transactions and twin rows add items, the positions of the transaction items change: M19-T77 finds a failed item by its key, not by a fixed index (today `failed.includes(2)`, the index 4 or 5 of the idempotency key in `createBrew`, and `newShelfIndex` in `replaceBrew`).

   **The race the conditions close.** A replace reads `BREW#<id>` (miss), then the copy commits (v2 twin put, `migratedAt` set), then the replace reads the pointer and the v1 item and goes on on the v1 path. If it read the v1 item after the copy, it sees `migratedAt` and switches to the twin row. If it read the v1 item before the copy, its write carries `attribute_not_exists(migratedAt)` on the v1 item (and in `v2`, `attribute_not_exists(pk)` on the v2 Put), so the transaction fails, nothing is written, and the retry reads the twin. Without that condition the replace would rewrite the v1 item (a Put at a new `brewed_at` key drops `migratedAt`) next to a stale v2 twin: two truths. The same holds for a delete, and for the copy against a concurrent write (its condition on `updatedAt` and `migratedAt`).

   **Readers.** A v1 item with `migratedAt` always has an equal v2 twin, so listing readers skip it: the API's lists and the incremental pull, the export, give-to-get and the admin counts. A by-id read takes v2 first. The API's lists need no state across pages for this. The nightly Scan keeps per-partition state, as it already does (ADR 0100), and pairs a marked v1 item with its v2 item in the same partition: it counts the brew once. A marked v1 item whose v2 item was not seen in the partition can only come from a copy that committed during the Scan (the v2 range is read before the v1 range); its content is equal, so the Scan counts the v1 item once. A pair whose content differs cannot be made by the rules above and fails the night, closed.

   **Paging with skipped twins.** A Query's `Limit` counts items read, before any skip or `FilterExpression`. So a page can hold only twins' v1 items and return nothing kept. The lists skip twins in code (no `FilterExpression` for it), read on until the page is full or the range ends, and take the next cursor from the last sort key read, kept or skipped, so a page of only twins still returns a cursor. Today's code takes the cursor from the last kept item (`changedItems` in `repository-sync.ts`, `listUserItems` in `repository-core.ts`); M19-T77 changes that. If M19-T77 uses a `FilterExpression` instead, the incremental pull's filter is `(updatedAt >= :since OR attribute_not_exists(updatedAt)) AND attribute_not_exists(migratedAt)`, with the brackets. The admin counts may use `attribute_not_exists(migratedAt)` as a filter, because a count query counts after the filter and pages on its own.

   **Years before 1000.** The key order arguments in this ADR (v2 keys `BREW#0…` sort before v1 keys `BREW#2…`) hold for `brewed_at` years 1000 to 9999; a v1 key of a year below 1000 starts with `BREW#0` and sorts among the v2 keys. The patterns still tell the layouts apart, so nothing is misread; only the order argument for that one brew fails. M19-T77 rejects (400, invalid values) a `brewed_at` before the year 1000, not clamps it (a clamp would change the user's value without saying so); contract-keeper adds the bound to the description of `BrewInput.brewed_at` in the same contract change. The dry run counts stored brews below the year 1000 (expected 0).
6. **The contract first.** Contract-keeper changes the wording on the order of `GET /brews` before M19-T77 (section "Contract wording"). No field, type or status changes.
7. **Migration in steps**, each idempotent, resumable and with its own rollback (sections below): code first (switch off), then the switch on, then copy and verify, then, after a quiet period and with the owner's yes, delete the old items, then remove the old code (M19-T80).
8. **Invariants.** No new resource at all, so invariant 5 holds; the table stays in eu-central-1 (invariant 6). No new string field, no new user-facing value (invariant 1); the user id still comes only from the token (invariant 3; the migration script is an operator tool that walks partitions, not an API). Invariant 4 is not touched: the rebuild sees each brew once in either layout, and M19-T77 proves the 3-rater counts equal in both layouts with a differential test. Nothing in this ADR changes an invariant.

## Contract wording (contract-keeper, first step of M19-T77)

A search of `contracts/openapi.yaml` for "newest", "order", "sorted" and `brewed_at` finds one promise about the brew list order, and no "sorted by `brewed_at`" anywhere else:

- `paths./brews.get.summary` (line 1417 today): "List the caller's brews, newest first." Change to say that the list is in brew id order, newest created first (ADR 0103), not ordered by `brewed_at`, and that a client orders by `brewed_at` itself. Add one sentence in a `description` of the operation: while the migration of ADR 0103 lasts, brews of the old layout may come before the others, so a client must not rely on any order across pages; it merges by `brew_id`.
- `components.schemas.BrewInput.properties.brewed_at` (a `Timestamp`): add the bound "not before the year 1000; earlier is 400" (decision point 5, "Years before 1000"). The shared `Timestamp` schema stays as it is.
- `components.parameters.UpdatedSinceQuery` says nothing about order today. Add: "The items come in the same order as without updated_since (by brew id for /brews), not by any changed field." This makes the incremental pull's order explicit for all three lists (`/shelf` and `/recipes` are already in id order).
- The version note at the top (`info.description`) gets the line for the new patch version; the generated Swift (`scripts/generate-ios-api.mjs`) picks up the changed summary in its doc comments, so the generated file is regenerated in the same change (`--check` passes).

Outside the contract, M19-T77 also updates: docs/05 (data model rows for the brew and the pointer, and the sentence "so brews list newest first" under the data model), ADR 0010 (marked as amended by this ADR), and the comments in `repository-brews.ts` and `scan.ts`. The app's generated client and screens need no code change (see Context).

## What changes for the change cursor (ADR 0101)

- **Editing `brewed_at` in v2:** one transaction with an `UpdateItem` of `BREW#<id>` (values, `updatedAt`), the shelf entry check or the count move, the `RATED#` marker action, and the unconditional `SYNC#brews` touch. No delete and no put of the brew, so there is no remove-and-insert pair for any reader, and no `SYNC_DELETED#` record (there is none today either: a move was never a delete for the app). The next incremental pull finds the brew by `updatedAt` at the same key, and the page cursor (`I` + the sort key) stays valid. The full pull lists it at the same place as before the edit.
- **The copy** keeps `createdAt` and `updatedAt` of the v1 item and does not touch `SYNC#brews`. An incremental pull does not report copied brews as changed, and a full pull lists the same set of ids (twins are skipped). The migration is invisible to the app.
- A cursor made before the switch keeps working after it: the sync cursor is a time, and a page cursor carries a sort key that the readers accept in either layout.

## What each reader reads, phase by phase

All readers use the base table in every phase. "Both" means both key patterns under `BREW#`, in one Query.

| Phase | Writes (API) | `GET /brews/{id}`, replace, delete | `GET /brews` (full and `updated_since`) | Export | Delete account | Nightly Scan | Admin counts |
| --- | --- | --- | --- | --- | --- | --- | --- |
| P0 today | v1 | pointer, then item (2 reads, retry) | v1, newest `brewed_at` first | v1 | whole partition by key | v1 | prefix count |
| P1 code M19-T77 deployed, switch `v1` | v1 (and delete a v2 item if one exists; none does yet) | v2 `GetItem` (miss), then the v1 path | both; only v1 exists, so the order is still by `brewed_at` | both | unchanged | both | both |
| P2 switch `v2` | v2; a touched v1 brew moves to v2 | v2 first, the v1 path on a miss | both: the v1 range (by date) comes first in a descending Query, then the v2 range (by id) | both | unchanged | both | both |
| P3 copy done, twins exist | v2; a touched twin loses its v1 item | v2 hit | both, v1 items with `migratedAt` skipped | both, twins skipped | unchanged | both, a twin counted once (a pair with different content fails the night, closed) | count without `migratedAt` items |
| P4 old items deleted (`--finish`) | v2 | v2 (the v1 path only on a not-found) | v2, by id | v2 | unchanged | v2 | v2 |
| P5 M19-T80 | v2 | one `GetItem` | v2, by id | v2 | unchanged | v2, the scan note removed | v2 |

Two more readers, the same in every phase from P1 on:

- **Give-to-get** (`hasRatedBrewOfBean`, `findRatedBrew`, `backfillRatedMarker`): the `RATED#` marker is one `GetItem` as today. The fallback Query over `BREW#` returns both layouts; it skips a twin's v1 item and takes the v2 item, so `found.brewSk` names whichever item holds the brew. Its `ConditionCheck` on `found.brewSk` fails if a v1 item was moved or deleted after the Query (a v2-mode write on a v1 brew or a twin, or `--finish`); the one existing retry runs the Query again and finds the v2 item. Correct in both layouts.
- **The replay of `POST /brews`** (an Idempotency-Key repeated, ADR 0101): it reads the brew of the stored `resultId` with the dual read by id (v2, then the v1 path, then v2 once more on a miss) and writes nothing. A key whose result is gone (`replaces`) is decided only after both layouts were read. Correct in both layouts.

Account deletion queries every key of the partition and deletes them (ADR 0017); it needs no change in any phase. The weekly export is a table export and needs no change.

Paging while both layouts exist: a descending Query reads the v1 range before the v2 range. A v1-to-v2 move (switch `v2`) during a paged pull is therefore read once in the v2 range or twice, never missed; a twice-read brew is identical and the app upserts by id. Only a v2-to-v1 move (switch `v1`, a rollback) during a paged full pull can miss a brew for that one pull, as today.

The nightly Scan reads a partition whole and in key order inside one segment (ADR 0100). Inside a partition v2 keys (`BREW#0…`: a ULID of this century starts with `0`) sort before v1 keys (`BREW#2…`). So a v1-to-v2 move during the Scan can make the brew missed for one night but never seen twice (a v2-to-v1 write during the Scan, by `--undo-copy`, `--reverse` or a v1-mode replace, can show the same brew twice and fail the night closed, which is no data risk); twins are recognised by `migratedAt` and paired with the v2 item of the same partition (decision point 5, "Readers"). `--apply`, `--undo-copy` and `--reverse` are not run from 01:30 to 03:00 UTC, around the nightly run (02:00 UTC with a 15-minute window, in dev; prod when its schedule is on): a copy that commits during the Scan is counted correctly, but keeping the two apart keeps the run's counts comparable for the drill. After P4 a `brewed_at` edit during the Scan changes only the values seen (old or new), never the key, so the failure of the scan note is gone.

## The old code must not run once a v2 item exists

The code before M19-T77 does not know the v2 pattern: its export and its nightly Scan treat a `BREW#<id>` item as corrupt (`CorruptItemError`: the export answers 500, the night fails closed), and its list would return v2 items without being able to read them by id. So:

- M19-T77 is deployed to every function of the stage (API, nightly, admin) before the switch is turned on or the copy runs.
- Going back to code before M19-T77 needs `--reverse` first, and `--dry-run` must show 0 v2 brews before that deploy.

## Migration steps, checks and rollback

The tool is `scripts/ops/migrate-brew-keys.mjs` (M19-T78), run by the lead on dev with the `cupmark-operator` profile. It walks the user partitions that hold `BREW#` items (a parallel Scan of keys only, then one Query per partition), with a bounded number of partitions at once and back-off on throttling, and it prints counts only (no user id, no brew content; a before and after snapshot holds per-partition counts and a SHA-256 of the canonical brew list, kept in the session scratch folder, never in the repo). Modes:

- `--dry-run` (default): per layout, counts of partitions, v1 brews, pointers, v2 brews, twins, pointers without a brew and brews without a pointer. Writes nothing.
- `--apply` (copy): for each v1 brew without a twin, one transaction: `Put` of the v2 item (`attribute_not_exists(pk)`, same `values`, `brewId`, `shelfEntryId`, `beanId`, `createdAt`, `updatedAt`, plus `migratedFrom` = the v1 sort key) and `Update` of the v1 item `SET migratedAt` (condition: `attribute_not_exists(migratedAt)` and the `updatedAt` read). A failed condition means the brew was written meanwhile: skip it and pick it up on the next run. Idempotent: a second run finds only twins and writes nothing.
- `--verify`: every v1 item with `migratedAt` has a v2 twin with equal content; the number of distinct brew ids per partition is the same before and after; the snapshot hash per partition is unchanged.
- `--finish` (later, after the quiet period and the owner's yes; it deletes data): for each twin, one transaction: delete the v1 item (condition: `migratedAt` exists and `updatedAt` equals the v2 item's), delete its pointer (condition: `brewSk` is that key) and `REMOVE migratedFrom` on the v2 item (condition: `migratedFrom` is that key and `updatedAt` as read), so the v2 item is v2-only afterwards. Idempotent.
- `--undo-copy`: for each twin, one transaction: delete the v2 item (condition: `migratedFrom` is the v1 key and `updatedAt` as read) and `REMOVE migratedAt` on the v1 item (condition: `attribute_exists(migratedAt)` and `updatedAt` as read). Takes P3 back to P2.
- `--reverse`: first every twin is undone as in `--undo-copy` (the v1 item already holds the brew, so the v2 item is deleted and `migratedAt` removed). Then for each v2-only brew (no `migratedFrom`), one transaction: Put the v1 item and its pointer (`attribute_not_exists(pk)`, so a v1 item that exists is never overwritten) and delete the v2 item (condition: `attribute_not_exists(migratedFrom)` and `updatedAt` as read). Takes any phase back to v1 only, so that the code before M19-T77 can run again.

Permissions. The operator's dev policy allows `Query`, `Scan`, `PutItem`, `UpdateItem` and `DeleteItem` on `cupmark-dev-*` (`scripts/aws/cupmark-operator-checks-policy.json`). A transaction is authorised by the actions inside it, so the copy above (`Put` plus `Update`) needs no new permission. A `ConditionCheck` would need `dynamodb:ConditionCheckItem`, which the operator does not have; M19-T78 avoids it or asks the owner for it. The operator has no rights on prod data at all (see Prod).

| Step | What happens | Check | Rollback |
| --- | --- | --- | --- |
| 1. Code (M19-T77, switch `v1`) | Deploy the contract wording and the dual-read code. No infra change. | CI, the dev deploy, the M19-T77 tests (mixed account, differential counts). | Redeploy the previous code. No data changed. |
| 2. Switch `v2` on dev | New and touched brews are written in v2. | Create, edit `brewed_at`, delete a brew on a test account; the app's pull; `GET /export`. | Switch `v1` (a deploy). v2 brews stay readable; touched ones move back. To run the code before M19-T77 again, first `--reverse`, then `--dry-run` must show 0 v2 brews. |
| 3. `--dry-run`, then `--apply`, then `--verify` | Twins are made for every untouched v1 brew. | Counts per layout; distinct brew ids per partition equal; snapshot hashes equal; the next nightly run (see Drill). | `--undo-copy` (or leave the twins: they are harmless), and switch `v1` if wanted. |
| 4. Quiet period, then `--finish` (owner's yes) | The v1 items and pointers of twins are deleted. | `--dry-run` shows 0 v1 brews and 0 pointers; the same checks as step 3. | `--reverse` rebuilds v1 from v2. Last resort: a point-in-time restore to a new table `cupmark-<stage>-restore-<day>` and a per-account repair from it. The live table is never swapped or restored over (`infra/README.md`). |
| 5. Remove the old code (M19-T80) | The v1 read path, the pointer, the retry on GET, the twin rules and the scan note go. | Tests; docs/05 data model. | Redeploy step 4's code. |

## Restore runbook

No index is added, so the table's key schema and indexes stay as they are, and the restore runbook (`infra/README.md`, "Restore from an export") and the drill's import parameters (`docs/design/restore-drill.md` section 4: `pk`, `sk`, `gsi1`) need no change. A restored table holds whatever layout the source held at that time; the dual-read code reads either, so a restore during the migration needs no special step. Only the code before M19-T77 cannot read a restored table that holds v2 items (see above).

## The drill on dev (M19-T78)

The restore drill (M19-T33, `docs/design/restore-drill.md`) was run on 2026-12-16: point-in-time recovery is on (35 days), a point-in-time restore of the dev table took 233 s to `ACTIVE` (3,277 items, about 1.5 MB), an import of the weekly export about 110 s (3,168 items, 1.9 MB). Both times are mostly fixed overhead at this size. The migration drill uses that procedure as the safety net:

1. Before any write: `describe-continuous-backups` on `cupmark-dev-main` and note `LatestRestorableDateTime` (time T0); `--dry-run` and the snapshot; note the newest nightly run summary (beans, `AGG#` items written, brews seen).
2. Optional proof of the net, once: restore T0 into `cupmark-dev-restore-<day>` with the drill's commands and guard (about 4 minutes at this size), and compare its brew counts with the dry run. Delete the copy only with the owner's written yes (drill section 8). The import path (about 2 minutes) is a second net only; its data is up to a week old.
3. Steps 2 and 3 of the table above (switch on, copy, verify), each timed. ESTIMATE of the copy at dev size: at most about 1,700 transactions, at 4 partitions at once well under a minute; the dry run and verify a few seconds each.
4. The next nightly run on dev (the schedule is on in dev) against the run of the night before: `brews_seen` and `users_seen` equal, and no `AGG#` item written as changed (the ranking items are new every night anyway). Any difference must be explained by brews written in between (dev also gets test and smoke data); if none were written, an unchanged result is the proof that the counts and invariant 4 did not move.
5. The rollback is tried once: `--undo-copy` on dev, `--dry-run` shows the counts of step 1 again, then `--apply` again. The `--reverse` path is tried on one test account.
6. Write counts, durations and the before and after comparison into M19-T78. `--finish` on dev waits for the owner's yes (deleting data is on the stop list), after a quiet period the owner sets.

## Prod (M19-T79, owner)

Nothing here runs without the owner's explicit yes, given after reading the dev results. The lead opens one `human` issue with this checklist:

- [ ] Backup confirmed: `describe-continuous-backups` on `cupmark-prod-main` shows point-in-time recovery enabled; `LatestRestorableDateTime` noted (T0); the newest weekly export exists in the prod backups bucket.
- [ ] Time window: a quiet hour, not near the nightly run (prod's schedule is off today; if it is on by then, not from 01:30 to 03:00 UTC), and the owner is reachable for the whole window.
- [ ] Who runs it: the operator profile has no rights on prod data. Either the owner runs the script with admin rights, or the owner applies a time-limited prod policy for it first (the owner decides in this issue).
- [ ] Steps: (1) the prod deploy of M19-T77 with switch `v1` (owner approves the deploy); (2) a prod deploy with `brewKeyLayout: 'v2'`; (3) `--dry-run` with the snapshot, `--apply`, `--verify`; (4) later, after the quiet period and a second yes, `--finish`.
- [ ] Check: counts per layout before and after, distinct brew ids per account equal; 20 accounts compared by `GET /export` (or the snapshot hashes); the next nightly run writes no changed `AGG#` item; the app's pull on the owner's phone.
- [ ] Rollback, per step as in the table above: switch `v1`; `--undo-copy`; `--reverse`; last resort a point-in-time restore to T0 into a new table and a repair from it.

Estimated prod duration: linear in the number of brews, at the rate M19-T78 measures on dev (ESTIMATE until then; the prod item count was not read for this ADR). The drill's restore times are mostly fixed overhead at dev's size; the restore time of a much larger table is not known from the drill.

## Cost (ESTIMATE)

All figures are estimates. Prices are Frankfurt on-demand list prices from memory, not re-checked in the Pricing Calculator: about 0.76 USD per million write request units, about 0.15 USD per million read request units (docs/06 uses 0.16), about 0.31 USD per GB-month of storage. A transactional write costs 2 units per KB per item. Brew items are taken as at most 1 KB.

No resource is added: no index, no fixed fee, no new per-write cost. Per brew write, in write units:

| Write | Today (v1: brew, pointer, shelf, `SYNC#`) | v2 (brew, shelf, `SYNC#`) |
| --- | --- | --- |
| Create | 4 items x 2 = 8 | 3 x 2 = 6 |
| Replace, same `brewed_at` | 4 x 2 = 8 (pointer check, brew, shelf check, `SYNC#`) | 3 x 2 = 6 |
| Replace, new `brewed_at` | 5 x 2 = 10 (delete, put, pointer, shelf, `SYNC#`) | 3 x 2 = 6 |
| Delete | 5 x 2 = 10 (brew, pointer, shelf, `SYNC#`, `SYNC_DELETED#`) | 4 x 2 = 8 |
| `GET /brews/{id}` | 2 strongly consistent reads | 1 |

Every brew write is 2 to 4 units cheaper and a read by id needs half the reads. (docs/06 counts "about four write units" per brew; that figure left out the transaction's double charge and the `SYNC#` marker added since. M19-T77 corrects the assumption line.) The rated marker and the idempotency key add the same in both layouts. Storage shrinks by the pointer item, about 0.25 KB per brew with overhead.

| Volume | Brews (upper bound) | Storage saved per month | Writes per month | One-time migration (copy about 4 units, finish about 2 to 4 units per brew) |
| --- | --- | --- | --- | --- |
| Dev today (about 3,400 items) | about 1,700 | about 0.4 MB: nothing measurable | cheaper | about 12,000 units: about 0.01 USD |
| 10 x dev | about 17,000 | about 4 MB: under 0.01 USD | cheaper | about 0.09 USD |
| 100 x dev | about 170,000 | about 40 MB: about 0.01 USD | cheaper | about 0.9 USD |
| docs/06, 50,000 users (8 brews per user a month) | about 4.8 million after a year | about 1.2 GB: about 0.35 USD a month after a year | at least 0.8 million units, about 0.6 USD a month less | not applicable (the migration happens before that) |

While both layouts exist (P2 to P4) the twins and pointers take some extra storage (at dev size a few MB at most) and listing reads skip the twins' v1 items, which they still pay to read; both end with `--finish`. The DynamoDB line of docs/06 goes down by about 1 USD a month at 50,000 users and is unchanged at smaller sizes.

## Stop points

- The design itself: the owner confirms this ADR (then status `accepted`).
- Dev: steps 1 to 3 go ahead now behind the switch (owner, 2026-12-16). `--finish` on dev waits for the owner's yes (deleting data).
- Prod: every step (M19-T79) needs the owner's explicit yes, the prod deploys are approved by the owner, and `--finish` in prod needs a second yes after the quiet period.

## Consequences

- M19-T77 builds: the contract wording first (contract-keeper), then the v2 key builders and parsers in `keys.ts`, the dual reads, the write rules of point 5, the switch in `infra/src/config.ts`, and the docs (docs/05, docs/06 assumption line, ADR 0010 marked amended). No index, no other infra change.
- Implementation notes for M19-T77: `parseBrewSortKey` and the cursor check accept both patterns, and `classify` in `scan.ts` (the `BREW#` branch that checks the key against the brew id) accepts both and returns the layout and the marks for the pairing; the transaction item positions used by `failedConditions` (`failed.includes(2)` and the idempotency index 4 or 5 in `createBrew`, `newShelfIndex` in `replaceBrew`) shift, so failed items are found by key; `listUserItems` and `changedItems` take the next cursor from the last key read.
- `scripts/seed-dev-test-data.mjs` (about line 171) and its test write the v1 layout only. That stays until M19-T80: the dual read reads it, and the copy migrates seeded brews like any other. M19-T80 switches the seed to v2.
- The C5 symptom is gone for every reader once the migration is finished: lists, pulls, reads by id and the nightly Scan all read a key that never changes, strongly consistent (the Scan eventually consistent as before).
- The server no longer offers a list of brews by `brewed_at`. A future feature that needs one (a paged by-date list on the server) needs a new ADR, then likely the date index under Alternatives.
- The nightly Scan no longer fails on a moved brew once the migration is finished; the 3-day age limit stays as the backstop for other reasons (ADR 0035).
- M19-T81 (a sparse index for the nightly job) is separate and unchanged.
- ADR 0010's brew rules are replaced when this ADR is accepted and M19-T80 is done.

## Alternatives

- **A sparse global secondary index `gsi2` on `brewed_at` for a by-date list** (the first version of this ADR: `gsi2pk = USER#<sub>`, `gsi2sk = BREW#<brewedAt>#<id>`, projection ALL). It would keep the contract's by-date order. Not chosen (owner, 2026-12-16): a Query on a GSI is only eventually consistent, so a full pull could miss a brew written a moment before, and an edit of `brewed_at` still moves the brew's entry inside the index, so a paged full pull could still skip it and the phone would remove its synced copy until the next pull: the C5 symptom would remain for the full pull. It would also add a write unit per brew write (2 on a `brewed_at` change), about 0.85 KB of storage per brew, an infra change, a merge of two ranges during the migration and a change of the restore runbook, for an order that no screen uses.
- **A local secondary index on `brewed_at`.** Strongly consistent by-date reads, but an LSI can only be created with the table. It would need a new table, a copy of everything, and every function, policy, the weekly export schedule and the restore runbook pointed at it, while the old table is retained (deletion protection). It also limits each user's partition to 10 GB. Rejected.
- **More keys in `gsi1`** (`gsi1pk = USER#<sub>` on brews). Same cost per write as `gsi2`, and it would put users' brews into the operator's review and feedback index, so an operator query with a wrong key could reach a user's brews. Rejected.
- **Keep v1 and live with the pointer.** No migration, but every C5 cost stays and grows with the brews per user. Rejected by the quality plan.
- **Copy and switch in one step per user (no twins).** Fewer states, but a user with more than about 30 brews does not fit one transaction (100 items, three per brew), and without the v1 items there is no cheap rollback. Rejected.
- **Move instead of copy** (delete v1 at once). Saves the `--finish` step, but the rollback then always needs `--reverse`. Rejected for the first runs; `--finish` comes after a quiet period instead.
