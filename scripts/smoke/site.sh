#!/usr/bin/env bash
# Smoke check of the published companion site (M18-T4, ADR 0094 points 3, 6 and 7).
#
#   scripts/smoke/site.sh https://<host>
#
# <host> is the SiteUrl output of the stack (dev) or the owner's address (prod; from an environment
# secret, never written in the repo). Read-only: plain GET requests with curl, no AWS credentials.
#
# Checks, in this order; the first failure is named and the exit code is 1:
#   /          200, text/html, <html lang="en">
#   /de/       200, <html lang="de">
#   /css/site.css 200, text/css
#   every https answer (also the 404s): the content security policy, HSTS, nosniff, X-Frame-Options
#              DENY, Permissions-Policy and Referrer-Policy of ADR 0094 point 3, and no Set-Cookie
#   /privacy/ /terms/ /de/privacy/ /de/terms/: while they carry draft markers the prod upload leaves
#              them out (M19-T13, owner 2026-12-14), so a 404 is fine and is reported as "held back"; a
#              published one must answer 200 with the headers, and any other status fails
#   /imprint/ /de/impressum/: must answer 200 (the imprint is required by law and is never held back)
#   http://    redirects to https://
#   an unknown path answers 404, and so does a *.md path
# Exit 2: usage error.
set -uo pipefail

CSP="default-src 'none'; style-src 'self'; img-src 'self'; font-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'"

usage() {
  echo "Usage: $0 https://<host>" >&2
  exit 2
}
[[ $# -eq 1 ]] || usage
BASE="${1%/}"
[[ "$BASE" =~ ^https://[A-Za-z0-9.-]+(:[0-9]+)?$ ]] || usage
HTTP_BASE="http://${BASE#https://}"

WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT

fail() {
  echo "FAIL: $*" >&2
  exit 1
}

STATUS=""
HEADERS=""
BODY=""
# fetch <base> <path>: sets STATUS, HEADERS (lower-cased, CR removed) and BODY.
fetch() {
  local url="$1$2"
  STATUS="$(curl -sS --max-time 20 -D "$WORK/h" -o "$WORK/b" -w '%{http_code}' "$url" 2>"$WORK/err")" ||
    fail "$2: the request failed: $(head -c 200 "$WORK/err")"
  HEADERS="$(tr -d '\r' <"$WORK/h" | tr '[:upper:]' '[:lower:]')"
  BODY="$(cat "$WORK/b")"
}
# The value of the last header of that name in the answer (lower-case name), without the name.
header() {
  printf '%s\n' "$HEADERS" | grep -E "^$1:" | tail -n 1 | sed -E "s/^$1:[[:space:]]*//"
}

check_security_headers() { # path
  local path="$1" v
  v="$(header content-security-policy)"
  [[ "$v" == "$(printf '%s' "$CSP" | tr '[:upper:]' '[:lower:]')" ]] ||
    fail "$path: the content security policy is missing or not the pinned one"
  v="$(header strict-transport-security)"
  [[ "$v" == *"max-age=63072000"* ]] || fail "$path: Strict-Transport-Security is missing or not two years"
  [[ "$v" != *includesubdomains* && "$v" != *preload* ]] ||
    fail "$path: Strict-Transport-Security must not have includeSubDomains or preload"
  [[ "$(header x-content-type-options)" == "nosniff" ]] || fail "$path: X-Content-Type-Options: nosniff is missing"
  [[ "$(header x-frame-options)" == "deny" ]] || fail "$path: X-Frame-Options: DENY is missing"
  v="$(header permissions-policy)"
  [[ "$v" == *"camera=()"* && "$v" == *"geolocation=()"* && "$v" == *"microphone=()"* ]] ||
    fail "$path: Permissions-Policy is missing or does not switch the features off"
  [[ "$(header referrer-policy)" == "no-referrer" ]] || fail "$path: Referrer-Policy: no-referrer is missing"
  if printf '%s\n' "$HEADERS" | grep -qE '^set-cookie:'; then fail "$path: the answer sets a cookie"; fi
}

expect_page() { # path status content-type-prefix body-regex
  local path="$1" want="$2" type="$3" re="$4"
  fetch "$BASE" "$path"
  [[ "$STATUS" == "$want" ]] || fail "$path: expected $want, got $STATUS"
  [[ "$(header content-type)" == "$type"* ]] || fail "$path: expected content type $type, got '$(header content-type)'"
  if [[ -n "$re" ]] && ! printf '%s' "$BODY" | grep -qE "$re"; then fail "$path: the body does not match $re"; fi
  check_security_headers "$path"
  echo "ok $path"
}

expect_page "/" 200 "text/html" '<html lang="en">'
expect_page "/de/" 200 "text/html" '<html lang="de">'
expect_page "/css/site.css" 200 "text/css" ''

# Legal pages: held back from prod while they carry draft markers (site-sync.sh, M19-T13). Absent (404)
# is not a failure; present means 200 with the security headers; anything else fails.
echo "note: the privacy and terms pages are checked only when they are published; the imprint must be up."
for path in /privacy/ /terms/ /de/privacy/ /de/terms/; do
  fetch "$BASE" "$path"
  case "$STATUS" in
    404)
      check_security_headers "$path"
      echo "ok $path held back (404, not published while it has draft markers)"
      ;;
    200)
      [[ "$(header content-type)" == "text/html"* ]] || fail "$path: expected content type text/html, got '$(header content-type)'"
      check_security_headers "$path"
      echo "ok $path"
      ;;
    *) fail "$path: expected 200 or 404, got $STATUS" ;;
  esac
done

expect_page "/imprint/" 200 "text/html" '<html lang="en">'
expect_page "/de/impressum/" 200 "text/html" '<html lang="de">'

# http redirects to https (no -L: the redirect itself is the answer).
fetch "$HTTP_BASE" "/"
case "$STATUS" in
  301 | 302 | 307 | 308) ;;
  *) fail "http://: expected a redirect, got $STATUS" ;;
esac
[[ "$(header location)" == https://* ]] || fail "http://: the redirect does not go to https://"
echo "ok http redirect"

# Not found: 404 for an unknown path and for markdown (never uploaded).
expect_page "/does-not-exist-cupmark-smoke/" 404 "text/html" ''
expect_page "/README.md" 404 "text/html" ''

echo "Site smoke check passed."
