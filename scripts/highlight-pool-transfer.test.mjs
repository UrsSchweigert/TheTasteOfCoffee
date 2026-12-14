// Tests for scripts/highlight-pool-transfer.mjs (M7-T163). Run: node --test scripts/highlight-pool-transfer.test.mjs
// Uses an in-memory fake of the table; no AWS call is made.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  COFFEEDB_UUID_PATTERN,
  COUNTRY_PATTERN,
  EXPORT_TABLE,
  FLAG_PK,
  ID_PATTERN,
  IMPORT_CONDITION,
  RefusedError,
  ROASTER_SLUG_PATTERN,
  checkTableName,
  decideWrite,
  flagFromItem,
  itemFor,
  main,
  summarise,
  validateFile,
  validateFlag,
} from './highlight-pool-transfer.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const ID1 = '01J22222222222222222222222';
const ID2 = '01J00000000000000000000000';
const ID3 = '01J33333333333333333333333';
const UUID1 = '3f9c2a1e-7b4d-4e8a-9c1f-2d5b6a7e8f90';
const UUID2 = '4a0d3b2f-8c5e-4f9b-8d2a-3e6c7b8f9a01';
const UUID3 = '5b1e4c3a-9d6f-4a0c-9e3b-4f7d8c9a0b12';
const DEV = 'cupmark-dev-main';
const PROD = 'cupmark-prod-main';

function flag(overrides = {}) {
  return { catalogue_coffee_id: ID1, quality: 'good', source: 'phones', set_at: '2026-12-10T09:00:00.000Z', coffee_id: UUID1, roaster_slug: 'roaster-one', country: 'de', ...overrides };
}

/** A DynamoDB item as the backend writes it (the table's own attributes). */
function item(f, overrides = {}) {
  return {
    pk: FLAG_PK,
    sk: `COFFEE#${f.catalogue_coffee_id}`,
    type: 'CDB_HIGHLIGHT',
    source: 'coffeedb',
    catalogue_coffee_id: f.catalogue_coffee_id,
    quality: f.quality,
    flag_by: f.source,
    set_at: f.set_at,
    coffee_id: f.coffee_id,
    roaster_slug: f.roaster_slug,
    ...(f.country === undefined ? {} : { country: f.country }),
    ...overrides,
  };
}

function temp() {
  const dir = mkdtempSync(join(tmpdir(), 'highlight-pool-transfer-'));
  return { dir, path: (name) => join(dir, name), done: () => rmSync(dir, { recursive: true, force: true }) };
}

function writeJson(path, value) {
  writeFileSync(path, `${JSON.stringify(value, null, 2)}\n`);
  return path;
}

function fileOf(flags, extra = {}) {
  return { format: 'cupmark-highlight-flags', version: 1, exported_at: '2026-12-11T10:00:00.000Z', source_table: DEV, flags, ...extra };
}

/**
 * An in-memory table set. The put checks the guard the way the table does: the condition string must be the import's,
 * and it is evaluated here (no item, or a phones flag with an older set_at; a missing flag_by is the operator's).
 */
function fakeAws(initial = {}) {
  const tables = new Map();
  const tableOf = (name) => {
    if (!tables.has(name)) tables.set(name, new Map());
    return tables.get(name);
  };
  const keyOf = (key) => `${key.pk}|${key.sk}`;
  for (const [name, items] of Object.entries(initial)) for (const it of items) tableOf(name).set(keyOf(it), structuredClone(it));
  const calls = { queries: [], gets: [], puts: [] };
  const aws = {
    calls,
    tables,
    async queryFlags(table, pk) {
      calls.queries.push({ table, pk });
      return [...tableOf(table).values()].filter((it) => it.pk === pk).map((it) => structuredClone(it));
    },
    async getItem(table, key) {
      calls.gets.push({ table, key });
      const found = tableOf(table).get(keyOf(key));
      return found === undefined ? undefined : structuredClone(found);
    },
    async putItem(table, it, condition, values) {
      calls.puts.push({ table, item: structuredClone(it), condition, values });
      if (condition !== IMPORT_CONDITION) throw new Error('unexpected condition');
      const existing = tableOf(table).get(keyOf(it));
      const ok = existing === undefined || (existing.flag_by === 'phones' && existing.set_at < values[':t']);
      if (!ok) {
        const e = new Error('the condition failed');
        e.name = 'ConditionalCheckFailedException';
        throw e;
      }
      tableOf(table).set(keyOf(it), structuredClone(it));
    },
  };
  return aws;
}

