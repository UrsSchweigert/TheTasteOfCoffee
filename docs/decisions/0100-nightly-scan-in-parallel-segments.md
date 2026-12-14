# 0100 The nightly Scan runs in parallel segments now, before the trigger

- Status: accepted (lead, ADR 0014; the owner asked for it through task M19-T23)
- Date: 2026-12-14
- Decided by: lead, task M19-T23 (batch `q-backend-1`); amends ADR 0035 points "Size bound", "Scale trigger" and "Alternatives"

## Context

ADR 0035 kept the nightly Scan sequential and said that a new ADR would split it into segments only after a run used more than half of its timeout or 60 percent of its memory, and that until then no segmentation code exists. The quality assessment (C6) found that the job held every brew of the table in memory. The owner asked for the change ahead of the trigger.

## Decision

1. The job reads the table in `NIGHTLY_SCAN_SEGMENTS` parallel Scan segments (`infra/src/config.ts`, default 4, environment `SCAN_SEGMENTS`, range 1 to 32).
2. Every plausibility rule, weight and group size depends on one user's items only. Inside a segment DynamoDB returns a partition whole and in key order, so the job holds one user's partition per segment, judges and weighs it when the next partition begins, adds the counted cups to per-bean accumulators and drops the brews (`Rebuilder`, `backend/src/aggregation/rebuild/rebuild.ts`). The merge step ADR 0035 feared does not exist: the accumulators are shared in the one process.
3. Fail closed as before: the first page error, undecodable item or rebuild error stops every segment and nothing is written. A partition key opened a second time, in the same or another segment, fails the run; `Rebuilder.addUser` refuses a user twice. The output equals the whole-table rebuild (differential test on the 20,000-brew history, and the independent oracle).
4. No new resource and no cost: the same read units, in less wall-clock time, in the same function (invariant 5).
5. The scale trigger of ADR 0035 stays as the signal to act, but its action changes: when a run passes half of the timeout or 60 percent of the memory, first raise the segment count (and the memory, which also gives CPU), then move to the sparse index of M19-T81. Memory is no longer proportional to brews: it holds one user's brews per segment, the per-bean accumulators with their distinct rater ids, and one small record per counted cup for the top group of a method.

## Alternatives

- Wait for the trigger (ADR 0035). Rejected by the owner's request; the change is small and tested.
- Merge per-segment results afterwards. Rejected: shared accumulators in one process need no merge and keep one code path.
