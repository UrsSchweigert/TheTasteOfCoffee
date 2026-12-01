#!/usr/bin/env bash
# Gets a wedged CoreSimulator service going again, in CI (M2-T105). Used by the `ios` and
# `ios-newest` jobs and by scripts/ci/boot-simulator.sh.
#
# Usage:
#   simulator-ready.sh list      print `xcrun simctl list devices available` on stdout
#   simulator-ready.sh recover   only run the recovery (used by boot-simulator.sh)
#
# Why: on some GitHub macOS runners the simulator service is stuck at job start and
# `simctl list` does not answer (seven runs on 2026-12-01; each cleared on a re-run).
#
# `list`: up to SIM_LIST_ATTEMPTS (default 3) tries, each under SIM_LIST_LIMIT seconds (default
# 30; LIST_TIMEOUT is the older name and also works) through scripts/ci/bounded.sh. After a try that
# timed out, and before the next one, the recovery runs:
#   1. `xcrun simctl shutdown all`                 bounded by SIM_SHUTDOWN_LIMIT (default 20 s)
#   2. `killall -9 com.apple.CoreSimulator.CoreSimulatorService`  bounded by SIM_KILL_LIMIT
#      (default 10 s); "no process" is fine, launchd starts the service again on demand
#   3. a pause of SIM_SETTLE seconds (default 5; 0 = none) for the service to come back
# Every recovery command tolerates failure and timeout: its exit code is logged, never fatal.
# Worst case with the defaults: 3 x 30 + 2 x (20 + 10 + 5) = 160 s.
# Log lines go to stderr (stdout carries only the listing), prefixed `simulator-ready:`, and
# say which try answered and how many recoveries it took.
# Exit codes: 0 answered; 124 never answered (the message the old step printed is repeated);
# any other code is the exit code of a list command that ended on its own (not retried).
# Tolerates macOS bash 3.2: no associative arrays, no `wait -n`, no mapfile.

here="$(cd "$(dirname "$0")" && pwd)"
bounded="$here/bounded.sh"
list_limit="${SIM_LIST_LIMIT:-${LIST_TIMEOUT:-30}}"
attempts="${SIM_LIST_ATTEMPTS:-3}"
shutdown_limit="${SIM_SHUTDOWN_LIMIT:-20}"
kill_limit="${SIM_KILL_LIMIT:-10}"
settle="${SIM_SETTLE:-5}"
for v in "$list_limit" "$attempts" "$shutdown_limit" "$kill_limit" "$settle"; do
  case "$v" in *[!0-9]*|"") echo "simulator-ready: limits must be whole numbers" >&2; exit 2 ;; esac
done
if [ "$list_limit" -lt 1 ] || [ "$attempts" -lt 1 ] || [ "$shutdown_limit" -lt 1 ] || [ "$kill_limit" -lt 1 ]; then
  echo "simulator-ready: limits and attempts must be at least 1" >&2
  exit 2
fi

log() { echo "simulator-ready: $*" >&2; }

recover() {
  local c=0
  log "recovery: xcrun simctl shutdown all (limit $shutdown_limit s)"
  "$bounded" "$shutdown_limit" 1 -- xcrun simctl shutdown all >&2 || c=$?
  log "recovery: shutdown all exit $c (124 = no answer; ignored)"
  c=0
  log "recovery: killall -9 com.apple.CoreSimulator.CoreSimulatorService (limit $kill_limit s)"
  "$bounded" "$kill_limit" 1 -- killall -9 com.apple.CoreSimulator.CoreSimulatorService >&2 || c=$?
  log "recovery: killall exit $c (nonzero = no such process or no answer; ignored)"
  if [ "$settle" -gt 0 ]; then
    log "recovery: waiting $settle s for launchd to restart the service"
    sleep "$settle"
  fi
  return 0
}

list_devices() {
  local out code attempt=1 recoveries=0
  out="$(mktemp "${TMPDIR:-/tmp}/simulator-ready.XXXXXX")" || exit 2
  trap 'rm -f "$out"' EXIT
  while [ "$attempt" -le "$attempts" ]; do
    log "list attempt $attempt of $attempts (limit $list_limit s)"
    code=0
    "$bounded" "$list_limit" 1 -- xcrun simctl list devices available > "$out" || code=$?
    if [ "$code" -eq 0 ]; then
      log "list answered on attempt $attempt of $attempts after $recoveries recovery run(s)"
      cat "$out"
      return 0
    fi
    if [ "$code" -ne 124 ]; then
      log "'xcrun simctl list devices available' failed on its own (exit $code); not retried"
      return "$code"
    fi
    if [ "$attempt" -lt "$attempts" ]; then
      recover
      recoveries=$((recoveries + 1))
    fi
    attempt=$((attempt + 1))
  done
  echo "The simulator service did not answer 'xcrun simctl list devices available' ($attempts tries of $list_limit s, $recoveries recovery run(s) in between). The runner is unhealthy: re-run the job." >&2
  return 124
}

case "${1:-}" in
  list) list_devices; exit $? ;;
  recover) recover; exit 0 ;;
  *) echo "usage: $0 list|recover" >&2; exit 2 ;;
esac
