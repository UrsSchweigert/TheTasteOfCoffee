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
#    anyway and prints each such file with its number of markers as a warning;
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
MARKER='class="([^"]* )?(todo|draft)( [^"]*)?"'
if [[ "$STAGE" == "prod" ]]; then
  set +e
  found="$(cd "$SITE" && grep -rlE --include='*.html' "$MARKER" .)"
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
    echo "WARNING: --allow-drafts: publishing to prod with open items or draft markers in these pages:" >&2
    while IFS= read -r f; do
      count="$(grep -oE "$MARKER" "$SITE/${f#./}" | wc -l | tr -d ' ')"
      total=$((total + count))
      echo "  site/${f#./}: $count" >&2
    done <<<"$drafts"
    if in_actions; then
      echo "::warning title=Drafts published::--allow-drafts: $total open items or draft markers in $(echo "$drafts" | wc -l | tr -d ' ') pages go to prod (see the log)."
    fi
  fi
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
