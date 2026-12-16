#!/usr/bin/env node
// Moves brews between the two key layouts of ADR 0103: v1 `BREW#<brewedAt UTC>#<id>` plus the pointer `BREWID#<id>`, and
// v2 `BREW#<id>` alone. One mode per run; the default is a dry run that reads and prints counts only.
//
//   (default)            counts: users, v1-only, twins, v2-only, anomalies, pointers, brews before the year 1000
//   --apply              copy every v1-only brew to its v2 key (a twin); one transaction per brew
//   --verify             every twin equal in content, no anomalies; with --snapshot-in also the per-user snapshot
//   --finish             delete the v1 item and pointer of every twin, drop `migratedFrom`
//                        (deletes data: needs --yes-delete-old-items as well)
//   --undo-copy          undo every twin: delete the v2 item, drop `migratedAt`
//   --reverse            undo twins, then move every v2-only brew back to v1 (item and pointer)
//
// Options: --table <name> (env CUPMARK_TABLE, default cupmark-dev-main), --region <r> (env AWS_REGION, default eu-central-1),
// --max-users <n> (default 100 for writing modes), --skip-users <n> (resume point; the user list is sorted),
// --delay-ms <n> (pause between transactions, default 100), --snapshot-out <file>, --snapshot-in <file>,
// --stage prod --i-have-the-owners-yes (a table that is not cupmark-dev-*), --ignore-nightly-hour (tests only). The region
// can only be eu-central-1. Writing modes refuse from 01:30 to 03:00 UTC (the nightly run is at 02:00 UTC).
//
// The output holds counts only: never an item, a user id or a brew id. Credentials come from the AWS profile of the caller
// (cupmark-operator); nothing is read from or written to anywhere but the table named.
//
// Permissions: Scan, Query, and the Put, Update and Delete inside TransactWriteItems (a transaction is authorised by the
// actions inside it). There is no ConditionCheck anywhere: the dev operator lacks dynamodb:ConditionCheckItem, so every
// condition sits on an item the transaction writes.
//
// Every write is conditional on the state it read, so a concurrent write by the API makes the transaction fail and the brew
// is skipped (counted as `skipped`); a re-run picks it up. Re-running is always safe.
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');

export const DEFAULT_TABLE = 'cupmark-dev-main';
export const DEFAULT_REGION = 'eu-central-1';
export const DEV_PREFIX = 'cupmark-dev-';
export const PROD_PREFIX = 'cupmark-prod-';
export const DEFAULT_MAX_USERS = 100;
export const DEFAULT_DELAY_MS = 100;
/** The pointer item type the API writes (`ITEM_TYPE.brewRef`). */
const POINTER_TYPE = 'BREW_REF';
const ULID = '[0-9A-HJKMNP-TV-Z]{26}';
const V1_SK = new RegExp(`^BREW#(\\d{4}-\\d{2}-\\d{2}T\\d{2}:\\d{2}:\\d{2}\\.\\d{3}Z)#(${ULID})$`);
const V2_SK = new RegExp(`^BREW#(${ULID})$`);
const POINTER_SK = new RegExp(`^BREWID#(${ULID})$`);
const MODES = ['dry-run', 'apply', 'verify', 'finish', 'undo-copy', 'reverse'];
const WRITING = new Set(['apply', 'finish', 'undo-copy', 'reverse']);
const MAX_ATTEMPTS = 5;

export class RefusedError extends Error {}

// ---- arguments and guards ----

