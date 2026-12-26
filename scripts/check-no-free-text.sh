#!/usr/bin/env bash
# Invariant 1 in CLAUDE.md: no free text, in the app or in the API.
# - The iOS sources must not contain a control that accepts typed text, except
#   in the Swift files named by the register contracts/free-text-exceptions.json
#   (ADR 0043, 0044, 0058, 0097; the entries' `files` and `ios_controls`). The ids
#   of the entries allowed are printed. CHECK_NO_FREE_TEXT_ROOT overrides the repo
#   root (used by the test).
# - contracts/openapi.yaml must not contain a string without enum, pattern
#   or format (plus the other API lint rules, see contracts/README.md).
#   This needs Node 22 and `npm ci` in contracts/.
#   Response-only text carries `x-free-text-from: <source>`; the AI coach's answer
#   (ADR 0078 addendum, 0.35.0) is `model_generated`: readOnly, at most 600
#   characters, only on CoachAnswerText, never reachable from a request (lint-openapi).
# - contracts/admin.openapi.yaml (the operator API, ADR 0048) follows the same
#   rules; its free text is the read-only feedback message marked
#   `x-free-text: feedback` and the curated name and maker an admin types
#   (`x-free-text: curated`, ADR 0069). Every write route needs a confirmation_id.
# - The tenth exception (ADR 0109, since contract 0.47.0): the one optional string
#   `question` of CoachBrewStepRequest, `x-free-text: brew_question`, 1 to 300 code
#   points with its pinned pattern, request only. contracts/lib/openapi.mjs
#   (TYPED_TEXT_FIELDS, checkBrewQuestion) allows exactly that field and nothing
#   else; the app's one input file, ios/Cupmark/Coach/BrewQuestionField.swift (TextField
#   only), is listed in the register by M15-T48.
# - Part of the tenth exception (ADR 0115, since contract 0.54.0): `memory` of the
#   brew step request and answer, ciphertext only the server makes, on those two
#   fields only (checkBrewMemory).
# - The eleventh exception (ADR 0117, since contract 0.56.0): the one optional string `reason` of
#   CoachRatingRequest, `x-free-text: coach_rating_reason`, 1 to 300 code points, request only
#   (checkCoachRating), and read back only in GET /admin/coach_ratings. Its input file,
#   ios/Cupmark/Coach/CoachRatingReasonField.swift (TextEditor), is listed in the register (M22-T30).
# - The app's typed curated fields (ADR 0060, ADR 0069) are allowed in the
#   contract since 0.23.0; their one input file,
#   ios/Cupmark/ContributorText/ContributorTextFields.swift (TextField only), is
#   listed in the register.
# Run from anywhere; exits 1 on any finding.
set -euo pipefail

root="${CHECK_NO_FREE_TEXT_ROOT:-$(cd "$(dirname "$0")/.." && pwd)}"
ios_dir="$root/ios"
contracts_dir="$root/contracts"
failed=0

# The files that may hold a typed-text control come from the register
# contracts/free-text-exceptions.json (entries with `files`; `ios_controls` says
# TextField only, the default, or TextField and TextEditor). Edit only there.
register="$contracts_dir/free-text-exceptions.json"
allowances=""
allowed_ids=""
allowed_files_list=""
if [ ! -f "$register" ]; then
  echo "check-no-free-text: FAILED. $register is missing"
  exit 1
fi
if ! allowances=$(node "$(dirname "$0")/lib-free-text-allowed.mjs" "$register"); then
  echo "check-no-free-text: FAILED. the register could not be read"
  exit 1
fi
allowed_ids=$(printf '%s\n' "$allowances" | cut -f1 | sort -u | tr '\n' ' ')
allowed_files_list=$(printf '%s\n' "$allowances" | cut -f3 | tr '\n' ' ')

# ---- iOS sources ----
if [ ! -d "$ios_dir" ]; then
  echo "check-no-free-text: no ios/ directory yet, nothing to check in the app"
else
  # Everywhere: any typed-text control or search field.
  pattern='\b(TextField|TextEditor|SecureField|UITextField|UITextView|UISearchBar|UISearchController|addTextField)\b|\.searchable\('
  # In a file of an "editor" entry only TextEditor and TextField are tolerated.
  allowed_pattern='\b(SecureField|UITextField|UITextView|UISearchBar|UISearchController|addTextField)\b|\.searchable\('
  # In a file of a "field" entry only TextField is tolerated.
  one_line_pattern='\b(TextEditor|SecureField|UITextField|UITextView|UISearchBar|UISearchController|addTextField)\b|\.searchable\('
  matches=""
  while IFS= read -r -d '' file; do
    rel="${file#"$root"/}"
    use="$pattern"
    mode=$(printf '%s\n' "$allowances" | awk -F '\t' -v f="$rel" '$3 == f { print $2; exit }')
    if [ "$mode" = "editor" ]; then use="$allowed_pattern"; fi
    if [ "$mode" = "field" ]; then use="$one_line_pattern"; fi
    if found=$(grep -nE "$use" "$file"); then
      matches+="$(printf '%s\n' "$found" | sed "s|^|$rel:|")"$'\n'
    fi
  done < <(find "$ios_dir" -type f -name '*.swift' -print0 | sort -z)
  if [ -n "$matches" ]; then
    echo "check-no-free-text: FAILED. Typed-text controls are not allowed (allowed only in the files of contracts/free-text-exceptions.json: ${allowed_files_list}):"
    printf '%s' "$matches"
    failed=1
  else
    echo "check-no-free-text: ios ok (register ids allowed: ${allowed_ids})"
  fi
fi

# ---- API contract ----
if [ -f "$contracts_dir/openapi.yaml" ]; then
  if ! command -v node >/dev/null 2>&1; then
    echo "check-no-free-text: FAILED. node is needed to lint contracts/openapi.yaml"
    failed=1
  elif [ ! -d "$contracts_dir/node_modules/yaml" ]; then
    echo "check-no-free-text: FAILED. Run 'npm ci' in contracts/ first"
    failed=1
  elif ! node "$contracts_dir/bin/lint-openapi.mjs"; then
    echo "check-no-free-text: FAILED. contracts/openapi.yaml breaks the API lint"
    failed=1
  fi
fi

if [ -f "$contracts_dir/admin.openapi.yaml" ]; then
  if ! command -v node >/dev/null 2>&1; then
    echo "check-no-free-text: FAILED. node is needed to lint contracts/admin.openapi.yaml"
    failed=1
  elif [ ! -d "$contracts_dir/node_modules/yaml" ]; then
    echo "check-no-free-text: FAILED. Run 'npm ci' in contracts/ first"
    failed=1
  elif ! node "$contracts_dir/bin/lint-admin.mjs"; then
    echo "check-no-free-text: FAILED. contracts/admin.openapi.yaml breaks the admin API lint"
    failed=1
  fi
fi

if [ "$failed" -ne 0 ]; then
  exit 1
fi
echo "check-no-free-text: ok"
