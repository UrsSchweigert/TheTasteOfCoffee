# Guardrail change, December 2026, part two (M19-T92)

For the owner. Nothing here is applied yet. Applying it is your step. This follows
`guardrail-change-2026-12.md` ("Two gaps") and changes the same two policy files.

## What changes, in short

The deploy role (CloudFormation execution role) gets two more refusals:

1. Any IAM action on a role or policy whose name does not start with `cupmark-` is refused. No name of
   another project is written anywhere: the rule says "everything except cupmark-*".
2. Any action on an old-style REST API (`/restapis`) is refused. The stack has no REST API (a test checks the
   synthesised stacks), it only uses HTTP APIs.

One gap stays open and is stated plainly below: `/tags`.

## Exact diff summary

`scripts/aws/cupmark-cfn-execution-policy.json` (CupmarkCfnExecution, holds every Deny):

- Added Deny `DenyForeignIam`: `iam:*` with `NotResource` = `role/cupmark-*` and `policy/cupmark-*`.
- Added Deny `DenyRestApis`: `apigateway:*` on `arn:aws:apigateway:eu-central-1::/restapis` and `/restapis/*`.
- Moved two Allows, unchanged byte for byte, to the Extra policy: `LambdaCodeFromCupmarkBootstrapAssets` and
  `CupmarkBootstrapVersionParameter`. Reason: room (the test keeps 1000 characters free in each file).

`scripts/aws/cupmark-cfn-execution-extra-policy.json`: gets the two moved Allows, nothing else.

Sizes, placeholders filled in, spaces excluded (limit 6144, test limit 5144): main 5055 (was 5087 before this task; the two new Denies alone would have made it 5417), Extra 2884 (was 2522).

Nothing else changes: boundary, deploy and operator-checks policies and `apply-guardrails.sh` stay as they are.
No third policy is needed, so the bootstrap command is unchanged.

## What each condition does

- `NotResource` on `iam:*`: the Deny applies to every IAM resource that does NOT match the two patterns, and to
  actions that name no role or policy (such as `iam:ListRoles`). An explicit Deny wins over any Allow, so even a
  future broad IAM Allow could not reach another project's role, a user, an OIDC provider or the shared CDK
  bootstrap roles. The earlier Deny for the shared bootstrap roles and OIDC providers stays as a second layer.
- `apigateway:*` on `/restapis`: no condition. HTTP APIs live under `/apis` and are not touched.

What the deploy still does: every IAM Allow of the role is already limited to `role/cupmark-*` and
`policy/cupmark-*` (CreateRole, PutRolePolicy, PassRole and so on), and every IAM resource of the stacks
is a role named `cupmark-*` (tested for both stages). The CDK bootstrap roles `cdk-cupmark-*` are assumed by
the GitHub deploy role, not by this role, so they are not named. The GitHub OIDC provider and the deploy role
belong to the stack `cupmark-github-oidc`, which you deploy with your own credentials, not with this role.

## The `/tags` gap (not closed)

API Gateway tags are set through `arn:aws:apigateway:<region>::/tags/<url-encoded API ARN>`. A tag condition
cannot be written for this path in a useful way: the request does not carry the tags of the API it points at
(`aws:ResourceTag` is not evaluated against the target), the API id is not known in advance, and the stack's own
creates need the same call to set `project=cupmark`. A Deny on the tag key `project` would break every deploy.
So this gap cannot be closed with IAM: the role could in theory retag a foreign API as `project=cupmark` and then
change it. What still holds: the role can only act in eu-central-1, every create is refused without the tag, and
an API tagged for another project is refused until it is retagged. If you want it closed, the only way is to stop
giving this role `apigateway:*` on `*` (for example a role per API, which needs ids the stack only gets at deploy).
I did not call AWS to test how the service evaluates `/tags`.

## The risk

A deploy that now fails with AccessDenied. It can happen only if a stack starts to touch an IAM resource that is
not named `cupmark-*` (the tests catch this at synth time for both stages) or a REST API. The first dev deploy
after applying is the real proof.

## The commands

Dry run first (changes nothing; use your admin or SSO identity, not the operator profile):

    ALLOW_ROOT=1 scripts/aws/apply-guardrails.sh

Then, if the printed steps look right (new versions of CupmarkCfnExecutionExtra and CupmarkCfnExecution, plus the
unchanged bootstrap command):

    ALLOW_ROOT=1 scripts/aws/apply-guardrails.sh --apply

Run it from a checkout that has this change (this branch, or main after the merge). The script sets the Extra
policy first and the main one second, so the moved Allows exist in Extra before they leave the main policy.

## Rollback

`git revert` this change, then run the same two commands again. They write the previous documents as new policy
versions and set them as default.
