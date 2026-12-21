# 0085 Made-up raters may be written into the dev stage with one tool

- Status: accepted (owner, 2026-12-09)
- Date: 2026-12-09
- Decided by: owner. Agent (lead) for the guardrails below.

## Context

Community numbers (averages, method numbers, rankings, top recipes of a machine coffee) need 3 distinct raters (ADR 0079; a top recipe 20, ADR 0047). The single tester cannot see any of it in the dev stage. The owner decided on 2026-12-09 that made-up raters may be put into the dev server so the numbers can be seen and checked.

## Decision

1. The lead session on the Mac may write made-up raters into the **dev** table with `scripts/seed-dev-test-data.mjs`, and with nothing else. Never in prod.
2. The tool writes only under the reserved user ids `5eed5eed-0000-0000-0000-<12 hex>` (version digit 0, so no Cognito sub can match). Every item carries `seed_data: true` and `expires_at` 30 days ahead, so the table's TTL removes it even if nobody runs the removal.
3. Removal is the tool's `--remove`: it lists the items under the reserved prefix, and `--remove --apply` deletes exactly those, never anything else. After either, the nightly rebuild is run so the aggregates follow.
4. The tool is a dry run unless `--apply` is given. It refuses any stage but dev, a table not named `cupmark-dev-...`, a table without the tag `project=cupmark`, a table whose ARN is not in the account the operator names and eu-central-1.
5. The made-up raters rate the coffees the tester has on the shelf; the bean ids come from the command line or an untracked file, never from the repo. Values are ids from the published vocabulary and plausible (no straight-lining, no burst, nothing in the future); no free text.

## Addendum to ADR 0054, guardrail 4

Guardrail 4 forbids deleting data. For seed items only, the deletion by `--remove --apply` of the made-up raters this tool wrote is allowed to the lead session. Every other deletion of data stays a stop-and-ask. All other guardrails apply unchanged (dev only, `cupmark-` resources).

## Consequences

Dev numbers show made-up raters while they exist; the tester must know this. Prod never contains them. Operator note: `scripts/README.md`.

## Addendum (2026-12-21): ADR 0111
The number is 5 since ADR 0111 (owner, 2026-12-21).
