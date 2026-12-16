#!/usr/bin/env bash
# Operator tool. Run ONCE by the owner, as the account root user or an admin
# identity, never by an agent (CLAUDE.md: anything that touches a real AWS account).
# Creates the IAM user CupmarkOperator that the lead session on the Mac uses
# (ADR 0054, addendum 2026-12-09) instead of the root user, with three scoped managed
# policies (the third is the restore drill, docs/design/restore-drill.md). Changes nothing else; touches no resource it does not own (invariant 9).
#
#   scripts/aws/create-operator-user.sh --print-policy   # prints both policies, no AWS call
#   scripts/aws/create-operator-user.sh                  # dry run: prints what it would do
#   scripts/aws/create-operator-user.sh --apply          # does it
#   scripts/aws/create-operator-user.sh --apply --new-key   # one more access key (rotation)
#   scripts/aws/create-operator-user.sh --apply --show-key  # also print the key once, to a terminal
#
# Run as the root user only with ALLOW_ROOT=1 (once, knowingly), like apply-guardrails.sh.
# The access key goes straight into the AWS shared credentials file under the profile
# cupmark-operator (aws configure set). It is never printed (only the last 4 characters of
# the key id), never written anywhere else, never in the repo. The profile is NOT made the
# default. (aws configure set takes the secret as an argument, so it is visible to
# same-user process listings for a moment; the AWS CLI has no stdin form.) --show-key prints it once to a terminal and refuses when the output is redirected.
set -euo pipefail

REGION="eu-central-1"
USER_NAME="CupmarkOperator"
POLICIES=(CupmarkOperatorDeploy CupmarkOperatorChecks CupmarkOperatorRestoreDrill)
FILES=(cupmark-operator-deploy-policy.json cupmark-operator-checks-policy.json cupmark-operator-restore-drill-policy.json)
HERE="$(cd "$(dirname "$0")" && pwd)"
APPLY=0; NEW_KEY=0; PRINT=0; SHOW=0; PROFILE="cupmark-operator"
for arg in "$@"; do
  case "$arg" in
    --apply) APPLY=1 ;;
    --new-key) NEW_KEY=1 ;;
    --print-policy) PRINT=1 ;;
    --show-key) SHOW=1 ;;
    *) echo "Usage: $0 [--print-policy] [--apply] [--new-key] [--show-key]   (default: dry run, changes nothing)" >&2; exit 2 ;;
  esac
done

if [[ $SHOW -eq 1 && $APPLY -eq 1 && ! -t 1 ]]; then
  echo "Refusing --show-key: the output is not a terminal, so the secret could land in a file. Nothing was changed." >&2; exit 1
fi

render() { sed -e "s/\${ACCOUNT}/$ACCOUNT/g" -e "s/\${REGION}/$REGION/g" "$1"; }

if [[ $PRINT -eq 1 ]]; then
  ACCOUNT="<ACCOUNT>"   # no AWS call: the placeholder stands for your account id
  for i in 0 1 2; do echo "# ${POLICIES[$i]}"; render "$HERE/${FILES[$i]}"; done
  exit 0
fi

export AWS_PAGER=""
ACCOUNT="$(aws sts get-caller-identity --query Account --output text)"
ARN="$(aws sts get-caller-identity --query Arn --output text)"
echo "Account $ACCOUNT, region $REGION, caller $ARN, apply=$APPLY"

# Only the root user or an admin may run this. The operator itself must not.
if [[ "$ARN" == *":user/$USER_NAME" ]]; then
  echo "Refusing: $USER_NAME must not create or change itself. Run this as root or an admin." >&2; exit 1
fi
if [[ "$ARN" == *":root" ]]; then
  if [[ "${ALLOW_ROOT:-}" != "1" ]]; then
    echo "Running as the account root user needs ALLOW_ROOT=1 (set it once, knowingly; then delete the root keys, issue #475)." >&2; exit 1
  fi
else
  SRC="$ARN"
  if [[ "$ARN" == *":assumed-role/"* ]]; then # arn:...:assumed-role/NAME/session -> role/NAME (SSO roles live under a path; then use the root user)
    SRC="$(echo "$ARN" | sed -E 's#:sts:#:iam:#; s#:assumed-role/([^/]+)/.*#:role/\1#')"
  fi
  ALLOWED="$(aws iam simulate-principal-policy --policy-source-arn "$SRC" \
    --action-names iam:CreateUser iam:CreatePolicy iam:CreateAccessKey iam:AttachUserPolicy \
    --query 'EvaluationResults[?EvalDecision!=`allowed`]|length(@)' --output text 2>/dev/null || echo unknown)"
  if [[ "$ALLOWED" != "0" ]]; then
    echo "Refusing: the caller is not the account root user and could not be shown to be an admin" >&2
    echo "(needs iam:CreateUser, CreatePolicy, CreateAccessKey, AttachUserPolicy). Run as root or an admin." >&2
    exit 1
  fi
fi

# Prints every change; runs it only with --apply. A failed change stops the script.
run() { echo "+ $*"; if [[ $APPLY -eq 1 ]]; then "$@"; fi; }

upsert_policy() { # name file
  local name="$1" file="$2" arn="arn:aws:iam::$ACCOUNT:policy/$1" tmp old
  tmp="$(mktemp)"; render "$file" > "$tmp"
  if aws iam get-policy --policy-arn "$arn" >/dev/null 2>&1; then
    old="$(aws iam list-policy-versions --policy-arn "$arn" \
      --query 'Versions[?!IsDefaultVersion]|[-1].VersionId' --output text)"
    if [[ "$(aws iam list-policy-versions --policy-arn "$arn" --query 'length(Versions)' --output text)" -ge 5 && "$old" != "None" ]]; then
      run aws iam delete-policy-version --policy-arn "$arn" --version-id "$old"
    fi
    run aws iam create-policy-version --policy-arn "$arn" --policy-document "file://$tmp" --set-as-default
  else
    run aws iam create-policy --policy-name "$name" --policy-document "file://$tmp" --tags Key=project,Value=cupmark
  fi
}

