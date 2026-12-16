// Tests for scripts/aws/create-operator-user.sh and its two policies (issue #475, ADR 0054 addendum).
// A stub `aws` on the PATH records every call; nothing here touches AWS.
// Run: node --test scripts/create-operator-user.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const script = join(here, 'aws', 'create-operator-user.sh');
const FILES = ['cupmark-operator-deploy-policy.json', 'cupmark-operator-checks-policy.json', 'cupmark-operator-restore-drill-policy.json'];
const policies = FILES.map((f) => readFileSync(join(here, 'aws', f), 'utf8'));
const docs = policies.map((p) => JSON.parse(p));
const statements = docs.flatMap((d) => d.Statement);
const arr = (x) => (x === undefined ? [] : Array.isArray(x) ? x : [x]);

test('each policy is valid JSON and under the 6144 non-whitespace limit', () => {
  for (const p of policies) assert.ok(p.replace(/\s/g, '').length < 6144);
  for (const d of docs) assert.equal(d.Version, '2012-10-17');
});

test('no account id, key or secret is in the policy files or the script', () => {
  const all = [...policies, readFileSync(script, 'utf8')].join('\n');
  assert.doesNotMatch(all, /\b\d{12}\b/);
  assert.doesNotMatch(all, /AKIA[0-9A-Z]{16}/);
});

test('every Allow resource is a Cupmark/CDK-cupmark/dev name, a tagged pool, or an explicit read-only wildcard', () => {
  const wildcardOk = new Set(['ListStacksAndValidate', 'ReadWhoAmI', 'ReadMetricsAndCosts']);
  // DynamoDB's import writes its own log group, which has no cupmark- name (M19-T33): exactly this one group, three write-only log actions.
  const importLogs = /^arn:aws:logs:\$\{REGION\}:\$\{ACCOUNT\}:log-group:\/aws\/dynamodb\/imports(:\*)?$/;
  for (const s of statements.filter((x) => x.Effect === 'Allow')) {
    for (const r of arr(s.Resource)) {
      if (r === '*') { assert.ok(wildcardOk.has(s.Sid), `${s.Sid} allows *`); continue; }
      if (s.Sid === 'DrillImportLogs') { assert.match(r, importLogs); continue; }
      if (r.includes(':userpool/*')) { assert.equal(s.Condition.StringEquals['aws:ResourceTag/stage'], 'dev'); continue; }
      assert.match(
        r,
        /(cupmark-|CDKToolkit-cupmark|Cupmark(Boundary|CfnExecution)|cdk-cupmark|cdk-bootstrap\/cupmark|cupmark\/dev\/|cupmark-dev-)/,
        `${s.Sid}: ${r}`,
      );
      assert.doesNotMatch(r, /(:\$\{REGION\}|:\$\{ACCOUNT\}):\*$/, `${s.Sid} too wide: ${r}`);
    }
  }
});

test('IAM is read-only: no policy version writes, no role policy or trust changes, no bootstrap rights', () => {
  const allowed = statements.filter((x) => x.Effect === 'Allow').flatMap((x) => arr(x.Action));
  for (const a of allowed) {
    assert.doesNotMatch(a, /^iam:(Create|Delete|Put|Attach|Detach|Update|SetDefault|Tag)/, a);
    assert.doesNotMatch(a, /^(ecr:|cloudformation:(Create|Update|Execute|Delete|Tag))/, a);
    assert.doesNotMatch(a, /^s3:(Create|PutBucket|PutEncryption|PutLifecycle)/, a);
    assert.doesNotMatch(a, /^ssm:AddTags/, a);
    assert.doesNotMatch(a, /^(\*|[a-z0-9-]+:\*)$/, a);
  }
  for (const s of statements.filter((x) => x.Effect === 'Allow' && arr(x.Action).some((a) => a.startsWith('iam:')))) {
    assert.deepEqual(arr(s.Action).sort(), ['iam:GetPolicy', 'iam:GetPolicyVersion', 'iam:ListPolicyVersions']);
  }
  // ssm writes only under the dev prefix
  for (const s of statements.filter((x) => x.Effect === 'Allow' && arr(x.Action).includes('ssm:PutParameter'))) {
    assert.deepEqual(arr(s.Resource).map((r) => r.replace(/^.*parameter/, '')), ['/cupmark/dev/*']);
  }
});

