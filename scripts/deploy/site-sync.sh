#!/usr/bin/env bash
# Uploads the companion site (site/) to the site bucket of a stage (M18-T3, ADR 0094 points 2 and 6).
#
#   scripts/deploy/site-sync.sh dev|prod [--allow-drafts]
#
# dev:  run by the lead on the Mac with the cupmark-operator profile (ADR 0054), as the IAM user
#       CupmarkOperator.
# prod: run only by a GitHub Actions job in the environment `prod` (the owner approves each run)
#       after configure-aws-credentials has assumed CupmarkGitHubDeploy (M18-T8).
# Any other caller exits 2 before any change.
#
# What it does, in this order, and nothing else:
# 1. checks the stage and the region (eu-central-1);
# 2. prod only: refuses while any HTML file in site/ still has an open item (class="todo") or a
#    draft marker (class="draft"), so a draft never reaches the real domain. The owner's explicit
#    override `--allow-drafts` (prod only; the workflow input allow_drafts, default false) publishes
#    the NON-legal pages anyway and prints each with its number of markers as a warning. A legal page
#    (privacy and terms, English and German; see LEGAL_RE) that still carries a marker is never
#    published, override or not (owner, 2026-12-14, M19-T13): it is left out of the upload, the script
#    names it, and every link to it from the other pages is taken out of the uploaded copy (menu and
#    footer entries) or shown as the greyed "coming soon" / "bald verfuegbar" button the site already
#    uses. The imprint (imprint, de/impressum) is NOT held back: German law requires it on a business
#    site (owner, 2026-12-14), so with the override it is published like any other draft. The site stays live without those pages until the lawyer has checked them. Because the
#    sync deletes what is not wanted, a legal page published earlier is removed from the bucket;
# 3. reads the caller's account and ARN (`aws sts get-caller-identity`), masks the account in Actions
#    and checks the caller as above. The account id and the bucket name are never printed;
# 4. finds the bucket: the output SiteBucketName of cupmark-<stage>-core; when the caller may not
#    read stacks (the deploy role may not), the fixed name cupmark-<stage>-site-<account>;
# 5. uploads every file of site/ except *.md and dotfiles with a content type per extension and
#    Cache-Control `public, max-age=300` for HTML and CSS, `public, max-age=86400` for everything else;
#    each <dir>/index.html is uploaded a second time under the key `<dir>/` (a CloudFront S3 origin
#    answers only the root without a function; ADR 0094 point 2);
# 6. deletes bucket objects that are no longer in site/ (the bucket keeps old versions 30 days).
#
# It never calls CloudFront (no invalidation: the HTML lifetime is 5 minutes), names no domain.
# Tests: scripts/site-sync.test.mjs (SITE_SYNC_SITE_DIR points the script at a fixture; tests only).
#
# Exit 2: usage, configuration or caller error, before anything is uploaded or deleted.
set -euo pipefail

REGION="eu-central-1"
DEPLOY_ROLE="CupmarkGitHubDeploy"
OPERATOR_USER="CupmarkOperator"
HERE="$(cd "$(dirname "$0")" && pwd)"
SITE="${SITE_SYNC_SITE_DIR:-$HERE/../../site}"
HTML_CACHE="public, max-age=300"
OTHER_CACHE="public, max-age=86400"
export AWS_PAGER=""

usage() {
  echo "Usage: $0 dev|prod [--allow-drafts]" >&2
  exit 2
}
STAGE=""
ALLOW_DRAFTS=0
for arg in "$@"; do
  case "$arg" in
    dev | prod)
      [[ -z "$STAGE" ]] || usage
      STAGE="$arg"
      ;;
    --allow-drafts)
      [[ $ALLOW_DRAFTS -eq 0 ]] || usage
      ALLOW_DRAFTS=1
      ;;
    *) usage ;;
  esac
done
[[ -n "$STAGE" ]] || usage
if [[ $ALLOW_DRAFTS -eq 1 && "$STAGE" != "prod" ]]; then
  echo "--allow-drafts is for prod only (dev publishes drafts anyway)." >&2
  exit 2
