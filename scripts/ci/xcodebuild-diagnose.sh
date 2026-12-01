#!/usr/bin/env bash
# What the machine looks like while a test step is stalled (M2-T75). Run by the watchdog
# (WATCHDOG_DIAGNOSE) BEFORE it kills anything, so the state it prints is the stalled one.
# Every command has its own short time limit and tolerates failure; nothing here is a secret.
# Tolerates macOS bash 3.2.
here="$(cd "$(dirname "$0")" && pwd)"
b() { "$here/bounded.sh" "${DIAGNOSE_LIMIT:-20}" 1 -- "$@" || true; }

echo "--- processes (xcodebuild, simulator, test)"
ps -axo pid,etime,pcpu,stat,command | grep -E 'xcodebuild|xctest|CupmarkUITests-Runner|Cupmark\.app|testmanagerd|launchd_sim|CoreSimulator|Simulator' | grep -v grep || true
echo "--- booted simulators"
b xcrun simctl list devices booted
echo "--- simulator log, last 2 minutes"
b bash -c "xcrun simctl spawn booted log show --last 2m --style compact --predicate 'process == \"Cupmark\" OR process == \"CupmarkUITests-Runner\" OR process == \"testmanagerd\"' | tail -60"
echo "--- newest crash reports"
ls -lt "$HOME/Library/Logs/DiagnosticReports" 2>/dev/null | head -6 || true
echo "--- end of diagnostics"
