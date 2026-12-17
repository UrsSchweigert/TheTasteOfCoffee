#!/usr/bin/env bash
# The nightly FULL run of the UI tests on the Mac (M2-T197, ADR 0075). launchd starts it
# (scripts/nightly/app.cupmark.nightly-ui.plist.template, scripts/nightly/README.md); it
# can be run by hand too.
#
# What it does, in this order:
#   1. refuses to start (result SKIPPED) while an Xcode build, another UI run or
#      scripts/local-check.sh is active, or while another nightly run holds the lock;
#   2. frees its own disk space (old logs, old result bundles) and is SKIPPED when less
#      than CUPMARK_NIGHTLY_MIN_FREE_GB is free after that;
#   3. brings its own checkout (a git worktree, detached) to origin/main;
#   4. creates a clean simulator, runs `scripts/local-check.sh --only ios --ui-full` of that
#      checkout on it, and deletes the simulator, whatever the result;
#   5. writes a dated log and a short summary, and on a pass the `last-success` marker.
#
# Files, all under CUPMARK_NIGHTLY_DIR (default ~/.cupmark/nightly):
#   latest-summary.txt           the summary of the newest FINISHED run (PASS or FAIL): one
#                                `cat` says everything. A skipped start never replaces it.
#   summaries/summary-<stamp>.txt one per finished run (date, commit, counts, failed tests,
#                                duration)
#   summaries/skip-<stamp>.txt   one per skipped start, and `last-skip`, the newest of them
#   logs/full-ui-<stamp>.log     the output of local-check.sh (the stamp has the seconds and
#                                the process id, so no start writes into another's log)
#   steps/                       the step logs of local-check.sh (the xcodebuild output)
#   last-success                 written on a PASS: epoch, date and commit
#   last-run                     written when the tests ran (PASS or FAIL)
#   lock/                        held while a run is active (its pid and start time)
#   checkout/                    the worktree the tests are built from
#
# Usage: scripts/nightly/full-ui-run.sh [--status | --dry-run]
#   --status   print the summary of the newest finished run; says loudly ("!!! NIGHTLY UI
#              RUN MISSED") when no run finished in the last CUPMARK_NIGHTLY_MAX_AGE_HOURS,
#              says when a run is in progress, and shows the last skipped start when it is
#              newer than the last finished run. Exit 0 only when the newest finished run
#              passed and is fresh. Starts nothing.
#   --dry-run  say what a run would do (the guards are checked) and change nothing
#
# Environment:
#   CUPMARK_NIGHTLY_DIR            where everything goes (default ~/.cupmark/nightly)
#   CUPMARK_NIGHTLY_REPO           the repository the checkout is a worktree of (default:
#                                  the one this script is in)
#   CUPMARK_NIGHTLY_REF            what to test (default origin/main)
#   CUPMARK_NIGHTLY_DEVICE         the simulator model (default "iPhone 18 Pro")
#   CUPMARK_UI_WORKERS             simulators at once for the UI suite, 1 to 4 (default 2, the default of local-check.sh; 1 = one simulator; M19-T53)
#   CUPMARK_NIGHTLY_MIN_FREE_GB    default 30
#   CUPMARK_NIGHTLY_KEEP_DAYS      logs and summaries older than this are deleted (default 14)
#   CUPMARK_NIGHTLY_MAX_AGE_HOURS  a finished run older than this is a missed night (default 36)
#
# Exit codes: 0 PASS, 1 FAIL, 2 usage, 3 SKIPPED. It never touches AWS, GitHub (but a
# `git fetch`), another simulator than its own, or a file outside CUPMARK_NIGHTLY_DIR.
# Tolerates macOS bash 3.2. The whole script is one brace group, so bash has read all of
# it before it runs: launchd may start the copy inside the checkout that step 3 updates.
set -uo pipefail
{

mode=run
case "${1:-}" in
  '') ;;
  --status) mode=status ;;
  --dry-run) mode=dry ;;
  -h|--help) sed -n '2,52p' "$0" | sed -E 's/^# ?//'; exit 0 ;;
  *) echo "nightly: unknown option $1 (see --help)" >&2; exit 2 ;;
esac
[ "$#" -le 1 ] || { echo "nightly: one option at most" >&2; exit 2; }

