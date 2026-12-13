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

/** Words that make a line a safety line: hot, steam, flame, heat or pressure (en, de). Whole words; German words may be inflected. */
export const SAFETY_WORDS = {
  en: /\b(?:hot|steam|flames?|heat|heater|boil|boils|boiling|burn|burns|pressure|squirts?)\b/i,
  de: /(?<![\p{L}])(?:heiß\p{L}*|dampf\p{L}*|flamme\p{L}*|hitze|brenner\p{L}*|verbrenn\p{L}*|koch\p{L}*|druck\p{L}*|spritz\p{L}*)/iu,
};
/** A safety line that says there is no hazard is refused. */
export const NEGATED_SAFETY = {
  en: /\b(?:no|without|never) (?:hot|heat|steam|flame|pressure)\b|\bnot hot\b/i,
  de: /(?<![\p{L}])(?:kein\p{L}*|ohne) (?:wärme|hitze|dampf|flamme|heiß\p{L}*|druck)|nicht heiß/iu,
};

/** Number words are refused (write a digit range), except these exact phrases. */
export const NUMBER_WORD_ALLOW_LIST = ['two or three rounds', 'three layers', 'zwei oder drei Runden', 'drei Lagen'];
const NUMBER_WORDS = {
  en: ['one hundred', 'hundred', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve', 'twenty', 'thirty', 'forty', 'fifty', 'sixty'],
  de: ['hundert', 'zwei', 'drei', 'vier', 'fünf', 'sechs', 'sieben', 'acht', 'neun', 'zehn', 'elf', 'zwölf', 'zwanzig', 'dreißig', 'vierzig', 'fünfzig', 'sechzig'],
};
export function numberWordProblems(text, lang) {
  let rest = text;
  for (const phrase of NUMBER_WORD_ALLOW_LIST) rest = rest.split(phrase).join(' ');
  const out = [];
  for (const word of NUMBER_WORDS[lang]) {
    if (new RegExp(`(?<![\\p{L}])${word}(?![\\p{L}])`, 'iu').test(rest)) out.push(`the number word "${word}" is not allowed; write a range with digits, or use the allow-list`);
  }
  return out;
}

/** Words after a gram range that say what is weighed: coffee (dose_g) or water or the cup (water_g, the output of a shot). */
const COFFEE_WORDS = /(?<![\p{L}])(?:coffee|grounds|kaffee|pulver)/iu;
const WATER_WORDS = /(?<![\p{L}])(?:water|wasser|cup|tasse)/iu;
export function gramField(after) {
  const c = after.search(COFFEE_WORDS);
  const w = after.search(WATER_WORDS);
  if (c === -1 && w === -1) return null;
  if (w === -1 || (c !== -1 && c < w)) return 'dose_g';
  return 'water_g';
}

/** Unit of a written range, and the recipe fields it can be measured against (minutes are turned into seconds). */
export const UNITS = {
  g: { fields: ['dose_g', 'water_g'], factor: 1 },
  '°C': { fields: ['water_temp_c'], factor: 1 },
  seconds: { fields: ['brew_time_s'], factor: 1 },
  Sekunden: { fields: ['brew_time_s'], factor: 1 },
  minutes: { fields: ['brew_time_s'], factor: 60 },
  Minuten: { fields: ['brew_time_s'], factor: 60 },
};
const RANGE = /(\d+(?:[.,]\d+)?) (?:to|bis|and|und) (\d+(?:[.,]\d+)?) (g|°C|seconds|Sekunden|minutes|Minuten)(?![\p{L}])/gu;
const toNumber = (n) => Number(n.replace(',', '.'));

/** The ranges written in a text, as { from, to, unit }, and the digits left when they are cut out. */
export function rangesIn(text) {
  const ranges = [...text.matchAll(RANGE)].map((m) => ({ from: toNumber(m[1]), to: toNumber(m[2]), unit: m[3], after: text.slice(m.index + m[0].length, m.index + m[0].length + 40) }));
  const rest = text.replace(RANGE, '');
  return { ranges, rest };
}

/**
 * Problems of the numbers in one text. A number is only allowed inside a range
 * "<a> to <b> <unit>" with p10 <= a < b <= p90 of the matching field of the
 * reference recipes for that method. A method without such a field has no numbers.
 */
export function numberProblems(text, method, recipes) {
  const out = [];
  const { ranges, rest } = rangesIn(text);
  const typical = recipes.typical_ranges?.[method];
  for (const r of ranges) {
    const unit = UNITS[r.unit];
    const from = r.from * unit.factor;
    const to = r.to * unit.factor;
    let fields = unit.fields;
    if (r.unit === 'g') {
      const field = gramField(r.after);
      if (!field) { out.push(`the range ${r.from} to ${r.to} g does not say whether it is coffee or water`); continue; }
      fields = [field];
    }
    const fits = fields.some((field) => {
      const range = typical?.[field];
      return range && range.p10 <= from && from < to && to <= range.p90;
    });
    if (!fits) out.push(`the range ${r.from} to ${r.to} ${r.unit} is not inside the 10th to 90th percentile of the reference recipes for ${method} (${fields.join(' or ')})`);
  }
  for (const n of rest.match(/\d+(?:[.,]\d+)?/g) ?? []) out.push(`the number ${n} is not part of a range of the form "<a> to <b> <unit>"`);
  return out;
}

/** Numbers written in a text; a decimal comma (German) counts as a point. */
export const numbersIn = (text) => (text.match(/\d+(?:[.,]\d+)?/g) ?? []).map(toNumber);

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
      if (texts.en[where] && texts.de[where]) {
        const pairs = (t) => JSON.stringify(rangesIn(t).ranges.map((r) => [r.from, r.to, r.unit === 'Sekunden' ? 'seconds' : r.unit === 'Minuten' ? 'minutes' : r.unit]));
        if (pairs(texts.en[where]) !== pairs(texts.de[where])) problems.push(`${where}: the ranges in the en and de texts differ`);
      }
      for (const lang of LANGUAGES) {
        const text = texts[lang][where];
        if (typeof text !== 'string' || text.trim() === '') { problems.push(`${where}: no ${lang} text`); continue; }
        if (text.length > MAX_TEXT_LENGTH) problems.push(`${where}: ${lang} text has ${text.length} characters, the limit is ${MAX_TEXT_LENGTH}`);
        if (text !== text.trim() || /\s{2,}|[\r\n\t]/.test(text)) problems.push(`${where}: ${lang} text has stray white space`);
        for (const p of numberProblems(text, method, recipes)) problems.push(`${where}: ${lang} text: ${p}`);
        for (const p of numberWordProblems(text, lang)) problems.push(`${where}: ${lang} text: ${p}`);
        if (step.safety === true && NEGATED_SAFETY[lang].test(text)) problems.push(`${where}: flagged as a safety step, but the ${lang} text says there is no hazard`);
        if (step.safety === true && !SAFETY_WORDS[lang].test(text)) problems.push(`${where}: flagged as a safety step, but the ${lang} text has no hot, steam, flame, heat or pressure word`);
      }
    }
    if (safety === 0 && !NO_HOT_WATER_METHODS.includes(method)) problems.push(`${method}: no step has a safety line`);
    if (safety > 0 && NO_HOT_WATER_METHODS.includes(method)) problems.push(`${method}: uses no hot water, so no safety step is expected`);
  }
  for (const lang of LANGUAGES) for (const key of Object.keys(texts[lang])) if (!keys.has(key)) problems.push(`texts ${lang}: ${key} belongs to no step`);
  return problems;
}