test('assume role is allowed on the three cupmark CDK roles only (no lookup role), everything else is denied', () => {
  const allow = statements.find((s) => s.Sid === 'AssumeCupmarkCdkRolesOnly');
  assert.equal(arr(allow.Resource).length, 3);
  for (const r of arr(allow.Resource)) assert.match(r, /role\/cdk-cupmark-(deploy|file-publishing|image-publishing)-role-/);
  assert.doesNotMatch(JSON.stringify(docs), /lookup/);
  const deny = statements.find((s) => s.Sid === 'DenyAssumingAnyOtherRole');
  assert.deepEqual(arr(deny.NotResource), arr(allow.Resource));
});

test('Cognito admin needs both project=cupmark and stage=dev tags', () => {
  const c = statements.find((s) => s.Sid === 'CognitoAdminOfTaggedPools');
  assert.deepEqual(c.Condition, { StringEquals: { 'aws:ResourceTag/project': 'cupmark', 'aws:ResourceTag/stage': 'dev' } });
});

test('--show-key without a terminal changes nothing at all', () => {
  const r = run(['--apply', '--show-key'], { STUB_ARN: ROOT, ALLOW_ROOT: '1' });
  assert.equal(r.status, 1);
  assert.doesNotMatch(r.calls, MUTATING);
});

test('explicit denies: region, new users and keys, fixed-fee services, deletes', () => {
  const region = statements.find((s) => s.Sid === 'DenyEverythingOutsideEuCentral1');
  assert.equal(region.Condition.StringNotEquals['aws:RequestedRegion'], '${REGION}');
  assert.ok(!arr(region.NotAction).includes('s3:*'));
  const deny = (sid) => arr(statements.find((s) => s.Sid === sid).Action);
  for (const a of ['iam:CreateUser', 'iam:CreateAccessKey', 'iam:CreateLoginProfile']) assert.ok(deny('DenyNewPeopleAndKeys').includes(a));
  for (const a of ['wafv2:*', 'rds:*', 'secretsmanager:*', 'ec2:CreateNatGateway', 'ec2:CreateVpcEndpoint', 'lambda:PutProvisionedConcurrencyConfig', 'cloudformation:DeleteStack']) {
    assert.ok(deny('DenyFixedFeeServicesAndDeletes').includes(a), a);
  }
});

test('DeleteTable is denied everywhere except the restored copies (M19-T33)', () => {
  const d = statements.find((s) => s.Sid === 'DenyDeleteTableExceptRestoredCopies');
  assert.equal(d.Effect, 'Deny');
  assert.deepEqual(arr(d.Action), ['dynamodb:DeleteTable']);
  assert.deepEqual(arr(d.NotResource), ['arn:aws:dynamodb:${REGION}:${ACCOUNT}:table/cupmark-dev-restore-*']);
  assert.ok(!arr(statements.find((s) => s.Sid === 'DenyFixedFeeServicesAndDeletes').Action).includes('dynamodb:DeleteTable'));
});

test('restore drill policy: no wildcard Resource, only cupmark names, DeleteTable only on dev restore tables (M19-T33)', () => {
  const drill = docs[2].Statement;
  assert.ok(drill.every((s) => s.Effect === 'Allow'));
  for (const s of drill) {
    for (const r of arr(s.Resource)) {
      assert.notEqual(r, '*', s.Sid);
      if (s.Sid === 'DrillImportLogs') continue; // pinned by the test above
      assert.match(r, /(table\/cupmark-dev-(main|restore-\*)|:::cupmark-dev-backups-\$\{ACCOUNT\})/, `${s.Sid}: ${r}`);
    }
    for (const a of arr(s.Action)) assert.doesNotMatch(a, /^(dynamodb:ListTables|dynamodb:(Create|Put|Update|Delete)(Item|Backup|GlobalTable)|\*|[a-z0-9]+:\*)$/, a);
  }
  const del = drill.filter((s) => arr(s.Action).includes('dynamodb:DeleteTable'));
  assert.equal(del.length, 1);
  assert.deepEqual(arr(del[0].Resource), ['arn:aws:dynamodb:${REGION}:${ACCOUNT}:table/cupmark-dev-restore-*']);
  for (const a of ['dynamodb:ImportTable', 'dynamodb:RestoreTableToPointInTime', 'dynamodb:TagResource']) {
    for (const s of drill.filter((x) => arr(x.Action).includes(a))) {
      for (const r of arr(s.Resource)) assert.match(r, /table\/cupmark-dev-(restore-\*|main)$/, `${a} on ${r}`);
    }
  }
  // the import may only target a restored copy, never the live table
  for (const s of drill.filter((x) => arr(x.Action).includes('dynamodb:ImportTable'))) assert.match(arr(s.Resource)[0], /restore-\*$/);
  // S3: dev backups bucket, exports/ prefix only
  for (const s of drill.filter((x) => arr(x.Action).some((a) => a.startsWith('s3:')))) {
    for (const r of arr(s.Resource)) assert.match(r, /^arn:aws:s3:::cupmark-dev-backups-\$\{ACCOUNT\}(\/exports\/\*)?$/);
    if (arr(s.Action).includes('s3:GetObject')) assert.match(arr(s.Resource)[0], /\/exports\/\*$/);
  }
});

