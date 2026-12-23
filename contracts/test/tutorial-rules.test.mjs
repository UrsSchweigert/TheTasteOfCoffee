import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { CONTRACTS_DIR } from '../lib/vocabulary.mjs';
import { checkAuditLists, checkAuditSuccession, loadAudit, loadAuditSchema, validateAudit } from '../lib/admin.mjs';
import {
  checkStepTexts, checkTutorialText, compileRules, formChecks, reasonIds,
} from '../lib/tutorial-check.mjs';
import { COMPILED_RULES, RULES, checkTutorials, loadRecipes, loadTutorialRules, loadTutorialTexts, loadTutorials } from '../lib/tutorials.mjs';
import { loadVocabulary } from '../lib/vocabulary.mjs';

const recipes = loadRecipes();
const fixtures = JSON.parse(readFileSync(new URL('./fixtures/tutorial-text-cases.v1.json', import.meta.url), 'utf8'));
const read = (...parts) => readFileSync(join(CONTRACTS_DIR, ...parts), 'utf8');

test('the rules file holds the limit, the forbidden patterns, the number shape and the safety words (ADR 0092 point 4)', () => {
  assert.equal(RULES.kind, 'tutorial_rules');
  assert.equal(RULES.version, 1);
  assert.equal(RULES.max_length, 160);
  assert.deepEqual(RULES.forbidden_patterns, ['://', 'www.', '@', '<', '>']);
  assert.deepEqual(RULES.numbers.joiners, ['to', 'bis', 'and', 'und']);
  assert.deepEqual(Object.keys(RULES.numbers.units), ['g', '°C', 'seconds', 'Sekunden', 'minutes', 'Minuten']);
  assert.deepEqual(Object.keys(RULES.safety.words), ['en', 'de']);
  assert.ok(RULES.safety.words.en.whole.includes('hot') && RULES.safety.words.de.prefix.includes('heiß'));
  assert.deepEqual(loadTutorialRules(), RULES);
});

test('the reason ids are pinned and unique snake_case ids', () => {
  assert.deepEqual(RULES.reasons, [
    'empty', 'too_long', 'not_nfc', 'not_trimmed', 'stray_space', 'line_break', 'control_character', 'bidi_control', 'forbidden_pattern',
    'number_shape', 'number_range', 'number_unit_unclear', 'number_word', 'ranges_differ', 'safety_word_missing', 'safety_negated',
  ]);
  assert.equal(new Set(RULES.reasons).size, RULES.reasons.length);
});

test('no limit and no word list is left in the code: the lint and the checker read the rules file', () => {
  const code = `${read('lib', 'tutorials.mjs')}\n${read('lib', 'tutorial-check.mjs')}`;
  for (const needle of ['160', 'heiß', 'dampf', 'Sekunden', 'Minuten', 'zwanzig', 'twenty', 'kaffee', '://', 'www.', 'cold_brew', 'hot|', 'hitze']) {
    assert.ok(!code.includes(needle), `the code holds ${JSON.stringify(needle)}`);
  }
});

test('the shared checker is pure: it imports nothing and touches no file or network', () => {
  const code = read('lib', 'tutorial-check.mjs');
  assert.ok(!/^\s*import\s/m.test(code), 'no import');
  assert.ok(!/\b(?:require|fetch|readFileSync|process|node:)/.test(code));
});

test('every reason a check can return is in the rules file, and every reason of the rules file is used by a fixture', () => {
  const used = new Set();
  for (const c of fixtures.cases) c.reasons.forEach((r) => used.add(r));
  for (const p of fixtures.pairs) [...p.en_reasons, ...p.de_reasons, ...p.pair_reasons].forEach((r) => used.add(r));
  assert.deepEqual(RULES.reasons.filter((r) => !used.has(r)), [], 'a reason without a fixture');
  for (const r of used) assert.ok(RULES.reasons.includes(r), r);
});

test('the fixture file gives the same reason ids from the shared checker (also the file of the backend and page tests)', () => {
  assert.equal(fixtures.kind, 'tutorial_text_cases');
  for (const c of fixtures.cases) {
    const problems = checkTutorialText(c.text, { lang: c.lang, method: c.method, safety: c.safety }, COMPILED_RULES, recipes.typical_ranges[c.method]);
    assert.deepEqual(reasonIds(problems, COMPILED_RULES), c.reasons, c.name);
    for (const p of problems) assert.ok(typeof p.message === 'string' && p.message.length > 0, c.name);
  }
  for (const p of fixtures.pairs) {
    const result = checkStepTexts({ en: p.en, de: p.de }, { method: p.method, safety: p.safety }, COMPILED_RULES, recipes.typical_ranges[p.method]);
    assert.deepEqual(reasonIds(result.en, COMPILED_RULES), p.en_reasons, `${p.name} en`);
    assert.deepEqual(reasonIds(result.de, COMPILED_RULES), p.de_reasons, `${p.name} de`);
    assert.deepEqual(reasonIds(result.pair, COMPILED_RULES), p.pair_reasons, `${p.name} pair`);
  }
});

test('the fixture file covers the cases of the task: long, link, line break, control character, range, safety in both languages, empty language', () => {
  const names = fixtures.cases.map((c) => c.name).join('\n');
  for (const part of ['too long', 'link', 'line break', 'control character', 'below the typical range', 'safety word (en)', 'safety word (de)']) assert.ok(names.includes(part), part);
  assert.ok(fixtures.pairs.some((p) => p.name === 'an empty language'));
});

