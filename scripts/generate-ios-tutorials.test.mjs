// Tests of scripts/generate-ios-tutorials.mjs (M10-T7): the hero rule, the catalogue edit and that the committed files are current.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildModel, buildOutputs, catalogueEntries, insertTutorialEntries, renderSwift, CATALOG_FILE, HEROES_FILE, SWIFT_FILE } from './generate-ios-tutorials.mjs';
import { checkTutorials, loadRecipes, loadTutorials, loadTutorialTexts } from '../contracts/lib/tutorials.mjs';
import { loadVocabulary } from '../contracts/lib/vocabulary.mjs';

const file = loadTutorials();
const texts = loadTutorialTexts();
const vocabulary = loadVocabulary(file.vocabulary_version);
const recipes = loadRecipes();
const heroes = JSON.parse(readFileSync(HEROES_FILE, 'utf8'));
const catalogText = readFileSync(CATALOG_FILE, 'utf8');

test('the reference files pass the lint and every method has a model entry', () => {
  assert.deepEqual(checkTutorials(file, texts, vocabulary, recipes), []);
  const model = buildModel({ file, texts, vocabulary, recipes, heroes });
  assert.equal(model.length, vocabulary.brew.methods.length);
});

test('a hero picture is the picture of the hero step, and a method not listed uses its first step', () => {
  const model = buildModel({ file, texts, vocabulary, recipes, heroes: { heroes: { espresso: 'pull_shot' } } });
  const espresso = model.find((m) => m.method === 'espresso');
  assert.equal(espresso.hero, 'tutorial_espresso_pull_shot');
  const v60 = model.find((m) => m.method === 'v60');
  assert.equal(v60.hero, file.tutorials.v60[0].picture);
});

test('a hero that names no step of its method stops the run', () => {
  assert.throws(() => buildModel({ file, texts, vocabulary, recipes, heroes: { heroes: { espresso: 'no_such_step' } } }), /not a step of espresso/);
  assert.throws(() => buildModel({ file, texts, vocabulary, recipes, heroes: { heroes: { no_such_method: 'x' } } }), /unknown method/);
});

test('the catalogue edit replaces the tutorial entries and a second run changes nothing', () => {
  const model = buildModel({ file, texts, vocabulary, recipes, heroes });
  const entries = catalogueEntries(model);
  const once = insertTutorialEntries(catalogText, entries);
  assert.equal(insertTutorialEntries(once, entries), once);
  assert.equal(JSON.parse(once).strings[entries[0].key].localizations.de.stringUnit.value, entries[0].de);
  // The other entries keep their place and text.
  assert.equal(JSON.parse(once).strings['howto.button'].localizations.en.stringUnit.value, 'How to brew');
});

test('the Swift file lists every step key once and the hero of every method', () => {
  const model = buildModel({ file, texts, vocabulary, recipes, heroes });
  const swift = renderSwift(model, file.version);
  const keys = [...swift.matchAll(/textKey: "([^"]+)"/g)].map((m) => m[1]);
  assert.equal(keys.length, new Set(keys).size);
  assert.equal(keys.length, model.reduce((sum, m) => sum + m.steps.length, 0));
  for (const m of model) assert.ok(swift.includes(`"${m.method}": "${m.hero}"`), m.method);
});

test('every hero has its imageset with a catalogue entry and a HEIC in the asset catalogue', () => {
  const root = fileURLToPath(new URL('..', import.meta.url));
  const assets = join(root, 'ios', 'Cupmark', 'Assets.xcassets');
  const model = buildModel({ file, texts, vocabulary, recipes, heroes });
  assert.equal(model.length, 13);
  for (const m of model) {
    const set = join(assets, `${m.hero}.imageset`);
    assert.ok(existsSync(join(set, 'Contents.json')), `${m.hero}: Contents.json`);
    assert.ok(existsSync(join(set, `${m.hero}.heic`)), `${m.hero}: heic`);
  }
});

test('the committed Swift file and the catalogue entries are up to date', () => {
  const outputs = buildOutputs({ file, texts, vocabulary, recipes, heroes, catalogText });
  assert.equal(readFileSync(SWIFT_FILE, 'utf8'), outputs.swift, 'run node scripts/generate-ios-tutorials.mjs');
  assert.equal(catalogText, outputs.catalog, 'run node scripts/generate-ios-tutorials.mjs');
});

// M10-T82: every step ships a HEIC picture in the asset catalogue (ADR 0092 addendum of 2026-12-13).
test('every step of tutorials.v1.json has its HEIC image set in the asset catalogue, within the size limit', async () => {
  const { ASSETS_DIR, MAX_TOTAL_BYTES, stepRows, totalBytes } = await import('./art/tutorials/build-step-assets.mjs');
  const rows = stepRows(file);
  assert.equal(rows.length, 97);
  for (const row of rows) {
    const dir = join(ASSETS_DIR, `${row.name}.imageset`);
    const contents = JSON.parse(readFileSync(join(dir, 'Contents.json'), 'utf8'));
    assert.equal(contents.images.length, 1, `${row.name}: one image`);
    assert.equal(contents.images[0].idiom, 'universal');
    assert.equal(contents.images[0].filename, `${row.name}.heic`);
    assert.ok(existsSync(join(dir, `${row.name}.heic`)), `${row.name}: no .heic`);
    assert.ok(!existsSync(join(dir, `${row.name}.jpg`)), `${row.name}: a stale .jpg`);
  }
  assert.ok(totalBytes(rows.map((r) => r.name)) <= MAX_TOTAL_BYTES);
});

test('every hero imageset is the image set of a step of its method', () => {
  const model = buildModel({ file, texts, vocabulary, recipes, heroes });
  for (const entry of model) {
    assert.ok(entry.steps.some((s) => s.picture === entry.hero), `${entry.method}: hero ${entry.hero}`);
  }
});

test('the source of a step is the new-steps picture when there is one, else the first set', async () => {
  const { sourceOf } = await import('./art/tutorials/build-step-assets.mjs');
  const has = new Set(['/p/new-steps/a/x.jpg', '/p/a/x.jpg', '/p/a/y.jpg']);
  const exists = (path) => has.has(path);
  assert.equal(sourceOf('/p', 'a', 'x', exists), '/p/new-steps/a/x.jpg');
  assert.equal(sourceOf('/p', 'a', 'y', exists), '/p/a/y.jpg');
  assert.equal(sourceOf('/p', 'a', 'z', exists), null);
});