script_repo="$(cd "$(dirname "$0")/../.." && pwd)"
dir="${CUPMARK_NIGHTLY_DIR:-$HOME/.cupmark/nightly}"
repo="${CUPMARK_NIGHTLY_REPO:-$script_repo}"
ref="${CUPMARK_NIGHTLY_REF:-origin/main}"
device="${CUPMARK_NIGHTLY_DEVICE:-iPhone 18 Pro}"
min_free_gb="${CUPMARK_NIGHTLY_MIN_FREE_GB:-30}"
keep_days="${CUPMARK_NIGHTLY_KEEP_DAYS:-14}"
max_age_hours="${CUPMARK_NIGHTLY_MAX_AGE_HOURS:-36}"
checkout="$dir/checkout"
latest="$dir/latest-summary.txt"
now="$(date +%s)"
stamp="$(date '+%Y-%m-%d_%H%M%S')-$$"
started="$(date '+%Y-%m-%d %H:%M')"
# The one header of a missed night: the summaries, --status, the README, ADR 0075 and
# CLAUDE.md all use this string.
MISSED_HEADER='!!! NIGHTLY UI RUN MISSED'

# What was missed when no run finished within max_age_hours, else nothing.
missed_note() {
  local last_epoch last_text age_h
  if [ ! -f "$dir/last-run" ]; then
    echo "no nightly run has ever finished here ($dir/last-run does not exist)."
    return 0
  fi
  last_epoch="$(cut -d' ' -f1 < "$dir/last-run")"
  last_text="$(cut -d' ' -f2- < "$dir/last-run")"
  case "$last_epoch" in ''|*[!0-9]*) echo "$dir/last-run is unreadable."; return 0 ;; esac
  age_h=$(( (now - last_epoch) / 3600 ))
  if [ "$age_h" -ge "$max_age_hours" ]; then
    echo "no nightly run finished in the last $age_h hours (the last one: $last_text)."
  fi
}

# The pid of a run that holds the lock and is alive, else nothing.
live_lock_pid() {
  local pid
  [ -d "$dir/lock" ] || return 0
  pid="$(cat "$dir/lock/pid" 2>/dev/null || true)"
  case "$pid" in ''|*[!0-9]*) return 0 ;; esac
  if kill -0 "$pid" 2>/dev/null; then echo "$pid"; fi
}

if [ "$mode" = status ]; then
  missed="$(missed_note)"
  if [ -n "$missed" ]; then
    echo "$MISSED_HEADER: $missed"
    echo "!!! Check the launchd job (scripts/nightly/README.md), then run scripts/local-check.sh --ui-full by hand."
  fi
  running="$(live_lock_pid)"
  if [ -n "$running" ]; then
    echo "nightly: a run is in progress (pid $running, started $(cat "$dir/lock/started" 2>/dev/null || echo unknown)); below is the newest FINISHED run."
  fi
  if [ -f "$latest" ]; then
    cat "$latest"
  else
    echo "nightly: no finished run yet ($latest)."
  fi
  # A skipped start after the last finished run: the finished result above is older than it looks.
  skip_seq="$(cat "$dir/last-skip.seq" 2>/dev/null || echo 0)"
  run_seq="$(cat "$dir/last-run.seq" 2>/dev/null || echo 0)"
  if [ -f "$dir/last-skip" ] && [ "$skip_seq" -gt "$run_seq" ] 2>/dev/null; then
    echo "nightly: the newest start was SKIPPED, after the run above:"
    sed 's/^/  /' "$dir/last-skip"
  fi
  if [ -z "$missed" ] && [ -f "$latest" ] && grep -q '^result: *PASS$' "$latest"; then
    exit 0
  fi
  exit 1
fi

# ---- Guards: what would make this run slow, wrong or harmful ----
busy=""
if pgrep -x xcodebuild > /dev/null 2>&1; then busy="xcodebuild is running"; fi
if [ -z "$busy" ] && pgrep -x swift-frontend > /dev/null 2>&1; then busy="an Xcode build is running (swift-frontend)"; fi
if [ -z "$busy" ] && pgrep -f 'CupmarkUITests-Runner' > /dev/null 2>&1; then busy="another UI run is active (CupmarkUITests-Runner)"; fi
if [ -z "$busy" ] && pgrep -f 'scripts/local-check\.sh' > /dev/null 2>&1; then busy="scripts/local-check.sh is running"; fi
if [ -z "$busy" ]; then
  lock_pid="$(live_lock_pid)"
  [ -z "$lock_pid" ] || busy="another nightly run holds the lock (pid $lock_pid)"
