#!/usr/bin/env bash
# Invariant 1 in CLAUDE.md: no free text, in the app or in the API.
# - The iOS sources must not contain a control that accepts typed text, except
#   TextEditor/TextField in the two files listed in allowed_text_files (ADR 0043,
#   0044) and a TextField (no TextEditor) in the one file of the bag-name input
#   directory (ADR 0058), and a TextField (no TextEditor) in the one file of the
#   nearby filter, ios/Cupmark/Nearby/NearMeSearchField.swift (ADR 0097). CHECK_NO_FREE_TEXT_ROOT
#   overrides the repo root (used by the test).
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
# - The app's typed curated fields (ADR 0060, ADR 0069) are allowed in the
#   contract since 0.23.0; their one input directory in ios/
#   (ios/Cupmark/ContributorText/, one file, TextField only) is added here with
#   M8-T23.
# Run from anywhere; exits 1 on any finding.
set -euo pipefail

root="${CHECK_NO_FREE_TEXT_ROOT:-$(cd "$(dirname "$0")/.." && pwd)}"
ios_dir="$root/ios"
contracts_dir="$root/contracts"
failed=0

# The only files that may hold a typed-text control (ADR 0043 feedback message,
# ADR 0044 private notes). Paths relative to the repo root. Edit only here.
allowed_text_files=(
  "ios/Cupmark/Feedback/FeedbackScreen.swift"
  "ios/Cupmark/Notes/NoteEditor.swift"
)
# The one-line name of a bag, kept on the device only (ADR 0058): the one input
# file of ios/Cupmark/BagName/, and only a TextField there.
one_line_file="ios/Cupmark/BagName/BagNameField.swift"
# The filter of "Roasters near you" (ADR 0097): a typed string that only filters the list on the phone, kept nowhere.
# The one input file of ios/Cupmark/Nearby/ (no other file there may hold a text field), and only a TextField there.
nearby_filter_file="ios/Cupmark/Nearby/NearMeSearchField.swift"

# ---- iOS sources ----
if [ ! -d "$ios_dir" ]; then
  echo "check-no-free-text: no ios/ directory yet, nothing to check in the app"
else
  # Everywhere: any typed-text control or search field.
  pattern='\b(TextField|TextEditor|SecureField|UITextField|UITextView|UISearchBar|UISearchController|UIAlertController[^\n]*addTextField)\b|\.searchable\('
  # In an allowed file only TextEditor and TextField are tolerated.
  allowed_pattern='\b(SecureField|UITextField|UITextView|UISearchBar|UISearchController|UIAlertController[^\n]*addTextField)\b|\.searchable\('
  # In the bag-name file only TextField is tolerated.
  one_line_pattern='\b(TextEditor|SecureField|UITextField|UITextView|UISearchBar|UISearchController|UIAlertController[^\n]*addTextField)\b|\.searchable\('
  matches=""
  while IFS= read -r -d '' file; do
    rel="${file#"$root"/}"
    use="$pattern"
    for allowed in "${allowed_text_files[@]}"; do
      if [ "$rel" = "$allowed" ]; then use="$allowed_pattern"; fi
    done
    if [ "$rel" = "$one_line_file" ] || [ "$rel" = "$nearby_filter_file" ]; then use="$one_line_pattern"; fi
    if found=$(grep -nE "$use" "$file"); then
      matches+="$(printf '%s\n' "$found" | sed "s|^|$rel:|")"$'\n'
    fi
  done < <(find "$ios_dir" -type f -name '*.swift' -print0 | sort -z)
  if [ -n "$matches" ]; then
    echo "check-no-free-text: FAILED. Typed-text controls are not allowed (only TextEditor/TextField in: ${allowed_text_files[*]}; only TextField in: $one_line_file and $nearby_filter_file):"
    printf '%s' "$matches"
    failed=1
  else
    echo "check-no-free-text: ios ok"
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
