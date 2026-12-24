// Structural tests of the CoffeeDB lookup (M7-T73, M7-T74; ADR 0053 point 2,
// ADR 0067), checked on the source text and on the key builders, so a new
// caller of the client or a CoffeeDB key outside `CDB#` fails before it ships.
import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { catalogueCoffeeId, pictureId, roasterId } from '../../src/coffeedb/ids.ts';
import { CoffeeDbStore, DAILY_PICK_ATTRIBUTES } from '../../src/repository/coffeedb-store.ts';
import * as keys from '../../src/repository/keys.ts';
import type { Key } from '../../src/repository/keys.ts';
import { verifiedUserId } from '../events.ts';
import { AggregateRepository, InvalidKeyError } from '../../src/repository/index.ts';
import { seedCrowd } from '../repository/aggregate-fixtures.ts';
import { FakeTable } from '../repository/fake-table.ts';
import { COFFEE_ID, ROASTER_SLUG } from './fixtures.ts';

const SRC = join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'src');

function sourceFiles(dir: string): string[] {
  return readdirSync(dir, { recursive: true, encoding: 'utf8' })
    .filter((name) => name.endsWith('.ts'))
    .map((name) => join(dir, name))
    .sort();
}

const rel = (file: string): string => relative(SRC, file).split(sep).join('/');
const read = (file: string): string => readFileSync(file, 'utf8');
/** The text without comments, so documentation may name the prefix. */
const code = (file: string): string =>
  read(file)
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/^\s*\/\/.*$/gm, '');

const ALICE = verifiedUserId('3f1c2b4a-9d8e-4f70-a1b2-c3d4e5f60718');
const COFFEE = catalogueCoffeeId(COFFEE_ID);
const ROASTER = roasterId(ROASTER_SLUG);

/** Every CoffeeDB key builder of keys.ts with valid arguments. A new builder fails the completeness test until it is listed here. */
const COFFEEDB_BUILDERS: Readonly<Record<string, () => Key>> = {
  coffeeDbCountriesKey: () => keys.coffeeDbCountriesKey(),
  coffeeDbCountriesBuildKey: () => keys.coffeeDbCountriesBuildKey(),
  coffeeDbRoasterPageKey: () => keys.coffeeDbRoasterPageKey('de', 0),
  coffeeDbRoasterKey: () => keys.coffeeDbRoasterKey(ROASTER),
  coffeeDbRoasterRefKey: () => keys.coffeeDbRoasterRefKey(ROASTER),
  coffeeDbRoasterCoffeesKey: () => keys.coffeeDbRoasterCoffeesKey(ROASTER, 200),
  coffeeDbCoffeeKey: () => keys.coffeeDbCoffeeKey(COFFEE),
  coffeeDbCoffeeRefKey: () => keys.coffeeDbCoffeeRefKey(COFFEE),
  coffeeDbCoffeeKeptKey: () => keys.coffeeDbCoffeeKeptKey(COFFEE),
  coffeeDbDailyPickKey: () => keys.coffeeDbDailyPickKey('de', '2026-12-07'),
  coffeeDbDailyPoolKey: () => keys.coffeeDbDailyPoolKey('2026-12-07', 200),
  coffeeDbDailyJobKey: () => keys.coffeeDbDailyJobKey('2026-12-07'),
  coffeeDbDailyLookKey: () => keys.coffeeDbDailyLookKey('2026-12-07'),
  coffeeDbHighlightFlagKey: () => keys.coffeeDbHighlightFlagKey(COFFEE),
  coffeeDbHighlightListKey: () => keys.coffeeDbHighlightListKey('de', '2026-12-07'),
  coffeeDbHighlightDayKey: () => keys.coffeeDbHighlightDayKey('2026-12-07'),
  coffeeDbHourBudgetKey: () => keys.coffeeDbHourBudgetKey(new Date('2026-12-06T10:20:30Z')),
  coffeeDbPauseKey: () => keys.coffeeDbPauseKey(),
  coffeeDbPictureKey: () => keys.coffeeDbPictureKey(pictureId('https://images.example/coffee.jpg')),
};
/** The one CoffeeDB-named builder outside `CDB#`: the caller's day counter, in the caller's own partition (a count, nothing from CoffeeDB). */
const USER_PARTITION_BUILDERS = new Set(['coffeeDbLookupCounterKey']);