fi

free_gb() { df -k "$1" | awk 'NR == 2 { printf "%d", $4 / 1048576 }'; }

if [ "$mode" = dry ]; then
  echo "nightly: would test $ref of $repo in $checkout on a new \"$device\" simulator"
  echo "nightly: would write $dir/logs/full-ui-$stamp.log and $latest"
  if [ -n "$busy" ]; then echo "nightly: would be SKIPPED now: $busy"; fi
  m="$(missed_note)"; [ -z "$m" ] || echo "nightly: $m"
  exit 0
fi

mkdir -p "$dir/logs" "$dir/summaries" || { echo "nightly: cannot create $dir" >&2; exit 1; }
log="$dir/logs/full-ui-$stamp.log"
# Every start has a number, so --status knows whether the last skip came after the last
# finished run (two starts can fall into one second).
seq=$(( $(cat "$dir/seq" 2>/dev/null || echo 0) + 1 ))
echo "$seq" > "$dir/seq"
summary="$dir/summaries/summary-$stamp.txt"
missed="$(missed_note)"
# The first start ever has nothing to miss.
[ -f "$dir/last-run" ] || [ -f "$latest" ] || [ -f "$dir/last-skip" ] || missed=""

last_success_line() {
  if [ -f "$dir/last-success" ]; then
    echo "last success: $(cut -d' ' -f2- < "$dir/last-success")"
  else
    echo "last success: never"
  fi
}

# summary_text <result> <commit> <duration> <tests> <failed tests, one per line> <note>
summary_text() {
  {
    echo "Cupmark nightly full UI run"
    echo "result: $1"
    echo "date: $started"
    echo "commit: $2"
    echo "duration: $3"
    echo "tests: $4"
    if [ -n "$5" ]; then
      echo "failed tests:"
      printf '%s\n' "$5" | sed 's/^/  /'
    else
      echo "failed tests: none"
    fi
    [ -z "$6" ] || echo "note: $6"
    [ -z "$missed" ] || echo "$MISSED_HEADER: $missed"
    last_success_line
    echo "log: $log"
  }
}

# A finished run (PASS or FAIL): its summary becomes latest-summary.txt.
write_summary() {
  summary_text "$@" > "$summary"
  cp "$summary" "$latest"
  cat "$summary"
}

# A start that ran no test: recorded apart (summaries/skip-*, last-skip). The summary of
# the newest finished run stays where it is, so a skip never hides a failure.
skip() {
  echo "nightly: SKIPPED: $1" >> "$log"
  summary_text SKIPPED "not checked out" "0 min" "none run" "" "not started: $1" > "$dir/summaries/skip-$stamp.txt"
  cp "$dir/summaries/skip-$stamp.txt" "$dir/last-skip"
  echo "$seq" > "$dir/last-skip.seq"
  cat "$dir/last-skip"
  exit 3
}

[ -z "$busy" ] || skip "$busy"

# ---- Lock, and the cleanup that always runs ----
# A lock whose run is dead is removed; a live one was refused above. `mkdir` is the atomic
# step: of two starts at the same moment one gets the lock and the other is skipped.
if [ -d "$dir/lock" ] && [ -z "$(live_lock_pid)" ]; then
  rm -rf "$dir/lock"
fi
mkdir "$dir/lock" 2>/dev/null || skip "another nightly run took the lock $dir/lock"
echo $$ > "$dir/lock/pid"
echo "$started" > "$dir/lock/started"
udid=""
# M19-T53: parallel testing clones the simulator ("Clone N of cupmark-nightly-..."). local-check.sh
# deletes its clones when it ends; this removes any that a killed run left behind.
delete_nightly_clones() {
  xcrun simctl list devices 2>/dev/null | sed -nE 's/^ +Clone [0-9]+ of cupmark-nightly-[0-9_-]+ \(([0-9A-Fa-f-]{36})\).*$/\1/p' | while read -r clone; do
    xcrun simctl shutdown "$clone" > /dev/null 2>&1 || true
    xcrun simctl delete "$clone" > /dev/null 2>&1 || true
  done
}
cleanup() {
  delete_nightly_clones
  if [ -n "$udid" ]; then
    xcrun simctl shutdown "$udid" > /dev/null 2>&1 || true
    xcrun simctl delete "$udid" > /dev/null 2>&1 || true
  fi
  # Only its own lock.
  if [ "$(cat "$dir/lock/pid" 2>/dev/null || true)" = "$$" ]; then rm -rf "$dir/lock"; fi
}
trap cleanup EXIT
trap 'exit 1' INT TERM HUP

