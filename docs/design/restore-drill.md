# Restore drill on dev (M19-T33)

Status: run on 2026-12-16 (see section 6); the two copies were deleted afterwards with the owner's written yes. The lead runs it after the owner has applied the policy change in
section 1. Source of the steps: `infra/README.md` ("Restore from an export"), ADR 0017 (deletion log),
`docs/05-system-design.md` (Persistence and recovery).

Owner decision, 2026-12-14: a drill on the dev stage only. The restored copy is deleted after the drill, and only
after the owner confirms in writing (section 8).

## 0. Rules that apply to every command

- Profile `cupmark-operator`, region `eu-central-1`, stage `dev` only. Nothing here touches `prod`.
- The live dev table `cupmark-dev-main` is only read and used as a restore source. It is never written, restored over or
  deleted. A restore and an import always create a NEW table.
- The restored table is called `cupmark-dev-restore-<yyyymmdd>` (the day of the drill, UTC). It is the only table the
  operator may create or delete (the policy enforces this).
- `<account>` below stands for the AWS account id. Write it in your shell session only, never into the repo, an issue or a PR.
- The lead never runs a command of this document that the policy does not allow; an `AccessDenied` is reported to the
  owner, not worked around.

Shell setup, once per session (no secrets in it):

```bash
export AWS_PROFILE=cupmark-operator AWS_DEFAULT_REGION=eu-central-1 AWS_PAGER=""
ACCOUNT=<account>                         # type it here, in the shell only
DAY=$(date -u +%Y%m%d)
SRC=cupmark-dev-main                      # infra/src/data.ts: resourceName(stage, 'main')
RESTORED=cupmark-dev-restore-$DAY
BACKUPS=cupmark-dev-backups-$ACCOUNT
DELLOG=cupmark-dev-deletion-log-$ACCOUNT

# Stop rule (section 7): run this before EVERY command that creates or deletes a table.
# Every create, delete and batch-write line below starts with `guard "$X" &&`: if it prints STOP, nothing runs.
guard() { case "$1" in cupmark-dev-restore-*) ;; *) echo "STOP: $1 does not start with cupmark-dev-restore-" >&2; return 1;; esac; }
SCRATCH=$(mktemp -d)                      # key files of the replay go here, never into the repo
aws sts get-caller-identity --query Arn --output text   # must end in user/CupmarkOperator
```

## 1. What the owner does first (one step)

The operator user cannot do any of this today (`dynamodb:ListTables` is denied, and the checks policy has only
`DescribeTable`). The change is one new managed policy, `CupmarkOperatorRestoreDrill`
(`scripts/aws/cupmark-operator-restore-drill-policy.json`), plus one edited Deny in `CupmarkOperatorChecks`
(`dynamodb:DeleteTable` was denied for every table; it is now denied for every table EXCEPT
`cupmark-dev-restore-*`).

The operator policies are not applied by `apply-guardrails.sh` (that script owns the boundary, the CloudFormation
execution policies and the bootstrap). They are applied by `scripts/aws/create-operator-user.sh`, which now
knows three policies. The owner runs, from a checkout of this branch (or of `main` after the merge), with an admin or SSO
identity (not the operator itself; root only with `ALLOW_ROOT=1`):

```bash
scripts/aws/create-operator-user.sh            # dry run first: lists the changes
scripts/aws/create-operator-user.sh --apply    # creates CupmarkOperatorRestoreDrill, updates CupmarkOperatorChecks, attaches it
```

The user and its access key already exist, so no key is created. The script changes no resource except these IAM
policies of the operator. (`scripts/aws/apply-guardrails.sh --apply` is NOT the right script for this change;
it does not read the operator policy files.)

What the new policy allows, in plain words:

- Read the dev table `cupmark-dev-main` (describe, backup status, TTL, tags) and its exports (`DescribeExport`), and
  start a point-in-time restore FROM it. The restore creates a new table.
- On tables named `cupmark-dev-restore-*` only: restore, import, describe, tag, update (deletion protection or
  TTL, if the restore leaves them different), and delete.
- Read `exports/*` in the dev backups bucket and ask for a Glacier retrieval there (`s3:RestoreObject`); list only the
  `exports/` prefix. DynamoDB's import reads the S3 data with the caller's rights, so this is what makes the import work.
