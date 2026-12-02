#!/usr/bin/env bash
# Primes the simulator for the StoreKit tests (M4-T21, issue 267).
#
# In the first process after the app is installed on a simulator, StoreKit sends
# Product.purchase() to the Sandbox instead of the local configuration: the simulator shows
# "Sign in to Apple Account" and the purchase never returns. A test session created in that
# process does not change it (probes on Xcode 27.2, 2026-12-02); it does save the configuration,
# and every later process of the app buys from the local file. So this runs one StoreKit test
# that makes no purchase, in an xcodebuild call of its own, before the unit tests.
#
# Usage: prime-storekit.sh <xcodebuild test-without-building arguments...>
# The arguments are the unit-test step's project, scheme, destination and derived data.
set -euo pipefail

exec xcodebuild test-without-building "$@" \
  -only-testing:CupmarkTests/StoreKitTestSessionTests/testTheLocalConfigurationSellsBothPlaceholderPlans \
  -test-timeouts-enabled YES \
  -default-test-execution-time-allowance 60 \
  CODE_SIGNING_ALLOWED=NO