# ---- Disk: this job's own files only ----
find "$dir/logs" "$dir/summaries" -type f -mtime +"$keep_days" -delete 2>/dev/null || true
# Result bundles (about 400 MB each): the summary reads its counts from the newest one (M19-T99),
# so the last few nights are kept and older ones go.
ls -dt "$checkout"/ios/DerivedData/Logs/Test/*.xcresult 2>/dev/null | tail -n +4 | while read -r old_bundle; do
  rm -rf "$old_bundle"
done || true
free="$(free_gb "$dir")"
if [ "${free:-0}" -lt "$min_free_gb" ]; then
  # The build products can be made again: about 2 GB back.
  rm -rf "$checkout/ios/DerivedData"
  free="$(free_gb "$dir")"
fi
[ "${free:-0}" -ge "$min_free_gb" ] || skip "only ${free:-0} GB free on the disk, $min_free_gb GB are needed. Free disk space."

# ---- The checkout: a detached worktree at the ref ----
fetch_note=""
git -C "$repo" fetch --quiet origin > /dev/null 2>&1 || fetch_note="git fetch failed (offline?): tested what was fetched before"
if [ -e "$checkout/.git" ]; then
  # --force: the worktree is this job's own, a leftover change in it must not stop the night.
  git -C "$checkout" checkout --force --quiet --detach "$ref" >> "$log" 2>&1 || skip "cannot check out $ref in $checkout (see $log)"
else
  git -C "$repo" worktree add --force --quiet --detach "$checkout" "$ref" >> "$log" 2>&1 || skip "cannot create the worktree $checkout at $ref (see $log)"
fi
commit="$(git -C "$checkout" log -1 --format='%h %s' 2>/dev/null || echo unknown) ($ref)"
check="$checkout/scripts/local-check.sh"
[ -x "$check" ] || skip "$check is missing"

# ---- A clean simulator of its own (leftovers of a crashed night go first) ----
delete_nightly_clones
xcrun simctl list devices 2>/dev/null | sed -nE 's/^ +cupmark-nightly-[0-9_-]+ \(([0-9A-Fa-f-]{36})\).*$/\1/p' | while read -r old; do
  xcrun simctl delete "$old" > /dev/null 2>&1 || true
done
runtime="$(xcrun simctl list runtimes 2>/dev/null | grep -oE 'com\.apple\.CoreSimulator\.SimRuntime\.iOS-[0-9]+(-[0-9]+)*$' | sort -V | tail -1)"
[ -n "$runtime" ] || skip "no iOS simulator runtime is installed"
udid="$(xcrun simctl create "cupmark-nightly-$stamp" "$device" "$runtime" 2>> "$log" | tail -1)"
case "$udid" in
  ????????-????-????-????-????????????) ;;
  *) udid=""; skip "cannot create a \"$device\" simulator on $runtime (see $log)" ;;
esac

# ---- The run ----
run_start="$(date +%s)"
code=0
CUPMARK_SIM_DESTINATION="platform=iOS Simulator,id=$udid" LOCAL_CHECK_LOG_DIR="$dir/steps" \
  "$check" --only ios --ui-full >> "$log" 2>&1 || code=$?
duration="$(( ($(date +%s) - run_start + 30) / 60 )) min"

# ---- The summary ----
# Two xcodebuild log formats (M19-T53): serial runs print `Test Case '-[CupmarkUITests.Class method]'
# passed`, parallel runs print `Test case 'Class.method()' passed on 'Clone N of ...'` and
# `Test suite 'X' started on 'Clone N of ...'`. Both are read; a test counts once.
# The counts come from the result bundle (`xcresulttool get test-results summary`, M19-T99): with two
# parallel workers the log has no `Executed N tests` line and its result lines can be cut by other
# output. The log still names the failed tests, and gives counts when no bundle can be read.
tests="the UI tests did not start"
failed=""
bundle=""
newest="$(ls -dt "$checkout"/ios/DerivedData/Logs/Test/*.xcresult 2>/dev/null | head -1 || true)"
if [ -n "$newest" ] && [ "$(stat -c %Y "$newest" 2>/dev/null || stat -f %m "$newest" 2>/dev/null || echo 0)" -ge "$run_start" ]; then
  bundle="$newest"  # made by this run, not left from an earlier night
fi
bundle_counts=""
if [ -n "$bundle" ]; then
  summary_json="$(xcrun xcresulttool get test-results summary --path "$bundle" --compact 2>/dev/null || true)"
  # Top-level keys only: devicesAndConfigurations holds per-device numbers of the same names.
  json_num() { printf '%s' "$summary_json" | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{try{const v=JSON.parse(s)[process.argv[1]];if(Number.isInteger(v))console.log(v)}catch(e){}})' "$1" 2>/dev/null || true; }
  b_pass="$(json_num passedTests)"
  b_fail="$(json_num failedTests)"
  b_skip="$(json_num skippedTests)"
  if [ -n "$b_pass" ] && [ -n "$b_fail" ] && [ "$((b_pass + b_fail))" -gt 0 ]; then
    bundle_counts="$((b_pass + b_fail + ${b_skip:-0})) run, $b_pass passed, $b_fail failed"
    [ "${b_skip:-0}" -eq 0 ] || bundle_counts="$bundle_counts, $b_skip skipped"
  fi
fi
ui_log="$(grep -lE "^(Test Suite 'CupmarkUITests|Test suite '.*' started on 'Clone [0-9]+ of )" "$dir"/steps/*-ios.log 2>/dev/null | tail -1 || true)"
log_counts=""
if [ -n "$ui_log" ]; then
  case_ids() { # $1 = passed|failed; prints Class/method, one per distinct test
    sed -nE \
      -e "s/^Test Case '-\[CupmarkUITests\.([A-Za-z0-9_]+) ([A-Za-z0-9_]+)\]' $1.*\$/\1\/\2/p" \
      -e "s/^Test case '([A-Za-z0-9_]+)\.([A-Za-z0-9_]+)\(\)' $1 on .*\$/\1\/\2/p" "$ui_log" | sort -u
  }
  failed="$(case_ids failed)"
  # A test that passed and failed (a retry) counts once, as failed.
  passed_ids="$(case_ids passed)"
  if [ -n "$failed" ] && [ -n "$passed_ids" ]; then
    passed_ids="$(printf '%s\n' "$passed_ids" | grep -vxF -f <(printf '%s\n' "$failed") || true)"
  fi
  passed_n=0
  [ -z "$passed_ids" ] || passed_n="$(printf '%s\n' "$passed_ids" | wc -l | tr -d ' ')"
  failed_n=0
  [ -z "$failed" ] || failed_n="$(printf '%s\n' "$failed" | wc -l | tr -d ' ')"
  [ "$((passed_n + failed_n))" -eq 0 ] || log_counts="$((passed_n + failed_n)) run, $passed_n passed, $failed_n failed"
fi
if [ -n "$bundle_counts" ]; then
  tests="$bundle_counts"
elif [ -n "$log_counts" ]; then
  tests="$log_counts"
elif [ -n "$ui_log" ] || [ -n "$bundle" ]; then
  # The UI step ran but no count can be read.
  if [ "$code" -eq 0 ]; then tests="passed, count unknown"; else tests="failed, count unknown"; fi
fi
note="$fetch_note"
if [ "$code" -ne 0 ]; then
  failed_step="$(grep -m1 '^local-check: FAILED' "$log" | cut -c1-200)"
  note="${failed_step:-local-check.sh ended with exit $code}${note:+; $note}"
fi

echo "$now $started $commit" > "$dir/last-run"
echo "$seq" > "$dir/last-run.seq"
if [ "$code" -eq 0 ]; then
  # The next summary has nothing to miss. The result bundle stays (pruned to a few at the next start).
  missed=""
  echo "$now $started $commit" > "$dir/last-success"
  write_summary PASS "$commit" "$duration" "$tests" "" "$note"
  exit 0
fi
write_summary FAIL "$commit" "$duration" "$tests" "$failed" "$note${bundle:+; result bundle: $bundle}"
exit 1
}