describe('CoffeeDB keys', () => {
  it('every CoffeeDB key builder is listed here', () => {
    const named = Object.keys(keys).filter((name) => /^coffeeDb\w*Key$/.test(name));
    expect(named.sort()).toEqual([...Object.keys(COFFEEDB_BUILDERS), ...USER_PARTITION_BUILDERS].sort());
  });

  it.each(Object.entries(COFFEEDB_BUILDERS))('%s starts with CDB#', (_name, build) => {
    expect(build().pk.startsWith('CDB#')).toBe(true);
    expect(keys.PREFIX.coffeeDb).toBe('CDB#');
  });

  it('the caller day counter is in the caller partition', () => {
    expect(keys.coffeeDbLookupCounterKey(ALICE, '2026-12-06')).toStrictEqual({ pk: `USER#${ALICE.value}`, sk: 'CDB_LOOKUPS#2026-12-06' });
  });

  it.each<[string, () => Key]>([
    ['an upper-case country', () => keys.coffeeDbRoasterPageKey('DE', 0)],
    ['a page past the source limit', () => keys.coffeeDbRoasterPageKey('de', 1000)],
    ['a roaster page at an offset that is no fixed page', () => keys.coffeeDbRoasterPageKey('de', 990)],
    ['a coffee page at an offset that is no fixed page', () => keys.coffeeDbRoasterCoffeesKey(ROASTER, 50)],
    ['a roaster id that is no Id', () => keys.coffeeDbRoasterKey(ROASTER_SLUG)],
    ['a coffee id that is the source UUID', () => keys.coffeeDbCoffeeKey(COFFEE_ID)],
    ['a daily pick of an upper-case country', () => keys.coffeeDbDailyPickKey('DE', '2026-12-07')],
    ['a daily pick of a day that is no date', () => keys.coffeeDbDailyPickKey('de', '2026-12-7')],
    ['a daily pool page at an offset that is no fixed page', () => keys.coffeeDbDailyPoolKey('2026-12-07', 100)],
    ['a highlight list of an upper-case country', () => keys.coffeeDbHighlightListKey('DE', '2026-12-07')],
    ['a highlight flag of the source UUID', () => keys.coffeeDbHighlightFlagKey(COFFEE_ID)],
    ['a daily job counter of a day that is no date', () => keys.coffeeDbDailyJobKey('today')],
    ['a look candidate cache of a day that is no date', () => keys.coffeeDbDailyLookKey('today')],
  ])('refuses %s', (_name, build) => {
    expect(build).toThrow(InvalidKeyError);
  });

  it('every item the store writes has a key from these builders (no other prefix)', () => {
    // The store builds its keys only through keys.ts: checked on the text.
    // M19-T37: the store is split into files per family (coffeedb-store-*.ts); every one of them is held to this.
    const storeFiles = sourceFiles(SRC).filter((file) => rel(file).startsWith('repository/coffeedb-store'));
    expect(storeFiles.length).toBeGreaterThan(5);
    for (const file of storeFiles) {
      const store = code(file);
      expect(store, rel(file)).not.toMatch(/['`]CDB#/);
      expect(store, rel(file)).not.toMatch(/pk:\s*['`]/);
    }
    expect(CoffeeDbStore).toBeDefined();
  });
});

describe('who may touch CoffeeDB', () => {
  const all = sourceFiles(SRC);

  it('only lookup.ts calls the client', () => {
    const importers = all.filter((file) => rel(file) !== 'coffeedb/client.ts' && /from '\.{1,2}\/(?:coffeedb\/)?client\.ts'/.test(code(file)) && rel(file).startsWith('coffeedb/'));
    const outside = all.filter((file) => !rel(file).startsWith('coffeedb/') && /from '[^']*coffeedb\/client\.ts'/.test(code(file)));
    expect(importers.map(rel)).toEqual(['coffeedb/lookup.ts']);
    expect(outside.map(rel)).toEqual([]);
    // createCoffeeDbClient is named nowhere else.
    expect(all.filter((file) => code(file).includes('createCoffeeDbClient')).map(rel).sort()).toEqual(['coffeedb/client.ts', 'coffeedb/lookup.ts']);
  });

  it('only keys.ts spells the CDB# prefix, and only the store and keys.ts use the CoffeeDB key builders', () => {
    expect(all.filter((file) => code(file).includes('CDB#')).map(rel)).toEqual(['repository/keys.ts']);
    const users = all.filter((file) => /\bcoffeeDb\w*Key\b/.test(code(file))).map(rel);
    // M19-T37: "the store" is coffeedb-store.ts and its family files coffeedb-store-*.ts.
    // The operator's coffee list reads the kept name by its key (ADR 0118 point 6).
    expect(users.filter((file) => !file.startsWith('repository/coffeedb-store'))).toEqual(['repository/admin-coffees-read.ts', 'repository/keys.ts']);
    expect(users.filter((file) => file.startsWith('repository/coffeedb-store')).length).toBeGreaterThan(0);
  });

  it('only the store writes CoffeeDB items; the lookup, the API module of the kept records and the wiring name it', () => {
    // api/catalogue-coffees.ts reads and renames the kept record (M7-T13) through the store's own methods; handlers/api.ts builds the store once.
    expect(all.filter((file) => /CoffeeDbStore\b/.test(code(file))).map(rel).sort()).toEqual([
      'api/catalogue-coffees.ts',
      'coffeedb/daily.ts',
      'coffeedb/lookup.ts',
      'handlers/admin-highlight.ts',
      'handlers/api.ts',
      'handlers/highlight-daily.ts',
      'repository/coffeedb-store.ts',
    ]);
    // The kept record that the bean transaction writes is built by the store's module only.
    expect(all.filter((file) => /\bkeptCoffeeItem\b/.test(code(file))).map(rel).sort()).toEqual(['api/catalogue-coffees.ts', 'repository/coffeedb-store-types.ts', 'repository/coffeedb-store.ts']);
  });
});

describe('"New today" (M7-T100)', () => {
  const daily = code(join(SRC, 'coffeedb', 'daily.ts'));
  const api = code(join(SRC, 'api', 'catalogue-daily.ts'));

  it('the pick has no clock and no randomness of its own: the date and the seed decide', () => {
    expect(daily).not.toMatch(/Math\.random|Date\.now|new Date\(\)|randomUUID|crypto/);
  });

  it('the pick module never reaches CoffeeDB, a key builder, an SDK or the user', () => {
    expect(daily).not.toMatch(/client\.ts|key\.ts|@aws-sdk|\bfetch\b|\bUserId\b|userIdFromEvent/);
    expect(api).not.toMatch(/\bUserId\b|userIdFromEvent|CoffeeDbStore|coffeeDb\w*Key/);
  });

  it('the stored pick names no text field: its attributes are the ids and the times', () => {
    expect(DAILY_PICK_ATTRIBUTES).toStrictEqual(['pk', 'sk', 'type', 'source', 'country', 'date', 'picks', 'built_at', 'expires_at']);
  });
});

describe('the nightly rebuild', () => {
  it('skips every CoffeeDB item by prefix', async () => {
    const plain = new FakeTable();
    seedCrowd(plain, 6, { brewsEach: 2 });
    const withCoffeeDb = new FakeTable();
    seedCrowd(withCoffeeDb, 6, { brewsEach: 2 });
    for (const build of Object.values(COFFEEDB_BUILDERS)) {
      withCoffeeDb.put({ ...build(), type: 'CDB_CACHE', source: 'coffeedb', result: 'ok', value: { anything: 'made up' }, expires_at: 1 });
    }
    withCoffeeDb.put({ ...keys.coffeeDbLookupCounterKey(ALICE, '2026-12-06'), type: 'CDB_LOOKUPS', lookups: 3, expires_at: 1 });
    const repo = (table: FakeTable): AggregateRepository => new AggregateRepository({ client: table.client, tableName: 't', sleep: () => Promise.resolve() });
    const [before, after] = await Promise.all([repo(plain).scanForRebuild(), repo(withCoffeeDb).scanForRebuild()]);
    expect(after.itemsScanned).toBe(before.itemsScanned + Object.keys(COFFEEDB_BUILDERS).length + 1);
    expect(after.brews).toStrictEqual(before.brews);
    expect(after.shelfEntries).toStrictEqual(before.shelfEntries);
    expect(after.beans).toStrictEqual(before.beans);
    expect(after.consentByUser).toStrictEqual(before.consentByUser);
    expect(after.existing.aggregateCount + after.existing.rankingCount).toBe(0);
  });
});
