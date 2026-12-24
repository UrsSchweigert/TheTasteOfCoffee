// The operator's list of all coffees and the catalogue pictures (ADR 0118; M8-T32): the real router, AdminCoffeesReader
// and CuratedStore on an in-memory table, and the versioned bucket fake. Read by key only, counts from the rater minimum,
// rows that may be skipped, and a photo route that opens nothing but catalogue/ for an id the table does not know.
import { QueryCommand, ScanCommand } from '@aws-sdk/lib-dynamodb';
import type { DynamoDBDocumentClient } from '@aws-sdk/lib-dynamodb';
import { describe, expect, it } from 'vitest';
import { createAdminReadApi } from '../../src/admin/read-api.ts';
import type { ApiResult } from '../../src/api/http.ts';
import type { AdminCoffee, AdminCoffeePage } from '../../src/generated/admin.ts';
import { s3AdminPhotoStore } from '../../src/images/admin-photo-store.ts';
import { AdminRepository } from '../../src/repository/index.ts';
import { ADMIN_COFFEES_PAGE, AdminCoffeesReader } from '../../src/repository/admin-coffees-read.ts';
import { CuratedStore } from '../../src/repository/curated-store.ts';
import { listUnverifiedBeans } from '../../src/repository/unverified-beans-read.ts';
import { CuratedTable } from '../repository/curated-table.ts';
import { aggItem, storedAggregate } from '../repository/aggregate-fixtures.ts';
import { MAKER_X, beanDoc, makerDoc } from '../repository/curated-support.ts';
import { VersionedBucket } from '../s3-fakes.ts';
import { adminEvent, APP_CLIENT, OPERATOR_CLAIMS, OPERATOR_CLIENT, TABLE } from './support.ts';

const NOW = new Date('2026-12-07T12:00:00.000Z');
const SCANNED = '01JEA0000000000000000000A1';
const DRAFT = '01JEA0000000000000000000A2';
const PUBLISHED = '01JEA0000000000000000000A3';
const HIDDEN = '01JEA0000000000000000000A4';
const COFFEEDB = '01JEA0000000000000000000A5';
const REJECTED = '01JEA0000000000000000000A6';
const MISSING = '01JEA0000000000000000000A7';
const CATALOGUE_COFFEE = '01JEF00000000000000000000A';
const IMAGE = '01JEG00000000000000000000A';
const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 1, 2, 3]);
const SINCE = '2026-12-05T08:00:00.000Z';

const row = (beanId: string): Record<string, unknown> => ({ pk: 'ADMIN_COFFEES', sk: beanId });
const entry = (beanId: string, extra: Record<string, unknown> = {}): Record<string, unknown> => ({
  pk: 'CURATED_ENTRIES', sk: beanId, type: 'CURATED_ENTRY', beanId, makerId: MAKER_X, name: 'Guji <b>', vocabularyVersion: 2, attributes: {}, revision: 1, updatedAt: '2026-12-06T10:00:00.000Z', ...extra,
});

function world() {
  const table = new CuratedTable();
  const bucket = new VersionedBucket('cupmark-test-photos');
  const commands: unknown[] = [];
  const client = {
    send: (command: unknown) => {
      commands.push(command);
      return (table.client as unknown as { send(c: unknown): Promise<unknown> }).send(command);
    },
  } as unknown as DynamoDBDocumentClient;
  const store = new CuratedStore({ client, tableName: TABLE, now: () => NOW });
  const reader = new AdminCoffeesReader({ client, tableName: TABLE, now: () => NOW, sleep: () => Promise.resolve() });
  const read = createAdminReadApi({
    store: new AdminRepository({ client, tableName: TABLE, now: () => NOW }),
    operatorClientId: OPERATOR_CLIENT,
    now: () => NOW,
    coffees: reader,
    curated: {
      listMakers: (o) => store.listMakers(o),
      listEntries: (o) => store.listEntries(o),
      listContributions: (o) => store.listContributions(o),
      findPhoto: (id) => store.findPhoto(id),
      listUnverifiedBeans: (o) => listUnverifiedBeans(client, TABLE, o),
    },
    photos: s3AdminPhotoStore(bucket.client, 'cupmark-test-photos'),
    log: () => undefined,
  });
  const get = (path: string, query = ''): Promise<ApiResult> => read(adminEvent(path, query, OPERATOR_CLAIMS));
  const page = async (query = ''): Promise<AdminCoffeePage> => {
    const result = await get('/admin/coffees', query);
    expect(result.statusCode).toBe(200);
    return JSON.parse(result.body ?? '') as AdminCoffeePage;
  };
  return { table, bucket, commands, read, get, page, reader };
}

