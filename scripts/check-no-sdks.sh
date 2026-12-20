#!/usr/bin/env bash
# Invariant 7 in CLAUDE.md: no third-party SDKs (M19-T4). See scripts/check-no-sdks.mjs and the
# allowlist scripts/ci/sdk-allowlist.json. CHECK_NO_SDKS_ROOT overrides the repo root (test).
set -euo pipefail
exec node "$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/check-no-sdks.mjs" "$@"
