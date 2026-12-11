#!/usr/bin/env node
// Moves the Highlight flags (ADR 0095, M7-T163) from the dev table to prod. Runbook: docs/runbooks/highlight-pool-transfer.md.
//
//   export  --out <file>                 reads the dev table's flags (one Query, read only) and writes a JSON file
//                                        of ids, quality, source and time. Refuses to write when there is no good flag.
//   import  --file <file> --stage dev|prod
//                                        validates the file and prints what it would write. Nothing is read or written
//                                        without --apply. Prod also needs --i-have-the-owners-approval.
//                                        With --apply: a flag is written only when the table has no flag for the coffee,
//                                        or the table's flag was set by a phone and the imported one is newer. An
//                                        operator flag is never overwritten (ADR 0095 addendum: the operator wins).
//
// No user id, no device id, no text: the file holds the flag fields only. The AWS SDK takes the operator's own
// credentials (AWS_PROFILE=cupmark-operator). Needs `npm ci` in backend/ first (the SDK is backend's).
import { readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');

export const REGION = 'eu-central-1';
export const EXPORT_TABLE = 'cupmark-dev-main';
export const FORMAT = 'cupmark-highlight-flags';
export const FORMAT_VERSION = 1;
/** The only table names this tool ever touches (the stage's main table, nothing else). */
export const TABLE_PATTERN = /^cupmark-(dev|prod)-main$/;
export const FLAG_PK = 'CDB#HIGHLIGHT';
export const FLAG_TYPE = 'CDB_HIGHLIGHT';
const FLAG_SOURCE = 'coffeedb';
export const QUALITIES = ['good', 'poor'];
export const SOURCES = ['phones', 'operator'];
export const MAX_FILE_BYTES = 2 * 1024 * 1024;
export const MAX_FLAGS = 50000;
/** The write's guard: a flag is written only over no flag, or over a phones flag that is older (the same rule as the code). */
export const IMPORT_CONDITION = 'attribute_not_exists(pk) OR (flag_by = :phones AND set_at < :t)';

// The same shapes as the backend (backend/src/generated/contract.ts IdSchema, backend/src/coffeedb/schemas.ts,
// backend/src/repository/keys.ts COUNTRY_CODE and the flag's set_at); backend/test pins them, see the tool's test.
export const ID_PATTERN = /^[0-9A-HJKMNP-TV-Z]{26}$/;
export const COFFEEDB_UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
export const ROASTER_SLUG_PATTERN = /^[a-z0-9-]{1,120}$/;
export const COUNTRY_PATTERN = /^[a-z]{2}$/;
const UTC_MS_PATTERN = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;

const FLAG_KEYS = ['catalogue_coffee_id', 'quality', 'source', 'set_at', 'coffee_id', 'roaster_slug', 'country'];
const FILE_KEYS = ['format', 'version', 'exported_at', 'source_table', 'flags'];

export class RefusedError extends Error {}

export function parseUtcMs(value) {
  if (typeof value !== 'string' || !UTC_MS_PATTERN.test(value)) return undefined;
  const ms = Date.parse(value);
  return Number.isNaN(ms) || new Date(ms).toISOString() !== value ? undefined : value;
}

/**
 * The exported flag of a DynamoDB item, or undefined when the item does not decode as a flag. Only the flag's own
 * fields are read; an item with any other attribute, or a missing one, is not a flag (the backend drops it too).
 */
export function flagFromItem(item) {
  if (item === null || typeof item !== 'object') return undefined;
  if (item.type !== FLAG_TYPE || item.source !== FLAG_SOURCE) return undefined;
  const flag = {
    catalogue_coffee_id: item.catalogue_coffee_id,
    quality: item.quality,
    source: item.flag_by ?? 'operator',
    set_at: item.set_at,
    coffee_id: item.coffee_id,
    roaster_slug: item.roaster_slug,
  };
  if (item.country !== undefined) flag.country = item.country;
  return validateFlag(flag) === undefined ? flag : undefined;
}

/** Returns the reason a flag is wrong (a fixed text, never the value), or undefined when it is a valid flag. */
export function validateFlag(flag) {
  if (flag === null || typeof flag !== 'object' || Array.isArray(flag)) return 'a flag is not an object';
  for (const key of Object.keys(flag)) if (!FLAG_KEYS.includes(key)) return `unknown property ${key}`;
  if (typeof flag.catalogue_coffee_id !== 'string' || !ID_PATTERN.test(flag.catalogue_coffee_id)) return 'catalogue_coffee_id is not an id';
  if (!QUALITIES.includes(flag.quality)) return 'quality is not good or poor';
  if (!SOURCES.includes(flag.source)) return 'source is not phones or operator';
  if (parseUtcMs(flag.set_at) === undefined) return 'set_at is not a UTC time';
  if (typeof flag.coffee_id !== 'string' || !COFFEEDB_UUID_PATTERN.test(flag.coffee_id)) return 'coffee_id is not a CoffeeDB id';
  if (typeof flag.roaster_slug !== 'string' || !ROASTER_SLUG_PATTERN.test(flag.roaster_slug)) return 'roaster_slug is not a slug';
  if (flag.country !== undefined && (typeof flag.country !== 'string' || !COUNTRY_PATTERN.test(flag.country))) return 'country is not a country code';
  return undefined;
}

/** Validates a whole file. Throws RefusedError with a fixed text (no value is echoed). Returns the flags. */
export function validateFile(file) {
  if (file === null || typeof file !== 'object' || Array.isArray(file)) throw new RefusedError('refused: the file is not a JSON object');
  for (const key of Object.keys(file)) if (!FILE_KEYS.includes(key)) throw new RefusedError(`refused: unknown property ${key} in the file`);
  if (file.format !== FORMAT) throw new RefusedError(`refused: the file is not a ${FORMAT} file`);
  if (file.version !== FORMAT_VERSION) throw new RefusedError(`refused: unsupported file version (want ${FORMAT_VERSION})`);
  if (parseUtcMs(file.exported_at) === undefined) throw new RefusedError('refused: exported_at is not a UTC time');
  if (typeof file.source_table !== 'string' || !TABLE_PATTERN.test(file.source_table)) throw new RefusedError('refused: source_table is not a cupmark main table');
  if (!Array.isArray(file.flags)) throw new RefusedError('refused: flags is not a list');
  if (file.flags.length < 1) throw new RefusedError('refused: the file has no flag');
  if (file.flags.length > MAX_FLAGS) throw new RefusedError(`refused: more than ${MAX_FLAGS} flags`);
  const seen = new Set();
  file.flags.forEach((flag, index) => {
    const reason = validateFlag(flag);
    if (reason !== undefined) throw new RefusedError(`refused: flag ${index + 1}: ${reason}`);
    if (seen.has(flag.catalogue_coffee_id)) throw new RefusedError(`refused: flag ${index + 1}: the coffee is listed twice`);
    seen.add(flag.catalogue_coffee_id);
  });
  return file.flags;
}

/** Refusal rules for a table name: the stage's main table of this repo, never anything else. */
export function checkTableName(table, stage) {
  if (typeof table !== 'string' || !TABLE_PATTERN.test(table)) throw new RefusedError('refused: the table name must be cupmark-dev-main or cupmark-prod-main');
  if (table !== `cupmark-${stage}-main`) throw new RefusedError(`refused: the table ${table} does not belong to stage ${stage}`);
}

/** The count of good and poor flags, by source, and of those without a country (for the printed summary). */
export function summarise(flags) {
  const count = (pred) => flags.filter(pred).length;
  return {
    total: flags.length,
    good: count((f) => f.quality === 'good'),
    poor: count((f) => f.quality === 'poor'),
    goodPhones: count((f) => f.quality === 'good' && f.source === 'phones'),
    goodOperator: count((f) => f.quality === 'good' && f.source === 'operator'),
    poorPhones: count((f) => f.quality === 'poor' && f.source === 'phones'),
    poorOperator: count((f) => f.quality === 'poor' && f.source === 'operator'),
    withoutCountry: count((f) => f.country === undefined),
  };
}

/**
 * What the import does with one flag, given the table's flag for the coffee in the exported shape (undefined when there
 * is none). An operator flag always stays; a phones flag is replaced only by a strictly newer one.
 */
export function decideWrite(existing, flag) {
  if (existing === undefined) return 'write';
  if (existing.source !== 'phones') return 'kept-operator';
  return flag.set_at > existing.set_at ? 'write' : 'kept-newer';
}

/** The item the import writes: the same attributes as the backend's flag item (HIGHLIGHT_FLAG_ATTRIBUTES). */
export function itemFor(flag) {
  return {
    pk: FLAG_PK,
    sk: `COFFEE#${flag.catalogue_coffee_id}`,
    type: FLAG_TYPE,
    source: FLAG_SOURCE,
    catalogue_coffee_id: flag.catalogue_coffee_id,
    quality: flag.quality,
    flag_by: flag.source,
    set_at: flag.set_at,
    coffee_id: flag.coffee_id,
    roaster_slug: flag.roaster_slug,
    ...(flag.country === undefined ? {} : { country: flag.country }),
  };
}

/** The real AWS calls behind a small interface, so a test can pass a fake. The SDK comes from backend/. */
export async function createAws() {
  const req = createRequire(join(root, 'backend', 'package.json'));
  const ddb = req('@aws-sdk/client-dynamodb');
  const lib = req('@aws-sdk/lib-dynamodb');
  const client = lib.DynamoDBDocumentClient.from(new ddb.DynamoDBClient({ region: REGION }));
  return {
    async queryFlags(table, pk) {
      const items = [];
      let start;
      do {
        const page = await client.send(new lib.QueryCommand({
          TableName: table,
          KeyConditionExpression: 'pk = :pk',
          ExpressionAttributeValues: { ':pk': pk },
          // Only the flag's own attributes are read; no other attribute is fetched.
          ProjectionExpression: '#type, #source, catalogue_coffee_id, quality, flag_by, set_at, coffee_id, roaster_slug, country',
          ExpressionAttributeNames: { '#type': 'type', '#source': 'source' },
          ExclusiveStartKey: start,
        }));
        items.push(...(page.Items ?? []));
        start = page.LastEvaluatedKey;
      } while (start !== undefined);
      return items;
    },
    async getItem(table, key) {
      return (await client.send(new lib.GetCommand({ TableName: table, Key: key, ConsistentRead: true }))).Item;
    },
    async putItem(table, item, condition, values) {
      await client.send(new lib.PutCommand({ TableName: table, Item: item, ConditionExpression: condition, ExpressionAttributeValues: values }));
    },
  };
}

function parseArgs(argv) {
  const [command, ...rest] = argv;
  if (command !== 'export' && command !== 'import') throw new RefusedError('usage: highlight-pool-transfer.mjs export --out <file> | import --file <file> --stage dev|prod [--apply] [--i-have-the-owners-approval]');
  const o = { command, out: undefined, file: undefined, stage: undefined, table: undefined, apply: false, approved: false };
  for (let i = 0; i < rest.length; i += 1) {
    const a = rest[i];
    const next = () => {
      i += 1;
      if (rest[i] === undefined) throw new RefusedError(`missing value for ${a}`);
      return rest[i];
    };
    if (a === '--out' && command === 'export') o.out = next();
    else if (a === '--file' && command === 'import') o.file = next();
    else if (a === '--stage' && command === 'import') o.stage = next();
    else if (a === '--table' && command === 'import') o.table = next();
    else if (a === '--apply' && command === 'import') o.apply = true;
    else if (a === '--i-have-the-owners-approval' && command === 'import') o.approved = true;
    else throw new RefusedError(`unknown option ${a} for ${command}`);
  }
  if (command === 'export' && o.out === undefined) throw new RefusedError('give --out <file> (a new file)');
  if (command === 'import') {
    if (o.file === undefined) throw new RefusedError('give --file <file>');
    if (o.stage !== 'dev' && o.stage !== 'prod') throw new RefusedError('give --stage dev or --stage prod');
    if (o.stage === 'prod' && o.apply && !o.approved) throw new RefusedError('refused: a prod write needs --i-have-the-owners-approval as well as --apply');
  }
  return o;
}

function readFileLimited(path) {
  const text = readFileSync(path, 'utf8');
  if (Buffer.byteLength(text, 'utf8') > MAX_FILE_BYTES) throw new RefusedError('refused: the file is too large');
  try {
    return JSON.parse(text);
  } catch {
    throw new RefusedError('refused: the file is not JSON');
  }
}

/** Export: one read of the dev table's flag partition. Writes a new file only. */
export async function runExport(o, log, deps) {
  const aws = deps.aws ?? (await createAws());
  const items = await aws.queryFlags(EXPORT_TABLE, FLAG_PK);
  const flags = [];
  let undecodable = 0;
  for (const item of items) {
    const flag = flagFromItem(item);
    if (flag === undefined) undecodable += 1;
    else flags.push(flag);
  }
  flags.sort((a, b) => (a.catalogue_coffee_id < b.catalogue_coffee_id ? -1 : a.catalogue_coffee_id > b.catalogue_coffee_id ? 1 : 0));
  const s = summarise(flags);
  log(`read ${EXPORT_TABLE}: ${flags.length} flags (${undecodable} items that are not a flag are left out)`);
  log(`good: ${s.good} (phones ${s.goodPhones}, operator ${s.goodOperator}); poor: ${s.poor} (phones ${s.poorPhones}, operator ${s.poorOperator})`);
  log(`good flags without a country: ${flags.filter((f) => f.quality === 'good' && f.country === undefined).length} (the job finds the country from the roaster's cache)`);
  if (s.good < 1) throw new RefusedError('refused: no good flag in the dev table; nothing written');
  const file = {
    format: FORMAT,
    version: FORMAT_VERSION,
    exported_at: (deps.now ?? new Date()).toISOString(),
    source_table: EXPORT_TABLE,
    flags,
  };
  // 'wx': never overwrites an existing file.
  writeFileSync(o.out, `${JSON.stringify(file, null, 2)}\n`, { flag: 'wx', mode: 0o600 });
  log(`wrote ${flags.length} flags to the file you named (ids and values only; check it before the import)`);
  return { written: flags.length, good: s.good };
}

/** Import: validates; dry run by default; --apply writes with the guard. */
export async function runImport(o, log, deps) {
  checkTableName(o.table ?? `cupmark-${o.stage}-main`, o.stage);
  const flags = validateFile(readFileLimited(o.file));
  const s = summarise(flags);
  log(`file ok: ${s.total} flags (good ${s.good}: phones ${s.goodPhones}, operator ${s.goodOperator}; poor ${s.poor})`);
  const table = `cupmark-${o.stage}-main`;
  log(`target: ${table} (stage ${o.stage}, ${REGION}) mode=${o.apply ? 'APPLY' : 'dry run (nothing is read or written)'}`);
  if (!o.apply) {
    for (const f of flags) log(`  ${f.catalogue_coffee_id}  ${f.quality}  ${f.source}  ${f.set_at}  ${f.roaster_slug}${f.country === undefined ? '' : ` ${f.country}`}`);
    log('Dry run: nothing written. Add --apply to write (prod also needs --i-have-the-owners-approval).');
    return { written: 0, planned: flags.length };
  }
  const aws = deps.aws ?? (await createAws());
  const result = { written: 0, kept: 0, kept_operator: 0, kept_newer: 0, kept_unreadable: 0, changed_meanwhile: 0 };
  for (const flag of flags) {
    const key = { pk: FLAG_PK, sk: `COFFEE#${flag.catalogue_coffee_id}` };
    const raw = await aws.getItem(table, key);
    // A stored item that does not decode as a flag is never overwritten: fail closed, count it, keep it.
    const existing = raw === undefined ? undefined : flagFromItem(raw);
    if (raw !== undefined && existing === undefined) {
      result.kept += 1;
      result.kept_unreadable += 1;
      continue;
    }
    const decision = decideWrite(existing, flag);
    if (decision !== 'write') {
      result.kept += 1;
      if (decision === 'kept-operator') result.kept_operator += 1;
      else result.kept_newer += 1;
      continue;
    }
    try {
      await aws.putItem(table, itemFor(flag), IMPORT_CONDITION, { ':phones': 'phones', ':t': flag.set_at });
      result.written += 1;
    } catch (error) {
      // Another write came in between the read and this put: the guard kept what is there.
      if (error?.name !== 'ConditionalCheckFailedException') throw error;
      result.kept += 1;
      result.changed_meanwhile += 1;
    }
  }
  log(`written ${result.written}; kept ${result.kept} (operator flag ${result.kept_operator}, newer flag ${result.kept_newer}, not readable ${result.kept_unreadable}, changed meanwhile ${result.changed_meanwhile})`);
  return result;
}

export async function main(argv, log = console.log, deps = {}) {
  const o = parseArgs(argv);
  if (o.command === 'export') return runExport(o, log, deps);
  return runImport(o, log, deps);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main(process.argv.slice(2)).catch((error) => {
    console.error(error instanceof RefusedError ? error.message : `failed: ${error?.name ?? 'error'}`);
    process.exit(1);
  });
}
