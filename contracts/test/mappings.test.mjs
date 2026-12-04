import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  COFFEEDB_MAPPINGS_DIR,
  ID_MAPS,
  MAPPING_FILES,
  UNMAPPED,
  allowedTargets,
  checkIdMap,
  checkKeywords,
  checkSnapshot,
  loadMappingSchemas,
  loadMappings,
  validateMapping,
} from '../lib/mappings.mjs';
import { listVersions, loadI18n, loadVocabulary } from '../lib/vocabulary.mjs';

const clone = (value) => structuredClone(value);
const files = loadMappings();
const schemas = loadMappingSchemas();
const snapshot = files.source_ids;
const vocabulary = loadVocabulary(5);
const targetOf = (name, source) => files[name].mappings.find((row) => row.source_id === source)?.target_id;
const categoryOf = (keyword) => files.flavour_keywords.keywords.find((row) => row.keyword === keyword)?.target_id;

// ---- The real files. ----

test('mappings/coffeedb/v1 and its schema directory hold exactly one file and one schema per table', () => {
  assert.deepEqual(readdirSync(join(COFFEEDB_MAPPINGS_DIR, 'v1')).sort(), MAPPING_FILES.map((n) => `${n}.json`).sort());
  assert.deepEqual(
    readdirSync(join(COFFEEDB_MAPPINGS_DIR, 'schema')).sort(),
    MAPPING_FILES.map((n) => `${n}.schema.json`).sort(),
  );
});

for (const name of MAPPING_FILES) {
  test(`${name}.json validates against its schema and names vocabulary v5`, () => {
    assert.deepEqual(validateMapping(name, files[name], schemas[name]), []);
    assert.equal(files[name].version, 1);
    assert.equal(files[name].vocabulary_version, 5);
  });
}

test('the named vocabulary version is published', () => {
  assert.ok(listVersions().includes(5));
  assert.equal(vocabulary.bean.status, 'published');
  assert.equal(vocabulary.flavour_notes.status, 'published');
});

test('the snapshot has the counts of the reference lists, without duplicates', () => {
  assert.deepEqual(
    ID_MAPS.map((name) => snapshot[name].length),
    [43, 152, 87, 6],
  );
  assert.deepEqual(snapshot.roast_levels, ['light', 'medium-light', 'medium', 'medium-dark', 'dark', 'omni']);
  assert.deepEqual(checkSnapshot(snapshot), []);
});

for (const name of ID_MAPS) {
  test(`${name}: every snapshot id is mapped or unmapped, once, to a target of vocabulary v5`, () => {
    assert.deepEqual(checkIdMap(name, files[name], snapshot, vocabulary), []);
  });
}

test('flavour keywords: 13 categories, each with keywords, no duplicates', () => {
  assert.equal(allowedTargets('flavour_keywords', vocabulary).size, 13);
  assert.deepEqual(checkKeywords(files.flavour_keywords, vocabulary), []);
});

test('every flavour note label, in en and de, is a keyword of its own category', () => {
  const i18n = loadI18n();
  for (const category of vocabulary.flavour_notes.flavour_categories) {
    for (const note of category.flavour_notes) {
      for (const language of ['en', 'de']) {
        const label = i18n[language].labels.flavour_notes[note.id].toLowerCase();
        assert.equal(categoryOf(label), category.id, `${language} "${label}"`);
      }
    }
  }
});

test('words that say nothing about a category on their own are not keywords', () => {
  for (const word of ['sweet', 'süß', 'roasted', 'geröstet', 'dried', 'black', 'green']) {
    assert.equal(categoryOf(word), undefined, word);
  }
});

