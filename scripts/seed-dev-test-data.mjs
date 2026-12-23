#!/usr/bin/env node
// Seeds made-up raters into the DEV stage so one tester can see community numbers
// (aggregates need 5 distinct raters, ADR 0111; a method's top recipe needs 20, ADR 0047).
// Dry run by default: prints what it would write. `--apply` writes. `--remove` lists the
// items of the reserved user ids and `--remove --apply` deletes exactly those.
// Usage: see scripts/README.md. No secrets: the AWS SDK takes the operator's own credentials.
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');

/**
 * Reserved fake user ids: `5eed5eed-0000-0000-0000-<12 hex>`. They have the shape the backend
 * accepts for a user id, but the version digit is 0; a Cognito sub is a random (version 4) UUID,
 * so a real sub can never carry this prefix.
 */
export const FAKE_USER_PREFIX = '5eed5eed-0000-0000-0000-';
export const PARTITION_PREFIX = `USER#${FAKE_USER_PREFIX}`;
export const ID_PREFIX = '0SEED';
export const REGION = 'eu-central-1';
export const DEFAULT_TABLE = 'cupmark-dev-main';
export const DEFAULT_RATERS = 20;
// The same number as MIN_RATERS in backend/src/aggregation/config.ts (ADR 0111). A plain script cannot
// import that TypeScript file; backend/test/seed-dev-test-data.test.ts asserts the two are equal.
export const MIN_RATERS = 5;
export const MAX_RATERS = 40;
export const BREWS_PER_BEAN = 3;
export const TTL_DAYS = 30;
const ULID = /^[0-9A-HJKMNP-TV-Z]{26}$/;
const CROCKFORD = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
const PLAIN_METHODS = ['espresso', 'v60', 'aeropress'];
// Starting points per method; the values are jittered and clamped to the vocabulary ranges.
const RECIPES = {
  espresso: { dose_dg: 180, water_g: 36, water_temp_c: 93, brew_time_s: 28, grind_normalised: 2 },
  v60: { dose_dg: 150, water_g: 250, water_temp_c: 93, brew_time_s: 170, grind_normalised: 5.5 },
  aeropress: { dose_dg: 150, water_g: 220, water_temp_c: 88, brew_time_s: 120, grind_normalised: 4 },
};

export class RefusedError extends Error {}

function latestVocabulary(dir = join(root, 'contracts', 'vocabulary')) {
  const versions = readdirSync(dir).filter((n) => /^v\d+$/.test(n)).map((n) => Number(n.slice(1))).sort((a, b) => a - b);
  const version = versions[versions.length - 1];
  const read = (f) => JSON.parse(readFileSync(join(dir, `v${version}`, f), 'utf8'));
  const brew = read('brew.json');
  const criteria = read('criteria.json');
  const notes = read('flavour_notes.json');
  return {
    version,
    methods: brew.methods.map((m) => m.id),
    machineMethods: Object.entries(brew.field_rules.machine_strength.allowed_methods).filter(([, ok]) => ok).map(([id]) => id),
    strengths: brew.machine_strength.map((m) => m.id),
    amounts: brew.machine_amount.map((m) => m.id),
    waterTypes: brew.water_types.map((m) => m.id),
    ranges: brew.ranges,
    criteria: criteria.criteria.map((c) => c.id),
    scale: criteria.scale,
    dimensions: criteria.intensity_dimensions.map((c) => c.id),
    levels: criteria.intensity_levels.map((c) => c.id),
    flavourNotes: notes.flavour_categories.flatMap((c) => c.flavour_notes.map((n) => n.id)),
    maxNotes: notes.max_picks,
  };
}

