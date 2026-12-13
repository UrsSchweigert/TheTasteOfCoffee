# scripts/

Operator and repo tools. Most have a `*.test.mjs` next to them (`node --test scripts/<name>.test.mjs`).

## seed-dev-test-data.mjs: made-up raters for the dev stage

Lets the one tester see community numbers (bean averages, method numbers, rankings and a machine coffee's most-used strength and amount) by adding made-up raters to the **dev** table. Decision: ADR 0085. Dev only: it refuses any stage but `dev`, any table not named `cupmark-dev-...` (or containing `prod`), and any region but eu-central-1. The app builds in `ios/Config/Dev.xcconfig` talk to dev (the prod config is still a placeholder), so the tester's build shows these numbers.

What it writes (only `--apply` writes; the default is a dry run that prints the beans and the item counts):

- `--raters N` (3 to 40, default 20) fake users `5eed5eed-0000-0000-0000-<12 hex>`. A Cognito sub is a random version-4 UUID; these have version digit 0, so a real user can never collide. They have the shape the nightly job requires of a user id.
- per fake user: a profile with consent to aggregates, and for each given coffee one shelf entry and 3 rated brews on different days in the past (plus the brew pointer item). Ids are server-style ULIDs starting with `0SEED`.
- plain coffees (`--beans`) are brewed with espresso, v60 and aeropress in turn; coffees under `--machine-beans` with `fully_automatic` or `pod_machine` and a strength and amount from the vocabulary wheels.
- every value is an id or number from the latest `contracts/vocabulary/v<N>/`; scores vary per cup and per person, so no straight-lining; no cup is in the future, no burst, no daily cap hit. `backend/test/seed-dev-test-data.test.ts` feeds the generated items through the backend's item decoders and `rebuild()`: every cup counts, 3 raters give aggregates, 20 raters give top items.
- a method's top recipe needs 20 distinct raters (ADR 0047 point 5, unchanged by ADR 0079); with fewer than 20 raters you get averages and ranges but no top recipe.
- every item carries `seed_data: true` and `expires_at` 30 days ahead (the table's TTL removes them even if nobody runs `--remove`).

Run `npm ci` in `backend/` first (the script uses its AWS SDK). Before any write or delete the tool checks that the table's own ARN (DescribeTable) carries the account you name with `--account <12 digits>` and eu-central-1, and that the table is tagged `project=cupmark`; the account id is never stored in the repo. The beans must already exist in the dev table (checked before writing). The coffees are the ones the tester has on the shelf; give their bean ids on the command line or in an untracked local file (never commit them):

```
node scripts/seed-dev-test-data.mjs --beans ID1,ID2 --machine-beans ID3            # dry run (no AWS call)
node scripts/seed-dev-test-data.mjs --beans-file ~/seed-beans.txt --raters 20 --account <12 digits> --apply
```

Beans file: one bean id per line, `machine: <id>` for a machine coffee, `#` comments.

Where the ids come from: the tester's dev user id (`sub`) is shown in the Cognito user pool of the dev stack (console, or `aws cognito-idp list-users`). The shelf items sit under it, and each holds `beanId`: `aws dynamodb query --table-name cupmark-dev-main --key-condition-expression "pk = :p AND begins_with(sk, :s)" --expression-attribute-values '{":p":{"S":"USER#<sub>"},":s":{"S":"SHELF#"}}' --projection-expression "beanId,values.finished" --region eu-central-1` (read-only). Only synced bags are there. The same ids are returned by `GET /shelf` of the dev API with the tester's token (`values.bean_id`).

To see the numbers, rebuild the aggregates once (the nightly job runs at 02:00 UTC anyway): invoke the Lambda `cupmark-dev-nightly-aggregates` with the payload `{}` (infra/README.md, Nightly aggregates). The rebuild counts only verified beans for the origin, process and roast-level rankings; a bean the operator has not verified still gets its averages.

Remove: `node scripts/seed-dev-test-data.mjs --remove` lists the items under the reserved prefix `USER#5eed5eed-0000-0000-0000-` (a Scan filtered by that prefix); `--remove --apply` deletes exactly those. Keys outside the prefix are dropped from the list even if the scan returned them, and each delete is conditional on the key having the prefix and the item carrying `seed_data` (an item that is already gone, for example removed by the TTL, is skipped). Pass `--account` as above. Then run the nightly rebuild again so the aggregates drop the made-up raters. `--apply` of a seed refuses while seed items exist, so a second seed needs a remove first.

Needs AWS credentials of the operator for the dev stage (ADR 0054, lead on the Mac); the script never reads or stores secrets and uses the AWS SDK already in `backend/`.


## highlight-pool-transfer.mjs: the Highlight flags from dev to prod (M7-T163)

`export --out <file>` reads the dev table's Highlight flags (read only, `AWS_PROFILE=cupmark-operator`) into a file of ids, quality, source and time. `import --file <file> --stage dev|prod` validates it and prints what it would write; `--apply` writes with a guard that never overwrites an operator flag or a newer phones flag. Prod writes also need `--i-have-the-owners-approval`. Runbook: `docs/runbooks/highlight-pool-transfer.md`. Tests: `node --test scripts/highlight-pool-transfer.test.mjs`.

## aws/create-operator-user.sh: a scoped IAM user instead of root

Creates the IAM user `CupmarkOperator` for the lead session on the Mac (ADR 0054, addendum 2026-12-09; issue #475). Run once, as the root user (needs `ALLOW_ROOT=1`) or an admin; it refuses any other caller and refuses to run as the operator itself. `--print-policy` prints both policies with no AWS call; no flag is a dry run (only read calls); `--apply` creates the two managed policies, the user (skipped when it exists), attaches them, and creates one access key only when the user has none. The key goes straight into the AWS profile `cupmark-operator` with `aws configure set` (region eu-central-1, output json), is never printed (only the last 4 characters of the key id) and is not made the default profile. `--new-key` adds a second key (refused at two); `--show-key` also prints the secret once, to a terminal only. The user has no rights to change the guardrail policies or to bootstrap: `apply-guardrails.sh` and `cdk bootstrap` stay owner or admin actions; it cannot assume the lookup role, so deploy with `--no-lookups`. Afterwards: `AWS_PROFILE=cupmark-operator aws sts get-caller-identity` and `aws iam get-policy` of `CupmarkCfnExecution`, turn on MFA, switch over, delete the root keys. Tests: `node --test scripts/create-operator-user.test.mjs` (stub `aws`; no AWS call).