/** A fake that must never be used: a dry run or a refusal calls no AWS. */
const noAws = () => {
  throw new Error('no AWS call is allowed here');
};
const noAwsDeps = { aws: { queryFlags: noAws, getItem: noAws, putItem: noAws } };

function logger() {
  const lines = [];
  return { lines, log: (line) => lines.push(String(line)), text: () => lines.join('\n') };
}

// ---- export ----

test('export writes only the flag fields: no user id, no device id, no other attribute', async () => {
  const t = temp();
  try {
    const aws = fakeAws({
      [DEV]: [
        item(flag()),
        item(flag({ catalogue_coffee_id: ID2, quality: 'poor', source: 'operator', coffee_id: UUID2, roaster_slug: 'roaster-two', country: undefined })),
        item(flag({ catalogue_coffee_id: ID3, quality: 'good', source: 'operator', coffee_id: UUID3, roaster_slug: 'roaster-three', country: undefined }), { user_id: '5eed5eed-0000-0000-0000-000000000001', device_id: 'abc', note: 'free text' }),
        // Not a flag: another partition and another type must be left out.
        { pk: 'CDB#CACHE', sk: 'x', type: 'CDB_CACHE', source: 'coffeedb' },
      ],
    });
    const { lines, log } = logger();
    const out = t.path('flags.json');
    const result = await main(['export', '--out', out], log, { aws, now: new Date('2026-12-11T10:00:00Z') });
    assert.equal(result.good, 2);
    const file = JSON.parse(readFileSync(out, 'utf8'));
    assert.equal(file.format, 'cupmark-highlight-flags');
    assert.equal(file.version, 1);
    assert.equal(file.source_table, DEV);
    assert.equal(file.flags.length, 3);
    const allowed = ['catalogue_coffee_id', 'quality', 'source', 'set_at', 'coffee_id', 'roaster_slug', 'country'];
    for (const f of file.flags) {
      for (const key of Object.keys(f)) assert.ok(allowed.includes(key), `unexpected key ${key}`);
    }
    const text = readFileSync(out, 'utf8');
    assert.ok(!text.includes('5eed5eed'), 'no user id in the file');
    assert.ok(!text.includes('free text'));
    assert.ok(!text.includes('device'));
    assert.ok(!text.includes('CDB#'), 'no key of the table in the file');
    assert.equal(aws.calls.puts.length, 0, 'export writes nothing to the table');
    assert.deepEqual(aws.calls.queries, [{ table: DEV, pk: FLAG_PK }]);
    assert.match(lines.join('\n'), /good: 2 \(phones 1, operator 1\); poor: 1 \(phones 0, operator 1\)/);
  } finally {
    t.done();
  }
});

test('export refuses when there is no good flag, and writes no file', async () => {
  const t = temp();
  try {
    const aws = fakeAws({ [DEV]: [item(flag({ quality: 'poor' }))] });
    const out = t.path('none.json');
    await assert.rejects(main(['export', '--out', out], () => {}, { aws }), (e) => e instanceof RefusedError && /no good flag/.test(e.message));
    assert.equal(existsSync(out), false);
  } finally {
    t.done();
  }
});

test('export never overwrites an existing file', async () => {
  const t = temp();
  try {
    const out = writeJson(t.path('exists.json'), { keep: true });
    const aws = fakeAws({ [DEV]: [item(flag())] });
    await assert.rejects(main(['export', '--out', out], () => {}, { aws }));
    assert.deepEqual(JSON.parse(readFileSync(out, 'utf8')), { keep: true });
  } finally {
    t.done();
  }
});

test('export reads the dev table only', async () => {
  const aws = fakeAws({ [DEV]: [item(flag())], [PROD]: [item(flag({ catalogue_coffee_id: ID2 }))] });
  const t = temp();
  try {
    await main(['export', '--out', t.path('a.json')], () => {}, { aws });
    assert.deepEqual(aws.calls.queries.map((q) => q.table), [EXPORT_TABLE]);
    assert.equal(EXPORT_TABLE, 'cupmark-dev-main');
  } finally {
    t.done();
  }
});