/** A small deterministic generator (mulberry32) seeded from text, so a run is reproducible. */
function rng(text) {
  let a = createHash('sha256').update(text).digest().readUInt32LE(0);
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function fakeUserId(index) {
  return `${FAKE_USER_PREFIX}${index.toString(16).padStart(12, '0')}`;
}

/** A deterministic id in the contract's Id form, starting with the marker `0SEED`. */
export function fakeId(...parts) {
  const hash = createHash('sha256').update(parts.join('|')).digest();
  let out = ID_PREFIX;
  for (let i = 0; out.length < 26; i += 1) out += CROCKFORD[hash[i] & 31];
  return out;
}

const pick = (random, list) => list[Math.floor(random() * list.length)];
const clamp = (v, range) => Math.min(range.maximum, Math.max(range.minimum, v));
const roundTo = (v, step) => Math.round(v / step) * step;
const jitter = (random, base, spread, range, step) => clamp(roundTo(base + (random() * 2 - 1) * spread, step), range);
const isoDay = (date) => date.toISOString().slice(0, 10);

function parameters(vocab, random, method, machineIndex) {
  const r = vocab.ranges;
  if (vocab.machineMethods.includes(method)) {
    // A spread over the middle of the wheels, so a clear most-used setting exists but not every cup is alike.
    const mid = (list) => list[Math.min(list.length - 1, Math.max(0, Math.floor(list.length / 2) + Math.floor(random() * 3) - 1))];
    return { method, machine_strength: mid(vocab.strengths), machine_amount: mid(vocab.amounts) };
  }
  const base = RECIPES[method];
  return {
    method,
    dose_dg: jitter(random, base.dose_dg, base.dose_dg * 0.06, { minimum: r.dose_g.minimum * 10, maximum: r.dose_g.maximum * 10 }, 1),
    water_g: jitter(random, base.water_g, base.water_g * 0.06, r.water_g, 1),
    water_temp_c: jitter(random, base.water_temp_c, 2, r.water_temp_c, 1),
    brew_time_s: jitter(random, base.brew_time_s, base.brew_time_s * 0.1, r.brew_time_s, 1),
    grind_normalised: jitter(random, base.grind_normalised, 0.5, r.grind_normalised, 0.5),
    water_type: pick(random, vocab.waterTypes),
  };
}

function rating(vocab, random, quality) {
  const { minimum, maximum, multipleOf } = vocab.scale;
  const scores = {};
  for (const id of vocab.criteria) scores[id] = clamp(roundTo(quality + (random() * 2 - 1) * 0.9, multipleOf), { minimum, maximum });
  const notes = new Set();
  const count = 1 + Math.floor(random() * Math.min(3, vocab.maxNotes));
  while (notes.size < count) notes.add(pick(random, vocab.flavourNotes));
  return {
    scores,
    intensities: Object.fromEntries(vocab.dimensions.map((d) => [d, pick(random, vocab.levels)])),
    flavour_notes: [...notes],
    buy_again: quality >= 3.5,
  };
}

/**
 * Builds every item to write. `beans` and `machineBeans` are our bean ids (ULIDs) of coffees the
 * tester has; they must exist in the table (checked on --apply). A bean in `machineBeans` is
 * brewed with a machine method, the others with espresso, v60 or aeropress in turn.
 * Raters are made up and say yes to all three sharing answers, so they count with the sharing switch on and off (ADR 0112); each rates every bean in three cups on separate days.
 */
export function buildItems({ beans, machineBeans = [], raters = DEFAULT_RATERS, now = new Date(), vocab = latestVocabulary() }) {
  const nowMs = now.getTime();
  const expires = Math.floor(nowMs / 1000) + TTL_DAYS * 86400;
  const marker = { seed_data: true, expires_at: expires };
  const at = now.toISOString();
  const items = [];
  const all = [...beans.map((id, i) => ({ id, method: PLAIN_METHODS[i % PLAIN_METHODS.length] })), ...machineBeans.map((id, i) => ({ id, method: vocab.machineMethods[i % vocab.machineMethods.length] }))];
  for (let u = 1; u <= raters; u += 1) {
    const user = fakeUserId(u);
    const pk = `USER#${user}`;
    items.push({ pk, sk: 'PROFILE', type: 'PROFILE', values: { locale: 'en', consent: { contribute_to_aggregates: true, contribute_shelf_statistics: true, contribute_roaster_talks: true } }, createdAt: at, updatedAt: at, ...marker });
    for (const [b, bean] of all.entries()) {
      const random = rng(`${user}|${bean.id}`);
      // Each rater has a taste of their own, so the criteria are not all the same.
      const quality = 2.5 + random() * 2 + (b % 2 === 0 ? 0 : -0.3);
      const shelfEntryId = fakeId('shelf', user, bean.id);
      const purchase = new Date(nowMs - 40 * 86400000);
      items.push({
        pk, sk: `SHELF#${shelfEntryId}`, type: 'SHELF', shelfEntryId, beanId: bean.id,
        purchaseDate: isoDay(purchase),
        values: { vocabulary_version: vocab.version, bean_id: bean.id, purchase_date: isoDay(purchase) },
        brewCount: BREWS_PER_BEAN, createdAt: at, updatedAt: at, ...marker,
      });
      for (let n = 0; n < BREWS_PER_BEAN; n += 1) {
        const brewId = fakeId('brew', user, bean.id, String(n));
        const brewedAt = new Date(nowMs - (3 + n * 6 + Math.floor(random() * 4)) * 86400000);
        brewedAt.setUTCHours(8 + Math.floor(random() * 10), Math.floor(random() * 60), 0, 0);
        const brewedIso = brewedAt.toISOString();
        const values = {
          vocabulary_version: vocab.version,
          shelf_entry_id: shelfEntryId,
          brewed_at: brewedIso,
          parameters: parameters(vocab, random, bean.method, b),
          rating: rating(vocab, random, quality),
        };
        const sk = `BREW#${brewedIso}#${brewId}`;
        items.push({ pk, sk, type: 'BREW', brewId, shelfEntryId, beanId: bean.id, values, createdAt: at, updatedAt: at, ...marker });
        items.push({ pk, sk: `BREWID#${brewId}`, type: 'BREW_REF', brewId, brewSk: sk, createdAt: at, ...marker });
      }
    }
  }
  return items;
}

/** Refusal rules. Throws RefusedError; nothing else is checked after the first failure. */
export function checkTarget({ stage, table, region }) {
  if (stage !== 'dev') throw new RefusedError(`refused: this tool seeds the dev stage only (got stage "${stage}")`);
  if (typeof table !== 'string' || !/^cupmark-dev-[a-z0-9-]+$/.test(table)) throw new RefusedError(`refused: the table name must start with "cupmark-dev-" (got "${table}")`);
  if (/prod/i.test(table)) throw new RefusedError('refused: a prod table is never touched');
  if (region !== REGION) throw new RefusedError(`refused: the region must be ${REGION}`);
}

export function parseArgs(argv) {
  const out = { stage: 'dev', table: DEFAULT_TABLE, region: REGION, raters: DEFAULT_RATERS, beans: [], machineBeans: [], apply: false, remove: false };
  const list = (v) => (v ?? '').split(',').map((s) => s.trim()).filter(Boolean);
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    const next = () => {
      i += 1;
      if (argv[i] === undefined) throw new RefusedError(`missing value for ${a}`);
      return argv[i];
    };
    if (a === '--apply') out.apply = true;
    else if (a === '--remove') out.remove = true;
    else if (a === '--stage') out.stage = next();
    else if (a === '--table') out.table = next();
    else if (a === '--region') out.region = next();
    else if (a === '--account') out.account = next();
    else if (a === '--raters') out.raters = Number(next());
    else if (a === '--beans') out.beans.push(...list(next()));
    else if (a === '--machine-beans') out.machineBeans.push(...list(next()));
    else if (a === '--beans-file') {
      // An untracked local file: one bean id per line, a line "machine: <id>" marks a machine coffee. `#` starts a comment.
      for (const line of readFileSync(next(), 'utf8').split('\n')) {
        const t = line.replace(/#.*/, '').trim();
        if (t.startsWith('machine:')) out.machineBeans.push(t.slice(8).trim());
        else if (t) out.beans.push(t);
      }
    } else throw new RefusedError(`unknown option ${a}`);
  }
  return out;
}

export function checkInput(o) {
  checkTarget(o);
  if (o.remove) return;
  if (!Number.isInteger(o.raters) || o.raters < MIN_RATERS || o.raters > MAX_RATERS) throw new RefusedError(`--raters must be a whole number from ${MIN_RATERS} to ${MAX_RATERS}`);
  const ids = [...o.beans, ...o.machineBeans];
  if (ids.length === 0) throw new RefusedError('give the coffees to rate: --beans <id,id> and/or --machine-beans <id> (or --beans-file)');
  for (const id of ids) if (!ULID.test(id)) throw new RefusedError(`not a bean id: "${id}"`);
  if (new Set(ids).size !== ids.length) throw new RefusedError('a bean id is given twice');
}

/** The real AWS calls, behind one small interface so a test can pass a fake. Needs `npm ci` in backend/ first (the SDK is backend's). */
export async function createAws() {
  const req = createRequire(join(root, 'backend', 'package.json'));
  const ddb = req('@aws-sdk/client-dynamodb');
  const lib = req('@aws-sdk/lib-dynamodb');
  const base = new ddb.DynamoDBClient({ region: REGION });
  const client = lib.DynamoDBDocumentClient.from(base);
  return {
    async describeTable(table) {
      const r = await base.send(new ddb.DescribeTableCommand({ TableName: table }));
      return { arn: r.Table?.TableArn };
    },
    async listTags(arn) {
      const tags = {};
      let token;
      do {
        const r = await base.send(new ddb.ListTagsOfResourceCommand({ ResourceArn: arn, NextToken: token }));
        for (const t of r.Tags ?? []) tags[t.Key] = t.Value;
        token = r.NextToken;
      } while (token);
      return tags;
    },
    async scanPrefix(table, prefix) {
      const keys = [];
      let start;
      do {
        const page = await client.send(new lib.ScanCommand({
          TableName: table, ExclusiveStartKey: start, ProjectionExpression: 'pk, sk',
          FilterExpression: 'begins_with(pk, :p)', ExpressionAttributeValues: { ':p': prefix },
        }));
        for (const it of page.Items ?? []) keys.push({ pk: it.pk, sk: it.sk });
        start = page.LastEvaluatedKey;
      } while (start);
      return keys;
    },
    async getItem(table, key) {
      return (await client.send(new lib.GetCommand({ TableName: table, Key: key }))).Item;
    },
    async putItem(table, item, condition) {
      await client.send(new lib.PutCommand({ TableName: table, Item: item, ConditionExpression: condition }));
    },
    async deleteItem(table, key, condition, values) {
      await client.send(new lib.DeleteCommand({ TableName: table, Key: key, ConditionExpression: condition, ExpressionAttributeValues: values }));
    },
  };
}

export const PUT_CONDITION = 'attribute_not_exists(pk)';
export const DELETE_CONDITION = 'begins_with(pk, :p) AND seed_data = :t';

function summarise(keys) {
  const kinds = {};
  for (const { sk } of keys) kinds[sk.split('#')[0]] = (kinds[sk.split('#')[0]] ?? 0) + 1;
  return `${keys.length} items for ${new Set(keys.map((k) => k.pk)).size} fake users ${JSON.stringify(kinds)}`;
}

/**
 * Before any AWS write or delete: the table must be the dev table of this repo. The table's own ARN
 * (DescribeTable, resolved in the caller's account) must carry the account the operator names with
 * --account and region eu-central-1, and the table must be tagged project=cupmark.
 */
export async function checkTable(aws, o) {
  if (!/^\d{12}$/.test(o.account ?? '')) throw new RefusedError('refused: give the account you expect with --account <12 digits>');
  const { arn } = await aws.describeTable(o.table);
  const parts = typeof arn === 'string' ? arn.split(':') : [];
  if (parts[3] !== REGION || parts[4] !== o.account || parts[5] !== `table/${o.table}`) throw new RefusedError('refused: the table is not in the expected account and region');
  const tags = await aws.listTags(arn);
  if (tags.project !== 'cupmark') throw new RefusedError('refused: the table is not tagged project=cupmark');
}

export async function main(argv, log = console.log, deps = {}) {
  const o = parseArgs(argv);
  checkInput(o);
  log(`stage=dev table=${o.table} region=${o.region} mode=${o.apply ? 'APPLY' : 'dry run (nothing is written)'}`);
  if (o.remove) {
    if (!o.apply) log('Dry run. With --apply this deletes the items below.');
    const aws = deps.aws ?? (await createAws());
    await checkTable(aws, o);
    const found = await aws.scanPrefix(o.table, PARTITION_PREFIX);
    // Whatever the scan returns, only keys under the reserved prefix are ever listed or deleted.
    const keys = found.filter((k) => typeof k.pk === 'string' && k.pk.startsWith(PARTITION_PREFIX));
    log(`items with the reserved prefix ${PARTITION_PREFIX}: ${summarise(keys)}${found.length > keys.length ? ` (${found.length - keys.length} others ignored)` : ''}`);
    if (!o.apply) return { deleted: 0, listed: keys.length };
    let deleted = 0;
    for (const k of keys) {
      try {
        await aws.deleteItem(o.table, k, DELETE_CONDITION, { ':p': PARTITION_PREFIX, ':t': true });
        deleted += 1;
      } catch (error) {
        // Already gone (the table's TTL removed it) or not marked as seed data: nothing to delete.
        if (error?.name !== 'ConditionalCheckFailedException') throw error;
      }
    }
    log(`deleted ${deleted} of ${keys.length} items. Run the nightly rebuild (scripts/README.md) so the aggregates drop the made-up raters.`);
    return { deleted, listed: keys.length };
  }
  const items = buildItems({ beans: o.beans, machineBeans: o.machineBeans, raters: o.raters, now: deps.now });
  log(`beans to rate (${o.beans.length + o.machineBeans.length}):`);
  for (const id of o.beans) log(`  ${id}  (plain brews)`);
  for (const id of o.machineBeans) log(`  ${id}  (machine brews with strength and amount)`);
  log(`would write: ${summarise(items)}; ${o.raters} raters x ${BREWS_PER_BEAN} cups per bean; items expire after ${TTL_DAYS} days (table TTL)`);
  if (!o.apply) {
    log('Dry run: nothing written. Add --apply to write.');
    return { written: 0, planned: items.length };
  }
  const aws = deps.aws ?? (await createAws());
  await checkTable(aws, o);
  const existing = (await aws.scanPrefix(o.table, PARTITION_PREFIX)).filter((k) => k.pk?.startsWith(PARTITION_PREFIX));
  if (existing.length > 0) throw new RefusedError(`refused: ${existing.length} seed items exist already; run --remove --apply first`);
  for (const id of [...o.beans, ...o.machineBeans]) {
    if (!(await aws.getItem(o.table, { pk: `BEAN#${id}`, sk: 'META' }))) throw new RefusedError(`refused: bean ${id} is not in ${o.table}`);
  }
  let written = 0;
  for (const item of items) {
    await aws.putItem(o.table, item, PUT_CONDITION);
    written += 1;
  }
  log(`wrote ${written} items. Run the nightly rebuild (scripts/README.md) to see the numbers.`);
  return { written, planned: items.length };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main(process.argv.slice(2)).catch((error) => {
    console.error(error instanceof RefusedError ? error.message : `failed: ${error?.name ?? 'error'}`);
    process.exit(1);
  });
}
export { latestVocabulary };
