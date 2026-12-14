import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { parse } from 'yaml';
import { CHANGE_EFFECTS, CHANGE_FIELDS, checkDialIn, loadDialIn } from '../lib/dialin.mjs';
import { listVersions, loadVocabulary } from '../lib/vocabulary.mjs';

const file = loadDialIn();
const vocabulary = loadVocabulary(file.vocabulary_version);
const clone = () => structuredClone(file);

test('dialin.v1.json passes the lint against its vocabulary version', () => {
  assert.deepEqual(checkDialIn(file, vocabulary), []);
});

test('every method of the vocabulary has an entry, and every criterion and change id exists', () => {
  assert.deepEqual(Object.keys(file.rules).sort(), vocabulary.brew.methods.map((m) => m.id).sort());
  assert.deepEqual(file.changes.map((c) => c.id).sort(), Object.keys(CHANGE_FIELDS).sort());
});

test('the file is ids only: no string but ids, the note and the kind', () => {
  const strings = [];
  (function walk(value, path) {
    if (typeof value === 'string') strings.push([path, value]);
    else if (Array.isArray(value)) value.forEach((v, i) => walk(v, `${path}[${i}]`));
    else if (value && typeof value === 'object') for (const [k, v] of Object.entries(value)) walk(v, `${path}.${k}`);
  })(file, '');
  const allowedText = ['.note'];
  for (const [path, text] of strings) {
    if (allowedText.includes(path)) continue;
    assert.match(text, /^[a-z][a-z0-9_]*$/, `${path} is not an id`);
  }
});

test('no machine method has a rule, so none has a grind change', () => {
  assert.deepEqual(file.rules.fully_automatic, []);
  assert.deepEqual(file.rules.pod_machine, []);
});

test('no rule moves a field its method does not have (cold brew has no water temperature)', () => {
  const coldBrew = file.rules.cold_brew.flatMap((r) => r.changes);
  assert.ok(!coldBrew.includes('water_hotter') && !coldBrew.includes('water_cooler'));
});

test('the lint fails: unknown method, criterion, change; a duplicate; a grind change on a machine; a missing method', () => {
  let broken = clone();
  broken.rules.v60[0].criterion = 'crema';
  assert.match(checkDialIn(broken, vocabulary).join('\n'), /unknown criterion/);
  broken = clone();
  broken.rules.v60[0].changes.push('grind_sideways');
  assert.match(checkDialIn(broken, vocabulary).join('\n'), /unknown change grind_sideways/);
  broken = clone();
  broken.rules.v60[0].changes.push(broken.rules.v60[0].changes[0]);
  assert.match(checkDialIn(broken, vocabulary).join('\n'), /repeated/);
  broken = clone();
  broken.rules.fully_automatic = [{ criterion: 'acidity', direction: 'too_high', changes: ['grind_finer'] }];
  assert.match(checkDialIn(broken, vocabulary).join('\n'), /machine method has a grind change/);
  broken = clone();
  broken.rules.teapot = [];
  delete broken.rules.v60;
  assert.match(checkDialIn(broken, vocabulary).join('\n'), /unknown method teapot/);
  assert.match(checkDialIn(broken, vocabulary).join('\n'), /method v60 has no entry/);
  broken = clone();
  broken.changes.push(broken.changes[0]);
  assert.match(checkDialIn(broken, vocabulary).join('\n'), /listed more than once/);
  broken = clone();
  broken.rules.cold_brew.push({ criterion: 'acidity', direction: 'too_high', changes: ['water_hotter'] });
  assert.match(checkDialIn(broken, vocabulary).join('\n'), /which cold_brew does not have/);
});