- Write to the log group `/aws-dynamodb/imports` (create group and stream, put events; no read action). This is the one resource without a `cupmark-` name: DynamoDB writes its
  import log there with the caller's rights. It is a service log group, the six log actions are limited to that one name, and
  no existing project resource is read or changed. If the import fails because of the logs, the lead stops and asks the owner; it adds no permission itself. If the owner prefers, the import can run without this statement and
  the log group stays unused (the import then fails with AccessDenied on the first try and the owner decides).
- `dynamodb:ListTables` is NOT granted. It is account-wide (it cannot be limited to `cupmark-` tables and would list
  other projects' tables). `ListExports`, `ListImports` and `ListBackups` are not granted either (account-wide too).
  The drill does not need them: the table names are known, export ids are read from the S3 keys, and the import
  ARN comes from the `import-table` answer.
- `dynamodb:DeleteTable` stays denied for every other table (the explicit Deny `DenyDeleteTableExceptRestoredCopies`).
  The region Deny, the fixed-fee Denies and the other Denies of the checks policy are unchanged.

## 2. Before you start (read-only)

```bash
aws dynamodb describe-table --table-name "$SRC" \
  --query 'Table.{name:TableName,status:TableStatus,items:ItemCount,bytes:TableSizeBytes,deletionProtection:DeletionProtectionEnabled}'
aws dynamodb describe-continuous-backups --table-name "$SRC" \
  --query 'ContinuousBackupsDescription.PointInTimeRecoveryDescription'   # EarliestRestorableDateTime, LatestRestorableDateTime
aws dynamodb scan --table-name "$SRC" --select COUNT --query 'Count' --output text    # live count (dev is small; reads are a few cents at most)
aws s3api list-objects-v2 --bucket "$BACKUPS" --prefix exports/ --delimiter / --query 'CommonPrefixes[].Prefix'
```

Write down: live item count, size in bytes, the earliest restorable time and the newest export. If the dev table is
empty or tiny, say so in the timings table (section 6): the timings then only show the fixed part of the work, and
the drill should be repeated once with more data (the nightly smoke data, or a prod-sized synthetic load, which needs its
own owner decision).

## 3. a) Point-in-time restore

Pick a time inside the window, at least a few minutes in the past. For the deletion-log check in section 5 pick a time BEFORE a known
account deletion (see there). Example: 30 minutes ago.

```bash
T0=$(date +%s)
guard "$RESTORED" && aws dynamodb restore-table-to-point-in-time \
  --source-table-name "$SRC" \
  --target-table-name "$RESTORED" \
  --restore-date-time "$(date -u -v-30M +%Y-%m-%dT%H:%M:%SZ)"        # macOS date; or --use-latest-restorable-time
# wait until ACTIVE, then note the seconds
aws dynamodb wait table-exists --table-name "$RESTORED"
echo "restore seconds: $(( $(date +%s) - T0 ))"
aws dynamodb describe-table --table-name "$RESTORED" \
  --query 'Table.{status:TableStatus,items:ItemCount,billing:BillingModeSummary.BillingMode,deletionProtection:DeletionProtectionEnabled,gsi:GlobalSecondaryIndexes[].IndexName,restore:RestoreSummary}'
guard "$RESTORED" && aws dynamodb tag-resource \
  --resource-arn "arn:aws:dynamodb:eu-central-1:${ACCOUNT}:table/$RESTORED" \
  --tags Key=project,Value=cupmark Key=stage,Value=dev Key=purpose,Value=restore-drill
```

`wait table-exists` can return while the table is still being restored; repeat the `describe-table` until `TableStatus`
is `ACTIVE` and take the time then. A restored table is a plain new table: check that it has `gsi1`, and note whether it
carries a stream, TTL on `expires_at`, point-in-time recovery or deletion protection (it should not need any of them for the drill; the real
runbook turns them on, `infra/README.md`). If the restore left deletion protection on, the lead cannot turn it off:
the owner (the operator policy has no `UpdateTable` on purpose: a copy must not be switched to provisioned billing, invariant 5). The copy stays PAY_PER_REQUEST: pass no billing-mode override anywhere, and check `BillingModeSummary` in the `describe-table` output.

## 4. b) Restore from the weekly S3 export (import-table)

```bash
# 1. pick the newest export and read its manifest
aws s3api list-objects-v2 --bucket "$BACKUPS" --prefix exports/ --query 'Contents[?contains(Key, `manifest-summary.json`)].Key'
EXPORT_PREFIX=exports/<date>/AWSDynamoDB/<export id>      # from the line above, without a trailing slash
aws s3 cp s3://$BACKUPS/$EXPORT_PREFIX/manifest-summary.json - | cat   # itemCount, exportTime, outputFormat, billedSizeBytes
```

The real key layout (a double slash or none between the prefix and `AWSDynamoDB`) was to be checked after the first
scheduled run (`infra/README.md`, "Weekly export"). Note in the timings table what you saw. Objects older than 30
days are in Glacier Flexible Retrieval: if the export is that old, request a retrieval first
(`aws s3api restore-object --bucket "$BACKUPS" --key <data key> --restore-request Days=2,GlacierJobParameters={Tier=Standard}`
for each `data/*.json.gz`, 3 to 5 hours) and note that wait.

```bash
RESTORED=cupmark-dev-restore-${DAY}-imp        # a second copy for this path, if the PITR copy still exists
T0=$(date +%s)
guard "$RESTORED" && IMPORT_ARN=$(aws dynamodb import-table \
  --s3-bucket-source S3Bucket=$BACKUPS,S3KeyPrefix=$EXPORT_PREFIX/data/ \
  --input-format DYNAMODB_JSON --input-compression-type GZIP \
  --table-creation-parameters '{
    "TableName": "'"$RESTORED"'",
    "AttributeDefinitions": [
      {"AttributeName":"pk","AttributeType":"S"},{"AttributeName":"sk","AttributeType":"S"},
      {"AttributeName":"gsi1pk","AttributeType":"S"},{"AttributeName":"gsi1sk","AttributeType":"S"}],
    "KeySchema": [{"AttributeName":"pk","KeyType":"HASH"},{"AttributeName":"sk","KeyType":"RANGE"}],
    "BillingMode": "PAY_PER_REQUEST",
    "GlobalSecondaryIndexes": [{"IndexName":"gsi1",
      "KeySchema":[{"AttributeName":"gsi1pk","KeyType":"HASH"},{"AttributeName":"gsi1sk","KeyType":"RANGE"}],
      "Projection":{"ProjectionType":"ALL"}}]}' \
  --query 'ImportTableDescription.ImportArn' --output text)
# poll until COMPLETED (FAILED shows ErrorCount and FailureCode)
aws dynamodb describe-import --import-arn "$IMPORT_ARN" \
  --query 'ImportTableDescription.{status:ImportStatus,imported:ImportedItemCount,errors:ErrorCount,processed:ProcessedItemCount,failure:FailureCode}'
echo "import seconds: $(( $(date +%s) - T0 ))"
guard "$RESTORED" && aws dynamodb tag-resource --resource-arn "arn:aws:dynamodb:eu-central-1:${ACCOUNT}:table/$RESTORED" \
  --tags Key=project,Value=cupmark Key=stage,Value=dev Key=purpose,Value=restore-drill
```

Compare the key attributes with `infra/src/data.ts` first (`pk`, `sk` strings, `gsi1` on `gsi1pk` / `gsi1sk`, projection ALL); if
that file differs from the parameters above, the file wins and this document is corrected in the same PR. If one
copy only is wanted, run section 3 or section 4 alone with the plain name `cupmark-dev-restore-$DAY`. The import creates the
table, so the owner's policy needs no `CreateTable`; if AWS answers AccessDenied for another action, stop and report the action name.

## 5. c) Checks, and d) the deletion-log replay

Run against each restored table (`T=$RESTORED`).

```bash
# c1. counts: restored table against the manifest (import) or the source count at the restore time (point in time)
aws dynamodb scan --table-name "$T" --select COUNT --query 'Count' --output text
#     import path: must equal manifest-summary.json itemCount. PITR path: equals the live count at that time (items written
#     after the restore time are missing, items deleted after it are present).
# c2. per key prefix (the manifest has no per-prefix counts): compare the same scan on source and copy
for P in 'USER#' 'BEAN#' 'RANK#' 'AUDIT#' 'DELETED#'; do
  for TBL in "$SRC" "$T"; do
    printf '%s %s ' "$P" "$TBL"; aws dynamodb scan --table-name "$TBL" --select COUNT \
      --filter-expression 'begins_with(pk, :p)' --expression-attribute-values '{":p":{"S":"'"$P"'"}}' --query 'Count' --output text
  done
done
# c3. a known test user: one dev account of the drill (its sub from the Cognito console or the smoke data)
SUB=<known dev test user sub>
aws dynamodb query --table-name "$T" --key-condition-expression 'pk = :p' \
  --expression-attribute-values '{":p":{"S":"USER#'"$SUB"'"}}' --select COUNT --query 'Count' --output text
# c4. nothing newer than the export time (import path): items carry ISO timestamps in their attributes;
#     check the newest written item. Scan the copy for the most recent updatedAt/createdAt and compare with exportTime.
EXPORT_TIME=<exportTime from manifest-summary.json>
aws dynamodb scan --table-name "$T" --filter-expression 'updatedAt > :t' \
  --expression-attribute-values '{":t":{"S":"'"$EXPORT_TIME"'"}}' --select COUNT --query 'Count' --output text   # expected 0
```

The attribute name in c4 (`updatedAt`) must be checked against `docs/05-system-design.md` (data model) and a sample
item (`aws dynamodb get-item`) before the run. Items without that attribute are not covered by c4; say so in the notes.
Expected: counts equal; the test user's items present; c4 returns 0 on the import copy.

### d) Deletion-log replay (ADR 0017)

The deletion log is `s3://$DELLOG/entries/<ulid>.json`, outside the table so a restore does not lose it. It has two kinds of entry:

- **account deletion** (no `kind`): `{ "sub", "photo_ids", "deleted_at" }`, plus `contribution_ids` (the account had submissions
  as a trusted contributor) and `contributor_code` (it had a contributor code);
- **withdrawal** by an account that stays (`"kind": "contribution_withdrawal"`): `{ "kind", "sub", "contribution_ids",
  "deleted_at" }`, and for a withdrawal of the publication consent also `"consent_withdrawn": true` and `contributor_code`.

After a restore, every account deletion and withdrawal made after the restore point must be applied again before the table is
used. **Read `kind` first: never delete the account of a withdrawal entry.**

Proof that it works. This needs one account that was deleted AFTER the restore point:

1. If dev has no suitable entry, before section 3 the lead creates a throwaway dev user (Cognito admin create-user on the dev pool with the
   operator rights), logs in, puts one shelf entry, notes the time `T_del`, calls `DELETE /account`, and
   notes the new log entry. Then the restore time of section 3 is chosen BEFORE `T_del` (but after the user's items existed;
   with point-in-time recovery any time in the last 35 days works).
2. Find the entries newer than the restore point (the restore time for point in time, `exportTime` for the import):

```bash
aws s3api list-objects-v2 --bucket "$DELLOG" --prefix entries/ \
  --query "Contents[?LastModified>'<restore time, ISO>'].Key" --output text
```

3. For each key: print the entry and look at `kind`. A withdrawal entry goes to step 3a. For an account deletion (no `kind`):
   read `sub`, query the RESTORED table for `USER#<sub>`, and expect a non-zero count (the deleted user came
   back with the restore). Delete that partition, in the restored table only (`guard "$T" &&` on the same line), with `batch-write-item`
   in pages of 25 keys, as `DELETE /account` does (ADR 0017 point 3.3), then query again:

```bash
aws s3 cp s3://$DELLOG/entries/<ulid>.json - | cat       # kind (withdrawal only), sub, deleted_at
aws dynamodb query --table-name "$T" --key-condition-expression 'pk = :p' \
  --expression-attribute-values '{":p":{"S":"USER#<sub>"}}' --projection-expression 'pk, sk' --output json > "$SCRATCH/keys.json"   # SCRATCH: a session scratch folder outside the repo
echo "about to delete items of $T"      # print the table name first
# build request files of up to 25 {"DeleteRequest":{"Key":{pk,sk}}} entries, then per file, on ONE line:
guard "$T" && aws dynamodb batch-write-item --request-items "file://$SCRATCH/batch-001.json"
# also delete the bean-side PHOTO# items of the photo_ids in the entry (ADR 0017 restore procedure);
# a DELETED#<sub> tombstone is left alone (it only expires by TTL)
aws dynamodb query --table-name "$T" --key-condition-expression 'pk = :p' \
  --expression-attribute-values '{":p":{"S":"USER#<sub>"}}' --select COUNT --query 'Count' --output text   # expected 0
```

   (Keep the key file in the scratch folder of the session, not in the repo.)

   A trusted contributor's data lies outside `USER#<sub>` too. When the entry has `contribution_ids` or `contributor_code`,
   delete these from the restored table as well:

   - for each id in `contribution_ids`, every item of `CONTRIBUTION#<id>` (`META` and `PHOTO#`; query it by `pk` and delete the
     keys as above);
   - `CONTRIBUTOR#<code>` / `META`, which holds the deleted `sub`:

```bash
guard "$T" && aws dynamodb delete-item --table-name "$T" --key '{"pk":{"S":"CONTRIBUTOR#<code>"},"sk":{"S":"META"}}'
```

   - submissions withdrawn before the account was deleted have withdrawal entries of their own (step 3a). As a check, scan
     by the code and expect none after deleting what is listed:

```bash
aws dynamodb scan --table-name "$T" --filter-expression 'begins_with(pk, :c) AND contributorCode = :code' \
  --expression-attribute-values '{":c":{"S":"CONTRIBUTION#"},":code":{"S":"<code>"}}' --projection-expression 'pk' --output text
```

     The scan finds the `META` items; delete every item of each `pk` it prints.

3a. A withdrawal entry (`"kind": "contribution_withdrawal"`). The account stays. In the restored table only:

   - for each id in `contribution_ids`, delete every item of `CONTRIBUTION#<id>` (`META` and `PHOTO#`; query by `pk`), and the
     account's pointer:

```bash
aws dynamodb query --table-name "$T" --key-condition-expression 'pk = :p' \
  --expression-attribute-values '{":p":{"S":"CONTRIBUTION#<id>"}}' --projection-expression 'pk, sk' --output json
guard "$T" && aws dynamodb delete-item --table-name "$T" --key '{"pk":{"S":"CONTRIBUTION#<id>"},"sk":{"S":"<sk from the query>"}}'
guard "$T" && aws dynamodb delete-item --table-name "$T" --key '{"pk":{"S":"USER#<sub>"},"sk":{"S":"CONTRIBUTION#<id>"}}'
```

   - with `consent_withdrawn`, set the publication consent back to false. A `ConditionalCheckFailedException` means the account
     has no such item in the copy (also after its account deletion was replayed) and needs nothing:

```bash
guard "$T" && aws dynamodb update-item --table-name "$T" --key '{"pk":{"S":"USER#<sub>"},"sk":{"S":"CONTRIBUTOR"}}' \
  --update-expression 'SET publicationConsent = :false REMOVE consentGivenAt' --condition-expression 'attribute_exists(pk)' \
  --expression-attribute-values '{":false":{"BOOL":false}}'
```

   A consent the person gave again after the withdrawal is set to false too; the app asks for it again. The photos are not in
   the table and were deleted from the bucket, which a table restore does not bring back.

4. Pass criteria: for an account deletion, the count for `USER#<sub>` is above 0 before the replay and exactly 0 after it; for a
   withdrawal, no item of the listed `CONTRIBUTION#<id>` and no pointer to it is left, the account's other items are unchanged,
   and `publicationConsent` is false where the entry says so. The entry is still in the log bucket.
   No replay tool exists yet. If the drill shows the manual steps are too slow or error-prone, the lead opens a task for a
   `scripts/ops/replay-deletion-log.mjs` (dry run first, restored-table names only); it is out of scope here.
5. After a restore, the community aggregates are rebuilt by the next nightly run (ADR 0035); the drill does not run it on the restored table.

## 6. Timings (the lead fills this in)

Write the size next to every row, so that the numbers can be scaled to prod.

| Path | Table size (items / bytes) | Start (UTC) | Time to ACTIVE or COMPLETED (s) | Notes (Glacier wait, errors, key layout) |
| --- | --- | --- | --- | --- |
| Point-in-time restore, dev table now | 3,277 items (restored copy) / about 1.5 MB | 2026-12-16 11:42 | 233 | restored to 30 minutes earlier; the copy is PAY_PER_REQUEST, has `gsi1`, no deletion protection; `ItemCount` shows 0 for hours, count with a scan instead (a scan prints one number per page; add them up) |
| Point-in-time restore, repeated with more data (if any) |  |  |  |  |
| Import from the newest weekly export | export of 2026-12-13: 3,168 items / 1.9 MB | 2026-12-16 12:08 | about 110 | 3,168 items imported = the manifest count; new table has `gsi1`, PAY_PER_REQUEST. Two failed tries first: the import log group is `/aws-dynamodb/imports` (hyphen), and AWS also needs `logs:DescribeLogGroups`, which cannot be limited to our own log groups, so the owner ran the import command with admin rights (decision 2026-12-16) |
| Import from an export older than 30 days (Glacier retrieval wait included, optional) |  |  |  |  |
| Count checks (c1 to c4) | 3,277 restored vs 3,392 live | 2026-12-16 | n/a | the PITR copy (30 minutes earlier) has 115 items fewer than the live table, the writes of the last 30 minutes; the import copy has 3,168 = manifest. A scan prints one number per page: add them up |
| Deletion-log replay (d) | dev deletion log is empty | 2026-12-16 | n/a | not exercised: no account was ever deleted in dev, so there is nothing to replay. To prove it, delete one test account on dev (app or admin route), then restore to a time before it and replay; needs a test account |

Also write down: estimated prod time (items and bytes of prod from docs/06 divided by the measured rate), and any
surprise (a missing setting on the copy, the S3 key layout, an AccessDenied).

## 7. Cost and the stop rule

- Cost: a few cents. Point-in-time restore is billed per GB restored, import per GB of source data, and the restored table
  costs on-demand storage and requests for the hours it exists. Check the current price list before the run. For a small dev table this
  is well below one US dollar; a repeat with a larger load scales with the GB. The table is on demand, so no fixed fee
  (invariant 5). S3 reads are cents. The log group `/aws-dynamodb/imports` keeps its entries until someone sets
  a retention: after the drill the lead notes whether it exists (it is cheap, a few KB).
- Stop rule: abort at once, change nothing, and report if any of these holds:
  1. a table name for a create or delete command does not start with `cupmark-dev-restore-` (the `guard` function above);
  2. the caller ARN is not `user/CupmarkOperator` or the region is not `eu-central-1`;
  3. a command is denied: do not try another route or another profile;
  4. a restored table is not tagged `project=cupmark` after the tag step, or the `describe-table` of what you are about to delete is not the table you made;
  5. anything would write to `cupmark-dev-main` or touch prod, another stage or another project's resource.

## 8. Cleanup, only after the owner's written yes

The restored copies are deleted last. The owner confirms in writing (a comment on the `human` issue for this
task) that: the named table IS the restored copy of the drill, and it holds nothing that is needed. Until then both
copies stay (small, a few cents a day at most). Print this first (it shows the billing mode, which must be PAY_PER_REQUEST), show it to the owner, and wait:

```bash
T=<cupmark-dev-restore-... name from the owner's comment>
guard "$T" || echo "do not continue"
aws dynamodb describe-table --table-name "$T" \
  --query 'Table.{name:TableName,arn:TableArn,status:TableStatus,created:CreationDateTime,restore:RestoreSummary,billing:BillingModeSummary.BillingMode,deletionProtection:DeletionProtectionEnabled}'
aws dynamodb list-tags-of-resource --resource-arn "arn:aws:dynamodb:eu-central-1:${ACCOUNT}:table/$T" --query 'Tags'
aws dynamodb scan --table-name "$T" --select COUNT --query 'Count' --output text      # item count, shown to the owner
```

Only after the written yes, and only if the printed name is exactly the one the owner confirmed, tags include `purpose=restore-drill`:

```bash
guard "$T" && aws dynamodb delete-table --table-name "$T" --query 'TableDescription.{name:TableName,status:TableStatus}'
aws dynamodb wait table-not-exists --table-name "$T"
```

Then write the end of the run into the timings section and tell the owner the copies are gone. The live table `cupmark-dev-main` and
its backups are not touched at any point. After the drill the owner may keep the policy or detach
`CupmarkOperatorRestoreDrill` (a later drill, for example the brew-key migration check M19-T78, needs it again).
