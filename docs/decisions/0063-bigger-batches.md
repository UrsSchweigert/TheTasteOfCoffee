# 0063 Batches of up to six tasks; one full UI run per batch

- Status: accepted
- Date: 2026-12-04
- Decided by: owner (the 2,000-line figure was the lead's proposal)
- Changes: the batch size of 2026-11-29 (CLAUDE.md, "How work happens")

## Context

The UI suite had grown to 138 tests of about half a minute each and made progress slow. A rule that ran fewer UI tests per batch was considered and dropped in favour of fewer, bigger batches.

## Decision

- A batch holds up to six related tasks. About 2,000 changed lines is a soft goal, not a limit: a batch that goes over is not split or refused for that reason alone (owner).
- Every batch that changes the app runs the full UI suite once (`scripts/local-check.sh --ui-full`).
- A builder runs only the few UI tests that cover what it changed, not large UI sets.
- The other batching rules stay: related and unblocked tasks only, every task keeps its own acceptance criteria, tests, review and status, and a task that changes the store, sync or the contract, or needs a human, stays alone.

## Consequences

Fewer full runs per task (an estimate: about half). A review and a pull request are larger, a failure takes longer to pin down, and finished work waits longer for a build on the owner's phone.
