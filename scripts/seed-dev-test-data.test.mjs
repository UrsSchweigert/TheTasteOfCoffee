// Tests for scripts/seed-dev-test-data.mjs. Run: node --test scripts/seed-dev-test-data.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DELETE_CONDITION, FAKE_USER_PREFIX, PUT_CONDITION, PARTITION_PREFIX, MIN_RATERS, RefusedError, buildItems, checkInput, checkTarget, latestVocabulary, main, parseArgs } from './seed-dev-test-data.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const vocab = latestVocabulary();
const BEAN_A = '01J22222222222222222222222';
const BEAN_B = '01J00000000000000000000000';
const MACHINE = '01J11111111111111111111111';
const now = new Date('2026-12-09T12:00:00Z');
const items = buildItems({ beans: [BEAN_A, BEAN_B], machineBeans: [MACHINE], raters: 4, now, vocab });
const brews = items.filter((i) => i.type === 'BREW');

test('every item sits in a reserved fake user partition that can never be a Cognito sub', () => {
  for (const i of items) {
    assert.ok(i.pk.startsWith(PARTITION_PREFIX), i.pk);
    const sub = i.pk.slice('USER#'.length);
    assert.match(sub, /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/);
    assert.equal(sub[14], '0', 'version digit is not 4, so no real sub matches');
    assert.equal(i.seed_data, true);
    assert.ok(Number.isInteger(i.expires_at));
  }
  assert.ok(FAKE_USER_PREFIX.startsWith('5eed5eed'));
});

test('ids are contract ids and keys follow the repository formats', () => {
  const id = /^[0-9A-HJKMNP-TV-Z]{26}$/;
  for (const i of items) {
    if (i.type === 'SHELF') { assert.match(i.shelfEntryId, id); assert.equal(i.sk, `SHELF#${i.shelfEntryId}`); }
    if (i.type === 'BREW') { assert.match(i.brewId, id); assert.equal(i.sk, `BREW#${i.values.brewed_at}#${i.brewId}`); }
    if (i.type === 'BREW_REF') assert.equal(i.sk, `BREWID#${i.brewId}`);
    if (i.type === 'PROFILE') assert.equal(i.sk, 'PROFILE');
  }
  assert.equal(new Set(items.map((i) => `${i.pk}|${i.sk}`)).size, items.length);
});

test('every vocabulary value comes from contracts/vocabulary', () => {
  const methods = new Set(vocab.methods);
  const r = vocab.ranges;
  for (const b of brews) {
    const v = b.values;
    const p = v.parameters;
    assert.equal(v.vocabulary_version, vocab.version);
    assert.ok(methods.has(p.method));
    if (p.machine_strength !== undefined) {
      assert.ok(['fully_automatic', 'pod_machine'].includes(p.method));
      assert.ok(vocab.strengths.includes(p.machine_strength));
      assert.ok(vocab.amounts.includes(p.machine_amount));
      for (const k of ['dose_dg', 'water_g', 'grind_normalised', 'water_temp_c']) assert.equal(p[k], undefined);
    } else {
      assert.ok(p.dose_dg >= r.dose_g.minimum * 10 && p.dose_dg <= r.dose_g.maximum * 10);
      assert.ok(p.water_g >= r.water_g.minimum && p.water_g <= r.water_g.maximum);
      assert.ok(p.water_temp_c >= r.water_temp_c.minimum && p.water_temp_c <= r.water_temp_c.maximum);
      assert.ok(p.grind_normalised >= r.grind_normalised.minimum && p.grind_normalised <= r.grind_normalised.maximum);
      assert.ok(vocab.waterTypes.includes(p.water_type));
    }
    assert.deepEqual(Object.keys(v.rating.scores).sort(), [...vocab.criteria].sort());
    for (const s of Object.values(v.rating.scores)) assert.ok(s >= vocab.scale.minimum && s <= vocab.scale.maximum && s * 2 === Math.round(s * 2));
    for (const n of v.rating.flavour_notes) assert.ok(vocab.flavourNotes.includes(n));
    assert.ok(v.rating.flavour_notes.length <= vocab.maxNotes);
    for (const [d, l] of Object.entries(v.rating.intensities)) assert.ok(vocab.dimensions.includes(d) && vocab.levels.includes(l));
  }
  assert.ok(brews.some((b) => b.values.parameters.machine_strength !== undefined), 'a machine coffee is included');
});

test('plausibility: consent, past dates, no burst, no straight-lining, under the daily cap', () => {
  for (const p of items.filter((i) => i.type === 'PROFILE')) assert.equal(p.values.consent.contribute_to_aggregates, true);
  const perDay = new Map();
  for (const b of brews) {
    assert.ok(Date.parse(b.values.brewed_at) < now.getTime());
    const k = `${b.pk}|${b.beanId}|${b.values.brewed_at.slice(0, 10)}`;
    perDay.set(k, (perDay.get(k) ?? 0) + 1);
  }
  assert.ok([...perDay.values()].every((n) => n <= 10));
  for (const pk of new Set(brews.map((b) => b.pk))) {
    const mine = brews.filter((b) => b.pk === pk);
    assert.ok(new Set(mine.flatMap((b) => Object.values(b.values.rating.scores))).size > 1);
  }
  assert.equal(new Set(brews.map((b) => b.pk)).size, 4);
});

