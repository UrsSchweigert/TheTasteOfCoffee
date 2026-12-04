# 0063 When the full UI suite runs

- Status: accepted
- Date: 2026-12-04
- Decided by: owner
- Changes: the practice under ADR 0056 (UI tests on the Mac)

## Context

The UI suite had grown to 138 tests of about half a minute each and made progress slow. On the same batch the builder and then the lead ran many of the same tests.

## Decision

- A builder runs only the few UI tests that cover what it changed.
- A normal batch gets the lighter suite (`scripts/local-check.sh --ui`, which skips the entries of `scripts/ci/pr-skipped-ui-tests.txt`).
- The full suite (`--ui-full`) runs when a batch touches a test listed in that file or shared UI-test support (as before), when the lighter run fails, when the owner reports a problem on a build, or when the owner asks.
- The lead suggests a full run about every 3 to 4 hours when app code changed since the last one, and starts it only when the owner agrees.
- No scheduled or nightly job (offered and declined).

## Consequences

Batches finish sooner (an estimate, not measured). A regression that only a skipped test would catch, from a change that does not touch those tests or shared support, can reach a build and stay until the next full run.
