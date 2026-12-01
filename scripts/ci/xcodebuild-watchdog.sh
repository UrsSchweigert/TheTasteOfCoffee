#!/usr/bin/env bash
# Stall watchdog for xcodebuild in CI (M2-T69).
#
# Usage: xcodebuild-watchdog.sh <silence-seconds> <max-attempts> -- <command...>
#
# Runs the command with stdout and stderr in a log file (also shown live). Every
# WATCHDOG_POLL seconds (default 10) it checks whether the log grew. After
# <silence-seconds> without growth it prints
#   watchdog: no output for N s (attempt k of m)
# runs WATCHDOG_DIAGNOSE (optional, a shell command line, BEFORE anything is killed, so it
# shows the stalled state; failures and a run longer than WATCHDOG_DIAGNOSE_LIMIT seconds,
# default 60, are ignored), kills the command's whole process group, runs WATCHDOG_RECOVER (optional, a shell
# command line; failures ignored) and starts the next attempt. After <max-attempts>
# stalled attempts it exits 1.
# A command that ends on its own returns its own exit code and is NOT retried: a
# real test failure must not be run again.
#
# Tolerates macOS bash 3.2: no associative arrays, no `wait -n`, no mapfile.

if [ "$#" -lt 4 ] || [ "$3" != "--" ]; then
  echo "usage: $0 <silence-seconds> <max-attempts> -- <command...>" >&2
  exit 2
fi
silence="$1"
max="$2"
shift 3
case "$silence$max" in *[!0-9]*|"") echo "watchdog: silence and attempts must be whole numbers" >&2; exit 2 ;; esac
if [ "$silence" -lt 1 ] || [ "$max" -lt 1 ]; then
  echo "watchdog: silence and attempts must be at least 1" >&2
  exit 2
fi
poll="${WATCHDOG_POLL:-10}"
case "$poll" in *[!0-9]*|"0"|"") echo "watchdog: WATCHDOG_POLL must be a whole number of at least 1" >&2; exit 2 ;; esac

# Job control: each background job gets its own process group (pgid = pid), so one
# kill reaches xcodebuild and all its children.
set -m

here="$(cd "$(dirname "$0")" && pwd)"
workdir="$(mktemp -d "${TMPDIR:-/tmp}/watchdog.XXXXXX")" || exit 2
cmd_pid=""
tail_pid=""

kill_group() {
  [ -n "$cmd_pid" ] || return 0
  kill -TERM -- "-$cmd_pid" 2>/dev/null || true
  local i=0
  while [ "$i" -lt 5 ] && kill -0 "$cmd_pid" 2>/dev/null; do
    sleep 1
    i=$((i + 1))
  done
  kill -KILL -- "-$cmd_pid" 2>/dev/null || true
  wait "$cmd_pid" 2>/dev/null || true
}

stop_tail() {
  if [ -n "$tail_pid" ]; then
    sleep 1 # let the last lines reach the screen
    kill "$tail_pid" 2>/dev/null || true
    wait "$tail_pid" 2>/dev/null || true
    tail_pid=""
  fi
}

on_signal() {
  echo "watchdog: interrupted, stopping the command"
  kill_group
  stop_tail
  rm -rf "$workdir"
  exit 130
}
trap on_signal INT TERM

attempt=1
while [ "$attempt" -le "$max" ]; do
  log="$workdir/attempt-$attempt.log"
  : > "$log"
  echo "watchdog: attempt $attempt of $max: $*"
  "$@" > "$log" 2>&1 < /dev/null &
  cmd_pid=$!
  tail -n +1 -f "$log" &
  tail_pid=$!

  last_size=0
  last_growth=$SECONDS
  stalled=false
  while kill -0 "$cmd_pid" 2>/dev/null; do
    sleep "$poll"
    # The command may have ended during the sleep: keep its own exit code, no stall check.
    kill -0 "$cmd_pid" 2>/dev/null || break
    size=$(wc -c < "$log" | tr -d ' ')
    if [ "$size" != "$last_size" ]; then
      last_size="$size"
      last_growth=$SECONDS
    elif [ $((SECONDS - last_growth)) -ge "$silence" ]; then
      stalled=true
      break
    fi
  done

  if [ "$stalled" = "true" ]; then
    echo "watchdog: no output for $((SECONDS - last_growth)) s (attempt $attempt of $max)"
    if [ -n "${WATCHDOG_DIAGNOSE:-}" ]; then
      echo "watchdog: diagnosing before the kill: $WATCHDOG_DIAGNOSE"
      "$here/bounded.sh" "${WATCHDOG_DIAGNOSE_LIMIT:-60}" 1 -- bash -c "$WATCHDOG_DIAGNOSE" || true
    fi
    kill_group
    stop_tail
    cmd_pid=""
    if [ -n "${WATCHDOG_RECOVER:-}" ]; then
      echo "watchdog: recovering: $WATCHDOG_RECOVER"
      bash -c "$WATCHDOG_RECOVER" || true
    fi
    attempt=$((attempt + 1))
    continue
  fi

  code=0
  wait "$cmd_pid" || code=$?
  cmd_pid=""
  stop_tail
  rm -rf "$workdir"
  exit "$code"
done

echo "watchdog: the command stalled in all $max attempts (no output for $silence s each); giving up"
rm -rf "$workdir"
exit 1