test('restore drill policy: no UpdateTable (billing mode stays PAY_PER_REQUEST) and the import logs are write-only', () => {
  const drill = docs[2].Statement;
  assert.ok(!drill.some((s) => arr(s.Action).includes('dynamodb:UpdateTable')));
  const logs = drill.find((s) => s.Sid === 'DrillImportLogs');
  assert.deepEqual(arr(logs.Action).sort(), ['logs:CreateLogGroup', 'logs:CreateLogStream', 'logs:PutLogEvents']);
});

test('the operator script attaches the restore drill policy too', () => {
  const r = run([], { STUB_ARN: ROOT, ALLOW_ROOT: '1' });
  assert.match(r.stdout, /CupmarkOperatorRestoreDrill/);
});

test('--print-policy makes no AWS call and leaves no placeholder but the account', () => {
  const dir = mkdtempSync(join(tmpdir(), 'op-user-'));
  try {
    const r = spawnSync('bash', [script, '--print-policy'], { env: { PATH: '/usr/bin:/bin', HOME: dir }, encoding: 'utf8' });
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stdout, /# CupmarkOperatorDeploy/);
    assert.match(r.stdout, /# CupmarkOperatorChecks/);
    assert.match(r.stdout, /# CupmarkOperatorRestoreDrill/);
    assert.doesNotMatch(r.stdout, /\$\{(ACCOUNT)\}|\$\{REGION\}/);
    assert.match(r.stdout, /<ACCOUNT>/);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

// Stub aws: answers from env, logs every call.
function stubAws(dir) {
  const p = join(dir, 'aws');
  writeFileSync(p, `#!/usr/bin/env bash
echo "$*" >> "$STUB_LOG"
case "$1 $2" in
  "sts get-caller-identity") [[ "$*" == *Account* ]] && echo 111122223333 || echo "$STUB_ARN" ;;
  "iam simulate-principal-policy") echo "\${STUB_DENIED:-1}" ;;
  "iam get-policy") exit "\${STUB_POLICY_EXISTS:-1}" ;;
  "iam list-policy-versions") [[ "$*" == *length* ]] && echo 1 || echo None ;;
  "iam get-user") exit "\${STUB_USER_EXISTS:-1}" ;;
  "iam create-access-key") printf 'AKIAFAKEKEYID1234567\tSECRETFAKEVALUE/abc123\n' ;;
  "iam list-access-keys") echo "\${STUB_KEYS:-0}" ;;
  "configure set") [[ -n "$STUB_CONFIGURE_FAIL" ]] && { echo "boom $*" >&2; exit 1; }; true ;;
  *) ;;
esac
`);
  chmodSync(p, 0o755);
}
function run(args, env) {
  const dir = mkdtempSync(join(tmpdir(), 'op-user-'));
  stubAws(dir);
  const log = join(dir, 'log');
  writeFileSync(log, '');
  const r = spawnSync('bash', [script, ...args], {
    env: { PATH: `${dir}:/usr/bin:/bin`, HOME: dir, STUB_LOG: log, ...env },
    encoding: 'utf8',
  });
  const calls = readFileSync(log, 'utf8');
  rmSync(dir, { recursive: true, force: true });
  return { ...r, calls };
}
const ROOT = 'arn:aws:iam::111122223333:root';
const SECRET = 'SECRETFAKEVALUE/abc123';
const MUTATING = /iam (create-|attach-|delete-|put-)/;

test('a caller that is not root or admin is refused before anything changes', () => {
  const r = run(['--apply'], { STUB_ARN: 'arn:aws:iam::111122223333:user/someone', STUB_DENIED: '3' });
  assert.equal(r.status, 1);
  assert.match(r.stderr, /not the account root user/);
  assert.doesNotMatch(r.calls, MUTATING);
});

test('the operator user cannot run it on itself', () => {
  const r = run(['--apply'], { STUB_ARN: 'arn:aws:iam::111122223333:user/CupmarkOperator' });
  assert.equal(r.status, 1);
  assert.doesNotMatch(r.calls, MUTATING);
});

test('dry run as root prints the changes and makes none', () => {
  const r = run([], { STUB_ARN: ROOT, ALLOW_ROOT: '1' });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /\+ aws iam create-user --user-name CupmarkOperator --tags Key=project,Value=cupmark/);
  assert.match(r.stdout, /Dry run only/);
  assert.doesNotMatch(r.calls, MUTATING);
});

test('an existing user with a key: not created again, no second key', () => {
  const r = run(['--apply'], { STUB_ARN: ROOT, ALLOW_ROOT: '1', STUB_USER_EXISTS: '0', STUB_KEYS: '1', STUB_POLICY_EXISTS: '0' });
  assert.equal(r.status, 0, r.stderr);
  assert.doesNotMatch(r.calls, /create-user|create-access-key/);
  assert.match(r.stdout, /no key created/);
});

test('--new-key with two keys is refused', () => {
  const r = run(['--apply', '--new-key'], { STUB_ARN: ROOT, ALLOW_ROOT: '1', STUB_USER_EXISTS: '0', STUB_KEYS: '2' });
  assert.equal(r.status, 1);
  assert.doesNotMatch(r.calls, /create-access-key/);
});

test('root is refused without ALLOW_ROOT=1', () => {
  const r = run(['--apply'], { STUB_ARN: ROOT });
  assert.equal(r.status, 1);
  assert.match(r.stderr, /ALLOW_ROOT=1/);
  assert.doesNotMatch(r.calls, MUTATING);
});

test('--apply stores the key with aws configure set, never prints the secret, no default profile', () => {
  const r = run(['--apply'], { STUB_ARN: ROOT, ALLOW_ROOT: '1' });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.calls, /configure set aws_access_key_id AKIAFAKEKEYID1234567 --profile cupmark-operator/);
  assert.match(r.calls, /configure set aws_secret_access_key .* --profile cupmark-operator/);
  assert.match(r.calls, /configure set region eu-central-1 --profile cupmark-operator/);
  assert.match(r.calls, /configure set output json --profile cupmark-operator/);
  for (const out of [r.stdout, r.stderr]) {
    assert.ok(!out.includes(SECRET), 'secret leaked');
    assert.ok(!out.includes('AKIAFAKEKEYID1234567'), 'full key id leaked');
  }
  assert.match(r.stdout, /ends in 4567/);
  assert.match(r.stdout, /AWS_PROFILE=cupmark-operator aws sts get-caller-identity/);
  assert.match(r.stdout, /#475/);
  assert.doesNotMatch(r.calls, /configure set [^\n]*(?<!--profile cupmark-operator)$/m);
});

test('--apply without a key store failure deletes the key again and leaks nothing', () => {
  const r = run(['--apply'], { STUB_ARN: ROOT, ALLOW_ROOT: '1', STUB_CONFIGURE_FAIL: '1' });
  assert.equal(r.status, 1);
  assert.match(r.calls, /delete-access-key/);
  assert.ok(!(r.stdout + r.stderr).includes(SECRET));
});

test('--show-key refuses when the output is not a terminal and creates no key (second check)', () => {
  const r = run(['--apply', '--show-key'], { STUB_ARN: ROOT, ALLOW_ROOT: '1' });
  assert.equal(r.status, 1);
  assert.match(r.stderr, /not a terminal/);
  assert.doesNotMatch(r.calls, /create-access-key/);
});

test('the script is executable in git and writes no key file', () => {
  const src = readFileSync(script, 'utf8');
  const uses = src.split('\n').filter((l) => l.includes('KEY_SECRET') && !l.trim().startsWith('#'));
  for (const l of uses) assert.match(l, /configure set aws_secret_access_key|SHOW|KEY_SECRET=|unset KEY_SECRET/, l);
  assert.doesNotMatch(src, /(>|tee)\s*\S*\$KEY/);
  const g = spawnSync('git', ['ls-files', '-s', '--', 'scripts/aws/create-operator-user.sh'], { cwd: join(here, '..'), encoding: 'utf8' });
  if (g.status === 0 && g.stdout) assert.ok(g.stdout.startsWith('100755'));
  assert.ok(existsSync(script));
});
