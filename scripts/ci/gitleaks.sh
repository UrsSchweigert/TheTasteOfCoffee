#!/usr/bin/env bash
# Secret scan (M19-T3, invariant 8): gitleaks over the working tree, and over the commits of a
# range when one is given. Nothing is uploaded: the scan runs on this machine; the only network
# use is the one download of the pinned release from github.com (the open-source CLI, MIT licence,
# no telemetry; the gitleaks GitHub Action is not used because it needs a paid licence key for an
# organisation and reads secrets).
#
# Usage: scripts/ci/gitleaks.sh install <dir>     download the pinned binary, verify its sha256, print its path
#        scripts/ci/gitleaks.sh scan [<range>]    scan the tree; with a git range (base..head), given as an
#                                                 argument or in GITLEAKS_RANGE, also its commits
# The binary is GITLEAKS_BIN, else `gitleaks` on PATH, else not found: exit 2. With GITLEAKS_OPTIONAL=1
# (scripts/local-check.sh sets it; CI never does) a missing binary is a note and exit 0.
set -euo pipefail

VERSION="8.30.1"
SHA256_LINUX_X64="551f6fc83ea457d62a0d98237cbad105af8d557003051f41f3e7ca7b3f2470eb"
SHA256_DARWIN_ARM64="b40ab0ae55c505963e365f271a8d3846efbc170aa17f2607f13df610a9aeb6a5"

here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
root="$(cd "$here/../.." && pwd)"
config="${GITLEAKS_CONFIG:-$here/gitleaks.toml}"

sha256_of() { if command -v sha256sum >/dev/null 2>&1; then sha256sum "$1" | cut -d' ' -f1; else shasum -a 256 "$1" | cut -d' ' -f1; fi; }

install_bin() {
  local dir="$1" os arch asset want
  os="$(uname -s)"; arch="$(uname -m)"
  case "$os-$arch" in
    Linux-x86_64) asset="gitleaks_${VERSION}_linux_x64.tar.gz"; want="$SHA256_LINUX_X64" ;;
    Darwin-arm64) asset="gitleaks_${VERSION}_darwin_arm64.tar.gz"; want="$SHA256_DARWIN_ARM64" ;;
    *) echo "gitleaks: no pinned build for $os $arch" >&2; exit 2 ;;
  esac
  mkdir -p "$dir"
  curl --fail --silent --show-error --location --retry 3 \
    --output "$dir/$asset" "https://github.com/gitleaks/gitleaks/releases/download/v${VERSION}/${asset}"
  local got; got="$(sha256_of "$dir/$asset")"
  if [ "$got" != "$want" ]; then
    echo "gitleaks: checksum mismatch for $asset (got $got, want $want)" >&2
    exit 1
  fi
  tar -xzf "$dir/$asset" -C "$dir" gitleaks
  echo "$dir/gitleaks"
}

find_bin() {
  if [ -n "${GITLEAKS_BIN:-}" ]; then echo "$GITLEAKS_BIN"; return; fi
  # CI (GITHUB_ACTIONS=true) uses only the pinned binary it installed, never one found on PATH.
  if [ "${GITHUB_ACTIONS:-}" = true ]; then echo "gitleaks: GITLEAKS_BIN is not set in CI (the install step failed?)" >&2; exit 2; fi
  command -v gitleaks || { echo "gitleaks: not found (set GITLEAKS_BIN, or run: scripts/ci/gitleaks.sh install <dir>)" >&2; exit 2; }
}

case "${1:-}" in
  install) install_bin "${2:?usage: gitleaks.sh install <dir>}" ;;
  scan)
    if [ "${GITLEAKS_OPTIONAL:-}" = 1 ] && [ "${GITHUB_ACTIONS:-}" != true ] && [ -z "${GITLEAKS_BIN:-}" ] && ! command -v gitleaks >/dev/null 2>&1; then
      echo "gitleaks is not installed: secret scan skipped here (CI runs it; brew install gitleaks)"
      exit 0
    fi
    bin="$(find_bin)"
    range="${2:-${GITLEAKS_RANGE:-}}"
    target="${GITLEAKS_TARGET:-$root}"
    # Scan from inside the target with a relative path, so the config's path rules (^admin/...) match.
    cd "$target"
    "$bin" dir . --config "$config" --no-banner --redact
    if [ -n "$range" ]; then
      "$bin" git . --config "$config" --no-banner --redact --log-opts="$range"
    fi
    ;;
  *) echo "usage: gitleaks.sh install <dir> | scan [<git range>]" >&2; exit 2 ;;
esac
