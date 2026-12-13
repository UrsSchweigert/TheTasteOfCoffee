import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { MAX_TEXT_LENGTH, checkTutorials, loadRecipes, loadTutorialTexts, loadTutorials, numberProblems, numberWordProblems, numbersIn, SAFETY_WORDS, gramField } from '../lib/tutorials.mjs';
import { REVIEW_FILE, loadEnglishMethodLabels, renderReview } from '../lib/tutorial-review.mjs';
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

test('the texts file is fixed content: not in any vocabulary version, and no step text in the API', () => {
  const api = readFileSync(new URL('../openapi.yaml', import.meta.url), 'utf8');
  // Since 0.34.0 (ADR 0092) the app API serves the operator's texts, but never the shipped seed file's.
  for (const text of Object.values(texts.en).slice(0, 5)) assert.ok(!api.includes(text));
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
  t.en['v60.serve'] = 'Pour 77 to 78 g of water.';
  assert.match(run(file, t).join('\n'), /not inside the 10th to 90th percentile/);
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

test('numbers only stand in ranges inside p10 to p90 of the method, in the right unit', () => {
  assert.deepEqual(numberProblems('Add 13 to 30 g of coffee.', 'v60', recipes), []);
  assert.deepEqual(numberProblems('Heat water to between 90 and 100 °C.', 'v60', recipes), []);
  assert.deepEqual(numberProblems('Wait 5 bis 10 Minuten.', 'french_press', recipes), []);
  assert.match(numberProblems('Add 12 to 30 g of coffee.', 'v60', recipes).join(), /not inside/);
  assert.match(numberProblems('Add 13 to 31 g of coffee.', 'v60', recipes).join(), /not inside/);
  assert.match(numberProblems('Wait 3 to 5 minutes.', 'chemex', recipes).join(), /not inside/);
  assert.deepEqual(numberProblems('Wait 130 to 240 seconds.', 'v60', recipes), []);
  assert.match(numberProblems('Wait 130 to 240 g of coffee.', 'v60', recipes).join(), /not inside/);
  assert.match(numberProblems('Use 20 g of coffee.', 'v60', recipes).join(), /not part of a range/);
  assert.match(numberProblems('Add 5 to 6 g of coffee.', 'cold_brew', recipes).join(), /not inside/);
  assert.match(numberProblems('Add 18 to 18 g of coffee.', 'espresso', recipes).join(), /not inside/);
});

test('the en and de texts name the same ranges', () => {
  const t = structuredClone(texts);
  t.de['v60.add_coffee'] = t.de['v60.add_coffee'].replace('13 bis 30', '14 bis 30');
  assert.match(run(file, t).join('\n'), /ranges in the en and de texts differ/);
});

test('the safety flag means the text carries a safety line: both texts name heat, steam, flame, hot or pressure', () => {
  assert.ok(Object.values(file.tutorials).flat().some((s) => s.safety));
  const f = structuredClone(file);
  f.tutorials.v60.find((s) => s.id === 'serve').safety = true;
  assert.match(run(f).join('\n'), /flagged as a safety step, but the en text has no/);
  assert.equal(file.tutorials.moka_pot.find((s) => s.id === 'cool_base').safety, true);
  assert.match(texts.en['moka_pot.cool_base'], /Do not unscrew the pot while it is hot\./);
});

test('the siphon texts warn about a wet bulb, and no text says foil side up', () => {
  for (const key of ['siphon.fill_lower', 'siphon.heat_up']) assert.match(`${texts.en[key]} ${texts.de[key]}`, /dry|trocken/);
  for (const lang of LANGUAGES) for (const text of Object.values(texts[lang])) assert.ok(!/foil|Folie/i.test(text));
});

test('docs/design/tutorial-texts-for-review.md is the generated reading list and is up to date', () => {
  const expected = renderReview(file, texts, loadEnglishMethodLabels());
  assert.equal(readFileSync(REVIEW_FILE, 'utf8'), expected, 'run: node contracts/bin/tutorial-review.mjs');
});

test('a gram range must say coffee or water, and is measured against that field', () => {
  assert.equal(gramField(' of ground coffee through'), 'dose_g');
  assert.equal(gramField(' of cold water into'), 'water_g');
  assert.equal(gramField(' in the cup, after'), 'water_g');
  assert.equal(gramField(' Wasser'), 'water_g');
  assert.equal(gramField(' of something'), null);
  assert.match(numberProblems('Add 14 to 24 g of something.', 'aeropress', recipes).join(), /coffee or water/);
  // 14 to 24 g fits the aeropress dose but not its water (158.4 to 397)
  assert.match(numberProblems('Pour 14 to 24 g of water.', 'aeropress', recipes).join(), /not inside/);
  assert.deepEqual(numberProblems('Pour 200 to 390 g of water.', 'aeropress', recipes), []);
});

test('safety words are whole words, in English and German', () => {
  assert.ok(SAFETY_WORDS.en.test('The jug is hot.'));
  assert.ok(!SAFETY_WORDS.en.test('Add a ghost of whotever.'));
  assert.ok(!SAFETY_WORDS.en.test('A hotel and a reheated pot.'));
  assert.ok(SAFETY_WORDS.de.test('Der Kaffee ist heiß.') && SAFETY_WORDS.de.test('mit heißem Wasser'));
  assert.ok(!SAFETY_WORDS.de.test('Die Verdrückung und das Gedruckte.'));
});

test('a flagged line that says there is no hazard is refused', () => {
  const f = structuredClone(file);
  f.tutorials.cold_brew[2].safety = true;
  const out = run(f).join('\n');
  assert.match(out, /cold_brew\.add_water: flagged as a safety step, but the en text says there is no hazard/);
  assert.match(out, /cold_brew\.add_water: flagged as a safety step, but the de text says there is no hazard/);
});

test('number words are refused except two fixed phrases', () => {
  assert.deepEqual(numberWordProblems('Pour in two or three rounds.', 'en'), []);
  assert.deepEqual(numberWordProblems('Die dicke Seite mit drei Lagen.', 'de'), []);
  assert.match(numberWordProblems('Add twenty grams.', 'en').join(), /twenty/);
  assert.match(numberWordProblems('Wait three minutes.', 'en').join(), /three/);
  assert.match(numberWordProblems('Warte zehn Minuten.', 'de').join(), /zehn/);
  assert.deepEqual(numberWordProblems('Achte darauf, dass alles nass wird.', 'de'), []);
  const t = structuredClone(texts);
  t.en['v60.serve'] = 'Wait five more moments.';
  assert.match(run(file, t).join('\n'), /number word "five"/);
});

test('the safety lines of the reviewed cases', () => {
  assert.match(texts.en['cold_brew.add_water'], /Pour all the cold water of your recipe over the coffee and make sure every bit is wet/);
  assert.ok(!/all of it is wet/.test(texts.en['cold_brew.add_water']));
  assert.ok(!numbersIn(texts.en['french_press.add_coffee'] + texts.en['french_press.pour_water']).length);
});
