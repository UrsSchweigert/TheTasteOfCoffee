#!/usr/bin/env bash
# The checks of CI, run on the Mac before a push (next-task skill, "Local first").
#
# It runs what the CI jobs run, in the same order, and stops at the first failure:
#   scripts    the workflow-lint job and the script checks of the contracts job
#   contracts  npm test in contracts/
#   backend    licences, lint, unit tests, build, generated contract
#   infra      licences, lint, tests, offline synth (--no-lookups)
#   admin      licences, tests, type check, build of the admin page
#   ios        build-for-testing, the StoreKit prime when scripts/ci/prime-storekit.sh
#              exists, then the unit tests, then (see --ui-smoke) the UI tests, on a local
#              simulator
#
# ADR 0056: the UI tests (CupmarkUITests) run on the Mac ONLY; CI no longer has a UI step.
# ADR 0075: a branch that changes ios/Cupmark/ or ios/CupmarkUITests/ runs the SMOKE set
# here by default (scripts/ci/smoke-ui-tests.txt, about 25 tests), and the ios group prints
# a loud WARNING line when it runs no UI test. The FULL suite (--ui-full) runs only when
# the smoke set fails, before every build the owner is told to create, and every night on
# this Mac (scripts/nightly/).
#
# A green run here is NOT the merge gate. The Mac has the newest Xcode and iOS; the gate
# is the `ci-ok` check of the pull request's head commit (Xcode 16.4, iOS 18.6 on the
# runner). This run only keeps a failure that the Mac can see from costing a macOS run.
#
# Usage: scripts/local-check.sh [options]
#   --ios          run the ios group even when no changed path affects the app
#   --no-ios       never run the ios group
#   --ui-smoke     run the smoke set of UI tests (scripts/ci/smoke-ui-tests.txt, one
#                  -only-testing id per line); implies --ios. Default (no --ios or --no-ios
#                  given) when a changed path is under ios/Cupmark/ or ios/CupmarkUITests/.
#                  When it fails: fix, then run --ui-full (ADR 0075)
#   --ui-full      run the full UI suite (nothing skipped but the audits); implies --ios.
#                  Run it before every build the owner is told to create, and after a
#                  failed smoke set; the nightly job runs it too (scripts/nightly/)
#   --ui           run the lighter suite (everything but scripts/ci/pr-skipped-ui-tests.txt,
#                  about three quarters of the full time); implies --ios. Kept for a change
#                  that is wide but does not need the full run
#   --ui-workers N run every UI suite (smoke, --ui, --ui-full) on N simulators at once
#                  (parallel testing, N from 1 to 4; default 2, or CUPMARK_UI_WORKERS; M19-T53).
#                  --ui-workers 1 (or CUPMARK_UI_WORKERS=1) is the override for one simulator.
#                  N above 1 needs about 8 GB of memory per simulator and 10 GB of disk for
#                  the clones; the clones are deleted afterwards (ios/README.md has the
#                  measurements: on this 8-core, 16 GB Mac 2 is the fastest, 3 and 4 are not)
#   --no-ui        do not run the UI tests even when the change touches a screen (prints a
#                  WARNING line; the result must say so in the pull request)
#   --only <group> run only this group (repeatable): scripts contracts backend infra admin ios
#   --base <ref>   the commit to compare with for the ios decision (default origin/main)
#   --list         print the steps that would run, one per line, and run nothing
#   --verbose      show every step's output while it runs (default: only on failure)
#
# Without --ios or --no-ios the ios group runs when a path changed since the merge base
# with --base (committed, uncommitted or untracked) that starts the macOS job in CI: the
# IOS_PATHS list and the two exceptions are read from .github/workflows/ci.yml, so there is
# one list. Any doubt (no merge base, a failed diff) means the ios group runs.
#
# Environment:
#   CUPMARK_SIM_DESTINATION  the xcodebuild destination; default: an iPhone on the newest
#                            installed iOS runtime (a booted one first)
#   CUPMARK_UI_WORKERS       the default of --ui-workers (2; 1 = one simulator)
#   CUPMARK_DERIVED_DATA     default ios/DerivedData (ignored by git)
#   LOCAL_CHECK_LOG_DIR      where each step's full output goes (default: a folder per
#                            checkout under ${TMPDIR:-/tmp}/cupmark-local-check)
#   DYNAMODB_ENDPOINT        when set, the backend group also runs the integration and replay
#                            tests against it (`npm run dynamodb:start` in backend/, Docker)
#
# Never touches AWS: every step runs without AWS credentials (the variables are unset and
# the config files point to /dev/null), and nothing here deploys. Exit codes: 0 all steps
# passed, 1 a step failed, 2 usage. Tolerates macOS bash 3.2 (no mapfile, no associative
# arrays).
set -euo pipefail