export function parseArgs(argv, env = {}) {
  const opts = {
    mode: undefined, table: env.CUPMARK_TABLE ?? DEFAULT_TABLE, region: env.AWS_REGION ?? DEFAULT_REGION, stage: 'dev',
    ownersYes: false, yesDelete: false, ignoreNightlyHour: false, maxUsers: undefined, skipUsers: 0, delayMs: DEFAULT_DELAY_MS,
    snapshotOut: undefined, snapshotIn: undefined,
  };
  const number = (name, value) => {
    if (!/^\d+$/.test(value ?? '')) throw new RefusedError(`${name} needs a whole number`);
    return Number(value);
  };
  const text = (name, value) => {
    if (value === undefined || value.startsWith('--')) throw new RefusedError(`${name} needs a value`);
    return value;
  };
  const setMode = (mode) => {
    if (opts.mode !== undefined && opts.mode !== mode) throw new RefusedError('only one mode per run');
    opts.mode = mode;
  };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--dry-run') setMode('dry-run');
    else if (arg === '--apply') setMode('apply');
    else if (arg === '--verify') setMode('verify');
    else if (arg === '--finish') setMode('finish');
    else if (arg === '--undo-copy') setMode('undo-copy');
    else if (arg === '--reverse') setMode('reverse');
    else if (arg === '--yes-delete-old-items') opts.yesDelete = true;
    else if (arg === '--i-have-the-owners-yes') opts.ownersYes = true;
    else if (arg === '--ignore-nightly-hour') opts.ignoreNightlyHour = true;
    else if (arg === '--table') opts.table = text(arg, argv[++i]);
    else if (arg === '--region') opts.region = text(arg, argv[++i]);
    else if (arg === '--stage') opts.stage = text(arg, argv[++i]);
    else if (arg === '--max-users') opts.maxUsers = number(arg, argv[++i]);
    else if (arg === '--skip-users') opts.skipUsers = number(arg, argv[++i]);
    else if (arg === '--delay-ms') opts.delayMs = number(arg, argv[++i]);
    else if (arg === '--snapshot-out') opts.snapshotOut = text(arg, argv[++i]);
    else if (arg === '--snapshot-in') opts.snapshotIn = text(arg, argv[++i]);
    else throw new RefusedError(`unknown argument: ${arg}`);
  }
  opts.mode ??= 'dry-run';
  if (!MODES.includes(opts.mode)) throw new RefusedError('unknown mode');
  return opts;
}

/** The table and stage rules: dev tables freely, anything else only with `--stage prod` and the owner's yes. */
export function checkTarget(opts) {
  if (opts.region !== DEFAULT_REGION) throw new RefusedError(`the region is ${DEFAULT_REGION}; no data leaves it`);
  if (opts.stage !== 'dev' && opts.stage !== 'prod') throw new RefusedError('--stage is dev or prod');
  if (opts.stage === 'dev') {
    if (!opts.table.startsWith(DEV_PREFIX)) {
      throw new RefusedError(`table ${opts.table} does not start with ${DEV_PREFIX}; prod needs --stage prod and --i-have-the-owners-yes`);
    }
    return;
  }
  if (!opts.table.startsWith(PROD_PREFIX)) throw new RefusedError(`--stage prod needs a table that starts with ${PROD_PREFIX}`);
  if (!opts.ownersYes) throw new RefusedError('prod needs --i-have-the-owners-yes (the owner decides, not the script)');
}

/**
 * The nightly aggregates run is scheduled at 02:00 UTC with a flexible window of 15 minutes (infra/src/config.ts) and takes
 * a few minutes: no write runs from 01:30 to 03:00 UTC, whatever the local time zone of the machine is.
 */
export function inNightlyHour(date) {
  const minutes = date.getUTCHours() * 60 + date.getUTCMinutes();
  return minutes >= 90 && minutes < 180;
}

export function checkMode(opts, now) {
  if (opts.mode === 'finish' && !opts.yesDelete) throw new RefusedError('--finish deletes the old items: add --yes-delete-old-items');
  if (opts.yesDelete && opts.mode !== 'finish') throw new RefusedError('--yes-delete-old-items belongs to --finish only');
  if (WRITING.has(opts.mode) && !opts.ignoreNightlyHour && inNightlyHour(now)) {
    throw new RefusedError('no writes from 01:30 to 03:00 UTC: the nightly run starts at 02:00 UTC');
  }
}

// ---- reading a partition ----

/** Content equality that ignores key order. */
function canonical(value) {
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  if (value !== null && typeof value === 'object') {
    return `{${Object.keys(value).sort().map((k) => `${JSON.stringify(k)}:${canonical(value[k])}`).join(',')}}`;
  }
  return JSON.stringify(value);
}

/** The brew without the key and the two marks: what both halves of a twin must agree on. */
function content(item) {
  const { sk: _sk, migratedAt: _a, migratedFrom: _b, ...rest } = item;
  return rest;
}

