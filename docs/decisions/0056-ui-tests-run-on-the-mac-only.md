# 0056 The UI tests run on the Mac only

- Status: accepted (owner, 2026-12-02)
- Date: 2026-12-02
- Decided by: owner

## Context

The `UI tests` step of the `ios` job (`CupmarkUITests` on Xcode 16.4, iOS 18.6) is the longest part of the macOS run, 25 minutes and more. It failed twice in a row on the runner for a flaky test. The owner believes the Mac, which has the current Xcode and iOS, more than the pinned runner toolchain (see ADR 0055, which already moved the StoreKit tests there). Five or six UI tests are red on a clean `main` on the Mac (iOS 27.2) while they pass on the runner; they are tracked in issue #275.

## Decision

- The `UI tests` step is removed from the `ios` job of `.github/workflows/ci.yml`, and with it everything only it needed. `ios-newest` never ran UI tests. The post-merge run on `main` therefore no longer runs a full UI suite either.
- The `ios` job keeps the build, the unit tests (the StoreKit tests are already off CI, ADR 0055), the diagnostics step and the script and audit checks. The job timeout falls from 88 to 54 minutes (2 + 2 + 4 + 12 + 15 + 16 + 3). `ci-ok` and its `needs` are unchanged.
- `scripts/local-check.sh --ui` (the lighter suite from `scripts/ci/pr-skipped-ui-tests.txt`) and `--ui-full` stay. A branch that changes `ios/Cupmark/` or `ios/CupmarkUITests/` runs the UI tests by default; when the ios group runs without them it prints a WARNING line. `scripts/local-check.test.mjs` encodes the UI tests as the second allow-listed Mac-only difference (the first is the StoreKit class), so no other CI step can disappear silently.
- The weekly report-only accessibility audits (`ios-audits.yml`) are unchanged.
- Before every push that touches a screen, navigation, an accessibility identifier or a UI test, the lead runs the UI tests locally and pastes the result (the last line of `local-check.sh`) into the pull request. Tests that are red on a clean `main` on the Mac (issue #275) are not blamed on a task.

## Consequences

- No UI check on iOS 18.6 in CI. A layout or behaviour regression that shows only on the older iOS is not caught before release.
- The Mac result, which the owner believes, is the check. It depends on the lead running it and reporting it in the pull request.
- Shorter and cheaper macOS runs, and no red CI from a flaky UI test.
- Until issue #275 is fixed, the Mac UI run is not a fully clean signal.

## What would bring them back

A newer runner image with Xcode 27 (issue #235), where the suite can be shown to run reliably, or, once the Mac suite is clean, a nightly UI run if one is wanted.

See also ADR 0055 (the StoreKit tests, the first move to the Mac). Its sentence "The UI-test step stays in CI for now" is superseded by this decision.
