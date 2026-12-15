# Guardrail change, December 2026 (M19-T32)

For the owner. Nothing here is applied yet. Applying it is your step.

## What changes, in short

Two policy files in `scripts/aws/` change. The deploy role (CloudFormation execution role) may
still use Cognito and API Gateway in eu-central-1, but now:

1. A user pool can only be created with the tag `project=cupmark`.
2. Every action on an existing user pool is refused unless the pool carries `project=cupmark`.
3. An HTTP API can only be created with the tag `project=cupmark`.
4. Any action on an API that carries a project tag other than `cupmark` is refused.

Why: both services cannot be limited by name (their ARNs have generated ids), so until now the
role could touch any user pool or API in the account, including other projects'. Invariant 9.

## Exact diff summary

`scripts/aws/cupmark-cfn-execution-policy.json` (CupmarkCfnExecution, holds every Deny):

- Added Deny `DenyCognitoUntaggedCreate`: `cognito-idp:CreateUserPool` unless request tag `project=cupmark`.
- Added Deny `DenyCognitoForeignPools`: `cognito-idp:*` on `userpool/*` unless resource tag `project=cupmark` (also refuses untagged pools).
- Added Deny `DenyApiUntaggedCreate`: `apigateway:POST` on `/apis` (the create) unless request tag `project=cupmark`.
- Added Deny `DenyApiForeignTagged`: `apigateway:*` on `/apis/*` when the resource has a `project` tag that is not `cupmark`.
- Moved the Allow `ServicesThatCannotBeNameScoped` (unchanged, byte for byte) to the Extra policy. Reason: the main policy was close to the 6144-character limit of a managed policy. Main is now 5087 of 6144 (spaces excluded), Extra 2522.
- Removed four entries from `DenyExistingSharedResources` that named other projects' IAM roles. They were redundant: the IAM Allows only cover `cupmark-*` roles and policies, and `infra/test/policies.test.ts` pins that other roles are refused. The Deny for the shared CDK bootstrap roles, OIDC providers and the CDKToolkit stack stays.

`scripts/aws/cupmark-cfn-execution-extra-policy.json`: gets the moved Allow, nothing else.

Boundary, deploy, operator-checks policies: unchanged (see "Not changed" below).

## Per action: what supports a tag condition

Cognito user pools (`cognito-idp`): the pool ARN supports `aws:ResourceTag`, and `CreateUserPool` and
`TagResource` support `aws:RequestTag`. Every action on a pool or on its clients, domains and
identity providers is evaluated against the pool ARN, so the Deny covers all of them. Actions
that name no pool (for example `ListUserPools`, `DescribeUserPoolDomain`) are not covered:
they only read.

API Gateway (HTTP APIs, `apigateway`): creating an API (`POST /apis`) supports `aws:RequestTag`; an
API and its stages support `aws:ResourceTag`. Routes, integrations, authorizers, deployments and
API mappings carry no tags of their own, so a tag condition cannot be written for them. Because of
that the API rule is a Deny only for APIs tagged for another project; an untagged foreign API is NOT
protected by this change. I could not test how API Gateway evaluates tags on child resources
without calling AWS, so I did not put a "must be tagged" rule on `/apis/*`: it could break a normal
deploy. The create rule means everything this repo makes is tagged.

`cognito-identity`: not used by the stack, no tag support worth using; unchanged. Custom domains and
the other `apigateway` ARNs (`/domainnames`, `/tags`) are unchanged.

Two gaps to know about, both found in review: (1) API Gateway tagging goes through `/tags/<arn>`, which
this rule does not cover, so the role could in theory retag a foreign API as `project=cupmark` and then
change it. (2) Old-style REST APIs (`/restapis`) are not covered; the stack has none today. A later
task can add a name-free Deny on every IAM role that is not `cupmark-*`.

## What each condition does

- `StringNotEquals aws:RequestTag/project cupmark` on a create: refuses the create when the request
  has no `project` tag or another value.
- `StringNotEquals aws:ResourceTag/project cupmark` on a pool: refuses when the pool has no tag or another value.
- `Null aws:ResourceTag/project false` together with `StringNotEquals ... cupmark` on an API:
  refuses only when the API has a tag and it is not `cupmark`.

## The risk, and why a normal deploy still works

Risk: a deploy that creates a pool or API without the tag fails with AccessDenied. How the stack
tags: `infra/src/stage.ts` sets `Tags.of(this).add('project', 'cupmark')` (and `stage`) on every
stack, which CDK writes into the Cognito `UserPoolTags` and the HTTP API `Tags` of the template.
`infra/test/policies.test.ts` ("the stack tags the user pool and every API with project=cupmark")
checks both stages. The guard `checkResourceTags` in `infra/src/guards.ts` fails a synth when any
taggable resource lacks the tag. The github-oidc stack has no pool or API.

What the tests cannot show: that AWS evaluates the tag on the create call from CloudFormation. That
is the documented behaviour (CloudFormation sends the template tags in the create call), but the
first dev deploy after applying is the real proof. If it fails with AccessDenied on
`CreateUserPool` or `CreateApi`, the rollback is: re-run the apply with the previous version of the
two files (`git revert` of this change, then the same command).

An already deployed pool or API is not affected as long as it carries the tag. Please check once
(read only) that the dev and prod pools carry it; a pool deployed before the stack tags existed
would be refused on update:

    aws cognito-idp list-tags-for-resource --profile cupmark-operator --region eu-central-1 --resource-arn <pool arn>

## Not changed

The boundary policy (roles of the Lambda functions) and the operator policies keep their Cognito
actions on `userpool/*` as they are: they are narrow lists of actions already, and a tag condition
there would break the operator checks for pools that predate the tags. Say so if you want them tagged too.

## The command

Dry run first (changes nothing; needs your admin or SSO identity, not the operator profile):

    scripts/aws/apply-guardrails.sh

Then, if the printed steps look right (new versions of CupmarkCfnExecutionExtra and
CupmarkCfnExecution, plus the unchanged bootstrap command):

    scripts/aws/apply-guardrails.sh --apply

Run it from a checkout of this branch (or of main after the merge). The script sets the Extra policy
first, then the main one, so a failure in between never takes permissions away.

## Other projects' names

Names of other projects are removed from files outside `docs/`, `backlog/` and `.github/` (test
fixtures now use `otherproject`). The owner's own contact domain stays (it is the operator's own).
`scripts/repo-domains.test.mjs` fails on a listed name; the list is
`docs/design/other-project-names.sha256` (hashes only). CLAUDE.md still names one: see
`docs/design/claude-md-proposed-changes.md`.

Part two (IAM Deny, REST APIs, the `/tags` gap): `guardrail-change-2026-12b.md`.
