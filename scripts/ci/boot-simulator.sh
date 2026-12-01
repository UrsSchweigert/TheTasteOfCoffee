#!/usr/bin/env bash
# Boots the pinned simulator and waits until it is ready (M2-T75), so the boot time is not
# part of the watchdog's silence window of the test steps and a boot that does not finish
# fails early with a clear message.
#
# Usage: boot-simulator.sh "<destination>"
#   destination: the xcodebuild one, for example
#   "platform=iOS Simulator,name=iPhone 16,OS=18.6"
#
# Steps, each under its own time limit (scripts/ci/bounded.sh):
#   1. `xcrun simctl list devices available` (30 s, 2 attempts: it hung for 2 minutes on main)
#   2. find the UDID of the device named <name> under the runtime header `-- iOS <OS> --`
#   3. `xcrun simctl boot <udid>` (an already booted device is fine)
#   4. `xcrun simctl bootstatus <udid> -b` (BOOT_TIMEOUT seconds, default 180, one attempt)
# Exit codes: 0 ready; 1 device not found or boot failed; 3 the boot did not finish in time.
# LIST_TIMEOUT overrides step 1's limit. Tolerates macOS bash 3.2.

if [ "$#" -ne 1 ]; then
  echo "usage: $0 \"platform=iOS Simulator,name=<device>,OS=<version>\"" >&2
  exit 2
fi
here="$(cd "$(dirname "$0")" && pwd)"
bounded="$here/bounded.sh"
destination="$1"
boot_timeout="${BOOT_TIMEOUT:-180}"
list_timeout="${LIST_TIMEOUT:-30}"

name=""
os=""
oldifs="$IFS"
IFS=','
for part in $destination; do
  case "$part" in
    name=*) name="${part#name=}" ;;
    OS=*) os="${part#OS=}" ;;
  esac
done
IFS="$oldifs"
if [ -z "$name" ] || [ -z "$os" ] || [ "$os" = "latest" ]; then
  echo "boot-simulator: the destination needs name=<device> and OS=<version> (not latest): $destination" >&2
  exit 2
fi

listing="$(mktemp "${TMPDIR:-/tmp}/boot-simulator.XXXXXX")" || exit 2
trap 'rm -f "$listing"' EXIT

echo "boot-simulator: listing the available simulators"
code=0
"$bounded" "$list_timeout" 2 -- xcrun simctl list devices available > "$listing" || code=$?
if [ "$code" -ne 0 ]; then
  echo "boot-simulator: 'xcrun simctl list devices available' failed (exit $code); the simulator service is not answering"
  [ "$code" -eq 124 ] && exit 3
  exit 1
fi
cat "$listing"

# Lines: `-- iOS 18.6 --`, then `    iPhone 16 (UDID) (Shutdown)`.
udid="$(awk -v os="$os" -v name="$name" '
  /^-- / { inside = ($0 == "-- iOS " os " --"); next }
  inside {
    line = $0
    sub(/^[ \t]+/, "", line)
    prefix = name " ("
    if (substr(line, 1, length(prefix)) == prefix) {
      rest = substr(line, length(prefix) + 1)
      split(rest, parts, ")")
      print parts[1]
      exit
    }
  }' "$listing")"
if [ -z "$udid" ]; then
  echo "boot-simulator: no available simulator '$name' on iOS $os in the list above"
  exit 1
fi
echo "boot-simulator: $name, iOS $os, $udid"

code=0
out="$("$bounded" 60 1 -- xcrun simctl boot "$udid" 2>&1)" || code=$?
[ -n "$out" ] && echo "$out"
if [ "$code" -eq 124 ]; then
  echo "boot-simulator: 'simctl boot' did not return in 60 s"
  exit 3
fi
if [ "$code" -ne 0 ]; then
  case "$out" in
    *"current state: Booted"*) echo "boot-simulator: already booted, continuing" ;;
    *) echo "boot-simulator: 'simctl boot' failed (exit $code)"; exit 1 ;;
  esac
fi

echo "boot-simulator: waiting for the boot to finish (limit $boot_timeout s)"
code=0
"$bounded" "$boot_timeout" 1 -- xcrun simctl bootstatus "$udid" -b || code=$?
if [ "$code" -eq 124 ]; then
  echo "boot-simulator: the simulator $udid did not finish booting in $boot_timeout s; failing early, before any test starts"
  exit 3
fi
if [ "$code" -ne 0 ]; then
  echo "boot-simulator: 'simctl bootstatus' failed (exit $code)"
  exit 1
fi
echo "boot-simulator: ready"
