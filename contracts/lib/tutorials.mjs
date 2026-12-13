// Lint of the tutorial reference files (ADR 0082, task M10-T2).
// `reference/tutorials.v1.json` holds ids and picture names; `reference/tutorial-texts.v1.json`
// holds the step texts, en and de. Both are fixed content shipped with the app: never typed by
// a user and never an API field (invariant 1). They define no vocabulary list.
// Every check returns a list of problem strings.

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { CONTRACTS_DIR, ID_PATTERN, LANGUAGES, listVersions } from './vocabulary.mjs';
import {
  checkStepTexts, compileRules, gramField as gramField_, numberChecks, numberWordChecks, numbersIn, rangesIn as rangesIn_,
} from './tutorial-check.mjs';

export const TUTORIALS_FILE = join(CONTRACTS_DIR, 'reference', 'tutorials.v1.json');
export const TUTORIAL_TEXTS_FILE = join(CONTRACTS_DIR, 'reference', 'tutorial-texts.v1.json');
export const TUTORIAL_RULES_FILE = join(CONTRACTS_DIR, 'reference', 'tutorial-rules.v1.json');
export const RECIPES_FILE = join(CONTRACTS_DIR, 'reference', 'recipes.v1.json');
export const PICTURE_PATTERN = /^tutorial_[a-z0-9]+(_[a-z0-9]+)*$/;

export const loadTutorials = (path = TUTORIALS_FILE) => JSON.parse(readFileSync(path, 'utf8'));
export const loadTutorialTexts = (path = TUTORIAL_TEXTS_FILE) => JSON.parse(readFileSync(path, 'utf8'));
export const loadRecipes = (path = RECIPES_FILE) => JSON.parse(readFileSync(path, 'utf8'));
export const loadTutorialRules = (path = TUTORIAL_RULES_FILE) => JSON.parse(readFileSync(path, 'utf8'));

// Every limit and word list comes from reference/tutorial-rules.v1.json (ADR 0092 point 4); the
// checks are those of lib/tutorial-check.mjs, which the backend and the admin page share.
export const RULES = loadTutorialRules();
export const COMPILED_RULES = compileRules(RULES);
/** ADR 0082 point 3: at most two short sentences. */
export const MAX_TEXT_LENGTH = RULES.max_length;
export const MIN_STEPS = RULES.structure.min_steps;
export const MAX_STEPS = RULES.structure.max_steps;
/** Methods that use no hot water and no steam, so a safety line is not required. */
export const NO_HOT_WATER_METHODS = RULES.structure.no_hot_water_methods;
export const SAFETY_WORDS = COMPILED_RULES.safety;
export const NEGATED_SAFETY = COMPILED_RULES.negated;
export const NUMBER_WORD_ALLOW_LIST = RULES.numbers.number_word_allow_list;
export const UNITS = RULES.numbers.units;

const messages = (problems) => problems.map((p) => p.message);
export const numberWordProblems = (text, lang) => messages(numberWordChecks(text, lang, COMPILED_RULES));
export const gramField = (after) => gramField_(after, COMPILED_RULES);
export const rangesIn = (text) => rangesIn_(text, COMPILED_RULES);
export const numberProblems = (text, method, recipes) => messages(numberChecks(text, method, recipes.typical_ranges?.[method], COMPILED_RULES));
export { numbersIn };

export function checkTutorials(file, texts, vocabulary, recipes, newestVersion = Math.max(...listVersions())) {
  const problems = [];
  const methods = vocabulary.brew.methods.map((m) => m.id);
  if (file.kind !== 'tutorials') problems.push(`kind is ${file.kind}, not tutorials`);
  if (texts.kind !== 'tutorial_texts') problems.push(`texts kind is ${texts.kind}, not tutorial_texts`);
  for (const [name, f] of [['tutorials', file], ['texts', texts]]) {
    if (f.vocabulary_version !== vocabulary.brew.version) problems.push(`${name}: vocabulary_version ${f.vocabulary_version} is not ${vocabulary.brew.version}`);
    if (f.vocabulary_version !== newestVersion) problems.push(`${name}: vocabulary_version ${f.vocabulary_version} is not the newest, ${newestVersion}`);
  }
  if (!file.tutorials || typeof file.tutorials !== 'object' || Array.isArray(file.tutorials)) return [...problems, 'tutorials is missing or not an object'];
  for (const lang of LANGUAGES) if (!texts[lang] || typeof texts[lang] !== 'object') return [...problems, `texts: ${lang} is missing`];

  const keys = new Set();
  const pictures = new Set();
  for (const method of methods) if (!(method in file.tutorials)) problems.push(`method ${method} has no tutorial`);
  for (const [method, steps] of Object.entries(file.tutorials)) {
    if (!methods.includes(method)) { problems.push(`unknown method ${method}`); continue; }
    if (!Array.isArray(steps)) { problems.push(`${method}: steps is not a list`); continue; }
    if (steps.length < MIN_STEPS || steps.length > MAX_STEPS) problems.push(`${method}: ${steps.length} steps, expected ${MIN_STEPS} to ${MAX_STEPS}`);
    const ids = new Set();
    let safety = 0;
    for (const step of steps) {
      const where = `${method}.${step.id}`;
      if (!ID_PATTERN.test(step.id ?? '')) problems.push(`${where}: step id is not a snake_case id`);
      if (ids.has(step.id)) problems.push(`${where}: step listed twice`);
      ids.add(step.id);
      if (!PICTURE_PATTERN.test(step.picture ?? '')) problems.push(`${where}: picture name is missing or has a bad pattern`);
      else if (pictures.has(step.picture)) problems.push(`${where}: picture ${step.picture} is used twice`);
      pictures.add(step.picture);
      if (typeof step.safety !== 'boolean') problems.push(`${where}: safety must be true or false`);
      if (step.safety) safety += 1;
      keys.add(where);
      const typical = recipes.typical_ranges?.[method];
      const hasBoth = LANGUAGES.every((lang) => typeof texts[lang][where] === 'string' && texts[lang][where].trim() !== '');
      const checked = checkStepTexts({ en: texts.en[where], de: texts.de[where] }, { method, safety: step.safety }, COMPILED_RULES, typical);
      for (const lang of LANGUAGES) {
        for (const p of checked[lang]) problems.push(p.reason === 'empty' ? `${where}: no ${lang} text` : p.reason.startsWith('safety_') ? `${where}: ${p.message}` : `${where}: ${lang} text: ${p.message}`);
      }
      if (hasBoth) for (const p of checked.pair) problems.push(`${where}: ${p.message}`);
    }
    if (safety === 0 && !NO_HOT_WATER_METHODS.includes(method)) problems.push(`${method}: no step has a safety line`);
    if (safety > 0 && NO_HOT_WATER_METHODS.includes(method)) problems.push(`${method}: uses no hot water, so no safety step is expected`);
  }
  for (const lang of LANGUAGES) for (const key of Object.keys(texts[lang])) if (!keys.has(key)) problems.push(`texts ${lang}: ${key} belongs to no step`);
  return problems;
}