test('an item that does not decode as a flag is counted out, not exported', () => {
  assert.equal(flagFromItem(item(flag(), { quality: 'great' })), undefined);
  assert.equal(flagFromItem(item(flag(), { catalogue_coffee_id: 'not-an-id' })), undefined);
  assert.equal(flagFromItem(item(flag(), { type: 'CDB_CACHE' })), undefined);
  const ok = flagFromItem(item(flag({ source: 'operator', country: undefined })));
  assert.deepEqual(ok, { catalogue_coffee_id: ID1, quality: 'good', source: 'operator', set_at: '2026-12-10T09:00:00.000Z', coffee_id: UUID1, roaster_slug: 'roaster-one' });
});

test('a legacy flag without flag_by is the operator\'s', () => {
  const legacy = item(flag());
  delete legacy.flag_by;
  assert.equal(flagFromItem(legacy).source, 'operator');
});

test('summary counts by quality and source', () => {
  const s = summarise([
    flag(),
    flag({ catalogue_coffee_id: ID2, source: 'operator', country: undefined }),
    flag({ catalogue_coffee_id: ID3, quality: 'poor' }),
  ]);
  assert.deepEqual(
    { good: s.good, poor: s.poor, goodPhones: s.goodPhones, goodOperator: s.goodOperator, withoutCountry: s.withoutCountry },
    { good: 2, poor: 1, goodPhones: 1, goodOperator: 1, withoutCountry: 1 },
  );
});

// ---- validation ----

test('a valid file passes', () => {
  const flags = validateFile(fileOf([flag(), flag({ catalogue_coffee_id: ID2, source: 'operator', country: undefined, quality: 'poor' })]));
  assert.equal(flags.length, 2);
});

test('malformed files are refused, with a fixed text and no value echoed', () => {
  const secret = 'SECRET-FREE-TEXT-9';
  const cases = {
    'unknown top-level key': fileOf([flag()], { note: secret }),
    'wrong format': { ...fileOf([flag()]), format: 'other' },
    'wrong version': { ...fileOf([flag()]), version: 2 },
    'bad exported_at': fileOf([flag()], { exported_at: '2026-12-11' }),
    'source table not a main table': fileOf([flag()], { source_table: 'cupmark-dev-main-old' }),
    'flags not a list': fileOf({}),
    'no flag': fileOf([]),
    'unknown flag key (free text)': fileOf([flag({ name: secret })]),
    'bad id': fileOf([flag({ catalogue_coffee_id: 'not an id' })]),
    'lower-case id': fileOf([flag({ catalogue_coffee_id: ID1.toLowerCase() })]),
    'quality not in the set': fileOf([flag({ quality: 'great' })]),
    'source not in the set': fileOf([flag({ source: 'user' })]),
    'set_at not a UTC time': fileOf([flag({ set_at: '2026-12-10 09:00' })]),
    'set_at impossible date': fileOf([flag({ set_at: '2026-02-31T00:00:00.000Z' })]),
    'coffee_id not a CoffeeDB id': fileOf([flag({ coffee_id: 'abc' })]),
    'roaster slug with capitals': fileOf([flag({ roaster_slug: 'Roaster' })]),
    'country not two letters': fileOf([flag({ country: 'DEU' })]),
    'same coffee twice': fileOf([flag(), flag()]),
  };
  for (const [name, file] of Object.entries(cases)) {
    assert.throws(() => validateFile(file), (e) => {
      assert.ok(e instanceof RefusedError, name);
      assert.ok(!e.message.includes(secret), `${name}: no value echoed`);
      return true;
    }, name);
  }
});

test('a flag without a country is valid (the job finds it from the roaster)', () => {
  assert.equal(validateFlag(flag({ country: undefined })), undefined);
});

test('a non-JSON file is refused by the import', async () => {
  const t = temp();
  try {
    const file = t.path('bad.json');
    writeFileSync(file, 'not json at all');
    await assert.rejects(main(['import', '--file', file, '--stage', 'dev'], () => {}, noAwsDeps), /not JSON/);
  } finally {
    t.done();
  }
});

// ---- table names ----

test('the import refuses any table name but the stage main table', () => {
  assert.doesNotThrow(() => checkTableName('cupmark-dev-main', 'dev'));
  assert.doesNotThrow(() => checkTableName('cupmark-prod-main', 'prod'));
  for (const bad of ['cupmark-prod-main-old', 'cupmark-prod-other', 'cupmark-dev-main ', 'DerSchweigert-main', 'cupmark-dev', 'cupmark-prod-main/index', undefined]) {
    assert.throws(() => checkTableName(bad, 'dev'), RefusedError, String(bad));
  }
  assert.throws(() => checkTableName('cupmark-dev-main', 'prod'), RefusedError);
  assert.throws(() => checkTableName('cupmark-prod-main', 'dev'), RefusedError);
});

