# 0054 The lead session on the Mac may use AWS for the dev stage of Cupmark

- Status: accepted (owner, 2026-12-02, in the session that moved the lead work from the cloud to the Mac)
- Date: 2026-12-02
- Decided by: owner. Agent (lead) for the guardrails below.

## Context

The lead work moved to the owner's Mac (issue #271). The first rules for that session said: never run `aws` or `cdk deploy`, the deploy runs are approved in GitHub. The owner pointed out that the lead cannot inspect logs, fix problems or work with the services without AWS access, and chose the widest option: full access to the dev stage including `cdk deploy`, with the credentials the shell already has (the default credentials, not a named profile).

## Decision

The lead session on the Mac may, for Cupmark's **dev stage** only:

- read logs, metrics, stacks, functions, tables and queues of resources it owns (`cupmark-` prefix, tag `project=cupmark`);
- change data or configuration of those resources and invoke their functions, when that is needed to fix or check a task;
- run `cdk deploy` for the dev stage of this repo's stacks.

## Guardrails (they stay)

1. Invariant 9 is not relaxed. Only resources named `cupmark-` (IAM `Cupmark`) and tagged `project=cupmark` are read or changed. The default credentials reach the whole shared account (DerSchweigert and others): never list, read or change anything else, and prefer commands that name a `cupmark-` resource or filter by tag over account-wide listings.
2. Before the first AWS call of a session, `aws sts get-caller-identity` and check the account and region (eu-central-1). Stop and ask if it is not the expected account.
3. Dev only. No prod deploy, no prod data change; those stay with the owner and the GitHub deploy run.
4. No `cdk destroy`, no deleting a table, bucket or stack, no deleting data (CLAUDE.md, stop and ask). No new fixed-monthly-fee resource (invariant 5). No Route 53 hosted zones. No changes to the shared CDK bootstrap stack.
5. Show `cdk diff` before a `cdk deploy` and read it: a diff that replaces or removes a stateful resource (table, bucket, user pool) is a stop-and-ask.
6. No credentials, account ids beyond what the repo already has, or log contents with user data in the repo, issues or pull requests.
7. `scripts/local-check.sh` still runs without AWS credentials; that protects the offline tests, not the lead.

## Consequences

CLAUDE.md (invariant 9 note, stop-and-ask list) and the `next-task` skill say this. App Store Connect, signing, certificates, prod and everything outside the `cupmark-` resources remain owner-only.

## Addendum 2026-12-09: the lead uses a scoped IAM user, not root

The lead's Mac used the account's root credentials. Owner request (issue #475): use a limited identity instead. `scripts/aws/create-operator-user.sh` creates the IAM user `CupmarkOperator` (tag `project=cupmark`) with two managed policies, `CupmarkOperatorDeploy` and `CupmarkOperatorChecks` (`scripts/aws/cupmark-operator-*-policy.json`), and stores its access key straight into the AWS profile `cupmark-operator` (never printed, never in the repo; the default profile is not changed). The user may: assume only the four `cdk-cupmark-*` roles (deploys go through the guarded CloudFormation execution role); describe `cupmark-*` and `CDKToolkit-cupmark` stacks; change only the policies `CupmarkBoundary` and `CupmarkCfnExecution` (new versions) and create the cupmark bootstrap's roles, bucket, repository and parameter; read and, for dev only, write `cupmark-dev-*` tables, buckets and `/cupmark/dev/*` parameters; invoke `cupmark-dev-nightly-aggregates`; read dev logs, metrics, cost and `cupmark-*` budgets; administer Cognito pools tagged `project=cupmark`. Explicit denies: every region but eu-central-1 (except iam, sts, budgets, ce and CloudFront reads), assuming any other role, creating users, keys or groups, fixed-fee services, and deleting stacks, tables, buckets, object versions or user pools. What IAM cannot express: the CDK deploy role is not split by stage, so "dev only" for `cdk deploy` stays a rule of this ADR; the user can still edit the two guardrail policies and write inline policies on `cdk-cupmark-*` roles (needed for bootstrap, and a route to more rights, so bootstrap is rare and reviewed); the CDK bootstrap bucket and roles are named `cdk-cupmark-*`, not `cupmark-*`; `cloudformation:ListStacks`, metrics and cost reads allow `*` (read-only, names only); Cognito pool ARNs carry random ids, so pools are matched by the `project=cupmark` tag. MFA on the user is recommended, not enforced. The owner or lead runs the script once as root (`ALLOW_ROOT=1`) or an admin, tests the profile, switches over, then deletes the root access keys.
