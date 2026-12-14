// The roaster's declared flavour categories on a catalogue coffee (M12-T23a,
// openapi.yaml 0.36.0; ADR 0053 point 5, ADR 0083 point f): an optional array
// of vocabulary flavour category ids on CatalogueCoffee and
// CatalogueCoffeeDetail, mapped by the server from CoffeeDB's tasting notes
// through mappings/coffeedb/v1/flavour_keywords.json. Ids only: no words, no
// score, no rank.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { checkOpenApi, compileComponentSchemas, loadOpenApi, loadVocabularyContext } from '../lib/openapi.mjs';
import { loadMappings } from '../lib/mappings.mjs';
import { listVersions, loadVocabulary } from '../lib/vocabulary.mjs';

const doc = loadOpenApi();
const context = loadVocabularyContext();
const schemas = doc.components.schemas;
const validate = compileComponentSchemas(doc);
const ID = '01JD8Z5Y3V9Q6M2K4N7P8R0S1T';
const COFFEE_ID = '3f2b8c1e-5d7a-4e9b-8c3d-2a1b4c5d6e7f';

const latestPublished = () => Math.max(...listVersions().filter((v) => loadVocabulary(v).flavour_notes.status === 'published'));
const categoryIds = (version) => loadVocabulary(version).flavour_notes.flavour_categories.map((c) => c.id);

const coffee = (extra = {}) => ({
  catalogue_coffee_id: ID,
  name: 'Example Coffee',
  available: true,
  vocabulary_version: 5,
  prefill_attributes: { process: 'washed' },
  coffeedb_url: `https://coffeedb.pro/coffees/${COFFEE_ID}`,
  ...extra,
});

test('0.36.0 or later: the lint passes as a whole', () => {
  const [major, minor] = doc.info.version.split('.').map(Number);
  assert.ok(major > 0 || minor >= 36, doc.info.version);
  assert.deepEqual(checkOpenApi(doc, context), []);
});

test('FlavourCategory is the vocabulary list flavour_categories, ids and order', () => {
  assert.equal(schemas.FlavourCategory['x-vocabulary'], 'flavour_categories');
  assert.deepEqual(schemas.FlavourCategory.enum, categoryIds(latestPublished()));
  // No category id is also a note id, so the two lists can never be confused in one field.
  const notes = new Set(schemas.FlavourNote.enum);
  for (const id of schemas.FlavourCategory.enum) assert.ok(!notes.has(id), id);
});

test('flavour_categories is optional, the same on the list item and the detail, and bounded', () => {
  for (const name of ['CatalogueCoffee', 'CatalogueCoffeeDetail']) {
    const field = schemas[name].properties.flavour_categories;
    assert.ok(!schemas[name].required.includes('flavour_categories'), name);
    assert.equal(field.type, 'array');
    assert.equal(field.minItems, 1, 'left out when nothing maps, never an empty list');
    assert.equal(field.maxItems, schemas.FlavourCategory.enum.length);
    assert.equal(field.uniqueItems, true);
    assert.equal(field.items.$ref, '#/components/schemas/FlavourCategory');
    assert.equal(field.readOnly, undefined);
  }
  // Request side: neither schema is the body of any request.
  const bodies = JSON.stringify(Object.values(doc.paths).flatMap((item) => Object.values(item).map((op) => op?.requestBody ?? null)));
  assert.doesNotMatch(bodies, /CatalogueCoffee/);
});

test('the schemas accept category ids and refuse notes, words, duplicates and an empty list', () => {
  for (const name of ['CatalogueCoffee', 'CatalogueCoffeeDetail']) {
    assert.deepEqual(validate(name, coffee()), [], `${name} without the field`);
    assert.deepEqual(validate(name, coffee({ flavour_categories: ['fruity', 'floral'] })), [], name);
    assert.deepEqual(validate(name, coffee({ flavour_categories: schemas.FlavourCategory.enum })), [], `${name} all categories`);
    assert.notDeepEqual(validate(name, coffee({ flavour_categories: [] })), [], `${name} empty`);
    assert.notDeepEqual(validate(name, coffee({ flavour_categories: ['berry'] })), [], `${name} a note id`);
    assert.notDeepEqual(validate(name, coffee({ flavour_categories: ['black tea'] })), [], `${name} a roaster's word`);
    assert.notDeepEqual(validate(name, coffee({ flavour_categories: ['fruity', 'fruity'] })), [], `${name} twice`);
  }
});

test('every keyword of the mapping points at a FlavourCategory of the version the mapping names', () => {
  const { flavour_keywords: keywords } = loadMappings();
  const allowed = new Set(categoryIds(keywords.vocabulary_version));
  const enumIds = new Set(schemas.FlavourCategory.enum);
  for (const { keyword, target_id: target } of keywords.keywords) {
    assert.ok(allowed.has(target), `${keyword} -> ${target}`);
    assert.ok(enumIds.has(target), `${keyword} -> ${target}`);
  }
});

test('the coffee schemas carry no score, rank or count next to the categories', () => {
  for (const name of ['CatalogueCoffee', 'CatalogueCoffeeDetail']) {
    for (const key of Object.keys(schemas[name].properties)) assert.doesNotMatch(key, /score|rank|overall|rater|count/, `${name}.${key}`);
  }
});