fi
STACK="cupmark-$STAGE-core"
[[ -d "$SITE" ]] || { echo "No site directory." >&2; exit 2; }
SITE="$(cd "$SITE" && pwd)"

in_actions() { [[ "${GITHUB_ACTIONS:-}" == "true" ]]; }

# 1. region (invariant 6): the environment first, else the profile's configured region.
current_region="${AWS_REGION:-${AWS_DEFAULT_REGION:-}}"
if [[ -z "$current_region" ]]; then
  current_region="$(aws configure get region 2>/dev/null || true)"
fi
if [[ "$current_region" != "$REGION" ]]; then
  echo "The AWS region must be $REGION; got '${current_region:-none}'." >&2
  exit 2
fi

# The files to publish, relative to site/: no markdown, no dotfiles.
files=()
while IFS= read -r f; do files+=("$f"); done < <(
  cd "$SITE" && find . -type f ! -name '*.md' ! -name '.*' | sed 's|^\./||' | LC_ALL=C sort
)
[[ ${#files[@]} -gt 0 ]] || { echo "site/ holds no files." >&2; exit 2; }

content_type() {
  case "${1##*.}" in
    html) echo "text/html; charset=utf-8" ;;
    css) echo "text/css; charset=utf-8" ;;
    svg) echo "image/svg+xml" ;;
    png) echo "image/png" ;;
    jpg | jpeg) echo "image/jpeg" ;;
    webp) echo "image/webp" ;;
    ico) echo "image/x-icon" ;;
    txt) echo "text/plain; charset=utf-8" ;;
    xml) echo "application/xml" ;;
    json) echo "application/json" ;;
    webmanifest) echo "application/manifest+json" ;;
    woff2) echo "font/woff2" ;;
    *) return 1 ;;
  esac
}
cache_control() {
  if [[ "$1" == *.html || "$1" == *.css ]]; then echo "$HTML_CACHE"; else echo "$OTHER_CACHE"; fi
}
for f in "${files[@]}"; do
  content_type "$f" >/dev/null || { echo "No content type known for the extension of $f." >&2; exit 2; }
done