root="$(cd "$(dirname "$0")/.." && pwd)"
cd "$root"

ios_mode=auto
ui_mode=none
ui_flags=0
no_ui=0
list_only=0
verbose=0
base_ref=origin/main
only=""
# M19-T53: the default is parallel testing; CUPMARK_UI_WORKERS=1 or --ui-workers 1 is the
# documented override for one simulator.
ui_workers="${CUPMARK_UI_WORKERS:-2}"
while [ "$#" -gt 0 ]; do
  case "$1" in
    --ios) ios_mode=yes ;;
    --no-ios) ios_mode=no ;;
    --ui) ui_flags=$((ui_flags + 1)); ui_mode=pr ;;
    --ui-smoke) ui_flags=$((ui_flags + 1)); ui_mode=smoke ;;
    --ui-full) ui_flags=$((ui_flags + 1)); ui_mode=full ;;
    --no-ui) no_ui=1 ;;
    --ui-workers)
      [ "$#" -ge 2 ] || { echo "local-check: --ui-workers needs a number" >&2; exit 2; }
      ui_workers="$2"; shift ;;
    --list) list_only=1 ;;
    --verbose) verbose=1 ;;
    --base)
      [ "$#" -ge 2 ] || { echo "local-check: --base needs a ref" >&2; exit 2; }
      base_ref="$2"; shift ;;
    --only)
      [ "$#" -ge 2 ] || { echo "local-check: --only needs a group" >&2; exit 2; }
      case "$2" in
        scripts|contracts|backend|infra|admin|ios) only="$only $2" ;;
        *) echo "local-check: unknown group $2 (scripts contracts backend infra admin ios)" >&2; exit 2 ;;
      esac
      shift ;;
    -h|--help) sed -n '2,67p' "$0" | sed -E 's/^# ?//'; exit 0 ;;
    *) echo "local-check: unknown option $1 (see --help)" >&2; exit 2 ;;
  esac
  shift
done
case "$ui_workers" in
  1|2|3|4) ;;
  *) echo "local-check: the UI worker count must be 1, 2, 3 or 4 (got \"$ui_workers\")" >&2; exit 2 ;;
esac
if [ "$no_ui" = 1 ] && [ "$ui_mode" != none ]; then
  echo "local-check: --no-ui contradicts --ui, --ui-smoke and --ui-full" >&2
  exit 2
fi
if [ "$ui_flags" -gt 1 ]; then
  echo "local-check: give one of --ui-smoke, --ui and --ui-full" >&2
  exit 2
fi
if [ "$ui_mode" != none ] && [ "$ios_mode" = no ]; then
  echo "local-check: --ui, --ui-smoke and --ui-full need the ios group; drop --no-ios" >&2
  exit 2
fi
if [ "$ui_mode" != none ]; then
  ios_mode=yes
fi

wanted() {
  [ -z "$only" ] && return 0
  case " $only " in *" $1 "*) return 0 ;; esac
  return 1
}