function seeded() {
  const w = world();
  w.table.put(makerDoc(MAKER_X, 'Maker <i>'));
  for (const id of [SCANNED, DRAFT, PUBLISHED, HIDDEN, COFFEEDB, REJECTED, MISSING]) w.table.put(row(id));
  w.table.put(beanDoc(SCANNED, { barcode: '4006381333931', openFoodFactsMatch: true, openFoodFacts: { name: 'Off name', brand: 'Off brand', image_id: IMAGE } }));
  w.table.put(beanDoc(DRAFT, { status: 'draft', openFoodFacts: { looks_like_coffee: 'no' } }));
  w.table.put(entry(DRAFT));
  w.table.put(beanDoc(PUBLISHED, { status: 'verified', operatorAttributes: { roast_level: 'light' }, curated: { name: 'Guji', makerId: MAKER_X, maker: 'Maker', revision: 2 } }));
  w.table.put(entry(PUBLISHED, { revision: 2, publishedRevision: 2, imageId: IMAGE }));
  w.table.put(beanDoc(HIDDEN));
  w.table.put({ pk: 'MODERATED_BEANS', sk: HIDDEN, state: 'hidden', auditId: IMAGE, since: SINCE });
  w.table.put(beanDoc(COFFEEDB, { catalogue_coffee_id: CATALOGUE_COFFEE }));
  w.table.put({ pk: `CDB#COFFEE#${CATALOGUE_COFFEE}`, sk: 'KEPT', type: 'CDB_KEPT', source: 'coffeedb', catalogue_coffee_id: CATALOGUE_COFFEE, name: 'Kept name' });
  w.table.put(beanDoc(REJECTED, { status: 'rejected' }));
  return w;
}

const byId = (items: readonly AdminCoffee[], beanId: string): AdminCoffee => {
  const found = items.find((item) => item.bean_id === beanId);
  if (found === undefined) throw new Error(`no row ${beanId}`);
  return found;
};

