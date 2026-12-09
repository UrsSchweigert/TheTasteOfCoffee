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

The lead's Mac used the account's root credentials. Owner request (issue #475): use a limited identity. `scripts/aws/create-operator-user.sh` (run once by the owner or the lead as root with `ALLOW_ROOT=1`, or by an admin) creates the IAM user `CupmarkOperator` (tag `project=cupmark`) with two managed policies, `CupmarkOperatorDeploy` and `CupmarkOperatorChecks` (`scripts/aws/cupmark-operator-*-policy.json`). Its access key goes straight into the AWS profile `cupmark-operator` (never printed, never in the repo; the default profile is not changed).

What the user may do:

- assume only `cdk-cupmark-deploy-role-*`, `cdk-cupmark-file-publishing-role-*` and `cdk-cupmark-image-publishing-role-*` (deploys go through the CDK roles and the guarded CloudFormation execution role). The lookup role is not assumable, so deploys use `--no-lookups`: the default bootstrap gives that role account-wide ReadOnlyAccess;
- describe `cupmark-*` and `CDKToolkit-cupmark` stacks; read (Get, List only) the policies `CupmarkBoundary` and `CupmarkCfnExecution`; read the `/cdk-bootstrap/cupmark/*` version parameter;
- read and write `cupmark-dev-*` tables and bucket objects (no object version deletes), `/cupmark/dev/*` parameters; read `cupmark-dev-*` functions and dev logs; invoke `cupmark-dev-nightly-aggregates`; read metrics, cost data and `cupmark-*` budgets;
- administer Cognito pools tagged both `project=cupmark` and `stage=dev` (stage.ts tags every stack that way).

What the user cannot do: change the guardrail policies, re-bootstrap, or create IAM users, keys, roles or policy versions. `scripts/aws/apply-guardrails.sh` and `cdk bootstrap` stay an owner or admin action, run as an admin identity, not with this user. Explicit denies on the user: every region but eu-central-1 (except iam, sts, budgets, ce, CloudFront reads), assuming any other role, creating users, keys or groups, fixed-fee services, and deleting stacks, tables, buckets, object versions or user pools. (A `SetDefaultPolicyVersion` deny was dropped: the user has no policy-version rights, so it did nothing.)

**What IAM cannot express (honest limits).**

- The Deny statements belong to the user. They do not carry into an assumed-role session: once the user assumes the CDK deploy role, only that role's own policy applies. The default CDK deploy role allows `CreateChangeSet`, `ExecuteChangeSet`, `UpdateStack` and `DeleteStack` on Resource `*`. So "cupmark stacks only" and "dev only" for deploys are rules of this ADR, not enforced, and a known escalation path exists through other stacks' service roles in the shared account. The same is true today of `CupmarkGitHubDeploy`. Follow-up tasks in the backlog: M13-T1 (re-bootstrap with a custom template that limits the deploy role to `stack/cupmark-*` and `stack/CDKToolkit-cupmark/*`, owner approval needed) and M13-T2 (the lookup-role reach of `CupmarkGitHubDeploy`, `scripts/smoke/health.sh`).
- `ListStacks`, `ValidateTemplate`, CloudWatch metrics and Cost Explorer reads allow Resource `*`: read-only, but they expose other projects' metric and cost data in the shared account.
- Cognito pool ARNs carry random ids, so pools are matched by tags, which works only if the stack tags them. The budget ARN `budget/cupmark-*` assumes the stage prefix names.
- The CDK bootstrap roles and bucket are named `cdk-cupmark-*`, not `cupmark-*`.
- MFA on the user is recommended, not enforced (it would break CLI keys).
- `aws configure set` passes the secret as an argument, visible to same-user process listings for a moment; the AWS CLI has no stdin form.

The owner or lead runs the script once, tests the profile, switches over, then deletes the root access keys. A rotation (`--new-key`) is followed by deleting the old key.