test('the checker does not read the typed text as anything but text: a text is never changed, only refused', () => {
  const text = ' Pour\u0007  slowly. ';
  assert.deepEqual(reasonIds(formChecks(text, COMPILED_RULES), COMPILED_RULES), ['not_trimmed', 'stray_space', 'control_character'].sort((a, b) => RULES.reasons.indexOf(a) - RULES.reasons.indexOf(b)));
});

test('a changed rules file changes the checker (the limit is read, not copied)', () => {
  const rules = structuredClone(RULES);
  rules.max_length = 10;
  const compiled = compileRules(rules);
  assert.deepEqual(reasonIds(formChecks('a'.repeat(11), compiled), compiled), ['too_long']);
  assert.deepEqual(reasonIds(formChecks('a'.repeat(11), COMPILED_RULES), COMPILED_RULES), []);
});

test('the lint of the shipped files still passes and uses the rules file', () => {
  const file = loadTutorials();
  const texts = loadTutorialTexts();
  assert.deepEqual(checkTutorials(file, texts, loadVocabulary(file.vocabulary_version), recipes), []);
  const broken = structuredClone(texts);
  broken.en['v60.serve'] = 'See https://example.org';
  assert.match(checkTutorials(file, broken, loadVocabulary(file.vocabulary_version), recipes).join('\n'), /"\/\/".*not allowed|"?:\/\/"?/);
});

// ==== audit/v6 (ADR 0092 point 2, task M10-T11) ====

const sha = (version) => createHash('sha256').update(readFileSync(join(CONTRACTS_DIR, 'audit', `v${version}`, 'audit.json'))).digest('hex');
const ids = (list) => list.map((entry) => entry.id);

test('audit/v5 is untouched (hash pinned)', () => {
  assert.equal(sha(5), 'd83042446f213cd66c2fc67d887c405ce9b35fad3b410aa4c9c6bb8bb73d6e71');
});

test('audit/v7 is untouched (hash pinned since audit/v8, M12-T30)', () => {
  assert.equal(sha(7), '38e2970d692de8ba88ff3f827926674976b2791d5cda135e2c058071f8048c5e');
});

test('audit/v6 is untouched (hash pinned since audit/v7, M10-T26a)', () => {
  assert.equal(sha(6), '22e60a45ff8aad1cbec1ec42a58f177f772e0d163922b3ebc5e87b097c0b4e3f');
});

test('audit/v7 is v6 plus exactly the picture withdrawal decision (M10-T26a), v6 unchanged', () => {
  const v6 = loadAudit(6);
  const v7 = loadAudit(7);
  assert.equal(v7.version, 7);
  assert.deepEqual(validateAudit(v7, loadAuditSchema()), []);
  assert.deepEqual(checkAuditSuccession(v6, v7), []);
  assert.deepEqual(checkAuditLists(v7), []);
  const added = {};
  for (const [name, list] of Object.entries(v7.lists)) {
    const extra = ids(list).filter((id) => !ids(v6.lists[name] ?? []).includes(id));
    if (extra.length) added[name] = extra;
  }
  assert.deepEqual(added, { decisions: ['tutorial_picture_withdrawn'] });
  for (const [name, list] of Object.entries(v6.lists)) assert.deepEqual(v7.lists[name].slice(0, list.length), list, name);
  assert.equal(Object.keys(v7.lists).length, Object.keys(v6.lists).length);
});

test('audit/v6 is v5 plus exactly the tutorial ids, v1 to v5 unchanged', () => {
  const v5 = loadAudit(5);
  const v6 = loadAudit(6);
  assert.equal(v6.version, 6);
  assert.deepEqual(validateAudit(v6, loadAuditSchema()), []);
  assert.deepEqual(checkAuditSuccession(v5, v6), []);
  assert.deepEqual(checkAuditLists(v6), []);
  const added = {};
  for (const [name, list] of Object.entries(v6.lists)) {
    const extra = ids(list).filter((id) => !ids(v5.lists[name] ?? []).includes(id));
    if (extra.length) added[name] = extra;
  }
  assert.deepEqual(added, {
    processes: ['tutorials'],
    subject_kinds: ['tutorial_method'],
    decisions: ['tutorial_draft_saved', 'tutorial_photo_set', 'tutorial_photo_removed', 'tutorial_draft_discarded', 'tutorial_published'],
  });
  for (const [name, list] of Object.entries(v5.lists)) assert.deepEqual(v6.lists[name].slice(0, list.length), list, name);
  // Ids only: no list holds a text, a label or a limit.
  assert.ok(!/"(?:text|label|limit)"/.test(JSON.stringify(v6)));
});

test('audit/v8 is v7 plus exactly the editorial list ids (M12-T30), v7 unchanged', () => {
  const v7 = loadAudit(7);
  const v8 = loadAudit(8);
  assert.equal(v8.version, 8);
  assert.deepEqual(validateAudit(v8, loadAuditSchema()), []);
  assert.deepEqual(checkAuditSuccession(v7, v8), []);
  assert.deepEqual(checkAuditLists(v8), []);
  const added = {};
  for (const [name, list] of Object.entries(v8.lists)) {
    const extra = ids(list).filter((id) => !ids(v7.lists[name] ?? []).includes(id));
    if (extra.length) added[name] = extra;
  }
  assert.deepEqual(added, {
    subject_kinds: ['editorial_list'],
    decisions: ['editorial_list_saved', 'editorial_list_published', 'editorial_list_unpublished'],
  });
});