describe('GET /admin/coffees', () => {
  it('lists the directory newest first and skips a missing or rejected bean', async () => {
    const { items, next_cursor: next } = await seeded().page();
    expect(items.map((item) => item.bean_id)).toEqual([COFFEEDB, HIDDEN, PUBLISHED, DRAFT, SCANNED]);
    expect(next).toBeUndefined();
  });

  it('answers a scanned bean with its own fields and the Open Food Facts text apart', async () => {
    const { items } = await seeded().page();
    expect(byId(items, SCANNED)).toEqual({
      bean_id: SCANNED, created_at: '2026-11-01T10:00:00.000Z', vocabulary_version: 2, barcode: '4006381333931', verified: false, state: 'visible',
      open_food_facts: { name: 'Off name', brand: 'Off brand' }, open_food_facts_image_id: IMAGE, picked_attributes: { process: 'washed' }, operator_attributes: {},
    });
  });

  it('answers a draft and a published entry with the maker\'s name, and no empty text object', async () => {
    const { items } = await seeded().page();
    const draft = byId(items, DRAFT);
    expect(draft).toMatchObject({ verified: false, maker_name: 'Maker <i>', curated: { name: 'Guji <b>', revision: 1 } });
    expect(draft).not.toHaveProperty('open_food_facts');
    expect(draft.curated).not.toHaveProperty('published_revision');
    expect(byId(items, PUBLISHED)).toMatchObject({ verified: true, curated: { published_revision: 2, image_id: IMAGE }, operator_attributes: { roast_level: 'light' } });
  });

  it('gives state_since for a hidden or blocked bean only', async () => {
    const w = seeded();
    w.table.put({ pk: 'MODERATED_BEANS', sk: SCANNED, state: 'blocked', auditId: IMAGE, since: SINCE });
    const { items } = await w.page();
    expect(byId(items, HIDDEN)).toMatchObject({ state: 'hidden', state_since: SINCE });
    expect(byId(items, SCANNED)).toMatchObject({ state: 'blocked', state_since: SINCE });
    for (const id of [DRAFT, PUBLISHED, COFFEEDB]) {
      expect(byId(items, id)).toMatchObject({ state: 'visible' });
      expect(byId(items, id)).not.toHaveProperty('state_since');
    }
  });

  it('answers a CoffeeDB bean with the kept name, and no roaster', async () => {
    const { items } = await seeded().page();
    expect(byId(items, COFFEEDB).coffeedb).toEqual({ name: 'Kept name' });
    expect(byId(items, SCANNED)).not.toHaveProperty('coffeedb');
  });

  it('sends curated and maker_name together or not at all', async () => {
    const w = seeded();
    w.table.items.delete(`CURATED_MAKERS\u0000${MAKER_X}`);
    const draft = byId((await w.page()).items, DRAFT);
    expect(draft).not.toHaveProperty('curated');
    expect(draft).not.toHaveProperty('maker_name');
  });

  it.each([
    ['no aggregate item (0 raters)', undefined, undefined],
    ['4 raters', { raters: 4, over: { brews: 40 } }, undefined],
    ['5 raters', { raters: 5, over: { brews: 9 } }, { testers: 5, brews: 9, day: '2026-12-07' }],
    ['an item without brews', { raters: 9 }, undefined],
    ['an item too old to serve', { raters: 9, runDay: '2026-12-01', over: { brews: 30 } }, undefined],
  ] as const)('counts: %s', async (_name, aggregate, expected) => {
    const w = seeded();
    if (aggregate !== undefined) w.table.put(storedAggregate(aggItem({ bean: SCANNED, runDay: '2026-12-07', ...aggregate })));
    const found = byId((await w.page()).items, SCANNED);
    expect(found.counts).toEqual(expected);
    expect('counts' in found).toBe(expected !== undefined);
  });

  it('pages by the cursor, also over a page that holds no row, and reads by key only', async () => {
    const w = world();
    const ids = Array.from({ length: ADMIN_COFFEES_PAGE + 3 }, (_, i) => `01JEB${String(i).padStart(21, '0')}`);
    for (const id of ids) w.table.put(row(id));
    // The newest page's beans are all missing: it is empty, and not the last.
    for (const id of ids.slice(0, 3)) w.table.put(beanDoc(id));
    const first = await w.page();
    expect(first.items).toEqual([]);
    expect(first.next_cursor).toBeDefined();
    const second = await w.page(`cursor=${first.next_cursor ?? ''}`);
    expect(second.items.map((item) => item.bean_id)).toEqual(ids.slice(0, 3).reverse());
    expect(second.next_cursor).toBeUndefined();
    expect(w.commands.some((command) => command instanceof ScanCommand)).toBe(false);
    expect(JSON.stringify(w.commands.map((command) => (command as { input: unknown }).input))).not.toContain('USER#');
    for (const command of w.commands) {
      if (command instanceof QueryCommand) expect(command.input.ExpressionAttributeValues).toEqual({ ':pk': 'ADMIN_COFFEES' });
    }
  });

  it('refuses any other parameter and a cursor that is no position of the list, and anyone but the operator', async () => {
    const w = seeded();
    for (const query of ['limit=10', 'sort=name', 'cursor=abc', `cursor=${Buffer.from('x#y').toString('base64url')}`]) {
      expect((await w.get('/admin/coffees', query)).statusCode, query).toBe(400);
    }
    const app = { sub: OPERATOR_CLAIMS.sub, token_use: 'access', client_id: APP_CLIENT };
    expect((await w.read(adminEvent('/admin/coffees', '', app))).statusCode).toBe(403);
    expect((await w.read(adminEvent('/admin/coffees', '', undefined))).statusCode).toBe(403);
  });
});

describe('GET /admin/photos/{photo_id} and catalogue pictures (ADR 0118 point 11)', () => {
  it('serves any picture under catalogue/ by its id', async () => {
    const w = world();
    w.bucket.putBytes(`catalogue/${IMAGE}.jpg`, JPEG);
    const result = await w.get(`/admin/photos/${IMAGE}`);
    expect(result).toMatchObject({ statusCode: 200, headers: { 'content-type': 'image/jpeg' } });
    expect(Buffer.from(result.body ?? '', 'base64')).toEqual(Buffer.from(JPEG));
  });

  it('is 404 for an unknown id, and opens nothing under another prefix', async () => {
    const w = world();
    for (const prefix of ['labels', 'contributions', 'tutorial', 'uploads', 'uploads/operator', 'operator-captures']) w.bucket.putBytes(`${prefix}/${IMAGE}.jpg`, JPEG);
    expect((await w.get(`/admin/photos/${IMAGE}`)).statusCode).toBe(404);
    expect(w.bucket.sent.map((sent) => (sent.input as { Key?: unknown }).Key)).toEqual([`catalogue/${IMAGE}.jpg`]);
  });
});
