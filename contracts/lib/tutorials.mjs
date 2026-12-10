// Lint of the tutorial reference files (ADR 0082, task M10-T2).
// `reference/tutorials.v1.json` holds ids and picture names; `reference/tutorial-texts.v1.json`
// holds the step texts, en and de. Both are fixed content shipped with the app: never typed by
// a user and never an API field (invariant 1). They define no vocabulary list.
// Every check returns a list of problem strings.

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { CONTRACTS_DIR, ID_PATTERN, LANGUAGES, listVersions } from './vocabulary.mjs';

export const TUTORIALS_FILE = join(CONTRACTS_DIR, 'reference', 'tutorials.v1.json');
export const TUTORIAL_TEXTS_FILE = join(CONTRACTS_DIR, 'reference', 'tutorial-texts.v1.json');
export const RECIPES_FILE = join(CONTRACTS_DIR, 'reference', 'recipes.v1.json');
/** ADR 0082 point 3: at most two short sentences. */
export const MAX_TEXT_LENGTH = 160;
export const MIN_STEPS = 5;
export const MAX_STEPS = 8;
/** Methods that use no hot water and no steam, so a safety line is not required. */
export const NO_HOT_WATER_METHODS = ['cold_brew'];
export const PICTURE_PATTERN = /^tutorial_[a-z0-9]+(_[a-z0-9]+)*$/;

export const loadTutorials = (path = TUTORIALS_FILE) => JSON.parse(readFileSync(path, 'utf8'));
export const loadTutorialTexts = (path = TUTORIAL_TEXTS_FILE) => JSON.parse(readFileSync(path, 'utf8'));
export const loadRecipes = (path = RECIPES_FILE) => JSON.parse(readFileSync(path, 'utf8'));

/** The numbers a method's texts may contain: the vocabulary ranges and the reference recipe ranges. */
export function allowedNumbers(method, vocabulary, recipes) {
  const allowed = new Set();
  for (const range of Object.values(vocabulary.brew.ranges)) {
    allowed.add(range.minimum);
    allowed.add(range.maximum);
  }
  const typical = recipes.typical_ranges?.[method];
  if (typical) {
    for (const value of Object.values(typical)) {
      if (value && typeof value === 'object') for (const n of Object.values(value)) allowed.add(n);
    }
  }
  return allowed;
}

/** Numbers written in a text; a decimal comma (German) counts as a point. */
export const numbersIn = (text) => (text.match(/\d+(?:[.,]\d+)?/g) ?? []).map((n) => Number(n.replace(',', '.')));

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
    const allowed = allowedNumbers(method, vocabulary, recipes);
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
      for (const lang of LANGUAGES) {
        const text = texts[lang][where];
        if (typeof text !== 'string' || text.trim() === '') { problems.push(`${where}: no ${lang} text`); continue; }
        if (text.length > MAX_TEXT_LENGTH) problems.push(`${where}: ${lang} text has ${text.length} characters, the limit is ${MAX_TEXT_LENGTH}`);
        if (text !== text.trim() || /\s{2,}|[\r\n\t]/.test(text)) problems.push(`${where}: ${lang} text has stray white space`);
        for (const n of numbersIn(text)) if (!allowed.has(n)) problems.push(`${where}: ${lang} text has the number ${n}, which no range of the vocabulary or the reference recipes contains for ${method}`);
      }
    }
    if (safety === 0 && !NO_HOT_WATER_METHODS.includes(method)) problems.push(`${method}: no step has a safety line`);
    if (safety > 0 && NO_HOT_WATER_METHODS.includes(method)) problems.push(`${method}: uses no hot water, so no safety step is expected`);
  }
  for (const lang of LANGUAGES) for (const key of Object.keys(texts[lang])) if (!keys.has(key)) problems.push(`texts ${lang}: ${key} belongs to no step`);
  return problems;
}