test('the file is not part of any vocabulary version, and the API holds only its ids (the coach contract, test/coach.test.mjs)', () => {
  const api = readFileSync(new URL('../openapi.yaml', import.meta.url), 'utf8');
  // Since 0.35.0 (M15-T4) the coach request names the change and direction ids; the rules (which change for which criterion) stay out.
  const doc = parse(api);
  assert.deepEqual(doc.components.schemas.DialinChange.enum, file.changes.map((c) => c.id));
  assert.deepEqual(doc.components.schemas.DialinDirection.enum, file.directions);
  // No schema carries a rules-shaped mapping: a property keyed by a method id or holding criterion/direction/changes together.
  const methods = Object.keys(file.rules);
  const walk = (node) => {
    if (Array.isArray(node)) return node.forEach(walk);
    if (node === null || typeof node !== 'object') return;
    const keys = Object.keys(node.properties ?? {});
    assert.ok(!methods.some((m) => keys.includes(m)) || keys.length < 3, 'a schema keyed by method ids looks like the rules');
    assert.ok(!(keys.includes('criterion') && keys.includes('direction') && keys.includes('changes')), 'a schema holds a dial-in rule');
    Object.values(node).forEach(walk);
  };
  walk(doc.components.schemas);
  for (const version of listVersions()) {
    const text = JSON.stringify(loadVocabulary(version));
    for (const id of Object.keys(CHANGE_FIELDS)) assert.ok(!text.includes(`"${id}"`), `v${version} defines ${id}`);
  }
});

test('the lint checks the effect of each change against its id', () => {
  assert.deepEqual(Object.keys(CHANGE_EFFECTS).sort(), Object.keys(CHANGE_FIELDS).sort());
  let broken = clone();
  broken.changes.find((c) => c.id === 'grind_finer').effect = 'increase';
  assert.match(checkDialIn(broken, vocabulary).join('\n'), /grind_finer has effect increase, expected decrease/);
  broken = clone();
  broken.changes[0].effect = 'sideways';
  assert.match(checkDialIn(broken, vocabulary).join('\n'), /not increase or decrease/);
});

test('the lint reports a field without a field rule unless every method has it', () => {
  const changed = clone();
  const rule = changed.rules.v60.find((r) => r.changes.includes('time_longer') || r.changes.includes('time_shorter'));
  if (rule) assert.deepEqual(checkDialIn(changed, vocabulary), []);
  const noRule = structuredClone(vocabulary);
  delete noRule.brew.field_rules.dose_dg;
  const dose = file.rules.v60.some((r) => r.changes.some((id) => CHANGE_FIELDS[id] === 'dose_dg'));
  const out = checkDialIn(file, noRule).join('\n');
  if (dose) assert.match(out, /which has no field rule/);
  const broken = clone();
  broken.rules.v60 = [{ criterion: 'acidity', direction: 'too_high', changes: ['grind_finer'] }];
  const gone = structuredClone(vocabulary);
  delete gone.brew.field_rules.grind_normalised;
  assert.match(checkDialIn(broken, gone).join('\n'), /grind_normalised, which has no field rule/);
});

test('a missing or non-list changes or rules is a problem, not a throw', () => {
  let broken = clone();
  delete broken.changes;
  assert.match(checkDialIn(broken, vocabulary).join('\n'), /changes is missing or not a list/);
  broken = clone();
  broken.changes = 'x';
  assert.match(checkDialIn(broken, vocabulary).join('\n'), /changes is missing or not a list/);
  broken = clone();
  delete broken.rules;
  assert.match(checkDialIn(broken, vocabulary).join('\n'), /rules is missing or not an object/);
  broken = clone();
  broken.rules.v60 = 'x';
  assert.match(checkDialIn(broken, vocabulary).join('\n'), /v60: rules is not a list/);
  broken = clone();
  broken.rules.v60[0].changes = 'x';
  assert.match(checkDialIn(broken, vocabulary).join('\n'), /changes is not a list/);
});

test('ids are checked against the newest vocabulary, and the file names the newest version', () => {
  const newest = Math.max(...listVersions());
  assert.equal(file.vocabulary_version, newest);
  const latest = structuredClone(vocabulary);
  latest.brew.methods = latest.brew.methods.filter((m) => m.id !== 'v60');
  assert.match(checkDialIn(file, vocabulary, latest).join('\n'), /method v60 is not in vocabulary/);
  const noCriterion = structuredClone(vocabulary);
  const used = file.rules.v60[0].criterion;
  noCriterion.criteria.criteria = noCriterion.criteria.criteria.filter((c) => c.id !== used);
  noCriterion.criteria.intensity_dimensions = noCriterion.criteria.intensity_dimensions.filter((c) => c.id !== used);
  assert.match(checkDialIn(file, vocabulary, noCriterion).join('\n'), /criterion is not in vocabulary/);
  assert.match(checkDialIn(file, vocabulary, vocabulary, newest + 1).join('\n'), /is not the newest/);
});
