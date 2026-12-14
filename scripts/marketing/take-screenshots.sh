#!/usr/bin/env bash
# Marketing screenshots of the app, from the simulator and the app's own made-up test data (M7-T144, ADR 0091;
# Debug builds only). Not part of any check. The test bags wear the made-up bags of scripts/marketing/bags/ (ADR 0091
# addendum 2026-12-14). Usage:
#   scripts/marketing/take-screenshots.sh [output-dir]      (default ~/Developer/mokiva-shots, outside the repo)
# Environment: CUPMARK_SHOTS_DEVICE  simulator name (default "cupmark-shots Pro Max", created on first use as the newest Pro Max)
set -euo pipefail

root="$(cd "$(dirname "$0")/../.." && pwd)"
out="${1:-$HOME/Developer/mokiva-shots}"
mkdir -p "$out"
rm -f "$out"/*.png

while pgrep -x xcodebuild >/dev/null; do
  echo "take-screenshots: another xcodebuild is running, waiting"
  sleep 20
done

name="${CUPMARK_SHOTS_DEVICE:-cupmark-shots Pro Max}"
udid="$(xcrun simctl list devices available | grep -F "    $name (" | grep -oE '[0-9A-Fa-f]{8}(-[0-9A-Fa-f]{4}){3}-[0-9A-Fa-f]{12}' | tail -1 || true)"
if [ -z "$udid" ]; then
  # A large phone of its own, made once: the newest "Pro Max" type on the newest iOS runtime.
  type="$(xcrun simctl list devicetypes | grep -oE 'com\.apple\.CoreSimulator\.SimDeviceType\.iPhone-[0-9]+-Pro-Max' | sort -t- -k2 -n | tail -1)"
  runtime="$(xcrun simctl list runtimes available | grep -oE 'com\.apple\.CoreSimulator\.SimRuntime\.iOS-[0-9-]+$' | sort -V | tail -1)"
  [ -n "$type" ] && [ -n "$runtime" ] || { echo "take-screenshots: no Pro Max device type or iOS runtime"; exit 1; }
  udid="$(xcrun simctl create "$name" "$type" "$runtime")"
fi
device="$name"
echo "take-screenshots: $device ($udid) -> $out"

xcrun simctl boot "$udid" 2>/dev/null || true
xcrun simctl bootstatus "$udid" -b >/dev/null
xcrun simctl ui "$udid" appearance light
xcrun simctl status_bar "$udid" override --time 9:41 --batteryState charged --batteryLevel 100 --cellularBars 4 --wifiBars 3
trap 'xcrun simctl status_bar "$udid" clear || true' EXIT

cd "$root/ios"
# TEST_RUNNER_ variables reach the UI-test runner without the prefix.
TEST_RUNNER_CUPMARK_MARKETING_SHOTS=1 TEST_RUNNER_CUPMARK_SHOTS_DIR="$out" \
  TEST_RUNNER_CUPMARK_MARKETING_BAGS_DIR="$root/scripts/marketing/bags" \
  xcodebuild test -project Cupmark.xcodeproj -scheme Cupmark -configuration Debug \
    -destination "platform=iOS Simulator,id=$udid" -derivedDataPath "${CUPMARK_DERIVED_DATA:-$root/ios/DerivedData}" \
    -only-testing:CupmarkUITests/MarketingScreenshotsUITests CODE_SIGNING_ALLOWED=NO \
    | tail -40

echo "take-screenshots: files in $out"
ls -l "$out"