test('the same input gives the same items', () => {
  assert.deepEqual(buildItems({ beans: [BEAN_A], raters: MIN_RATERS, now, vocab }), buildItems({ beans: [BEAN_A], raters: MIN_RATERS, now, vocab }));
});

test('refuses anything but the dev stage, a dev cupmark table and eu-central-1', () => {
  const ok = { stage: 'dev', table: 'cupmark-dev-main', region: 'eu-central-1' };
  checkTarget(ok);
  for (const bad of [{ stage: 'prod' }, { stage: '' }, { table: 'cupmark-prod-main' }, { table: 'other-dev-main' }, { table: 'cupmark-dev-prod' }, { table: 'OtherProject' }, { region: 'us-east-1' }]) {
    assert.throws(() => checkTarget({ ...ok, ...bad }), RefusedError);
  }
});

test('input rules: bean ids, rater count, no beans', () => {
  const base = parseArgs(['--beans', BEAN_A]);
  checkInput(base);
  assert.throws(() => checkInput({ ...base, beans: ['nope'] }), RefusedError);
  assert.throws(() => checkInput({ ...base, beans: [] }), RefusedError);
  assert.throws(() => checkInput({ ...base, raters: MIN_RATERS - 1 }), RefusedError);
  checkInput({ ...base, raters: MIN_RATERS });
  assert.throws(() => checkInput({ ...base, raters: 41 }), RefusedError);
  assert.throws(() => parseArgs(['--bogus']), RefusedError);
});

test('dry run prints the beans and writes nothing; prod is refused before any AWS call', async () => {
  const lines = [];
  const result = await main(['--beans', `${BEAN_A},${BEAN_B}`, '--machine-beans', MACHINE, '--raters', String(MIN_RATERS)], (l) => lines.push(l));
  assert.equal(result.written, 0);
  const text = lines.join('\n');
  for (const id of [BEAN_A, BEAN_B, MACHINE]) assert.ok(text.includes(id));
  assert.match(text, /Dry run: nothing written/);
  await assert.rejects(main(['--stage', 'prod', '--beans', BEAN_A, '--apply'], () => {}), RefusedError);
  await assert.rejects(main(['--table', 'cupmark-prod-main', '--remove', '--apply'], () => {}), RefusedError);
});

test('the script holds no secrets and no AWS account id', () => {
  const src = readFileSync(join(root, 'scripts', 'seed-dev-test-data.mjs'), 'utf8');
  assert.doesNotMatch(src, /AKIA|aws_secret|\b\d{12}\b/);
});

// ---- --apply and --remove --apply against a fake AWS ----

const ACCOUNT = '123456789012';
const TABLE = 'cupmark-dev-main';
const OTHER = [
  { pk: 'USER:11111111-2222-4333-8444-555555555555'.replace(':', '#'), sk: 'PROFILE' },
  { pk: 'BEAN#' + BEAN_A, sk: 'META' },
  { pk: 'USER#5eed5eed-0000-0000-0000-000000000001'.replace('5eed5eed', 'aeed5eed'), sk: 'PROFILE' },
];

function fakeAws({ stored = [], beans = [BEAN_A], tags = { project: 'cupmark' }, arn = `arn:aws:dynamodb:eu-central-1:${ACCOUNT}:table/${TABLE}`, failDelete = {} } = {}) {
  const db = new Map(stored.map((k) => [`${k.pk}|${k.sk}`, { ...k, seed_data: k.pk.startsWith(PARTITION_PREFIX) ? true : undefined }]));
  const calls = { put: [], del: [], describe: 0, tags: 0 };
  return {
    db, calls,
    async describeTable() { calls.describe += 1; return { arn }; },
    async listTags() { calls.tags += 1; return tags; },
    // Deliberately returns everything, outside the prefix too: the tool must filter.
    async scanPrefix() { return [...db.values()].map(({ pk, sk }) => ({ pk, sk })); },
    async getItem(_t, key) { return beans.includes(key.pk.slice(5)) ? { ...key } : undefined; },
    async putItem(_t, item, condition) {
      assert.equal(condition, PUT_CONDITION);
      const k = `${item.pk}|${item.sk}`;
      if (db.has(k)) throw Object.assign(new Error('x'), { name: 'ConditionalCheckFailedException' });
      calls.put.push(item); db.set(k, item);
    },
    async deleteItem(_t, key, condition, values) {
      assert.equal(condition, DELETE_CONDITION);
      assert.deepEqual(values, { ':p': PARTITION_PREFIX, ':t': true });
      calls.del.push(key);
      const k = `${key.pk}|${key.sk}`;
      const found = db.get(k);
      if (failDelete[k] || !found || !key.pk.startsWith(PARTITION_PREFIX) || found.seed_data !== true) throw Object.assign(new Error('x'), { name: 'ConditionalCheckFailedException' });
      db.delete(k);
    },
  };
}
const seedArgs = ['--beans', BEAN_A, '--raters', String(MIN_RATERS), '--account', ACCOUNT, '--apply'];

