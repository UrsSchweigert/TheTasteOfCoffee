// Tests for scripts/seed-dev-test-data.mjs. Run: node --test scripts/seed-dev-test-data.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { FAKE_USER_PREFIX, PARTITION_PREFIX, RefusedError, buildItems, checkInput, checkTarget, latestVocabulary, main, parseArgs } from './seed-dev-test-data.mjs';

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
  assert.deepEqual(buildItems({ beans: [BEAN_A], raters: 3, now, vocab }), buildItems({ beans: [BEAN_A], raters: 3, now, vocab }));
});

test('refuses anything but the dev stage, a dev cupmark table and eu-central-1', () => {
  const ok = { stage: 'dev', table: 'cupmark-dev-main', region: 'eu-central-1' };
  checkTarget(ok);
  for (const bad of [{ stage: 'prod' }, { stage: '' }, { table: 'cupmark-prod-main' }, { table: 'other-dev-main' }, { table: 'cupmark-dev-prod' }, { table: 'DerSchweigert' }, { region: 'us-east-1' }]) {
    assert.throws(() => checkTarget({ ...ok, ...bad }), RefusedError);
  }
});

test('input rules: bean ids, rater count, no beans', () => {
  const base = parseArgs(['--beans', BEAN_A]);
  checkInput(base);
  assert.throws(() => checkInput({ ...base, beans: ['nope'] }), RefusedError);
  assert.throws(() => checkInput({ ...base, beans: [] }), RefusedError);
  assert.throws(() => checkInput({ ...base, raters: 2 }), RefusedError);
  assert.throws(() => checkInput({ ...base, raters: 41 }), RefusedError);
  assert.throws(() => parseArgs(['--bogus']), RefusedError);
});

test('dry run prints the beans and writes nothing; prod is refused before any AWS call', async () => {
  const lines = [];
  const result = await main(['--beans', `${BEAN_A},${BEAN_B}`, '--machine-beans', MACHINE, '--raters', '5'], (l) => lines.push(l));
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
