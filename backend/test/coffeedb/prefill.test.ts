// The CoffeeDB mapping tables as generated code (M7-T22; ADR 0053 point 5) and
// what the pick flow makes of them: prefill attributes and the English country
// labels. The tables come only from contracts/mappings/coffeedb/v1 through
// `npm run generate` (check:generated); nothing here is a hand-written list.
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { MappingGenerationError, generateCoffeeDbMappingsFromDir } from '../../scripts/codegen/coffeedb-mappings.ts';
import { COFFEEDB_MAPPINGS_DIR, ENGLISH_LABELS_FILE, GENERATED_COFFEEDB_MAPPINGS_FILE, generateCoffeeDbMappingsFromContract } from '../../scripts/codegen/paths.ts';
import { countryLabel, prefillOf } from '../../src/coffeedb/prefill.ts';
import {
  COFFEEDB_COUNTRY_LABELS,
  COFFEEDB_MAPPING_VOCABULARY_VERSION,
  COFFEEDB_ORIGINS,
  COFFEEDB_PROCESSES,
  COFFEEDB_ROAST_LEVELS,
  COFFEEDB_VARIETIES,
} from '../../src/generated/coffeedb-mappings.ts';
import { BeanAttributesSchema } from '../../src/generated/contract.ts';
import { publishedVocabularies } from '../../src/generated/vocabulary.ts';

const NONE = { originCountryCode: undefined, varietyId: undefined, processId: undefined, roastLevel: undefined };

describe('the generated tables', () => {
  it('are what the generator makes from contracts/mappings/coffeedb/v1 (no drift)', () => {
    const committed = readFileSync(GENERATED_COFFEEDB_MAPPINGS_FILE, 'utf8').replace(/\r\n/g, '\n');
    expect(committed === generateCoffeeDbMappingsFromContract(), 'run `npm run generate` and commit the result').toBe(true);
  });

  it.each<[string, ReadonlyMap<string, string>, string]>([
    ['processes', COFFEEDB_PROCESSES, 'processes'],
    ['roast levels', COFFEEDB_ROAST_LEVELS, 'roast_levels'],
    ['varieties', COFFEEDB_VARIETIES, 'varieties'],
    ['countries', COFFEEDB_ORIGINS, 'origins'],
  ])('every %s target is in the mapping\'s vocabulary version, and unmapped is never a target', (_name, table, list) => {
    const ids = publishedVocabularies[COFFEEDB_MAPPING_VOCABULARY_VERSION]?.lists[list] ?? [];
    expect(table.size).toBeGreaterThan(0);
    for (const target of table.values()) {
      expect(ids).toContain(target);
      expect(target).not.toBe('unmapped');
    }
  });

  it('holds an English label for exactly the countries that map to an origin', () => {
    expect([...COFFEEDB_COUNTRY_LABELS.keys()]).toEqual([...COFFEEDB_ORIGINS.keys()]);
    const english = JSON.parse(readFileSync(ENGLISH_LABELS_FILE, 'utf8')) as { labels: { origins: Record<string, string> } };
    for (const [code, origin] of COFFEEDB_ORIGINS) expect(COFFEEDB_COUNTRY_LABELS.get(code)).toBe(english.labels.origins[origin]);
  });
});

describe('prefillOf', () => {
  it('maps each value and leaves out what does not map', () => {
    expect(prefillOf({ originCountryCode: 'et', varietyId: 'batian', processId: 'black-honey', roastLevel: 'medium-light' })).toStrictEqual({
      vocabularyVersion: COFFEEDB_MAPPING_VOCABULARY_VERSION,
      attributes: { process: 'honey', roast_level: 'medium_light', origin: 'ethiopia', variety: 'batian' },
    });
    expect(prefillOf({ originCountryCode: 'de', varietyId: 'arabica', processId: 'co-fermentation', roastLevel: 'omni' }).attributes).toStrictEqual({});
    expect(prefillOf(NONE).attributes).toStrictEqual({});
  });

  it('reads source ids case-insensitively and never matches an inherited key', () => {
    expect(prefillOf({ ...NONE, processId: 'Washed' }).attributes).toStrictEqual({ process: 'washed' });
    for (const odd of ['constructor', '__proto__', 'toString', 'hasOwnProperty']) {
      expect(prefillOf({ originCountryCode: odd, varietyId: odd, processId: odd, roastLevel: odd }).attributes).toStrictEqual({});
    }
  });

  it('always answers valid BeanAttributes for every mapped value', () => {
    for (const processId of COFFEEDB_PROCESSES.keys()) expect(BeanAttributesSchema.safeParse(prefillOf({ ...NONE, processId }).attributes).success).toBe(true);
    for (const varietyId of COFFEEDB_VARIETIES.keys()) expect(BeanAttributesSchema.safeParse(prefillOf({ ...NONE, varietyId }).attributes).success).toBe(true);
    for (const originCountryCode of COFFEEDB_ORIGINS.keys()) expect(prefillOf({ ...NONE, originCountryCode }).attributes.origin).toBeDefined();
  });
});