function yearBefore1000(iso) {
  const date = new Date(iso);
  return !Number.isNaN(date.getTime()) && date.getUTCFullYear() < 1000;
}

function v1KeyOf(item) {
  const brewedAt = item.values?.brewed_at;
  const date = typeof brewedAt === 'string' ? new Date(brewedAt) : new Date(NaN);
  if (Number.isNaN(date.getTime()) || date.getUTCFullYear() < 0 || date.getUTCFullYear() > 9999) return undefined;
  return `BREW#${date.toISOString()}#${item.brewId}`;
}

/**
 * Sorts a partition's `BREW` items into states. Returns the lists to act on and the counters. A brew whose items do not fit
 * the rules of ADR 0103 point 5 is an anomaly: it is counted and never touched.
 */
export function classify(items) {
  const byId = new Map();
  const slot = (id) => {
    if (!byId.has(id)) byId.set(id, { v1: [], v2: [], pointers: [] });
    return byId.get(id);
  };
  let anomalies = 0;
  for (const item of items) {
    const sk = item.sk;
    const v1 = V1_SK.exec(sk);
    const v2 = V2_SK.exec(sk);
    const pointer = POINTER_SK.exec(sk);
    if (v1 !== null) slot(v1[2]).v1.push({ item, year: v1[1] });
    else if (v2 !== null) slot(v2[1]).v2.push(item);
    else if (pointer !== null) slot(pointer[1]).pointers.push(item);
    else anomalies++;
  }
  const counts = { v1Only: 0, twins: 0, v2Only: 0, twinsDiffer: 0, anomalies, pointers: 0, pointersWithoutBrew: 0, brewsWithoutPointer: 0, before1000: 0 };
  const lists = { v1Only: [], twins: [], v2Only: [], twinsDiffer: [] };
  const brews = [];
  for (const [id, entry] of byId) {
    counts.pointers += entry.pointers.length;
    if (entry.v1.length === 0) counts.pointersWithoutBrew += entry.pointers.length;
    else if (entry.pointers.length === 0) counts.brewsWithoutPointer++;
    if (entry.v1.length > 1 || entry.v2.length > 1 || entry.pointers.length > 1 || (entry.v1.length === 0 && entry.v2.length === 0)) {
      counts.anomalies++;
      continue;
    }
    const v1 = entry.v1[0]?.item;
    const v2 = entry.v2[0];
    const pointer = entry.pointers[0];
    const pointerOk = pointer === undefined || (v1 !== undefined && pointer.brewSk === v1.sk);
    const typed = (item) => item !== undefined && item.brewId === id && typeof item.createdAt === 'string' && (item.updatedAt === undefined || typeof item.updatedAt === 'string') && typeof item.values?.brewed_at === 'string';
    if ((v1 !== undefined && !typed(v1)) || (v2 !== undefined && !typed(v2))) {
      counts.anomalies++;
      continue;
    }
    if (entry.v1[0]?.year.startsWith('0') || yearBefore1000((v1 ?? v2).values.brewed_at)) counts.before1000++;
    if (v1 !== undefined && v2 === undefined) {
      if (v1.migratedAt !== undefined) counts.anomalies++;
      else {
        counts.v1Only++;
        lists.v1Only.push({ v1, pointer, pointerOk });
        brews.push(v1);
      }
    } else if (v1 === undefined && v2 !== undefined) {
      if (v2.migratedFrom !== undefined) counts.anomalies++;
      else {
        counts.v2Only++;
        lists.v2Only.push({ v2 });
        brews.push(v2);
      }
    } else if (v1.migratedAt !== undefined && v2.migratedFrom === v1.sk) {
      if (canonical(content(v1)) === canonical(content(v2))) {
        counts.twins++;
        lists.twins.push({ v1, v2, pointer, pointerOk });
        brews.push(v1);
      } else {
        counts.twinsDiffer++;
        lists.twinsDiffer.push({ v1, v2 });
      }
    } else counts.anomalies++;
  }
  return { counts, lists, brews };
}