# ---- No AWS from here on (CLAUDE.md: never touch a real account) ----
unset AWS_PROFILE AWS_DEFAULT_PROFILE AWS_ACCESS_KEY_ID AWS_SECRET_ACCESS_KEY AWS_SESSION_TOKEN AWS_ROLE_ARN AWS_WEB_IDENTITY_TOKEN_FILE AWS_CONTAINER_CREDENTIALS_FULL_URI AWS_CONTAINER_CREDENTIALS_RELATIVE_URI AWS_CONTAINER_AUTHORIZATION_TOKEN
export AWS_CONFIG_FILE=/dev/null
export AWS_SHARED_CREDENTIALS_FILE=/dev/null
export AWS_EC2_METADATA_DISABLED=true

# ---- Does the change start the macOS job in CI? Same rule as the `changes` job. ----
ios_reason=""
affects_ios() {
  local paths merge_base list path prefix
  # The folded IOS_PATHS scalar of ci.yml: the indented lines after `IOS_PATHS: >-`.
  paths="$(awk '
    /^ +IOS_PATHS: >-$/ { on = 1; indent = match($0, /[^ ]/) ; next }
    on { if (match($0, /[^ ]/) > indent && $0 !~ /^ *#/) { sub(/^ +/, ""); print } else { exit } }
  ' .github/workflows/ci.yml)"
  if [ -z "$paths" ]; then
    ios_reason="IOS_PATHS not found in ci.yml"
    return 0
  fi
  if ! merge_base="$(git merge-base "$base_ref" HEAD 2>/dev/null)" || [ -z "$merge_base" ]; then
    ios_reason="no merge base with $base_ref"
    return 0
  fi
  list="$(mktemp)"
  if ! { git diff --name-only --no-renames -z "$merge_base" && git ls-files --others --exclude-standard -z; } > "$list"; then
    rm -f "$list"
    ios_reason="git diff failed"
    return 0
  fi
  while IFS= read -r -d '' path; do
    [ -n "$path" ] || continue
    # The two exceptions of the `changes` job: Markdown directly under ios/, and the Node
    # tests of the CI helper scripts (the contracts job runs them, the macOS job does not).
    if [[ "$path" == ios/*.md && "$path" != ios/*/* ]]; then
      continue
    fi
    if [[ "$path" == scripts/ci/*.test.mjs && "$path" != scripts/ci/*/* ]]; then
      continue
    fi
    for prefix in $paths; do
      if [[ "$path" == "$prefix" ]] || [[ "$prefix" == */ && "$path" == "$prefix"* ]]; then
        rm -f "$list"
        ios_reason="$path changed"
        return 0
      fi
    done
  done < "$list"
  rm -f "$list"
  ios_reason="no changed path affects the app"
  return 1
}

# ADR 0056: does the change touch a screen or a UI test? Then UI tests run by default,
# because CI does not run them (ADR 0075: the smoke set). Same diff as affects_ios; any doubt means no (the ios
# group's own doubt rule already runs the unit tests).
touches_ui() {
  local merge_base list path
  merge_base="$(git merge-base "$base_ref" HEAD 2>/dev/null)" || return 1
  [ -n "$merge_base" ] || return 1
  list="$(mktemp)"
  if ! { git diff --name-only --no-renames -z "$merge_base" && git ls-files --others --exclude-standard -z; } > "$list"; then
    rm -f "$list"
    return 1
  fi
  while IFS= read -r -d '' path; do
    if [[ "$path" == ios/Cupmark/* || "$path" == ios/CupmarkUITests/* ]]; then
      rm -f "$list"
      return 0
    fi
  done < "$list"
  rm -f "$list"
  return 1
}

run_ios=0
if wanted ios; then
  case "$ios_mode" in
    yes) run_ios=1; ios_reason="asked for" ;;
    no) ios_reason="--no-ios" ;;
    auto) if affects_ios; then run_ios=1; fi ;;
  esac
else
  ios_reason="not in --only"
fi
ui_reason="asked for"
if [ "$run_ios" = 1 ] && [ "$ui_mode" = none ] && [ "$no_ui" = 0 ] && [ "$ios_mode" = auto ] && touches_ui; then
  ui_mode=smoke
  ui_reason="the change touches ios/Cupmark/ or ios/CupmarkUITests/ and CI has no UI step (ADR 0056); the smoke set, ADR 0075"
fi
if [ "$run_ios" = 1 ] && [ "$ui_mode" = none ]; then
  echo "local-check: WARNING: the UI tests are NOT run here, and CI does not run them (ADR 0056). A change to a screen needs --ui-smoke before the push." >&2
fi

# ADR 0075: the smoke set is read here, before any step runs: only the tests of the list,
# one `-only-testing:` each. The text after a `#` on a line is the reason the test is in
# the set.
only_args=""
smoke_count=0
if [ "$ui_mode" = smoke ]; then
  while read -r entry || [ -n "$entry" ]; do
    entry="${entry%$'\r'}"
    entry="${entry%%#*}"
    entry="$(printf '%s' "$entry" | tr -d '[:space:]')"
    [ -n "$entry" ] || continue
    # Nothing but a test id reaches the command line (it is run through eval).
    if ! [[ "$entry" =~ ^CupmarkUITests/[A-Za-z0-9_]+/test[A-Za-z0-9_]+$ ]]; then
      echo "local-check: scripts/ci/smoke-ui-tests.txt: not a test id (CupmarkUITests/Class/testMethod): $entry" >&2
      exit 1
    fi
    only_args="$only_args -only-testing:$entry"
    smoke_count=$((smoke_count + 1))
  done < scripts/ci/smoke-ui-tests.txt
  if [ "$smoke_count" -eq 0 ]; then
    echo "local-check: scripts/ci/smoke-ui-tests.txt names no test" >&2
    exit 1
  fi
fi

# ---- Steps ----
# One folder per checkout, so two worktrees can run at once without mixing their logs.
log_dir="${LOCAL_CHECK_LOG_DIR:-${TMPDIR:-/tmp}/cupmark-local-check/$(basename "$root")}"
step_count=0
summary=""
# Printed after a failed step, when set (the smoke set says what comes next).
fail_hint=""

# step <group> <directory relative to the root> <command line>
step() {
  local group="$1" dir="$2" cmd="$3" log start code
  if [ "$list_only" = 1 ]; then
    printf '%s: (%s) %s\n' "$group" "$dir" "$cmd"
    return 0
  fi
  step_count=$((step_count + 1))
  log="$log_dir/$(printf '%02d' "$step_count")-$group.log"
  printf 'local-check: [%s] %s\n' "$group" "$cmd"
  start=$SECONDS
  code=0
  if [ "$verbose" = 1 ]; then
    ( cd "$root/$dir" && eval "$cmd" ) 2>&1 | tee "$log" || code=$?
  else
    ( cd "$root/$dir" && eval "$cmd" ) > "$log" 2>&1 || code=$?
  fi
  if [ "$code" -ne 0 ]; then
    if [ "$verbose" != 1 ]; then
      # xcodebuild prints thousands of lines: the lines that name the failure first, then the end.
      grep -nE "error:|\*\* .* FAILED \*\*|Test Case .* failed|: error |Testing failed|not ok " "$log" | head -40 || true
      echo "local-check: last lines of $log:"
      tail -40 "$log"
    fi
    echo "local-check: FAILED [$group] $cmd (exit $code, $((SECONDS - start)) s). Full output: $log"
    [ -z "$fail_hint" ] || echo "local-check: $fail_hint"
    exit 1
  fi
  # One line of proof for the test steps (xcodebuild's and node's totals).
  grep -E "^\s*Executed [0-9]+ tests?, with|^# (tests|pass|fail) [0-9]+|^\s*Tests +[0-9]+ passed" "$log" | tail -1 || true
  summary="$summary
  ok  $((SECONDS - start)) s  [$group] $cmd"
}

# npm ci when node_modules is missing or older than the lockfile.
deps() {
  local dir="$1"
  if [ "$list_only" = 1 ]; then
    return 0
  fi
  if [ ! -f "$dir/node_modules/.package-lock.json" ] || [ "$dir/package-lock.json" -nt "$dir/node_modules/.package-lock.json" ]; then
    step "$2" "$dir" "npm ci"
  fi
}

# group_steps <group>: run the shared steps of a group, from scripts/ci/steps.json (M19-T43): the
# list that ci.yml runs too (scripts/ci/steps.mjs). A step with a localIf variable runs only when
# that variable is set (CI always runs it).
group_steps() {
  local group="$1" lines dir cond cmd
  lines="$(node scripts/ci/steps.mjs list "$group")"
  # fd 3, so a step's command never reads the list from its standard input.
  while IFS='|' read -r -u 3 dir cond cmd; do
    if [ "$cond" != "-" ] && [ -z "${!cond:-}" ]; then
      [ "$list_only" = 1 ] || echo "local-check: note: $cond is not set, so \"$cmd\" runs only in CI."
      continue
    fi
    step "$group" "$dir" "$cmd"
  done 3<<EOF_STEPS
$lines
EOF_STEPS
}

if [ "$list_only" != 1 ]; then
  mkdir -p "$log_dir"
  rm -f "$log_dir"/*.log
  want_node="$(cut -d. -f1 < .nvmrc)"
  have_node="$(node -p 'process.versions.node.split(".")[0]')"
  if [ "$want_node" != "$have_node" ]; then
    echo "local-check: note: Node $have_node here, CI uses $(cat .nvmrc) (.nvmrc). CI decides."
  fi
fi

if wanted scripts; then
  deps contracts scripts
  # The secret scan runs when gitleaks is installed (brew install gitleaks, or GITLEAKS_BIN); CI always runs it (M19-T3).
  export GITLEAKS_OPTIONAL=1
  group_steps scripts
  # The local equivalent of the CI whats-new job, which needs the pull request's base commit.
  step scripts . "node scripts/check-whats-new.mjs --diff-only --base \$(git merge-base origin/main HEAD)"
fi

if wanted contracts; then
  deps contracts contracts
  group_steps contracts
fi

if wanted backend; then
  deps backend backend
  group_steps backend
fi

if wanted infra; then
  # The Lambda code is the backend's bundle, as in the infra job.
  deps backend infra
  wanted backend || step infra backend "npm run build"
  deps infra infra
  group_steps infra
fi

if wanted admin; then
  deps admin admin
  group_steps admin
fi

if [ "$run_ios" = 1 ]; then
  export LOCAL_CHECK_ROOT="$root"
  export DERIVED_DATA="${CUPMARK_DERIVED_DATA:-$root/ios/DerivedData}"
  export SIM_DESTINATION="${CUPMARK_SIM_DESTINATION:-}"
  sim_label="$SIM_DESTINATION"
  if [ "$list_only" != 1 ] && [ -z "$SIM_DESTINATION" ]; then
    # The newest iOS runtime that has an iPhone; a booted one first (no boot to wait for).
    devices="$(xcrun simctl list devices available)"
    for v in $(printf '%s\n' "$devices" | sed -nE 's/^-- iOS ([0-9.]+) --$/\1/p' | sort -Vr | uniq); do
      in_runtime="$(printf '%s\n' "$devices" | awk -v hdr="-- iOS $v --" '$0 == hdr { on = 1; next } /^-- / { on = 0 } on && /^ +iPhone /')"
      line="$(printf '%s\n' "$in_runtime" | grep -m1 '(Booted)' || printf '%s\n' "$in_runtime" | head -1)"
      udid="$(printf '%s\n' "$line" | grep -oE '[0-9A-Fa-f]{8}(-[0-9A-Fa-f]{4}){3}-[0-9A-Fa-f]{12}' | head -1 || true)"
      if [ -n "$udid" ]; then
        SIM_DESTINATION="platform=iOS Simulator,id=$udid"
        sim_label="$(printf '%s\n' "$line" | sed -E 's/^ +(.*) \([0-9A-Fa-f-]{36}\).*$/\1/'), iOS $v"
        break
      fi
    done
    if [ -z "$SIM_DESTINATION" ]; then
      echo "local-check: no iPhone simulator found (xcrun simctl list devices available). Set CUPMARK_SIM_DESTINATION."
      exit 1
    fi
  fi
  if [ "$list_only" != 1 ]; then
    echo "local-check: ios on $sim_label with $(xcodebuild -version | tr '\n' ' ')($ios_reason)"
    [ "$ui_mode" = none ] || echo "local-check: UI tests on ($ui_reason)"
  fi
  # The arguments of the CI steps (ci.yml, job ios), with the local destination.
  xc_args='-project Cupmark.xcodeproj -scheme Cupmark -configuration Debug -destination "$SIM_DESTINATION" -derivedDataPath "$DERIVED_DATA"'
  step ios ios "xcodebuild build-for-testing $xc_args CODE_SIGNING_ALLOWED=NO"
  # ADR 0055: the StoreKit tests (StoreKitTestSessionTests) run on the Mac only; CI skips them
  # and no longer runs the prime. A fresh install sends the first StoreKit purchase to the
  # Sandbox (issue 267), so the prime runs first when the branch has it, and the unit step
  # below runs the class (it skips nothing).
  if [ -x scripts/ci/prime-storekit.sh ]; then
    step ios ios "\"\$LOCAL_CHECK_ROOT/scripts/ci/prime-storekit.sh\" $xc_args"
  fi
  step ios ios "xcodebuild test-without-building $xc_args -only-testing:CupmarkTests -test-timeouts-enabled YES -default-test-execution-time-allowance 60 -maximum-test-execution-time-allowance 180 CODE_SIGNING_ALLOWED=NO"
  if [ "$ui_mode" != none ]; then
    skip_args=""
    if [ "$ui_mode" = pr ]; then
      while read -r entry || [ -n "$entry" ]; do
        entry="${entry%$'\r'}"
        case "$entry" in ''|'#'*) continue ;; esac
        skip_args="$skip_args -skip-testing:CupmarkUITests/$entry"
      done < scripts/ci/pr-skipped-ui-tests.txt
    fi
    ui_timeouts="-test-timeouts-enabled YES -default-test-execution-time-allowance 180 -maximum-test-execution-time-allowance 300"
    # M19-T53: every UI run (smoke, --ui, --ui-full) uses parallel testing. One worker is
    # switched off explicitly, because the scheme may allow parallel testing.
    if [ "$ui_workers" -gt 1 ]; then
      # xcodebuild clones the simulator once per worker ("Clone 1 of <name>"). The clones
      # are this run's own: they are deleted afterwards, whatever the result.
      parallel_args=" -parallel-testing-enabled YES -parallel-testing-worker-count $ui_workers"
      if [ "$list_only" != 1 ]; then
        clone_base="$(xcrun simctl list devices | grep -F "${SIM_DESTINATION##*id=}" | head -1 | sed -E 's/^ +(.*) \([0-9A-Fa-f-]{36}\).*$/\1/' || true)"
        # Only clones that did not exist before this run are deleted (another job on the same
        # model name keeps its own), and only when the name is exactly "Clone N of <base>".
        clones_before="$(xcrun simctl list devices | grep -oE '[0-9A-Fa-f]{8}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{12}' | sort -u || true)"
        delete_clones() {
          # No snapshot of the simulators that existed before: delete nothing.
          [ -n "$clone_base" ] && [ -n "$clones_before" ] || return 0
          xcrun simctl list devices | sed -nE 's/^ +(Clone [0-9]+ of .*) \(([0-9A-Fa-f-]{36})\) \(.*$/\1|\2/p' | while IFS='|' read -r name clone; do
            case "$name" in "Clone "*" of $clone_base") ;; *) continue ;; esac
            case "$name" in "Clone "*[!0-9]" of $clone_base") continue ;; esac
            printf '%s\n' "$clones_before" | grep -qxF "$clone" && continue
            xcrun simctl shutdown "$clone" > /dev/null 2>&1 || true
            xcrun simctl delete "$clone" > /dev/null 2>&1 || true
          done || true  # an EXIT trap runs under errexit: a simctl error must never change the run's exit code
        }
        trap delete_clones EXIT
      fi
    else
      parallel_args=" -parallel-testing-enabled NO"
    fi
    if [ "$ui_mode" = smoke ]; then
      fail_hint="the smoke set failed: fix it, then run scripts/local-check.sh --ui-full before the push (ADR 0075)."
      smoke_start="$(date +%s)"
      step ios ios "xcodebuild test-without-building $xc_args$only_args$parallel_args $ui_timeouts CODE_SIGNING_ALLOWED=NO"
      fail_hint=""
      if [ "$list_only" != 1 ]; then
        # xcodebuild runs what it finds and says nothing about an id that names no test
        # (a renamed test): a green run of fewer tests than the list is a failure.
        smoke_log="$log_dir/$(printf '%02d' "$step_count")-ios.log"
        # M19-T99: with parallel workers xcodebuild prints no "Executed N tests" total and its
        # result lines can be cut by other output, so the result bundle is the first source.
        executed=""
        bundle="$(ls -dt "$DERIVED_DATA"/Logs/Test/*.xcresult 2>/dev/null | head -1 || true)"
        if [ -n "$bundle" ] && [ "$(stat -c %Y "$bundle" 2>/dev/null || stat -f %m "$bundle" 2>/dev/null || echo 0)" -ge "$smoke_start" ]; then
          executed="$(xcrun xcresulttool get test-results summary --path "$bundle" --compact 2>/dev/null | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{try{const v=JSON.parse(s).passedTests;if(Number.isInteger(v))console.log(v)}catch(e){}})' 2>/dev/null || true)"
        fi
        if [ -z "$executed" ]; then
          executed="$(grep -E '^[[:space:]]*Executed [0-9]+ tests?, with' "$smoke_log" | tail -1 | sed -E 's/^[[:space:]]*Executed ([0-9]+) .*/\1/' || true)"
        fi
        if [ -z "$executed" ]; then
          # No bundle, no total line: count the passed lines, and the lines cut by interleaved
          # output (they start like a result line but lose the end; the exit code of xcodebuild
          # already catches a real failure).
          passed_lines="$(grep -cE "^Test [Cc]ase '.*' passed" "$smoke_log" || true)"
          cut_lines="$(grep -E "^Test case '" "$smoke_log" | grep -vE "' (passed|failed|skipped|started)" | grep -cE "^Test case '[A-Za-z0-9_]+\.test" || true)"
          executed=$((${passed_lines:-0} + ${cut_lines:-0}))
        fi
        if [ "${executed:-0}" != "$smoke_count" ]; then
          echo "local-check: FAILED [ios] the smoke set names $smoke_count tests, xcodebuild executed ${executed:-0}. A test of scripts/ci/smoke-ui-tests.txt was renamed or removed. Full output: $smoke_log"
          exit 1
        fi
      fi
    else
      step ios ios "xcodebuild test-without-building $xc_args -only-testing:CupmarkUITests -skip-testing:CupmarkUITests/AccessibilityAuditTests$skip_args$parallel_args $ui_timeouts CODE_SIGNING_ALLOWED=NO"
    fi
  fi
elif [ "$list_only" != 1 ]; then
  echo "local-check: ios group not run ($ios_reason)"
fi

if [ "$list_only" = 1 ]; then
  exit 0
fi

head_sha="$(git rev-parse --short HEAD 2>/dev/null || echo unknown)"
tree=clean
if [ -n "$(git status --porcelain 2>/dev/null)" ]; then
  tree="with uncommitted changes"
fi
ios_note="ios not run ($ios_reason)"
if [ "$run_ios" = 1 ]; then
  ios_note="ios unit tests, UI tests NOT run"
  [ "$ui_mode" = smoke ] && ios_note="ios unit and UI tests (smoke set; the full suite runs before a build and at night, ADR 0075)"
  [ "$ui_mode" = pr ] && ios_note="ios unit and UI tests (lighter suite)"
  [ "$ui_mode" = full ] && ios_note="ios unit and UI tests (full suite)"
  ios_note="$ios_note on $sim_label"
fi
echo "local-check: steps:$summary"
echo "local-check: OK at $head_sha ($tree), $step_count steps; $ios_note. Not the merge gate: ci-ok on the pushed head commit is."