describe('countryLabel', () => {
  it('our English name where the country is in the vocabulary, else the source\'s', () => {
    expect(countryLabel('et', 'Source name')).toBe('Ethiopia');
    expect(countryLabel('de', 'Exampleland')).toBe('Exampleland');
  });
});

describe('the generator refuses a broken table', () => {
  let dir: string | undefined;
  afterEach(() => {
    if (dir !== undefined) rmSync(dir, { recursive: true, force: true });
    dir = undefined;
  });

  function copyWith(file: string, edit: (table: { version: number; vocabulary_version: number; mappings: { source_id: string; target_id: string }[] }) => void): string {
    dir = mkdtempSync(join(tmpdir(), 'cupmark-mappings-'));
    cpSync(COFFEEDB_MAPPINGS_DIR, dir, { recursive: true });
    const path = join(dir, file);
    const table = JSON.parse(readFileSync(path, 'utf8')) as Parameters<typeof edit>[0];
    edit(table);
    writeFileSync(path, JSON.stringify(table));
    return dir;
  }

  it.each<[string, string, Parameters<typeof copyWith>[1]]>([
    ['a source mapped twice', 'processes.json', (t) => t.mappings.push({ source_id: 'washed', target_id: 'natural' })],
    ['a target that is no id', 'varieties.json', (t) => t.mappings.push({ source_id: 'made-up', target_id: 'Not An Id' })],
    ['a country code of the wrong form', 'countries.json', (t) => t.mappings.push({ source_id: 'DEU', target_id: 'unmapped' })],
    ['another vocabulary version', 'roast_levels.json', (t) => (t.vocabulary_version += 1)],
    ['an origin without an English label', 'countries.json', (t) => t.mappings.push({ source_id: 'zz', target_id: 'made_up_origin' })],
  ])('%s', (_name, file, edit) => {
    expect(() => generateCoffeeDbMappingsFromDir(copyWith(file, edit), ENGLISH_LABELS_FILE)).toThrow(MappingGenerationError);
  });

  // The tasting-note keywords (M12-T23a).
  interface Keywords {
    version: number;
    vocabulary_version: number;
    keywords: { keyword: string; target_id: string }[];
  }
  function keywordsWith(edit: (table: Keywords) => void): string {
    dir = mkdtempSync(join(tmpdir(), 'cupmark-mappings-'));
    cpSync(COFFEEDB_MAPPINGS_DIR, dir, { recursive: true });
    const path = join(dir, 'flavour_keywords.json');
    const table = JSON.parse(readFileSync(path, 'utf8')) as Keywords;
    edit(table);
    writeFileSync(path, JSON.stringify(table));
    return dir;
  }

  it.each<[string, (table: Keywords) => void]>([
    ['a keyword listed twice', (t) => t.keywords.push({ keyword: 'peach', target_id: 'citrus' })],
    ['a keyword in capitals', (t) => t.keywords.push({ keyword: 'Made Up', target_id: 'fruity' })],
    ['a keyword of four words', (t) => t.keywords.push({ keyword: 'one two three four', target_id: 'fruity' })],
    ['a keyword with a digit', (t) => t.keywords.push({ keyword: 'vanilla2', target_id: 'sweet' })],
    ['a keyword pointing at unmapped', (t) => t.keywords.push({ keyword: 'madeup', target_id: 'unmapped' })],
    ['a target that is no id', (t) => t.keywords.push({ keyword: 'madeup', target_id: 'Not An Id' })],
    ['an empty list', (t) => (t.keywords = [])],
    ['another vocabulary version', (t) => (t.vocabulary_version += 1)],
  ])('keywords: %s', (_name, edit) => {
    expect(() => generateCoffeeDbMappingsFromDir(keywordsWith(edit), ENGLISH_LABELS_FILE)).toThrow(MappingGenerationError);
  });
});