/** Distinct brews and a SHA-256 of the brew list in id order, the same in either layout. */
export function snapshotOf(brews) {
  const sorted = [...brews].sort((a, b) => (a.brewId < b.brewId ? -1 : 1));
  const hash = createHash('sha256');
  for (const brew of sorted) hash.update(`${brew.brewId}\n${canonical(content(brew))}\n`);
  return { n: sorted.length, sha256: hash.digest('hex') };
}

const userKey = (pk) => createHash('sha256').update(pk).digest('hex').slice(0, 16);

// ---- the writes ----

/** The condition that the item is as read: `updatedAt` equal to what was read, or still absent when it was absent. */
function asRead(item) {
  return item.updatedAt === undefined
    ? { expression: 'attribute_not_exists(updatedAt)', values: {} }
    : { expression: 'updatedAt = :read', values: { ':read': item.updatedAt } };
}

/** `ConditionExpression` and `ExpressionAttributeValues` from a condition head, the as-read condition and more values. */
function guard(head, item, values = {}) {
  const read = asRead(item);
  const all = { ...values, ...read.values };
  return {
    ConditionExpression: [head, read.expression].filter((t) => t !== '').join(' AND '),
    ...(Object.keys(all).length === 0 ? {} : { ExpressionAttributeValues: all }),
  };
}

function copyTransaction(table, { v1 }, at) {
  const v2sk = `BREW#${v1.brewId}`;
  return [
    { Put: { TableName: table, Item: { ...v1, sk: v2sk, migratedFrom: v1.sk }, ConditionExpression: 'attribute_not_exists(pk)' } },
    {
      Update: {
        TableName: table, Key: { pk: v1.pk, sk: v1.sk }, UpdateExpression: 'SET migratedAt = :at',
        ...guard('attribute_not_exists(migratedAt)', v1, { ':at': at }),
      },
    },
  ];
}

function undoTransaction(table, { v1, v2 }) {
  return [
    { Delete: { TableName: table, Key: { pk: v2.pk, sk: v2.sk }, ...guard('migratedFrom = :sk', v2, { ':sk': v1.sk }) } },
    { Update: { TableName: table, Key: { pk: v1.pk, sk: v1.sk }, UpdateExpression: 'REMOVE migratedAt', ...guard('attribute_exists(migratedAt)', v1) } },
  ];
}

function finishTransaction(table, { v1, v2, pointer }) {
  return [
    { Delete: { TableName: table, Key: { pk: v1.pk, sk: v1.sk }, ...guard('attribute_exists(migratedAt)', v1) } },
    ...(pointer === undefined
      ? []
      : [{ Delete: { TableName: table, Key: { pk: pointer.pk, sk: pointer.sk }, ConditionExpression: 'brewSk = :sk', ExpressionAttributeValues: { ':sk': v1.sk } } }]),
    { Update: { TableName: table, Key: { pk: v2.pk, sk: v2.sk }, UpdateExpression: 'REMOVE migratedFrom', ...guard('migratedFrom = :sk', v2, { ':sk': v1.sk }) } },
  ];
}

function moveBackTransaction(table, { v2 }) {
  const sk = v1KeyOf(v2);
  if (sk === undefined) return undefined;
  const { migratedFrom: _drop, ...rest } = v2;
  return [
    { Put: { TableName: table, Item: { ...rest, sk }, ConditionExpression: 'attribute_not_exists(pk)' } },
    {
      Put: {
        TableName: table, ConditionExpression: 'attribute_not_exists(pk)',
        Item: { pk: v2.pk, sk: `BREWID#${v2.brewId}`, type: POINTER_TYPE, brewId: v2.brewId, brewSk: sk, createdAt: v2.createdAt },
      },
    },
    { Delete: { TableName: table, Key: { pk: v2.pk, sk: v2.sk }, ...guard('attribute_not_exists(migratedFrom)', v2) } },
  ];
}

// ---- the run ----

const sleepFor = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** One transaction; true when it committed, false when a concurrent write made a condition fail (the brew is skipped). */
async function attempt(db, items, sleep) {
  for (let n = 1; ; n++) {
    try {
      await db.transact(items);
      return true;
    } catch (error) {
      if (error?.name !== 'TransactionCanceledException') throw error;
      const codes = (error.CancellationReasons ?? []).map((r) => r?.Code);
      const throttled = codes.some((c) => c === 'ThrottlingError' || c === 'ProvisionedThroughputExceeded');
      if (!throttled) return false;
      if (n >= MAX_ATTEMPTS) throw error;
      await sleep(200 * 2 ** n);
    }
  }
}

