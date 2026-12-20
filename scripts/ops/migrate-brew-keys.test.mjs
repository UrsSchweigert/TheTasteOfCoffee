// Tests for scripts/ops/migrate-brew-keys.mjs. Run: node --test scripts/ops/migrate-brew-keys.test.mjs
// The table is an in-memory fake that evaluates the small condition language the script writes.
import assert from 'node:assert/strict';
import { readFileSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { checkTarget, classify, inNightlyHour, parseArgs, run } from './migrate-brew-keys.mjs';

const CROCKFORD = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
const ulid = (n) => `01H${CROCKFORD[n % 32]}${String(n).padStart(22, '0')}`.slice(0, 26);
const USER_A = 'USER#3f1c2b4a-9d8e-4f70-a1b2-c3d4e5f60718';
const USER_B = 'USER#0a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d';
const DAYTIME = new Date(Date.UTC(2026, 11, 16, 14, 0, 0));
const NIGHT = new Date(Date.UTC(2026, 11, 16, 2, 10, 0));
const TABLE = 'cupmark-dev-main';

function cancelled(codes = ['ConditionalCheckFailed']) {
  const error = new Error('cancelled');
  error.name = 'TransactionCanceledException';
  error.CancellationReasons = codes.map((Code) => ({ Code }));
  return error;
}

/** Evaluates `a AND b`, with attribute_exists(x), attribute_not_exists(x) and `x = :v`. */
function holds(item, expression, values = {}) {
  if (expression === undefined) return true;
  return expression.split(' AND ').every((term) => {
    let m = /^attribute_exists\((\w+)\)$/.exec(term);
    if (m) return item !== undefined && item[m[1]] !== undefined;
    m = /^attribute_not_exists\((\w+)\)$/.exec(term);
    if (m) return item === undefined || item[m[1]] === undefined;
    m = /^(\w+) = (:\w+)$/.exec(term);
    assert.ok(m, `unknown condition term: ${term}`);
    return item !== undefined && JSON.stringify(item[m[1]]) === JSON.stringify(values[m[2]]);
  });
}

class FakeDb {
  constructor() {
    this.items = new Map();
    this.transactions = 0;
    this.before = undefined; // { sk, fn }: fn runs once, before the first transaction that touches sk
    this.failWith = undefined;
  }

  id(pk, sk) { return `${pk}|${sk}`; }
  put(item) { this.items.set(this.id(item.pk, item.sk), structuredClone(item)); }
  get(pk, sk) { return this.items.get(this.id(pk, sk)); }
  all() { return [...this.items.values()].map((i) => structuredClone(i)).sort((a, b) => (this.id(a.pk, a.sk) < this.id(b.pk, b.sk) ? -1 : 1)); }

  async listPartitions() { return [...new Set([...this.items.values()].filter((i) => i.sk.startsWith('BREW')).map((i) => i.pk))]; }
  async queryBrews(pk) { return [...this.items.values()].filter((i) => i.pk === pk && i.sk.startsWith('BREW')).map((i) => structuredClone(i)); }

  async transact(requests) {
    this.transactions++;
    if (this.failWith !== undefined) throw this.failWith;
    if (this.before !== undefined) {
      const { sk, fn } = this.before;
      const touches = requests.some((r) => (r.Put?.Item.sk ?? (r.Update ?? r.Delete)?.Key.sk) === sk);
      if (touches) {
        this.before = undefined;
        fn(this);
      }
    }
    const seen = new Set();
    for (const r of requests) {
      const op = r.Put ?? r.Update ?? r.Delete;
      assert.ok(op, 'only Put, Update and Delete are allowed (no ConditionCheck)');
      assert.equal(op.TableName, TABLE);
      const key = r.Put ? { pk: r.Put.Item.pk, sk: r.Put.Item.sk } : op.Key;
      assert.ok(!seen.has(this.id(key.pk, key.sk)), 'one item twice in a transaction');
      seen.add(this.id(key.pk, key.sk));
      if (!holds(this.get(key.pk, key.sk), op.ConditionExpression, op.ExpressionAttributeValues)) throw cancelled();
    }
    for (const r of requests) {
      if (r.Put) this.put(r.Put.Item);
      else if (r.Delete) this.items.delete(this.id(r.Delete.Key.pk, r.Delete.Key.sk));
      else {
        const { Key, UpdateExpression: expr, ExpressionAttributeValues: values } = r.Update;
        const item = this.get(Key.pk, Key.sk);
        let m = /^SET (\w+) = (:\w+)$/.exec(expr);
        if (m) item[m[1]] = values[m[2]];
        else {
          m = /^REMOVE (\w+)$/.exec(expr);
          assert.ok(m, `unknown update: ${expr}`);
          delete item[m[1]];
        }
      }
    }
  }
}

const v1Sk = (brewedAt, id) => `BREW#${new Date(brewedAt).toISOString()}#${id}`;

/** A brew in layout v1 with its pointer. */
function addV1(db, pk, n, brewedAt = '2026-03-01T08:00:00.000Z', extra = {}) {
  const id = ulid(n);
  const sk = v1Sk(brewedAt, id);
  db.put({ pk, sk, type: 'BREW', brewId: id, shelfEntryId: ulid(900), beanId: ulid(901), values: { brewed_at: brewedAt, method: 'v60', rating: { overall: 4 } }, createdAt: '2026-03-01T09:00:00.000Z', updatedAt: '2026-03-01T09:00:00.000Z', ...extra });
  db.put({ pk, sk: `BREWID#${id}`, type: 'BREW_REF', brewId: id, brewSk: sk, createdAt: '2026-03-01T09:00:00.000Z' });
  return id;
}

function addV2(db, pk, n, brewedAt = '2026-04-01T08:00:00.000Z') {
  const id = ulid(n);
  db.put({ pk, sk: `BREW#${id}`, type: 'BREW', brewId: id, shelfEntryId: ulid(900), beanId: ulid(901), values: { brewed_at: brewedAt, method: 'espresso' }, createdAt: '2026-04-01T09:00:00.000Z', updatedAt: '2026-04-01T09:00:00.000Z' });
  return id;
}

/** User A: three v1 brews and one v2; user B: one v1 brew. */
function mixed() {
  const db = new FakeDb();
  addV1(db, USER_A, 1);
  addV1(db, USER_A, 2, '2026-03-02T08:00:00.000Z');
  addV1(db, USER_A, 3, '2026-03-03T08:00:00.000Z');
  addV2(db, USER_A, 4);
  addV1(db, USER_B, 5, '2026-02-01T08:00:00.000Z');
  db.put({ pk: USER_A, sk: 'PROFILE', type: 'PROFILE' });
  db.put({ pk: USER_B, sk: 'SHELF#x', type: 'SHELF' });
  return db;
}

async function go(db, args, extra = {}) {
  const lines = [];
  const code = await run(args, { db, out: (l) => lines.push(l), now: () => DAYTIME, sleep: async () => {}, ...extra });
  const get = (key) => {
    const line = lines.find((l) => l.startsWith(`${key}: `));
    return line === undefined ? undefined : line.slice(key.length + 2);
  };
  return { code, lines, get };
}

test('dry run counts a mixed account and writes nothing', async () => {
  const db = mixed();
  const before = db.all();
  const r = await go(db, []);
  assert.equal(r.code, 0);
  assert.equal(r.get('mode'), 'dry-run');
  assert.equal(r.get('users_read'), '2');
  assert.equal(r.get('v1_only'), '4');
  assert.equal(r.get('twins'), '0');
  assert.equal(r.get('v2_only'), '1');
  assert.equal(r.get('anomalies'), '0');
  assert.equal(r.get('pointers'), '4');
  assert.equal(r.get('before1000'), '0');
  assert.equal(db.transactions, 0);
  assert.deepEqual(db.all(), before);
});

test('the output holds no id, no user id and no brew content', async () => {
  const db = mixed();
  const r = await go(db, ['--apply']);
  const text = r.lines.join('\n');
  assert.doesNotMatch(text, /USER#|3f1c2b4a|01H|v60|espresso/);
});

test('the dry run counts brews before the year 1000, in either layout', async () => {
  const db = new FakeDb();
  addV1(db, USER_A, 1, '0999-06-01T00:00:00.000Z');
  addV2(db, USER_A, 2, '0500-01-01T00:00:00.000Z');
  addV1(db, USER_A, 3, '1000-01-01T00:00:00.000Z');
  const r = await go(db, []);
  assert.equal(r.get('before1000'), '2');
});

test('apply copies every v1 brew to a twin, with both marks', async () => {
  const db = mixed();
  const r = await go(db, ['--apply']);
  assert.equal(r.code, 0);
  assert.equal(r.get('copied'), '4');
  assert.equal(r.get('skipped'), '0');
  const id = ulid(1);
  const v1 = db.get(USER_A, v1Sk('2026-03-01T08:00:00.000Z', id));
  const v2 = db.get(USER_A, `BREW#${id}`);
  assert.ok(v1.migratedAt);
  assert.equal(v2.migratedFrom, v1.sk);
  const { migratedFrom: _f, ...v2Rest } = v2;
  const { migratedAt: _a, ...v1Rest } = v1;
  assert.deepEqual({ ...v2Rest, sk: v1.sk }, v1Rest);
  assert.ok(db.get(USER_A, `BREWID#${id}`), 'the pointer stays until --finish');
  const after = await go(db, []);
  assert.equal(after.get('twins'), '4');
  assert.equal(after.get('v1_only'), '0');
  assert.equal(after.get('v2_only'), '1');
});

test('apply is idempotent: a second run writes nothing', async () => {
  const db = mixed();
  await go(db, ['--apply']);
  const snapshot = db.all();
  const transactions = db.transactions;
  const r = await go(db, ['--apply']);
  assert.equal(r.get('copied'), '0');
  assert.equal(db.transactions, transactions);
  assert.deepEqual(db.all(), snapshot);
});

test('a concurrent write makes the copy skip that brew and a re-run picks it up', async () => {
  const db = mixed();
  const id = ulid(2);
  const sk = v1Sk('2026-03-02T08:00:00.000Z', id);
  db.before = { sk, fn: (d) => { d.get(USER_A, sk).updatedAt = '2026-12-16T10:00:00.000Z'; } };
  const r = await go(db, ['--apply']);
  assert.equal(r.get('copied'), '3');
  assert.equal(r.get('skipped'), '1');
  assert.equal(db.get(USER_A, `BREW#${id}`), undefined, 'no v2 item for the skipped brew');
  assert.equal(db.get(USER_A, sk).migratedAt, undefined);
  const again = await go(db, ['--apply']);
  assert.equal(again.get('copied'), '1');
  assert.equal(again.get('skipped'), '0');
});

test('a throttled transaction is retried, any other cancel is a skip', async () => {
  const db = new FakeDb();
  addV1(db, USER_A, 1);
  let calls = 0;
  const real = db.transact.bind(db);
  db.transact = async (items) => {
    if (++calls === 1) throw cancelled(['ThrottlingError', 'None']);
    return real(items);
  };
  const r = await go(db, ['--apply']);
  assert.equal(r.get('copied'), '1');
  assert.equal(calls, 2);
  const other = new FakeDb();
  addV1(other, USER_A, 1);
  other.failWith = new Error('boom');
  other.failWith.name = 'AccessDeniedException';
  await assert.rejects(go(other, ['--apply']), /boom/);
});

test('verify passes on a clean copy and catches a differing pair', async () => {
  const db = mixed();
  await go(db, ['--apply']);
  assert.equal((await go(db, ['--verify'])).code, 0);
  const id = ulid(3);
  db.get(USER_A, `BREW#${id}`).values.method = 'aeropress';
  const r = await go(db, ['--verify']);
  assert.equal(r.code, 1);
  assert.equal(r.get('twins_differ'), '1');
  assert.match(r.lines.at(-1), /^verify: FAILED/);
});

test('verify catches a marked v1 item without a v2 item', async () => {
  const db = mixed();
  await go(db, ['--apply']);
  db.items.delete(db.id(USER_B, `BREW#${ulid(5)}`));
  const r = await go(db, ['--verify']);
  assert.equal(r.code, 1);
  assert.equal(r.get('anomalies'), '1');
});

test('the snapshot taken before the copy equals the one after, and verify notices a lost brew', async () => {
  const db = mixed();
  const dir = mkdtempSync(join(tmpdir(), 'brew-keys-'));
  const file = join(dir, 'snapshot.json');
  await go(db, ['--snapshot-out', file]);
  await go(db, ['--apply']);
  const ok = await go(db, ['--verify', '--snapshot-in', file]);
  assert.equal(ok.code, 0);
  assert.equal(ok.get('snapshot_users_checked'), '2');
  assert.equal(ok.get('snapshot_users_differ'), '0');
  const text = readFileSync(file, 'utf8');
  assert.doesNotMatch(text, /USER#|01H/);
  // Lose one brew entirely (both halves).
  const id = ulid(5);
  db.items.delete(db.id(USER_B, `BREW#${id}`));
  db.items.delete(db.id(USER_B, v1Sk('2026-02-01T08:00:00.000Z', id)));
  const bad = await go(db, ['--verify', '--snapshot-in', file]);
  assert.equal(bad.code, 1);
  assert.equal(bad.get('snapshot_users_differ'), '1');
  writeFileSync(join(dir, 'none.json'), 'not json');
  assert.equal((await go(db, ['--verify', '--snapshot-in', join(dir, 'none.json')])).code, 2);
});

test('finish refuses without --yes-delete-old-items and deletes nothing', async () => {
  const db = mixed();
  await go(db, ['--apply']);
  const before = db.all();
  const r = await go(db, ['--finish']);
  assert.equal(r.code, 2);
  assert.match(r.lines[0], /--yes-delete-old-items/);
  assert.deepEqual(db.all(), before);
  const stray = await go(db, ['--apply', '--yes-delete-old-items']);
  assert.equal(stray.code, 2);
});

test('finish deletes the old items and pointers, leaves v2-only brews, and is idempotent', async () => {
  const db = mixed();
  await go(db, ['--apply']);
  const r = await go(db, ['--finish', '--yes-delete-old-items']);
  assert.equal(r.code, 0);
  assert.equal(r.get('finished'), '4');
  const dry = await go(db, []);
  assert.equal(dry.get('v1_only'), '0');
  assert.equal(dry.get('twins'), '0');
  assert.equal(dry.get('v2_only'), '5');
  assert.equal(dry.get('pointers'), '0');
  assert.ok(db.all().every((i) => i.migratedFrom === undefined && i.migratedAt === undefined));
  const snapshot = db.all();
  const again = await go(db, ['--finish', '--yes-delete-old-items']);
  assert.equal(again.get('finished'), '0');
  assert.deepEqual(db.all(), snapshot);
});

test('finish skips a twin that changed meanwhile', async () => {
  const db = mixed();
  await go(db, ['--apply']);
  const id = ulid(1);
  db.before = { sk: `BREW#${id}`, fn: (d) => { d.get(USER_A, `BREW#${id}`).updatedAt = '2026-12-16T10:00:00.000Z'; } };
  const r = await go(db, ['--finish', '--yes-delete-old-items']);
  assert.equal(r.get('finished'), '3');
  assert.equal(r.get('skipped'), '1');
  assert.ok(db.get(USER_A, v1Sk('2026-03-01T08:00:00.000Z', id)), 'the old item of the skipped twin stays');
});

test('undo-copy restores the exact original items', async () => {
  const db = mixed();
  const original = db.all();
  await go(db, ['--apply']);
  const r = await go(db, ['--undo-copy']);
  assert.equal(r.get('undone'), '4');
  assert.deepEqual(db.all().filter((i) => !i.sk.startsWith('BREW#') || i.sk.length > 31), original.filter((i) => !i.sk.startsWith('BREW#') || i.sk.length > 31));
  // The v2 item that was never a twin is untouched.
  assert.deepEqual(db.all().sort((a, b) => (a.sk < b.sk ? -1 : 1)), original.sort((a, b) => (a.sk < b.sk ? -1 : 1)));
});

test('undo-copy skips a twin that changed meanwhile', async () => {
  const db = mixed();
  await go(db, ['--apply']);
  const id = ulid(2);
  db.before = { sk: `BREW#${id}`, fn: (d) => { d.get(USER_A, `BREW#${id}`).updatedAt = '2026-12-16T10:00:00.000Z'; } };
  const r = await go(db, ['--undo-copy']);
  assert.equal(r.get('undone'), '3');
  assert.equal(r.get('skipped'), '1');
});

test('reverse after copy restores the original items exactly', async () => {
  const db = new FakeDb();
  addV1(db, USER_A, 1);
  addV1(db, USER_A, 2, '2026-03-02T08:00:00.000Z');
  const original = db.all();
  await go(db, ['--apply']);
  const r = await go(db, ['--reverse']);
  assert.equal(r.get('undone'), '2');
  assert.deepEqual(db.all(), original);
});

test('reverse after finish moves v2-only brews back to v1 with pointers, and keeps v1 items that exist', async () => {
  const db = new FakeDb();
  addV1(db, USER_A, 1);
  addV1(db, USER_A, 2, '2026-03-02T08:00:00.000Z');
  const original = db.all();
  await go(db, ['--apply']);
  await go(db, ['--finish', '--yes-delete-old-items']);
  const r = await go(db, ['--reverse']);
  assert.equal(r.get('moved_back'), '2');
  assert.deepEqual(db.all(), original);
  const dry = await go(db, []);
  assert.equal(dry.get('v2_only'), '0');
  assert.equal(dry.get('v1_only'), '2');
});

test('reverse moves a brew created in v2 back, and never overwrites a v1 item', async () => {
  const db = new FakeDb();
  const id = addV2(db, USER_A, 7, '2026-05-05T05:05:05.000Z');
  db.put({ pk: USER_A, sk: v1Sk('2026-05-05T05:05:05.000Z', id), type: 'BREW', brewId: id, marker: 'other' });
  const r = await go(db, ['--reverse']);
  assert.equal(r.get('anomalies'), '1', 'a v1 item next to an unmarked v2 item is an anomaly and is not touched');
  assert.equal(r.get('moved_back'), '0');
  assert.equal(db.get(USER_A, v1Sk('2026-05-05T05:05:05.000Z', id)).marker, 'other');
  const plain = new FakeDb();
  const other = addV2(plain, USER_A, 8, '2026-05-05T05:05:05.000Z');
  assert.equal((await go(plain, ['--reverse'])).get('moved_back'), '1');
  assert.ok(plain.get(USER_A, v1Sk('2026-05-05T05:05:05.000Z', other)));
  assert.equal(plain.get(USER_A, `BREW#${other}`), undefined);
  assert.equal(plain.get(USER_A, `BREWID#${other}`).brewSk, v1Sk('2026-05-05T05:05:05.000Z', other));
});

test('a limit on users and a resume point cover every user across runs', async () => {
  const db = mixed();
  const first = await go(db, ['--apply', '--max-users', '1']);
  assert.equal(first.get('users_read'), '1');
  assert.ok(first.get('next_skip_users'));
  const second = await go(db, ['--apply', '--max-users', '1', '--skip-users', first.get('next_skip_users')]);
  assert.equal(second.get('users_read'), '1');
  assert.equal(second.get('next_skip_users'), undefined);
  assert.equal((await go(db, [])).get('v1_only'), '0');
});

test('items that fit no state are anomalies and are never written', async () => {
  const db = new FakeDb();
  const id = addV1(db, USER_A, 1, '2026-03-01T08:00:00.000Z', { migratedAt: '2026-12-01T00:00:00.000Z' });
  db.put({ pk: USER_A, sk: 'BREW#garbage', type: 'BREW' });
  const before = db.all();
  for (const mode of ['--apply', '--undo-copy', '--reverse']) await go(db, [mode]);
  assert.deepEqual(db.all(), before);
  assert.equal((await go(db, [])).get('anomalies'), '2');
  assert.ok(id);
});

test('a table that is not cupmark-dev-* is refused unless the stage is prod with the owner flag', async () => {
  const db = mixed();
  for (const table of ['other-main', 'cupmark-prod-main', 'cupmark-main']) {
    const r = await go(db, ['--table', table]);
    assert.equal(r.code, 2, table);
  }
  assert.equal((await go(db, ['--table', 'cupmark-prod-main', '--stage', 'prod'])).code, 2);
  assert.equal((await go(db, ['--table', 'other-main', '--stage', 'prod', '--i-have-the-owners-yes'])).code, 2);
  assert.equal((await go(db, ['--table', 'cupmark-dev-main', '--stage', 'prod', '--i-have-the-owners-yes'])).code, 2);
  assert.throws(() => checkTarget(parseArgs(['--table', 'x'])), /does not start with/);
  assert.doesNotThrow(() => checkTarget(parseArgs(['--table', 'cupmark-prod-main', '--stage', 'prod', '--i-have-the-owners-yes'])));
  assert.equal(db.transactions, 0);
});

test('table and region come from the environment when not given', () => {
  const opts = parseArgs([], { CUPMARK_TABLE: 'cupmark-dev-other', AWS_REGION: 'eu-central-1' });
  assert.equal(opts.table, 'cupmark-dev-other');
  assert.equal(opts.region, 'eu-central-1');
  assert.throws(() => checkTarget(parseArgs(['--region', 'eu-west-1'])), /region/);
  assert.throws(() => checkTarget(parseArgs([], { AWS_REGION: 'us-east-1' })), /region/);
  const plain = parseArgs([]);
  assert.equal(plain.table, 'cupmark-dev-main');
  assert.equal(plain.region, 'eu-central-1');
  assert.throws(() => parseArgs(['--apply', '--reverse']), /only one mode/);
  assert.throws(() => parseArgs(['--bogus']), /unknown argument/);
});

test('writing modes refuse in the hour around the nightly run; reading modes and the override do not', async () => {
  assert.equal(inNightlyHour(NIGHT), true);
  const utc = (h, m) => new Date(Date.UTC(2026, 11, 16, h, m, 0));
  assert.equal(inNightlyHour(utc(1, 30)), true);
  assert.equal(inNightlyHour(utc(2, 59)), true);
  assert.equal(inNightlyHour(utc(3, 0)), false);
  assert.equal(inNightlyHour(utc(1, 29)), false);
  const db = mixed();
  const night = { now: () => NIGHT };
  for (const mode of ['--apply', '--undo-copy', '--reverse']) assert.equal((await go(db, [mode], night)).code, 2, mode);
  assert.equal((await go(db, ['--finish', '--yes-delete-old-items'], night)).code, 2);
  assert.equal(db.transactions, 0);
  assert.equal((await go(db, [], night)).code, 0);
  assert.equal((await go(db, ['--verify'], night)).code, 0);
  assert.equal((await go(db, ['--apply', '--ignore-nightly-hour'], night)).code, 0);
});

test('a run that crosses into the nightly hour stops with a resume point', async () => {
  const db = mixed();
  let calls = 0;
  const r = await go(db, ['--apply'], { now: () => (++calls <= 2 ? DAYTIME : NIGHT) });
  assert.ok(r.lines.some((l) => l.startsWith('stopped:')));
  assert.equal(r.get('users_read'), '1');
  assert.equal(r.get('next_skip_users'), '1');
});

test('classify tolerates a pointer without a brew and a brew without a pointer', () => {
  const db = new FakeDb();
  const id = addV1(db, USER_A, 1);
  db.items.delete(db.id(USER_A, `BREWID#${id}`));
  db.put({ pk: USER_A, sk: `BREWID#${ulid(9)}`, type: 'BREW_REF', brewId: ulid(9), brewSk: 'BREW#x' });
  const { counts } = classify([...db.items.values()]);
  assert.equal(counts.brewsWithoutPointer, 1);
  assert.equal(counts.pointersWithoutBrew, 1);
  assert.equal(counts.v1Only, 1);
  assert.equal(counts.anomalies, 1);
});

test('the script writes no ConditionCheck and names no permission beyond the operator policy', () => {
  const source = readFileSync(new URL('./migrate-brew-keys.mjs', import.meta.url), 'utf8');
  assert.doesNotMatch(source, /\bConditionCheck:/);
  const policy = JSON.parse(readFileSync(new URL('../aws/cupmark-operator-checks-policy.json', import.meta.url), 'utf8'));
  const allowed = policy.Statement.flatMap((s) => [s.Action].flat());
  for (const action of ['dynamodb:Query', 'dynamodb:Scan', 'dynamodb:PutItem', 'dynamodb:UpdateItem', 'dynamodb:DeleteItem']) assert.ok(allowed.includes(action), action);
  assert.ok(!allowed.includes('dynamodb:ConditionCheckItem'));
});

test('a twin whose halves differ is left alone by every writing mode and is reported', async () => {
  const db = new FakeDb();
  addV1(db, USER_A, 1);
  await go(db, ['--apply']);
  db.get(USER_A, `BREW#${ulid(1)}`).values.method = 'aeropress';
  const before = db.all();
  for (const args of [['--apply'], ['--undo-copy'], ['--reverse'], ['--finish', '--yes-delete-old-items']]) {
    const r = await go(db, args);
    assert.equal(r.get('twins_differ'), '1', args[0]);
  }
  assert.deepEqual(db.all(), before);
});

test('verify counts a snapshot user with no partition left, unless the run is partial', async () => {
  const db = mixed();
  const file = join(mkdtempSync(join(tmpdir(), 'brew-keys-')), 's.json');
  await go(db, ['--snapshot-out', file]);
  for (const item of db.all().filter((i) => i.pk === USER_B)) db.items.delete(db.id(item.pk, item.sk));
  const whole = await go(db, ['--verify', '--snapshot-in', file]);
  assert.equal(whole.get('snapshot_users_differ'), '1');
  assert.equal(whole.code, 1);
  const partial = await go(db, ['--verify', '--snapshot-in', file, '--max-users', '5']);
  assert.equal(partial.get('snapshot_users_differ'), '0');
});

test('a brew without updatedAt is copied, undone and finished with an absent-attribute condition; one without createdAt is an anomaly', async () => {
  const db = new FakeDb();
  const id = addV1(db, USER_A, 1);
  delete db.get(USER_A, v1Sk('2026-03-01T08:00:00.000Z', id)).updatedAt;
  const original = db.all();
  assert.equal((await go(db, ['--apply'])).get('copied'), '1');
  assert.equal((await go(db, ['--verify'])).code, 0);
  assert.equal((await go(db, ['--undo-copy'])).get('undone'), '1');
  assert.deepEqual(db.all(), original);
  await go(db, ['--apply']);
  assert.equal((await go(db, ['--finish', '--yes-delete-old-items'])).get('finished'), '1');
  assert.equal((await go(db, ['--reverse'])).get('moved_back'), '1');
  assert.deepEqual(db.all(), original);
  delete db.get(USER_A, v1Sk('2026-03-01T08:00:00.000Z', id)).createdAt;
  const r = await go(db, ['--apply']);
  assert.equal(r.get('anomalies'), '1');
  assert.equal(r.get('copied'), '0');
});
