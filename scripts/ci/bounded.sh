#!/usr/bin/env bash
# Time limit with retries for one command in CI (M2-T75). macOS has no `timeout`.
#
# Usage: bounded.sh <limit-seconds> <max-attempts> -- <command...>
#
# Runs the command (its output goes straight to this script's output). If it is still
# running after <limit-seconds> it prints
#   bounded: <command> did not finish in N s (attempt k of m)
# kills the command's whole process group and starts the next attempt. A command that
# ends on its own returns its own exit code and is NOT retried. After <max-attempts>
# timeouts it prints a final message and exits 124 (the exit code of GNU timeout).
# BOUNDED_POLL (default 1) is the check interval in seconds.
#
# Tolerates macOS bash 3.2: no associative arrays, no `wait -n`, no mapfile.

if [ "$#" -lt 4 ] || [ "$3" != "--" ]; then
  echo "usage: $0 <limit-seconds> <max-attempts> -- <command...>" >&2
  exit 2
fi
limit="$1"
max="$2"
shift 3
case "$limit$max" in *[!0-9]*|"") echo "bounded: limit and attempts must be whole numbers" >&2; exit 2 ;; esac
if [ "$limit" -lt 1 ] || [ "$max" -lt 1 ]; then
  echo "bounded: limit and attempts must be at least 1" >&2
  exit 2
fi
poll="${BOUNDED_POLL:-1}"
case "$poll" in *[!0-9]*|"0"|"") echo "bounded: BOUNDED_POLL must be a whole number of at least 1" >&2; exit 2 ;; esac

# Each background job gets its own process group (pgid = pid): one kill reaches the children.
set -m

pid=""
on_signal() {
  [ -n "$pid" ] && kill -KILL -- "-$pid" 2>/dev/null
  exit 130
}
trap on_signal INT TERM

attempt=1
while [ "$attempt" -le "$max" ]; do
  "$@" < /dev/null &
  pid=$!
  start=$SECONDS
  timed_out=false
  while kill -0 "$pid" 2>/dev/null; do
    if [ $((SECONDS - start)) -ge "$limit" ]; then
      timed_out=true
      break
    fi
    sleep "$poll"
  done
  if [ "$timed_out" = "true" ]; then
    echo "bounded: $* did not finish in $limit s (attempt $attempt of $max)" >&2
    kill -TERM -- "-$pid" 2>/dev/null || true
    sleep 1
    kill -KILL -- "-$pid" 2>/dev/null || true
    wait "$pid" 2>/dev/null || true
    pid=""
    attempt=$((attempt + 1))
    continue
  fi
  code=0
  wait "$pid" || code=$?
  pid=""
  exit "$code"
done
echo "bounded: $* did not finish in any of $max attempts ($limit s each); giving up" >&2
exit 124