function readSnapshot(file) {
  try {
    return JSON.parse(readFileSync(file, 'utf8'));
  } catch {
    return undefined;
  }
}

/**
 * Runs one mode. `deps`: `db` (listPartitions, queryBrews, transact), `now` (a function), `out` (a line printer), `sleep`.
 * Returns the exit code: 0 done, 1 a verify failure or an error, 2 refused.
 */
export async function run(argv, deps) {
  const { db, out = console.log, now = () => new Date(), sleep = sleepFor, env = {} } = deps;
  let opts;
  try {
    opts = parseArgs(argv, env);
    checkTarget(opts);
    checkMode(opts, now());
  } catch (error) {
    if (!(error instanceof RefusedError)) throw error;
    out(`refused: ${error.message}`);
    return 2;
  }
  const write = WRITING.has(opts.mode);
  const maxUsers = opts.maxUsers ?? (write ? DEFAULT_MAX_USERS : Infinity);
  const table = opts.table;
  const total = { users: 0, v1Only: 0, twins: 0, v2Only: 0, twinsDiffer: 0, anomalies: 0, pointers: 0, pointersWithoutBrew: 0, brewsWithoutPointer: 0, before1000: 0 };
  const done = { copied: 0, undone: 0, finished: 0, movedBack: 0, skipped: 0 };
  const snapshot = {};
  const wanted = opts.snapshotIn === undefined ? undefined : readSnapshot(opts.snapshotIn);
  if (opts.snapshotIn !== undefined && wanted === undefined) {
    out('refused: --snapshot-in cannot be read');
    return 2;
  }
  let snapshotChecked = 0;
  let snapshotDiffers = 0;
  let stoppedForNightly = false;

  const pks = [...(await db.listPartitions())].sort();
  const slice = pks.slice(opts.skipUsers, opts.skipUsers + maxUsers);
  const run1 = async (items) => {
    const ok = await attempt(db, items, sleep);
    if (opts.delayMs > 0) await sleep(opts.delayMs);
    return ok;
  };

  for (const pk of slice) {
    if (write && !opts.ignoreNightlyHour && inNightlyHour(now())) {
      stoppedForNightly = true;
      break;
    }
    const { counts, lists, brews } = classify(await db.queryBrews(pk));
    total.users++;
    for (const key of Object.keys(counts)) total[key] += counts[key];
    snapshot[userKey(pk)] = snapshotOf(brews);

    if (opts.mode === 'apply') {
      const at = now().toISOString();
      for (const brew of lists.v1Only) (await run1(copyTransaction(table, brew, at))) ? done.copied++ : done.skipped++;
    } else if (opts.mode === 'undo-copy' || opts.mode === 'reverse') {
      for (const twin of lists.twins) (await run1(undoTransaction(table, twin))) ? done.undone++ : done.skipped++;
      if (opts.mode === 'reverse') {
        for (const brew of lists.v2Only) {
          const items = moveBackTransaction(table, brew);
          if (items === undefined) done.skipped++;
          else (await run1(items)) ? done.movedBack++ : done.skipped++;
        }
      }
    } else if (opts.mode === 'finish') {
      for (const twin of lists.twins) {
        if (!twin.pointerOk) done.skipped++;
        else (await run1(finishTransaction(table, twin))) ? done.finished++ : done.skipped++;
      }
    } else if (opts.mode === 'verify' && wanted !== undefined) {
      const expected = wanted[userKey(pk)];
      if (expected !== undefined) {
        snapshotChecked++;
        const now1 = snapshot[userKey(pk)];
        if (expected.n !== now1.n || expected.sha256 !== now1.sha256) snapshotDiffers++;
      }
    }
  }

  if (opts.mode === 'verify' && wanted !== undefined && opts.skipUsers === 0 && opts.maxUsers === undefined) {
    // A whole run: a user of the snapshot with no partition left lost all its brews.
    const present = new Set(pks.map(userKey));
    for (const key of Object.keys(wanted)) if (!present.has(key)) snapshotDiffers++;
  }
  const remaining = Math.max(0, pks.length - opts.skipUsers - slice.length);
  out(`mode: ${opts.mode}`);
  out(`users_total: ${pks.length}`);
  out(`users_read: ${total.users}`);
  for (const key of ['v1Only', 'twins', 'v2Only', 'twinsDiffer', 'anomalies', 'pointers', 'pointersWithoutBrew', 'brewsWithoutPointer', 'before1000']) {
    out(`${key.replace(/[A-Z]/g, (c) => `_${c.toLowerCase()}`)}: ${total[key]}`);
  }
  if (write) for (const [key, value] of Object.entries(done)) out(`${key.replace(/[A-Z]/g, (c) => `_${c.toLowerCase()}`)}: ${value}`);
  if (stoppedForNightly) out('stopped: the nightly hour began; run again later');
  if (remaining > 0 || stoppedForNightly) out(`next_skip_users: ${opts.skipUsers + total.users}`);

  if (opts.snapshotOut !== undefined) {
    const merged = { ...(readSnapshot(opts.snapshotOut) ?? {}), ...snapshot };
    writeFileSync(opts.snapshotOut, `${JSON.stringify(merged)}\n`);
    out(`snapshot_users_written: ${Object.keys(snapshot).length}`);
  }

  if (opts.mode === 'verify') {
    const failures = total.twinsDiffer + total.anomalies + snapshotDiffers;
    if (wanted !== undefined) {
      out(`snapshot_users_checked: ${snapshotChecked}`);
      out(`snapshot_users_differ: ${snapshotDiffers}`);
    }
    out(failures === 0 ? 'verify: ok' : `verify: FAILED (${failures})`);
    return failures === 0 ? 0 : 1;
  }
  return 0;
}