test('the import refuses a wrong --table before any AWS call', async () => {
  const t = temp();
  try {
    const file = writeJson(t.path('f.json'), fileOf([flag()]));
    await assert.rejects(main(['import', '--file', file, '--stage', 'prod', '--table', 'cupmark-dev-main', '--apply', '--i-have-the-owners-approval'], () => {}, noAwsDeps), RefusedError);
    await assert.rejects(main(['import', '--file', file, '--stage', 'prod', '--table', 'cupmark-prod-main-copy'], () => {}, noAwsDeps), RefusedError);
  } finally {
    t.done();
  }
});

test('the import needs a stage of dev or prod', async () => {
  const t = temp();
  try {
    const file = writeJson(t.path('f.json'), fileOf([flag()]));
    await assert.rejects(main(['import', '--file', file, '--stage', 'staging'], () => {}, noAwsDeps), RefusedError);
    await assert.rejects(main(['import', '--file', file], () => {}, noAwsDeps), RefusedError);
  } finally {
    t.done();
  }
});

// ---- import: dry run ----

test('import without --apply writes nothing and reads nothing', async () => {
  const t = temp();
  try {
    const file = writeJson(t.path('f.json'), fileOf([flag(), flag({ catalogue_coffee_id: ID2, quality: 'poor', source: 'operator', country: undefined })]));
    const before = readFileSync(file, 'utf8');
    const { lines, log } = logger();
    const result = await main(['import', '--file', file, '--stage', 'dev'], log, noAwsDeps);
    assert.deepEqual(result, { written: 0, planned: 2 });
    assert.match(lines.join('\n'), /Dry run: nothing written/);
    assert.match(lines.join('\n'), /cupmark-dev-main/);
    assert.equal(readFileSync(file, 'utf8'), before);
  } finally {
    t.done();
  }
});

test('a prod --apply without the owner\'s approval is refused before any read', async () => {
  const t = temp();
  try {
    const file = writeJson(t.path('f.json'), fileOf([flag()]));
    await assert.rejects(main(['import', '--file', file, '--stage', 'prod', '--apply'], () => {}, noAwsDeps), (e) => e instanceof RefusedError && /owners-approval/.test(e.message));
  } finally {
    t.done();
  }
});

test('a prod dry run needs no approval and writes nothing', async () => {
  const t = temp();
  try {
    const file = writeJson(t.path('f.json'), fileOf([flag()]));
    const result = await main(['import', '--file', file, '--stage', 'prod'], () => {}, noAwsDeps);
    assert.equal(result.written, 0);
  } finally {
    t.done();
  }
});

// ---- import: apply ----

test('--apply writes new flags with the guarded conditional put, on the stage table', async () => {
  const t = temp();
  try {
    const file = writeJson(t.path('f.json'), fileOf([flag(), flag({ catalogue_coffee_id: ID2, quality: 'poor', source: 'operator', country: undefined })]));
    const aws = fakeAws({ [PROD]: [] });
    const result = await main(['import', '--file', file, '--stage', 'prod', '--apply', '--i-have-the-owners-approval'], () => {}, { aws });
    assert.equal(result.written, 2);
    assert.equal(aws.calls.puts.length, 2);
    for (const put of aws.calls.puts) {
      assert.equal(put.table, PROD);
      assert.equal(put.condition, IMPORT_CONDITION);
      assert.equal(typeof put.values[':t'], 'string');
    }
    const stored = aws.tables.get(PROD).get(`${FLAG_PK}|COFFEE#${ID1}`);
    assert.deepEqual(stored, item(flag()));
    const legacyShape = aws.tables.get(PROD).get(`${FLAG_PK}|COFFEE#${ID2}`);
    assert.equal(legacyShape.flag_by, 'operator');
    assert.equal(legacyShape.country, undefined);
  } finally {
    t.done();
  }
});