# 2. prod: no draft or open item goes to the real domain, unless the owner chose --allow-drafts.
# class="x draft", class='x draft' and class=draft (also with spaces around =, in any case); the word
# must stand alone (not drafty, no-draft).
WS='[[:space:]]'
MARKER="(^|[^[:alnum:]_-])class${WS}*=${WS}*(\"([^\"]*${WS})?(todo|draft)(${WS}[^\"]*)?\"|'([^']*${WS})?(todo|draft)(${WS}[^']*)?'|(todo|draft)(${WS}|>|/|\$))"
# A legal page is held back while it carries a marker, also with --allow-drafts.
LEGAL_RE='^(\./)?(de/)?(privacy|terms)(/index)?\.html$'
HELD=()
if [[ "$STAGE" == "prod" ]]; then
  set +e
  found="$(cd "$SITE" && grep -rliE --include='*.html' "$MARKER" .)"
  grep_rc=$?
  set -e
  # grep exits 1 when nothing matches; any other failure must not look like "no drafts".
  if [[ $grep_rc -gt 1 ]]; then echo "The draft check failed (grep exit $grep_rc); nothing was published." >&2; exit 2; fi
  drafts="$(printf '%s\n' "$found" | LC_ALL=C sed '/^$/d' | LC_ALL=C sort)"
  if [[ -n "$drafts" && $ALLOW_DRAFTS -eq 0 ]]; then
    echo "Refusing to publish to prod: these pages still have an open item (class=\"todo\") or a draft marker (class=\"draft\"):" >&2
    echo "$drafts" | sed 's|^\./|  site/|' >&2
    echo "To publish them anyway, the owner runs the job with allow_drafts (the script's --allow-drafts)." >&2
    exit 2
  fi
  if [[ -n "$drafts" ]]; then
    total=0
    pages=0
    echo "WARNING: --allow-drafts: publishing to prod with open items or draft markers in these pages:" >&2
    while IFS= read -r f; do
      if [[ "${f#./}" =~ $LEGAL_RE ]]; then
        HELD+=("${f#./}")
        continue
      fi
      pages=$((pages + 1))
      count="$(grep -oiE "$MARKER" "$SITE/${f#./}" | wc -l | tr -d ' ')"
      total=$((total + count))
      echo "  site/${f#./}: $count" >&2
    done <<<"$drafts"
    if [[ ${#HELD[@]} -gt 0 ]]; then
      echo "NOT PUBLISHED (legal pages with open items or draft markers; the override never covers them):" >&2
      for h in "${HELD[@]}"; do echo "  site/$h" >&2; done
      if in_actions; then
        echo "::warning title=Legal pages held back::${#HELD[@]} legal pages with draft markers are left out of the prod upload and their links are removed."
      fi
    fi
    if in_actions && [[ $pages -gt 0 ]]; then
      echo "::warning title=Drafts published::--allow-drafts: $total open items or draft markers in $pages pages go to prod (see the log)."
    fi
  fi
fi

# 2b. prod: build the copy to upload without the held-back legal pages and without links to them.
if [[ ${#HELD[@]} -gt 0 ]]; then
  STAGE_DIR="$(mktemp -d)"
  trap 'rm -rf "$STAGE_DIR"' EXIT
  cp -R "$SITE/." "$STAGE_DIR/"
  paths=()
  for h in "${HELD[@]}"; do
    rm -f "$STAGE_DIR/$h"
    # the URL of the page: /<dir>/ for <dir>/index.html, /<name>.html for a flat file
    u="/${h%index.html}"
    paths+=("$u")
  done
  # canon: a link target reduced to the page it names (scheme, host, query, fragment, index.html, .html
  # and slashes dropped): /privacy/#x, /privacy, https://host/privacy/ and /privacy/index.html all give "privacy".
  export HELD_PATHS
  HELD_PATHS="$(printf '%s\n' "${paths[@]}")"
  CANON='sub canon { my $u = shift; $u =~ s{^(?:https?:)?//[^/]*}{}i; $u =~ s{[?#].*$}{}s; $u =~ s{^/+}{}; $u =~ s{(?:/?index)?\.html$}{}; $u =~ s{/+$}{}; return $u; }
    our %held = map { canon($_) => 1 } grep { length } split /\n/, $ENV{HELD_PATHS};'
  export CANON
  while IFS= read -r f; do
    perl -0pi -e '
      eval $ENV{CANON}; die $@ if $@;
      s{<li><a href=(["\x27])([^"\x27]*)\1[^>]*>[^<]*</a></li>}{ $held{canon($2)} ? "" : $& }ge;
      s{<a class="button ghost big" href=(["\x27])([^"\x27]*)\1>([^<]*)</a>}{
        $held{canon($2)} ? "<span class=\"button off big\" aria-disabled=\"true\">$3 <span class=\"tag\">" . ($2 =~ m{^/de/} ? "bald verf\xc3\xbcgbar" : "coming soon") . "</span></span>" : $&
      }ge;
    ' "$f"
  done < <(cd "$STAGE_DIR" && find . -type f -name '*.html' | sed 's|^\./||' | while IFS= read -r x; do echo "$STAGE_DIR/$x"; done)
  # Nothing in any text file of the upload may still point to a held-back page, in any form: href, src,
  # content, url(...) or a plain value, with or without scheme and host, index.html, query or fragment.
  while IFS= read -r f; do
    if ! perl -0ne '
      eval $ENV{CANON}; die $@ if $@;
      while (m{(?:["\x27(=>\s]|^)((?:https?:)?//[^/"\x27\s<>)]+/[^"\x27\s<>)]*|/[^"\x27\s<>)]*)}g) {
        my $c = canon($1);
        if (length $c && $held{$c}) { print "$1\n"; exit 1 }
      }
    ' "$f" >"$STAGE_DIR/.guard" 2>&1; then
      echo "A link to a held-back page ($(head -n 1 "$STAGE_DIR/.guard")) is left in ${f#$STAGE_DIR/}; nothing was published." >&2
      exit 2
    fi
  done < <(find "$STAGE_DIR" -type f \( -name '*.html' -o -name '*.xml' -o -name '*.txt' -o -name '*.json' \))
  rm -f "$STAGE_DIR/.guard"
  SITE="$STAGE_DIR"
  files=()
  while IFS= read -r f; do files+=("$f"); done < <(
    cd "$SITE" && find . -type f ! -name '*.md' ! -name '.*' | sed 's|^\./||' | LC_ALL=C sort
  )
  [[ ${#files[@]} -gt 0 ]] || { echo "Nothing left to publish." >&2; exit 2; }
fi

# 3. the caller.
identity="$(aws sts get-caller-identity --region "$REGION" --query '[Account,Arn]' --output text)"
read -r ACCOUNT ARN <<<"$identity"
if [[ ! "$ACCOUNT" =~ ^[0-9]{12}$ ]]; then
  echo "Could not read the account id from the caller identity." >&2
  exit 2
fi
if in_actions; then echo "::add-mask::$ACCOUNT"; fi
if [[ "$STAGE" == "prod" ]]; then
  if ! in_actions || [[ "$ARN" != "arn:aws:sts::$ACCOUNT:assumed-role/$DEPLOY_ROLE/"* ]]; then
    echo "prod: only the role $DEPLOY_ROLE in a GitHub Actions job may upload; refusing." >&2
    exit 2
  fi
else
  if [[ "$ARN" != "arn:aws:iam::$ACCOUNT:user/$OPERATOR_USER" ]]; then
    echo "dev: only the IAM user $OPERATOR_USER (profile cupmark-operator) may upload; refusing." >&2
    exit 2
  fi
fi

# 4. the bucket.
BUCKET="$(aws cloudformation describe-stacks --region "$REGION" --stack-name "$STACK" \
  --query "Stacks[0].Outputs[?OutputKey=='SiteBucketName'].OutputValue | [0]" --output text 2>/dev/null || true)"
if [[ -z "$BUCKET" || "$BUCKET" == "None" ]]; then
  if [[ "$ARN" == "arn:aws:sts::$ACCOUNT:assumed-role/$DEPLOY_ROLE/"* ]]; then
    BUCKET="cupmark-$STAGE-site-$ACCOUNT"
  else
    echo "The output SiteBucketName of $STACK is not readable. Is the stack deployed with the site hosting (M18-T2)?" >&2
    exit 2
  fi
fi
if [[ "$BUCKET" != "cupmark-$STAGE-site-$ACCOUNT" ]]; then
  echo "The bucket is not cupmark-$STAGE-site-<account>; refusing." >&2
  exit 2
fi

put() { # file key
  aws s3api put-object --region "$REGION" --bucket "$BUCKET" --key "$2" --body "$SITE/$1" \
    --content-type "$(content_type "$1")" --cache-control "$(cache_control "$1")" >/dev/null
}

# 5. upload.
wanted=()
for f in "${files[@]}"; do
  put "$f" "$f"
  wanted+=("$f")
  echo "put $f"
  if [[ "$f" == */index.html ]]; then
    dirkey="${f%index.html}"
    put "$f" "$dirkey"
    wanted+=("$dirkey")
    echo "put $dirkey"
  fi
done

# 6. delete what is no longer in site/.
existing="$(aws s3api list-objects-v2 --region "$REGION" --bucket "$BUCKET" --query 'Contents[].Key' --output text | tr '\t' '\n')"
deleted=0
while IFS= read -r key; do
  [[ -n "$key" && "$key" != "None" ]] || continue
  keep=0
  for w in "${wanted[@]}"; do
    if [[ "$w" == "$key" ]]; then keep=1; break; fi
  done
  if [[ $keep -eq 0 ]]; then
    aws s3api delete-object --region "$REGION" --bucket "$BUCKET" --key "$key" >/dev/null
    echo "deleted $key"
    deleted=$((deleted + 1))
  fi
done <<<"$existing"

echo "Synced ${#wanted[@]} keys to the $STAGE site bucket, deleted $deleted."
