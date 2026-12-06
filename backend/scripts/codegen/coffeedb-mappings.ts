// Writes the source of src/generated/coffeedb-mappings.ts (M7-T22; ADR 0053
// point 5): the tables of contracts/mappings/coffeedb/v1 that turn CoffeeDB's
// process, roast level, variety and origin country ids into vocabulary ids for
// a catalogue coffee's prefill_attributes, and the English names of the
// roaster countries that are in the vocabulary (RoasterCountry.label, from
// contracts/i18n/en.json). Only mapped entries are written: `unmapped` is left
// out, so a value without a target gives no attribute. The tables, their
// schemas and the check that every target exists in the named vocabulary
// version are the contract's (contracts/test/mappings.test.mjs); this
// generator re-checks the shape and fails on anything unexpected, so a broken
// file never becomes code. Tasting-note keywords and the reference-id
// snapshot are not read (no prefill uses them).
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

export class MappingGenerationError extends Error {
  public override readonly name = 'MappingGenerationError';
}

function fail(message: string): never {
  throw new MappingGenerationError(message);
}

type JsonObject = Record<string, unknown>;

function isObject(value: unknown): value is JsonObject {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

const TARGET = /^[a-z][a-z0-9]*(_[a-z0-9]+)*$/;
const UNMAPPED = 'unmapped';

/** The kinds this generator reads, by file name, with the form of their source ids. */
const KINDS = {
  processes: /^[a-z0-9][a-z0-9-]{0,63}$/,
  roast_levels: /^[a-z0-9][a-z0-9-]{0,63}$/,
  varieties: /^[a-z0-9][a-z0-9-]{0,63}$/,
  countries: /^[a-z]{2}$/,
} as const;

type Kind = keyof typeof KINDS;

interface Table {
  readonly version: number;
  readonly vocabularyVersion: number;
  /** Source id to vocabulary id, mapped entries only, sorted by source id. */
  readonly entries: readonly (readonly [string, string])[];
}

function readTable(dir: string, kind: Kind): Table {
  const file = `${kind}.json`;
  let parsed: unknown;
  try {
    parsed = JSON.parse(readFileSync(join(dir, file), 'utf8'));
  } catch {
    fail(`${file}: cannot be read as JSON`);
  }
  if (!isObject(parsed)) fail(`${file}: not an object`);
  const { version, vocabulary_version: vocabularyVersion, mappings } = parsed;
  if (typeof version !== 'number' || !Number.isSafeInteger(version) || version < 1) fail(`${file}: version`);
  if (typeof vocabularyVersion !== 'number' || !Number.isSafeInteger(vocabularyVersion) || vocabularyVersion < 1) fail(`${file}: vocabulary_version`);
  if (!Array.isArray(mappings)) fail(`${file}: mappings is not a list`);
  const seen = new Set<string>();
  const entries: [string, string][] = [];
  for (const mapping of mappings) {
    if (!isObject(mapping)) fail(`${file}: a mapping is not an object`);
    const { source_id: source, target_id: target } = mapping;
    if (typeof source !== 'string' || !KINDS[kind].test(source)) fail(`${file}: a source id has the wrong form`);
    if (typeof target !== 'string' || !TARGET.test(target)) fail(`${file}: a target id has the wrong form`);
    if (seen.has(source)) fail(`${file}: ${source} is mapped twice`);
    seen.add(source);
    if (target !== UNMAPPED) entries.push([source, target]);
  }
  entries.sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  return { version, vocabularyVersion, entries };
}

/** The English origin labels of contracts/i18n/en.json. */
function originLabels(i18nFile: string): ReadonlyMap<string, string> {
  let parsed: unknown;
  try {
    parsed = JSON.parse(readFileSync(i18nFile, 'utf8'));
  } catch {
    fail('i18n/en.json: cannot be read as JSON');
  }
  if (!isObject(parsed) || parsed.language !== 'en' || !isObject(parsed.labels) || !isObject(parsed.labels.origins)) fail('i18n/en.json: no English origin labels');
  const labels = new Map<string, string>();
  for (const [id, label] of Object.entries(parsed.labels.origins)) {
    if (typeof label !== 'string' || label.length === 0 || label.length > 100) fail(`i18n/en.json: origin ${id} has no usable label`);
    labels.set(id, label);
  }
  return labels;
}

function mapSource(name: string, doc: string, entries: readonly (readonly [string, string])[]): string {
  const lines = entries.map(([source, target]) => `  [${JSON.stringify(source)}, ${JSON.stringify(target)}],`);
  return [`/** ${doc} */`, `export const ${name}: ReadonlyMap<string, string> = new Map([`, ...lines, ']);', ''].join('\n');
}

/** The generated source for the mapping tables in `dir` (contracts/mappings/coffeedb/v<N>) and the English labels in `i18nFile`. */
export function generateCoffeeDbMappingsFromDir(dir: string, i18nFile: string): string {
  const tables = {
    processes: readTable(dir, 'processes'),
    roast_levels: readTable(dir, 'roast_levels'),
    varieties: readTable(dir, 'varieties'),
    countries: readTable(dir, 'countries'),
  };
  const all = Object.values(tables);
  const first = tables.processes;
  if (all.some((table) => table.version !== first.version || table.vocabularyVersion !== first.vocabularyVersion)) {
    fail('the mapping tables name different versions');
  }
  const labels = originLabels(i18nFile);
  const countryLabels = tables.countries.entries.map(([code, origin]): [string, string] => [code, labels.get(origin) ?? fail(`country ${code}: origin ${origin} has no English label`)]);
  return [
    '// Generated by backend/scripts/generate-contract.ts from contracts/mappings/coffeedb/v1',
    '// and the English origin labels of contracts/i18n/en.json. Do not edit. Change the',
    '// contract, then run `npm run generate` in backend/.',
    '',
    '/** The version of the mapping tables. */',
    `export const COFFEEDB_MAPPING_VERSION = ${String(first.version)};`,
    '/** The vocabulary version every target id below belongs to (CatalogueCoffee.vocabulary_version). */',
    `export const COFFEEDB_MAPPING_VOCABULARY_VERSION = ${String(first.vocabularyVersion)};`,
    '',
    mapSource('COFFEEDB_PROCESSES', 'CoffeeDB process id to vocabulary `processes` id; unmapped ids are absent.', tables.processes.entries),
    mapSource('COFFEEDB_ROAST_LEVELS', 'CoffeeDB roast level to vocabulary `roast_levels` id; unmapped ids are absent.', tables.roast_levels.entries),
    mapSource('COFFEEDB_VARIETIES', 'CoffeeDB variety id to vocabulary `varieties` id; unmapped ids are absent.', tables.varieties.entries),
    mapSource('COFFEEDB_ORIGINS', 'ISO 3166-1 alpha-2 code (lower case) to vocabulary `origins` id; unmapped codes are absent.', tables.countries.entries),
    mapSource('COFFEEDB_COUNTRY_LABELS', 'ISO code (lower case) to our English name of the country, for the codes that map to an origin.', countryLabels),
  ].join('\n');
}