test('mapping rules that are decisions stay as decided', () => {
  assert.equal(targetOf('roast_levels', 'omni'), UNMAPPED);
  assert.equal(targetOf('roast_levels', 'medium-light'), 'medium_light');
  assert.equal(targetOf('processes', 'anaerobic-natural'), 'anaerobic');
  assert.equal(targetOf('processes', 'natural-carbonic'), 'carbonic_maceration');
  assert.equal(targetOf('processes', 'black-honey'), 'honey');
  assert.equal(targetOf('countries', 'us'), 'usa');
  assert.equal(targetOf('countries', 'cd'), 'democratic_republic_of_the_congo');
  assert.equal(targetOf('countries', 'de'), UNMAPPED);
  assert.equal(targetOf('varieties', 'maragogype'), 'maragogipe');
  assert.equal(targetOf('varieties', 'jarc-74110'), 'ethiopia_74110');
  assert.equal(targetOf('processes', 'cold-washed'), 'washed');
  assert.equal(targetOf('processes', 'double-washed'), 'washed');
  assert.equal(targetOf('varieties', 'gori-gesha'), 'geisha');
  assert.equal(targetOf('varieties', 'striped-red-bourbon'), 'bourbon');
  // Ambiguous or not expressible in v5: dropped, never guessed.
  for (const id of ['semi-washed', 'natural-or-washed', 'decaf', 'ea-washed', 'co-fermentation', 'experimental']) {
    assert.equal(targetOf('processes', id), UNMAPPED, id);
  }
  // Species are not varieties; a cross is not one of its parents.
  for (const id of ['arabica', 'robusta', 'liberica', 'excelsa', 'eugenioides', 'typica-mejorado', 'maracaturra']) {
    assert.equal(targetOf('varieties', id), UNMAPPED, id);
  }
});

test('the tables hold ids and keywords only: no name, description or other text', () => {
  const keys = { source_ids: ['version', 'vocabulary_version', 'fetched_on', ...ID_MAPS] };
  keys.flavour_keywords = ['version', 'vocabulary_version', 'keywords'];
  for (const name of MAPPING_FILES) {
    assert.deepEqual(Object.keys(files[name]), keys[name] ?? ['version', 'vocabulary_version', 'mappings'], name);
  }
  for (const name of ID_MAPS) {
    for (const row of files[name].mappings) assert.deepEqual(Object.keys(row), ['source_id', 'target_id']);
  }
});

test('README documents the directory', () => {
  const readme = readFileSync(new URL('../README.md', import.meta.url), 'utf8');
  assert.ok(readme.includes('mappings/coffeedb/v1/'));
  for (const name of MAPPING_FILES) assert.ok(readme.includes(`\`${name}.json\``), name);
});

// ---- The checks themselves must be able to fail. ----

function broken(name, change) {
  const copy = clone(files[name]);
  change(copy);
  return checkIdMap(name, copy, snapshot, vocabulary);
}

test('id map check fails: unknown target, catch-all target, region, missing, extra and duplicate source id', () => {
  const has = (problems, text) => assert.ok(problems.some((p) => p.includes(text)), `${text}: ${problems}`);
  has(broken('processes', (c) => { c.mappings[0].target_id = 'sun_dried'; }), 'not an allowed target');
  for (const target of ['other', 'unknown']) {
    has(broken('varieties', (c) => { c.mappings[0].target_id = target; }), 'not an allowed target');
  }
  for (const target of ['blend', 'sumatra']) {
    has(broken('countries', (c) => { c.mappings[0].target_id = target; }), 'not an allowed target');
  }
  has(broken('processes', (c) => { c.mappings.pop(); }), 'neither mapped nor unmapped');
  has(broken('processes', (c) => { c.mappings.push({ source_id: 'new-process', target_id: UNMAPPED }); }), 'not in the snapshot');
  has(broken('processes', (c) => { c.mappings.push({ ...c.mappings[0], target_id: UNMAPPED }); }), 'mapped twice');
});

test('keyword check fails: duplicate, capitals, double space, unknown category, an empty category', () => {
  const run = (change) => {
    const copy = clone(files.flavour_keywords);
    change(copy);
    return checkKeywords(copy, vocabulary);
  };
  assert.ok(run((c) => { c.keywords.push({ ...c.keywords[0] }); }).some((p) => p.includes('listed twice')));
  for (const keyword of ['Cherry Pie', 'cherry  pie', 'one two three four', 'cherry-pie']) {
    assert.ok(run((c) => { c.keywords[0].keyword = keyword; }).some((p) => p.includes('lowercase word')), keyword);
  }
  assert.ok(run((c) => { c.keywords[0].target_id = 'berry'; }).some((p) => p.includes('not a flavour category')));
  assert.ok(run((c) => { c.keywords = c.keywords.filter((k) => k.target_id !== 'earthy'); }).some((p) => p.includes('earthy has no keyword')));
});

test('schema fails: an extra text field and a source id that is not an id', () => {
  const withName = clone(files.processes);
  withName.mappings[0].name = 'Washed';
  assert.ok(validateMapping('processes', withName, schemas.processes).length > 0);
  const spaced = clone(files.varieties);
  spaced.mappings[0].source_id = 'Red Bourbon';
  assert.ok(validateMapping('varieties', spaced, schemas.varieties).length > 0);
});
