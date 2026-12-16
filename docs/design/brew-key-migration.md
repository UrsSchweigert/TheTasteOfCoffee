# Brew key migration: the tool

The tool for ADR 0103 is `scripts/ops/migrate-brew-keys.mjs`. The lead runs it on dev with the `cupmark-operator` profile. Prod is the owner's (ADR 0103, section "Prod"). Read the ADR first: the steps, the checks and the rollback are there; this page only lists the commands.

Set up once per shell (the SDK is backend's, so `npm ci` in `backend/` first):

```
export AWS_PROFILE=cupmark-operator AWS_REGION=eu-central-1
export CUPMARK_TABLE=cupmark-dev-main   # the default
```

Every mode prints counts only: no item, no user id, no brew id. Every write is one transaction with conditions on what was read, so a write by the API in between makes that brew skip (`skipped`); run again to pick it up. Every mode can be re-run. A run handles `--max-users` users (100 for writing modes); it prints `next_skip_users` when users are left: pass that number as `--skip-users`. `--skip-users` indexes a fresh sorted Scan, so a user added in between can shift it: re-run from 0 or use the final dry run to catch a missed user. A pause of `--delay-ms` (100) follows each transaction.

Guards. A table that does not start with `cupmark-dev-` is refused unless the call has `--stage prod` and `--i-have-the-owners-yes` and the table starts with `cupmark-prod-`. The region can only be eu-central-1. Writing modes refuse from 01:30 to 03:00 UTC (the nightly run is at 02:00 UTC with a 15-minute window; the 02:30 local time on the Mac is the UI test run, unrelated) and stop between two users when that window begins; `--ignore-nightly-hour` is for tests. No `ConditionCheck` is used (the dev operator lacks `dynamodb:ConditionCheckItem`); the tool needs only Scan, Query, and the Put, Update and Delete inside the transactions.

## The commands

```
S=scripts/ops/migrate-brew-keys.mjs
SNAP=$TMPDIR/brew-snapshot.json            # in scratch, never in the repo

node $S --dry-run --snapshot-out $SNAP     # before: counts and a snapshot (per user: brew count and a SHA-256)
node $S --apply                            # copy v1 brews to v2 keys (twins)
node $S --verify --snapshot-in $SNAP       # twins equal, no anomalies, snapshot unchanged
node $S --finish --yes-delete-old-items    # DELETES the v1 items and pointers; the owner's yes first
node $S --undo-copy                        # undo twins
node $S --reverse                          # undo twins, then move v2-only brews back to v1
```

## What each prints

Always: `mode`, `users_total`, `users_read`, then `v1_only`, `twins`, `v2_only`, `twins_differ` (a twin whose halves differ: needs a look; every writing mode leaves it alone), `anomalies` (items that fit no state, never touched), `pointers`, `pointers_without_brew`, `brews_without_pointer`, `before1000` (brews with `brewed_at` before the year 1000; expected 0).

- `--apply`: also `copied`, `undone`, `finished`, `moved_back`, `skipped` (all counted, only the matching one moves). A second run copies 0.
- `--verify`: with `--snapshot-in` also `snapshot_users_checked` and `snapshot_users_differ`. The last line is `verify: ok` (exit 0) or `verify: FAILED (<n>)` (exit 1). It fails on `twins_differ`, `anomalies` or a snapshot difference. Users that are not in the snapshot are not counted; a snapshot user with no partition left counts as a difference when the run covers all users (no `--skip-users` or `--max-users`).
- `--finish` without `--yes-delete-old-items` prints `refused: ...` and exits 2 before reading anything. `--yes-delete-old-items` with any other mode is refused too.
- `--undo-copy` and `--reverse` print `undone`; `--reverse` also `moved_back`. `--reverse` puts the v1 item and its pointer with `attribute_not_exists`, so an existing v1 item is never overwritten (that brew is skipped).
- `--snapshot-out <file>` adds `snapshot_users_written`. The file keys users by a short hash, so it holds no user id; keep it out of the repo anyway.

Exit codes: 0 done, 1 verify failed or an AWS error (the error name is printed, nothing else), 2 refused.

## Notes for the dev run

- The tool reads a partition with a strongly consistent Query and compares content by value, ignoring key order and the two marks.
- Users are handled one after the other (nothing runs in parallel); at dev size that is enough. ADR 0103 allows a few at once; add it only if prod needs it.
- The v1 sort key of a v2-only brew is rebuilt from its `values.brewed_at`, as the API does, so a brew moved back lands where the old code would have put it.
