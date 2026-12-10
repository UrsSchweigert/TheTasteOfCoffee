import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { MAX_TEXT_LENGTH, checkTutorials, loadRecipes, loadTutorialTexts, loadTutorials, numbersIn } from '../lib/tutorials.mjs';
import { LANGUAGES, listVersions, loadVocabulary } from '../lib/vocabulary.mjs';

const file = loadTutorials();
const texts = loadTutorialTexts();
const recipes = loadRecipes();
const vocabulary = loadVocabulary(file.vocabulary_version);
const run = (f = file, t = texts, v = vocabulary) => checkTutorials(f, t, v, recipes);

test('the tutorial files pass the lint against the newest vocabulary', () => {
  assert.deepEqual(run(), []);
  assert.equal(file.vocabulary_version, Math.max(...listVersions()));
});

test('every method of the vocabulary has a tutorial of 5 to 8 steps with a picture and both languages', () => {
  const methods = vocabulary.brew.methods.map((m) => m.id);
  assert.deepEqual(Object.keys(file.tutorials).sort(), [...methods].sort());
  for (const [method, steps] of Object.entries(file.tutorials)) {
    assert.ok(steps.length >= 5 && steps.length <= 8, method);
    for (const step of steps) {
      assert.ok(step.picture.startsWith('tutorial_'));
      for (const lang of LANGUAGES) {
        const text = texts[lang][`${method}.${step.id}`];
        assert.ok(text && text.length <= MAX_TEXT_LENGTH, `${lang} ${method}.${step.id}`);
      }
    }
  }
});

test('the methods are listed basic first, then advanced, as the ADR says', () => {
  const tier = Object.fromEntries(vocabulary.brew.methods.map((m) => [m.id, m.tier]));
  const order = Object.keys(file.tutorials).map((m) => tier[m]);
  assert.deepEqual(order, [...order].sort((a, b) => (a === b ? 0 : a === 'basic' ? -1 : 1)));
});

test('texts carry no brand name and no link', () => {
  const banned = /nespresso|bialetti|hario|delonghi|de'longhi|jura|siemens|bosch|melitta|bodum|http|www\.|@/i;
  for (const lang of LANGUAGES) for (const [key, text] of Object.entries(texts[lang])) assert.ok(!banned.test(text), `${lang} ${key}`);
});

test('the texts file is fixed content: not in the API and not in any vocabulary version', () => {
  const api = readFileSync(new URL('../openapi.yaml', import.meta.url), 'utf8');
  assert.ok(!api.includes('tutorial'));
  for (const version of listVersions()) assert.ok(!JSON.stringify(loadVocabulary(version)).includes('tutorial'));
});

test('numbers are read with a decimal point or comma', () => {
  assert.deepEqual(numbersIn('18 bis 21,5 g, 27.5 and 90 °C'), [18, 21.5, 27.5, 90]);
});

test('the lint fails: missing method, step count, picture, missing or long text, stray number, no safety line, orphan text', () => {
  let f = structuredClone(file);
  delete f.tutorials.v60;
  assert.match(run(f).join('\n'), /method v60 has no tutorial/);
  f = structuredClone(file);
  f.tutorials.v60 = f.tutorials.v60.slice(0, 3);
  assert.match(run(f).join('\n'), /v60: 3 steps/);
  f = structuredClone(file);
  f.tutorials.v60[0].picture = 'Tutorial V60';
  assert.match(run(f).join('\n'), /picture name is missing or has a bad pattern/);
  f = structuredClone(file);
  f.tutorials.v60[1].picture = f.tutorials.v60[0].picture;
  assert.match(run(f).join('\n'), /is used twice/);
  let t = structuredClone(texts);
  delete t.de['v60.serve'];
  assert.match(run(file, t).join('\n'), /v60\.serve: no de text/);
  t = structuredClone(texts);
  t.en['v60.serve'] = 'x'.repeat(MAX_TEXT_LENGTH + 1);
  assert.match(run(file, t).join('\n'), /the limit is 160/);
  t = structuredClone(texts);
  t.en['v60.serve'] = 'Pour 77 g of water.';
  assert.match(run(file, t).join('\n'), /the number 77/);
  t = structuredClone(texts);
  t.de['v60.orphan'] = 'Text';
  assert.match(run(file, t).join('\n'), /belongs to no step/);
  f = structuredClone(file);
  for (const s of f.tutorials.espresso) s.safety = false;
  assert.match(run(f).join('\n'), /espresso: no step has a safety line/);
  f = structuredClone(file);
  f.tutorials.cold_brew[0].safety = true;
  assert.match(run(f).join('\n'), /cold_brew: uses no hot water/);
});

test('machine methods have no numbers at all (the wheels are not a recipe)', () => {
  for (const method of ['fully_automatic', 'pod_machine']) {
    for (const lang of LANGUAGES) {
      for (const [key, text] of Object.entries(texts[lang])) {
        if (key.startsWith(`${method}.`)) assert.deepEqual(numbersIn(text), [], key);
      }
    }
  }
});