test('an operator flag in the table is never overwritten, not even by a newer import', async () => {
  const t = temp();
  try {
    const file = writeJson(t.path('f.json'), fileOf([flag({ quality: 'poor', set_at: '2026-12-11T10:00:00.000Z' })]));
    const existing = item(flag({ quality: 'good', source: 'operator', set_at: '2026-12-01T10:00:00.000Z' }));
    const aws = fakeAws({ [PROD]: [existing] });
    const result = await main(['import', '--file', file, '--stage', 'prod', '--apply', '--i-have-the-owners-approval'], () => {}, { aws });
    assert.equal(result.written, 0);
    assert.equal(result.kept_operator, 1);
    assert.deepEqual(aws.tables.get(PROD).get(`${FLAG_PK}|COFFEE#${ID1}`), existing);
    assert.equal(aws.calls.puts.length, 0, 'no put at all for a kept flag');
  } finally {
    t.done();
  }
});

test('a phones flag in the table is kept when the import is not newer (newest wins)', async () => {
  const t = temp();
  try {
    // ID1: the table has a newer phones flag. ID2: the table has a phones flag with the same time.
    const older = flag({ quality: 'poor', set_at: '2026-12-09T10:00:00.000Z' });
    const file = writeJson(t.path('f.json'), fileOf([older, flag({ catalogue_coffee_id: ID2, quality: 'poor' })]));
    const existingSame = item(flag({ catalogue_coffee_id: ID2, set_at: '2026-12-10T09:00:00.000Z' }));
    const existingNewer = item(flag({ set_at: '2026-12-12T10:00:00.000Z' }));
    const aws = fakeAws({ [PROD]: [existingNewer, existingSame] });
    const result = await main(['import', '--file', file, '--stage', 'prod', '--apply', '--i-have-the-owners-approval'], () => {}, { aws });
    assert.equal(result.written, 0);
    assert.equal(result.kept_newer, 2);
    assert.equal(aws.calls.puts.length, 0);
    assert.deepEqual(aws.tables.get(PROD).get(`${FLAG_PK}|COFFEE#${ID1}`), existingNewer);
  } finally {
    t.done();
  }
});

test('a newer import replaces an older phones flag', async () => {
  const t = temp();
  try {
    const newer = flag({ quality: 'poor', set_at: '2026-12-11T09:00:00.000Z' });
    const file = writeJson(t.path('f.json'), fileOf([newer]));
    const aws = fakeAws({ [PROD]: [item(flag({ set_at: '2026-12-09T09:00:00.000Z' }))] });
    const result = await main(['import', '--file', file, '--stage', 'prod', '--apply', '--i-have-the-owners-approval'], () => {}, { aws });
    assert.equal(result.written, 1);
    assert.equal(aws.tables.get(PROD).get(`${FLAG_PK}|COFFEE#${ID1}`).quality, 'poor');
    assert.equal(aws.tables.get(PROD).get(`${FLAG_PK}|COFFEE#${ID1}`).set_at, '2026-12-11T09:00:00.000Z');
  } finally {
    t.done();
  }
});

test('an operator import replaces an older phones flag (the operator decides)', async () => {
  const t = temp();
  try {
    const file = writeJson(t.path('f.json'), fileOf([flag({ quality: 'good', source: 'operator', set_at: '2026-12-11T09:00:00.000Z' })]));
    const aws = fakeAws({ [PROD]: [item(flag({ quality: 'poor', set_at: '2026-12-09T09:00:00.000Z' }))] });
    const result = await main(['import', '--file', file, '--stage', 'prod', '--apply', '--i-have-the-owners-approval'], () => {}, { aws });
    assert.equal(result.written, 1);
    assert.equal(aws.tables.get(PROD).get(`${FLAG_PK}|COFFEE#${ID1}`).flag_by, 'operator');
  } finally {
    t.done();
  }
});

test('an item in the table that does not decode is never overwritten', async () => {
  const t = temp();
  try {
    const file = writeJson(t.path('f.json'), fileOf([flag()]));
    const broken = item(flag({ set_at: '2026-11-01T00:00:00.000Z' }), { quality: 'great' });
    const aws = fakeAws({ [PROD]: [broken] });
    const result = await main(['import', '--file', file, '--stage', 'prod', '--apply', '--i-have-the-owners-approval'], () => {}, { aws });
    assert.equal(result.written, 0);
    assert.equal(result.kept_unreadable, 1);
    assert.equal(aws.calls.puts.length, 0);
  } finally {
    t.done();
  }
});

