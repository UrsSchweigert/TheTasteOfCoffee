# 0055 The StoreKit simulator tests run on the Mac only

- Status: accepted (owner, 2026-12-02); superseded in part by ADR 0056 (its sentence "The UI-test step stays in CI for now")
- Date: 2026-12-02
- Decided by: owner

## Context

`StoreKitTestSessionTests` (M4-T21, `StoreKitTest` against `ios/StoreKit/Cupmark.storekit`) and the StoreKit prime (`scripts/ci/prime-storekit.sh`, issues #267 and #270) stall or time out on the CI runner (Xcode 16.4, iOS 18.6) in run after run; PR #277's first run failed in `testARenewalAndARefundArriveThroughTheUpdates` after 76 s and the prime's warm-up stalled. The cause on iOS 18.6 was never identified. On the owner's Mac (Xcode 27.2, iOS 27.2) the same tests run reliably. The next-task skill forbids a skipped, disabled, bounded or quarantined test to get green.

## Decision

- Only `CupmarkTests/StoreKitTestSessionTests` and the StoreKit prime leave CI. Both unit-test steps (`ios`, `ios-newest`) pass `-skip-testing:CupmarkTests/StoreKitTestSessionTests` and no longer run the prime. Every other unit test stays.
- `scripts/local-check.sh` keeps the prime and runs the class. `scripts/local-check.test.mjs` encodes this as the one allow-listed difference between CI and the local plan.
- This is a named exception to the skill rule against skipped tests; no other test may follow it. The unit step timeout goes back from 20 to 16 minutes (the prime's warm-up read is gone), the `ios` job from 92 to 88 and `ios-newest` from 46 to 42.
- The UI-test step stayed in CI at first; ADR 0056 (2026-12-02) then moved it to the Mac as well.

## Consequences

- No check of the purchase layer on iOS 18.6 in CI. The Mac result is believed; the lead must run the local check for any change under `ios/Cupmark/Subscription/`.
- A regression visible only on iOS 18.6 would not be caught before release.
- The prime script and its own node tests stay in the repository, because the Mac check uses them.

## What would bring them back

A newer runner image with Xcode 27 (issue #235), where the tests can be shown to run reliably, or a found cause of the stall on 18.6.

## Note added at review

The prime script's own test (`scripts/ci/prime-storekit.test.mjs`) stays in the scripts job of CI, because the Mac check still uses the prime. StoreKit coverage now depends on the lead running `scripts/local-check.sh` for every change under `ios/Cupmark/Subscription/` and anything else that touches the purchase layer, and on reading its last line in the pull request.
