# Runbook: moving the Highlight pool from dev to prod

Owner runbook for the Highlight flags (ADR 0095, addendum M7-T163). The tool is `scripts/highlight-pool-transfer.mjs`. It moves only the flags (one per catalogue coffee: id, good or poor, source phones or operator, time, the CoffeeDB ids and the roaster slug the daily rule needs). No user id, no device id, no text. Poor flags are moved too: a poor flag keeps that coffee out of the pool on prod, as it does on dev.

## Why

The owner tests the Highlight on dev ("Test 100 coffees"). The phones' good flags are the pool. Before launch the prod pool should hold about **30 good coffees**, so the first user always gets a checked list of three. A prod pool starts empty: the phones of users write flags only once there are paid users.

## How many good coffees exist

Run the export (step 1). It prints the count of good flags on dev. Last count (dev, 2026-12-11, one export): 110 flags, of which **8 good** (all from phones) and 102 poor. Target: about 30 good coffees, so about 22 more are needed before launch. Test more on dev (the "Test 100 coffees" row), then export again.

## Steps

Use a directory outside the repo for the file (it holds CoffeeDB ids). Every command uses the operator's profile: `AWS_PROFILE=cupmark-operator`.

1. **Export (read only).** One read of the dev table's flag partition. Refuses to write when there is no good flag.

   ```sh
   AWS_PROFILE=cupmark-operator node scripts/highlight-pool-transfer.mjs export --out ~/cupmark-highlight-flags.json
   ```

   It prints the counts: good (phones and operator), poor, the good flags without a country. A file name that exists is never overwritten.

2. **Review.** Open the file. It has `format`, `version`, `exported_at`, `source_table` and a list `flags`. Check the good count against the target. Remove a flag by hand only if the operator has decided against that coffee (the operator's override on the admin page is the usual way; a removed line is not a change on dev).

3. **Dry run on prod.** Prints every flag it would write and writes nothing. No AWS call is made.

   ```sh
   node scripts/highlight-pool-transfer.mjs import --file ~/cupmark-highlight-flags.json --stage prod
   ```

4. **Write to prod (the owner decides each time).** Writes only with `--apply` and `--i-have-the-owners-approval`.

   ```sh
   AWS_PROFILE=cupmark-operator node scripts/highlight-pool-transfer.mjs import --file ~/cupmark-highlight-flags.json --stage prod --apply --i-have-the-owners-approval
   ```

   The write is guarded per flag: a flag is written only when prod has no flag for the coffee, or prod's flag was set by a phone and the imported one is newer. An operator flag on prod is never overwritten, and a newer phones flag is kept. The output counts what was written and what was kept. Running it twice writes nothing the second time.

   The same command without `--stage prod` (and without the approval flag) writes to dev, for a dry check on dev: `--stage dev --apply`.

5. **Check afterwards.**
   - Admin page, Highlight pool, prod: the number of good flags equals the number the import wrote (plus any good flags prod already had). The sources (phones and operator) match the file.
   - The prod caps stay at their defaults. Prod has no override: `DAILY_JOB_CALL_CAP` is unset (10 source calls a day) and `LOOK_REPORT_DAILY_CAP` is unset (30 look reports per account a day). The dev values (40 and 1000) are test settings only. Check in `infra/` (the prod stage settings) and in the prod deploy, before relying on the numbers.
   - Timing: the day's Highlight list is written once, shortly after 00:00 UTC. A prod import after that does not change today's list (a manual replace is dev only). The new pool shows from the next UTC day, or from today if the import ran before the daily run.

## Refusals (all before any write)

- A table name other than `cupmark-dev-main` or `cupmark-prod-main`, or a table that does not belong to the stage given: refused.
- A malformed file (unknown property, wrong format or version, an id, quality, source, time, CoffeeDB id, slug or country code outside its pattern, a coffee listed twice, no flag): refused, with the flag's number and a fixed text, no value.
- `--stage prod --apply` without `--i-have-the-owners-approval`: refused before the file is read.
- The export: no good flag, or the file exists: refused, nothing written.

## Permissions

The `cupmark-operator` profile may read and write the dev table (`cupmark-dev-*`, in `scripts/aws/cupmark-operator-checks-policy.json`). It may not read or write `cupmark-prod-main`: the policies allow no prod table data action. Step 4 needs the owner to apply the grant (GetItem and PutItem on `cupmark-prod-main`) through the guardrail script, or to run that one import with the owner's own credentials. The lead does not change the policies.