test('--apply checks table, account and tag, then bean, then writes with conditional puts', async () => {
  const aws = fakeAws({ stored: OTHER });
  const r = await main(seedArgs, () => {}, { aws, now });
  assert.equal(r.written, buildItems({ beans: [BEAN_A], raters: MIN_RATERS, now, vocab }).length);
  assert.equal(aws.calls.describe, 1);
  assert.equal(aws.calls.tags, 1);
  assert.ok(aws.calls.put.every((i) => i.pk.startsWith(PARTITION_PREFIX) && i.seed_data === true));
});

test('--apply refuses a wrong account, region, table name, missing tag, or an unknown bean, before writing', async () => {
  const cases = [
    [fakeAws({ arn: `arn:aws:dynamodb:eu-central-1:999999999999:table/${TABLE}` }), seedArgs],
    [fakeAws({ arn: `arn:aws:dynamodb:us-east-1:${ACCOUNT}:table/${TABLE}` }), seedArgs],
    [fakeAws({ arn: `arn:aws:dynamodb:eu-central-1:${ACCOUNT}:table/cupmark-dev-other` }), seedArgs],
    [fakeAws({ tags: { project: 'other' } }), seedArgs],
    [fakeAws({ tags: {} }), seedArgs],
    [fakeAws(), seedArgs.filter((a) => a !== '--account' && a !== ACCOUNT)],
    [fakeAws({ beans: [] }), seedArgs],
  ];
  for (const [aws, args] of cases) {
    await assert.rejects(main(args, () => {}, { aws, now }), RefusedError);
    assert.equal(aws.calls.put.length, 0);
  }
});

test('--apply refuses while seed items exist', async () => {
  const aws = fakeAws({ stored: [{ pk: `${PARTITION_PREFIX}000000000001`, sk: 'PROFILE' }] });
  await assert.rejects(main(seedArgs, () => {}, { aws, now }), /exist already/);
  assert.equal(aws.calls.put.length, 0);
});

test('--apply stops on a put that finds an item (never overwrites)', async () => {
  const aws = fakeAws();
  const first = buildItems({ beans: [BEAN_A], raters: MIN_RATERS, now, vocab })[0];
  const real = aws.scanPrefix;
  aws.scanPrefix = async () => []; // the guard scan sees nothing, but the put condition must still protect
  aws.db.set(`${first.pk}|${first.sk}`, first);
  await assert.rejects(main(seedArgs, () => {}, { aws, now }), (e) => e.name === 'ConditionalCheckFailedException');
  aws.scanPrefix = real;
});

test('--remove lists and deletes nothing without --apply', async () => {
  const stored = [...OTHER, { pk: `${PARTITION_PREFIX}000000000001`, sk: 'PROFILE' }];
  const aws = fakeAws({ stored });
  const lines = [];
  const r = await main(['--remove', '--account', ACCOUNT], (l) => lines.push(l), { aws });
  assert.deepEqual(r, { deleted: 0, listed: 1 });
  assert.equal(aws.calls.del.length, 0);
  assert.match(lines.join('\n'), /3 others ignored/);
});

test('--remove --apply deletes only reserved-prefix items, never the others, and ignores a TTL race', async () => {
  const mine = [1, 2, 3].flatMap((n) => [{ pk: `${PARTITION_PREFIX}00000000000${n}`, sk: 'PROFILE' }, { pk: `${PARTITION_PREFIX}00000000000${n}`, sk: 'SHELF#X' }]);
  const aws = fakeAws({ stored: [...OTHER, ...mine], failDelete: { [`${mine[0].pk}|${mine[0].sk}`]: true } });
  const r = await main(['--remove', '--apply', '--account', ACCOUNT], () => {}, { aws });
  assert.equal(r.listed, 6);
  assert.equal(r.deleted, 5);
  assert.ok(aws.calls.del.every((k) => k.pk.startsWith(PARTITION_PREFIX)));
  for (const k of OTHER) assert.ok(aws.db.has(`${k.pk}|${k.sk}`), 'an item outside the prefix survived');
  assert.equal(aws.db.size, OTHER.length + 1);
});

test('--remove --apply refuses a wrong account or an untagged table before deleting', async () => {
  for (const aws of [fakeAws({ tags: {} }), fakeAws({ arn: `arn:aws:dynamodb:eu-central-1:999999999999:table/${TABLE}` })]) {
    await assert.rejects(main(['--remove', '--apply', '--account', ACCOUNT], () => {}, { aws }), RefusedError);
    assert.equal(aws.calls.del.length, 0);
  }
});
