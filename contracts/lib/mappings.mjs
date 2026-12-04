// Loading and checking of the CoffeeDB mapping tables (ADR 0053 point 5, task
// M7-T19). Files live in mappings/coffeedb/v<N>/, outside the vocabulary: they
// define no list, they only point from CoffeeDB's reference ids to ids of the
// vocabulary version each file names. Every check returns a list of problem
// strings.

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import Ajv2020 from 'ajv/dist/2020.js';
import { CONTRACTS_DIR } from './vocabulary.mjs';

export const COFFEEDB_MAPPINGS_DIR = join(CONTRACTS_DIR, 'mappings', 'coffeedb');
export const COFFEEDB_MAPPING_VERSION = 1;
export const UNMAPPED = 'unmapped';

/** The four id-to-id tables, each named like its list in the snapshot. */
export const ID_MAPS = ['processes', 'varieties', 'countries', 'roast_levels'];
export const MAPPING_FILES = [...ID_MAPS, 'flavour_keywords', 'source_ids'];

/** Catch-all ids of the vocabulary. A table never points at one: a source id
 * without an equivalent is `unmapped` and dropped, never guessed. */
export const NEVER_TARGETS = ['blend', 'other', 'unknown'];

const readJson = (path) => JSON.parse(readFileSync(path, 'utf8'));

/** `{ <file>: content }` of one mapping version. */
export function loadMappings(version = COFFEEDB_MAPPING_VERSION, dir = COFFEEDB_MAPPINGS_DIR) {
  return Object.fromEntries(MAPPING_FILES.map((name) => [name, readJson(join(dir, `v${version}`, `${name}.json`))]));
}

export function loadMappingSchemas(dir = COFFEEDB_MAPPINGS_DIR) {
  return Object.fromEntries(MAPPING_FILES.map((name) => [name, readJson(join(dir, 'schema', `${name}.schema.json`))]));
}

export function validateMapping(name, content, schema) {
  const ajv = new Ajv2020({ allErrors: true, strict: true });
  const check = ajv.compile(schema);
  if (check(content)) return [];
  return check.errors.map((error) => `${name}.json: ${error.instancePath || '/'} ${error.message}`);
}

/** The vocabulary ids a table may point at. Countries: entries of `origins`
 * that are countries, so no region (an entry with a parent `country`). */
export function allowedTargets(name, vocabulary) {
  const entries = {
    processes: () => vocabulary.bean.processes,
    varieties: () => vocabulary.bean.varieties,
    countries: () => vocabulary.bean.origins.filter((entry) => entry.country === undefined),
    roast_levels: () => vocabulary.bean.roast_levels,
    flavour_keywords: () => vocabulary.flavour_notes.flavour_categories,
  }[name]();
  return new Set(entries.map((entry) => entry.id).filter((id) => !NEVER_TARGETS.includes(id)));
}

function duplicates(values) {
  const seen = new Set();
  const found = new Set();
  for (const value of values) (seen.has(value) ? found : seen).add(value);
  return [...found];
}

/** An id table against the snapshot and the vocabulary: every snapshot id has
 * exactly one row, no row has another source id, every target exists. */
export function checkIdMap(name, content, snapshot, vocabulary) {
  const problems = [];
  const sources = content.mappings.map((row) => row.source_id);
  for (const id of duplicates(sources)) problems.push(`${name}: ${id} is mapped twice`);
  const mapped = new Set(sources);
  const known = new Set(snapshot[name]);
  for (const id of known) {
    if (!mapped.has(id)) problems.push(`${name}: snapshot id ${id} is neither mapped nor unmapped`);
  }
  for (const id of mapped) {
    if (!known.has(id)) problems.push(`${name}: ${id} is not in the snapshot`);
  }
  const targets = allowedTargets(name, vocabulary);
  for (const { source_id: source, target_id: target } of content.mappings) {
    if (target !== UNMAPPED && !targets.has(target)) {
      problems.push(`${name}: ${source} points at ${target}, which is not an allowed target of vocabulary v${content.vocabulary_version}`);
    }
  }
  return problems;
}

/** The snapshot lists hold no id twice. */
export function checkSnapshot(snapshot) {
  return ID_MAPS.flatMap((name) => duplicates(snapshot[name]).map((id) => `source_ids: ${name} lists ${id} twice`));
}

/** Keywords: no duplicate, lowercase words separated by single spaces, every
 * target a flavour category, and every category has at least one keyword. */
export function checkKeywords(content, vocabulary) {
  const problems = [];
  const keywords = content.keywords.map((row) => row.keyword);
  for (const keyword of duplicates(keywords)) problems.push(`flavour_keywords: ${keyword} is listed twice`);
  for (const keyword of keywords) {
    if (keyword !== keyword.normalize('NFC').toLowerCase() || !/^\p{L}+( \p{L}+){0,2}$/u.test(keyword)) {
      problems.push(`flavour_keywords: "${keyword}" is not a lowercase word or short phrase`);
    }
  }
  const targets = allowedTargets('flavour_keywords', vocabulary);
  for (const { keyword, target_id: target } of content.keywords) {
    if (!targets.has(target)) problems.push(`flavour_keywords: ${keyword} points at ${target}, not a flavour category`);
  }
  const used = new Set(content.keywords.map((row) => row.target_id));
  for (const category of targets) {
    if (!used.has(category)) problems.push(`flavour_keywords: category ${category} has no keyword`);
  }
  return problems;
}
