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