# 1. The three scoped policies (IAM only, free)
for i in 0 1 2; do upsert_policy "${POLICIES[$i]}" "$HERE/${FILES[$i]}"; done

# 2. The user (skipped when it exists)
USER_EXISTS=0
if aws iam get-user --user-name "$USER_NAME" >/dev/null 2>&1; then
  USER_EXISTS=1; echo "= user $USER_NAME exists: not created again."
else
  run aws iam create-user --user-name "$USER_NAME" --tags Key=project,Value=cupmark
fi
for p in "${POLICIES[@]}"; do # attaching twice is harmless
  run aws iam attach-user-policy --user-name "$USER_NAME" --policy-arn "arn:aws:iam::$ACCOUNT:policy/$p"
done

# 3. The access key: only when the user has none, or with --new-key. Never twice by accident.
KEYS=0
if [[ $USER_EXISTS -eq 1 ]]; then
  KEYS="$(aws iam list-access-keys --user-name "$USER_NAME" --query 'length(AccessKeyMetadata)' --output text)"
fi
MAKE_KEY=0
if [[ "$KEYS" -eq 0 ]]; then MAKE_KEY=1
elif [[ $NEW_KEY -eq 1 ]]; then
  if [[ "$KEYS" -ge 2 ]]; then
    echo "Refusing --new-key: $USER_NAME already has 2 access keys (the AWS limit). Delete the old one first." >&2; exit 1
  fi
  MAKE_KEY=1
else
  echo "= $USER_NAME already has $KEYS access key(s): no key created (use --new-key for another one)."
fi
if [[ $MAKE_KEY -eq 1 ]]; then
  if [[ $APPLY -eq 0 ]]; then
    echo "+ aws iam create-access-key --user-name $USER_NAME   (key goes into the profile $PROFILE only; never printed)"
  else
    set +x
    KEY="$(aws iam create-access-key --user-name "$USER_NAME" \
      --query 'AccessKey.[AccessKeyId,SecretAccessKey]' --output text 2>/dev/null)" \
      || { echo "Creating the access key failed." >&2; exit 1; }
    KEY_ID="${KEY%%[[:space:]]*}"; KEY_SECRET="${KEY##*[[:space:]]}"; unset KEY
    # A Ctrl-C or kill between creating the key and storing it must not leave a key nobody has.
    trap 'aws iam delete-access-key --user-name "$USER_NAME" --access-key-id "$KEY_ID" >/dev/null 2>&1; echo "Interrupted: the new key was deleted again." >&2; exit 130' INT TERM
    if ! { aws configure set aws_access_key_id "$KEY_ID" --profile "$PROFILE" \
        && aws configure set aws_secret_access_key "$KEY_SECRET" --profile "$PROFILE" \
        && aws configure set region "$REGION" --profile "$PROFILE" \
        && aws configure set output json --profile "$PROFILE"; } >/dev/null 2>&1; then
      aws iam delete-access-key --user-name "$USER_NAME" --access-key-id "$KEY_ID" >/dev/null 2>&1 || true
      echo "Could not write the profile $PROFILE; the new key was deleted again. Nothing is stored." >&2; exit 1
    fi
    trap - INT TERM
    echo "Profile $PROFILE written to the AWS credentials file (key id ends in ${KEY_ID: -4}). Not the default profile."
    if [[ $SHOW -eq 1 ]]; then echo "Secret (shown once): $KEY_SECRET"; fi
    unset KEY_SECRET
  fi
fi

if [[ $APPLY -eq 0 ]]; then
  echo "Dry run only. Re-run with --apply to make these changes."; exit 0
fi

cat <<NEXT

Applied. Next steps (by you, in this order):
1. Turn on MFA for $USER_NAME in the IAM console (recommended; a CLI key without MFA is
   a plain secret on the Mac). Never put the key in the repo.
2. The profile $PROFILE was written by this script (if a key was created above); the default
   profile is unchanged.
3. Test, read-only:
     AWS_PROFILE=$PROFILE aws sts get-caller-identity       # Arn ends in user/$USER_NAME
     AWS_PROFILE=$PROFILE aws iam get-policy --policy-arn arn:aws:iam::$ACCOUNT:policy/CupmarkCfnExecution
4. When both work, make it the default later (export AWS_PROFILE=$PROFILE in the shell profile).
5. Delete the ROOT access keys (IAM console, Security credentials; issue #475), and check
   "aws sts get-caller-identity" no longer shows root.
Limits to know: deploys go through the CDK deploy role, whose CloudFormation rights are not limited
to cupmark stacks or to dev (ADR 0054 addendum): "cupmark only" and "dev only" are rules. This user
cannot change the guardrail policies or re-bootstrap: apply-guardrails.sh and cdk bootstrap are run
by the owner or an admin. Deploy with --no-lookups (the lookup role is not assumable).
NEXT
if [[ $NEW_KEY -eq 1 ]]; then
  echo "Rotation: test the new key, then delete the OLD key (aws iam delete-access-key --user-name $USER_NAME"
  echo "--access-key-id <old id>, as root or an admin; list them with aws iam list-access-keys)."
fi