test('a write that loses a race to another write is kept, not an error', async () => {
  const t = temp();
  try {
    const file = writeJson(t.path('f.json'), fileOf([flag()]));
    const aws = fakeAws({ [PROD]: [] });
    // Another writer puts an operator flag between the read and the put.
    const realGet = aws.getItem;
    aws.getItem = async (table, key) => {
      const seen = await realGet(table, key);
      aws.tables.get(table).set(`${key.pk}|${key.sk}`, item(flag({ quality: 'poor', source: 'operator', set_at: '2026-12-11T12:00:00.000Z' })));
      return seen;
    };
    const result = await main(['import', '--file', file, '--stage', 'prod', '--apply', '--i-have-the-owners-approval'], () => {}, { aws });
    assert.equal(result.written, 0);
    assert.equal(result.changed_meanwhile, 1);
    assert.equal(aws.tables.get(PROD).get(`${FLAG_PK}|COFFEE#${ID1}`).flag_by, 'operator');
  } finally {
    t.done();
  }
});

test('other errors from the table are not swallowed', async () => {
  const t = temp();
  try {
    const file = writeJson(t.path('f.json'), fileOf([flag()]));
    const aws = fakeAws({ [DEV]: [] });
    aws.putItem = async () => {
      const e = new Error('boom');
      e.name = 'ProvisionedThroughputExceededException';
      throw e;
    };
    await assert.rejects(main(['import', '--file', file, '--stage', 'dev', '--apply'], () => {}, { aws }), /boom/);
  } finally {
    t.done();
  }
});

test('the decision table: operator always stays, phones only by a newer flag', () => {
  const phones = { source: 'phones', set_at: '2026-12-10T00:00:00.000Z' };
  const operator = { source: 'operator', set_at: '2026-12-10T00:00:00.000Z' };
  const newer = { source: 'phones', set_at: '2026-12-11T00:00:00.000Z' };
  assert.equal(decideWrite(undefined, phones), 'write');
  assert.equal(decideWrite(phones, newer), 'write');
  assert.equal(decideWrite(phones, phones), 'kept-newer');
  assert.equal(decideWrite(operator, newer), 'kept-operator');
  assert.equal(decideWrite(operator, { source: 'operator', set_at: '2026-12-12T00:00:00.000Z' }), 'kept-operator');
});

// ---- the shape and the id patterns are the backend's ----

test('the written item has exactly the attributes of the backend flag item', () => {
  const src = readFileSync(join(root, 'backend', 'src', 'repository', 'coffeedb-store-types.ts'), 'utf8');
  const m = src.match(/export const HIGHLIGHT_FLAG_ATTRIBUTES = \[([^\]]*)\]/);
  assert.ok(m, 'HIGHLIGHT_FLAG_ATTRIBUTES found');
  const backend = [...m[1].matchAll(/'([^']+)'/g)].map((x) => x[1]).sort();
  assert.deepEqual(Object.keys(itemFor(flag())).sort(), backend);
  assert.deepEqual(Object.keys(itemFor(flag({ country: undefined }))).sort(), backend.filter((a) => a !== 'country'));
});

function literalOf(path, name) {
  const src = readFileSync(join(root, path), 'utf8');
  const m = src.match(new RegExp(`${name} = (/.+/[a-z]*);`));
  assert.ok(m, `${name} in ${path}`);
  return new RegExp(m[1].slice(1, m[1].lastIndexOf('/')), m[1].slice(m[1].lastIndexOf('/') + 1));
}

test('the id patterns match the backend\'s', () => {
  const generated = readFileSync(join(root, 'backend', 'src', 'generated', 'contract.ts'), 'utf8');
  const idm = generated.match(/export const IdSchema = z\.string\(\)\.regex\(new RegExp\('([^']+)'/);
  assert.ok(idm, 'IdSchema in the generated contract');
  assert.equal(ID_PATTERN.source, idm[1]);
  assert.equal(COFFEEDB_UUID_PATTERN.source, literalOf('backend/src/coffeedb/schemas.ts', 'COFFEEDB_UUID').source);
  assert.equal(ROASTER_SLUG_PATTERN.source, literalOf('backend/src/coffeedb/schemas.ts', 'ROASTER_SLUG').source);
  assert.equal(COUNTRY_PATTERN.source, literalOf('backend/src/repository/keys.ts', 'COUNTRY_CODE').source);
});
