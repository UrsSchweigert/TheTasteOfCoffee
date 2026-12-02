#!/usr/bin/env bash
# Primes the simulator for the StoreKit tests (M4-T21, issues 267 and 270).
#
# 1. In the first process after the app is installed on a simulator, StoreKit sends
#    Product.purchase() to the Sandbox instead of the local configuration: the simulator shows
#    "Sign in to Apple Account" and the purchase never returns. A test session created in that
#    process does not change it (probes on Xcode 27.2, 2026-12-02); it does save the
#    configuration, and every later process of the app buys from the local file. So this first
#    runs one StoreKit test that makes no purchase, in an xcodebuild call of its own. Its result
#    counts: a failure fails the step, as before.
#
# 2. Experiment (issue 270): after step 1 every purchase returned on the runner, but the FIRST
#    transaction read of the unit-test process (`attach` in test00WarmUpStoreKit, which reads
#    Transaction.unfinished and currentEntitlements) still did not finish within 150 s, while the
#    same read in the next test returned at once. Step 1 makes no transaction read, so it cannot
#    say whether that slow read happens once per SIMULATOR or once per PROCESS. Step 2 runs
#    test00WarmUpStoreKit on its own, in a second process, before the unit tests:
#    - the unit step's test00WarmUpStoreKit then passes: the slow read is once per simulator,
#      and this step absorbs it;
#    - it still stalls there: it is once per process, and the StoreKit daemon log of the failed
#      step's diagnostics (scripts/ci/storekit-log.sh) shows what storekitd waits for.
#    Step 2 never fails this script: a pass, a failure and a stall are only logged, with the
#    time taken ("prime: warm-up read ..."). It is bounded by PRIME_WARMUP_LIMIT seconds
#    (default 200: the test's own warm-up step is 150 s, its allowance 180 s), so it costs at
#    most about 3.5 minutes and stays under the 300 s silence window of the watchdog that wraps
#    this script. The unit step still runs test00WarmUpStoreKit as a real, gating test.
#
# Usage: prime-storekit.sh <xcodebuild test-without-building arguments...>
# The arguments are the unit-test step's project, scheme, destination and derived data; without
# them xcodebuild would run nothing useful, so the script refuses to start.
# Tolerates macOS bash 3.2: no mapfile, no associative arrays.
set -euo pipefail

if [ "$#" -eq 0 ]; then
  echo "usage: $0 <xcodebuild test-without-building arguments...>" >&2
  echo "  for example: -project Cupmark.xcodeproj -scheme Cupmark -configuration Debug -destination <destination> -derivedDataPath <path>" >&2
  exit 2
fi

here="$(cd "$(dirname "$0")" && pwd)"
limit="${PRIME_WARMUP_LIMIT:-200}"
case "$limit" in *[!0-9]*|"") echo "prime: PRIME_WARMUP_LIMIT must be a whole number of seconds" >&2; exit 2 ;; esac

# Step 1: the configuration test (no purchase, no transaction read). Gating.
echo "prime: configuration test"
xcodebuild test-without-building "$@" \
  -only-testing:CupmarkTests/StoreKitTestSessionTests/testTheLocalConfigurationSellsBothPlaceholderPlans \
  -test-timeouts-enabled YES \
  -default-test-execution-time-allowance 60 \
  CODE_SIGNING_ALLOWED=NO

# Step 2: the first transaction read in a process of its own. Not gating.
echo "prime: warm-up read (test00WarmUpStoreKit), at most $limit s, result not gating"
start=$SECONDS
code=0
"$here/bounded.sh" "$limit" 1 -- \
  xcodebuild test-without-building "$@" \
    -only-testing:CupmarkTests/StoreKitTestSessionTests/test00WarmUpStoreKit \
    -test-timeouts-enabled YES \
    -default-test-execution-time-allowance 180 \
    -maximum-test-execution-time-allowance 180 \
    CODE_SIGNING_ALLOWED=NO || code=$?
elapsed=$((SECONDS - start))
if [ "$code" -eq 0 ]; then
  echo "prime: warm-up read passed in $elapsed s"
elif [ "$code" -eq 124 ]; then
  echo "prime: warm-up read stalled: no end within $limit s (stopped after $elapsed s; not gating)"
else
  echo "prime: warm-up read failed with exit $code after $elapsed s (not gating)"
fi
exit 0