// ---- the real AWS calls ----

/** Needs `npm ci` in backend/ first (the SDK is backend's). Credentials come from the caller's profile or environment. */
export async function createAws(table, region) {
  const req = createRequire(join(root, 'backend', 'package.json'));
  const ddb = req('@aws-sdk/client-dynamodb');
  const lib = req('@aws-sdk/lib-dynamodb');
  const client = lib.DynamoDBDocumentClient.from(new ddb.DynamoDBClient({ region }), { marshallOptions: { removeUndefinedValues: true } });
  return {
    async listPartitions() {
      const pks = new Set();
      let start;
      do {
        const page = await client.send(new lib.ScanCommand({
          TableName: table, ExclusiveStartKey: start, ProjectionExpression: 'pk',
          FilterExpression: 'begins_with(pk, :user) AND (begins_with(sk, :brew) OR begins_with(sk, :ref))',
          ExpressionAttributeValues: { ':user': 'USER#', ':brew': 'BREW#', ':ref': 'BREWID#' },
        }));
        for (const item of page.Items ?? []) pks.add(item.pk);
        start = page.LastEvaluatedKey;
      } while (start !== undefined);
      return [...pks];
    },
    async queryBrews(pk) {
      const items = [];
      let start;
      do {
        const page = await client.send(new lib.QueryCommand({
          TableName: table, ExclusiveStartKey: start, ConsistentRead: true,
          KeyConditionExpression: 'pk = :pk AND begins_with(sk, :p)', ExpressionAttributeValues: { ':pk': pk, ':p': 'BREW' },
        }));
        items.push(...(page.Items ?? []));
        start = page.LastEvaluatedKey;
      } while (start !== undefined);
      return items;
    },
    async transact(items) {
      await client.send(new lib.TransactWriteCommand({ TransactItems: items }));
    },
  };
}

async function main() {
  let opts;
  try {
    opts = parseArgs(process.argv.slice(2), process.env);
    checkTarget(opts);
    checkMode(opts, new Date());
  } catch (error) {
    if (!(error instanceof RefusedError)) throw error;
    console.log(`refused: ${error.message}`);
    process.exit(2);
  }
  const db = await createAws(opts.table, opts.region);
  try {
    process.exitCode = await run(process.argv.slice(2), { db, env: process.env });
  } catch (error) {
    // The name only: an error message could quote an item.
    console.log(`failed: ${error?.name ?? 'Error'}`);
    process.exitCode = 1;
  }
}

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href) await main();
