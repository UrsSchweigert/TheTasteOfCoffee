#!/usr/bin/env bash
# Prints what the simulator's StoreKit daemons logged in the last minutes (M4-T21, issue 267),
# so a stalled StoreKit test in CI says where the daemon was: the app's own log does not.
# Only fixed lines of Apple's daemons and the app's StoreKit subsystem; nothing here is a secret
# (local test transactions, no account). Tolerates failure. Tolerates macOS bash 3.2.
#
# Usage: storekit-log.sh [minutes, default 12] [max lines, default 600]
minutes="${1:-12}"
lines="${2:-600}"
echo "--- StoreKit daemon log, last ${minutes} minutes (at most ${lines} lines)"
xcrun simctl spawn booted log show --last "${minutes}m" --style compact --predicate \
  'process == "storekitd" OR process == "appstored" OR (process == "Cupmark" AND subsystem == "com.apple.storekit")' \
  | grep -E 'TransactionQuery|Query returned|Finished iterating|Octane|Sandbox|uthenticat|sync|Sync|bag|Bag|Purchase|purchase|Initialized with server|saveConfiguration|deleteAllTransactions|Clearing|timed out|timeout|rror' \
  | cut -c1-400 | tail -n "$lines" || true
echo "--- end of the StoreKit daemon log"
