// The curated entry routes of the operator (M8-T10; ADR 0069, ADR 0051; contracts/admin.openapi.yaml):
// the real routers, AdminWriteRepository, CuratedStore and Repository on an in-memory table, and a
// versioned bucket fake for the photos. Dry run then confirm, the single-use confirmation, the audit
// record (ids only), who may call, validation, what the app reads next, deleting the photos of a decided
// submission, and the admin read routes.
import { PutObjectCommand } from '@aws-sdk/client-s3';
import type { APIGatewayProxyEventV2WithJWTAuthorizer } from 'aws-lambda';
import { describe, expect, it } from 'vitest';
import { createAdminReadApi } from '../../src/admin/read-api.ts';
import { createAdminWriteApi } from '../../src/admin/write-api.ts';
import type { ApiResult } from '../../src/api/http.ts';
import type { LogEntry } from '../../src/api/router.ts';
import { s3AdminPhotoStore } from '../../src/images/admin-photo-store.ts';
import type { AdminPhotoStore } from '../../src/images/admin-photo-store.ts';
import { newUlid } from '../../src/ids/ulid.ts';
import { AdminRepository, AdminWriteRepository, Repository } from '../../src/repository/index.ts';
import { CuratedStore } from '../../src/repository/curated-store.ts';
import { beanLabelPhotoIndexKey } from '../../src/repository/keys.ts';
import { listUnverifiedBeans } from '../../src/repository/unverified-beans-read.ts';
import { CuratedTable } from '../repository/curated-table.ts';
import { BARCODE, BEAN_A, CONTRIBUTION_1, CONTRIBUTION_2, MAKER_X, MAKER_Y, PHOTO_1, PHOTO_2, beanDoc, makerDoc } from '../repository/curated-support.ts';
import { VersionedBucket } from '../s3-fakes.ts';
import { adminEvent, ALICE, APP_CLIENT, NOW, OPERATOR_CLAIMS, OPERATOR_CLIENT, OPERATOR_SUB, TABLE } from './support.ts';

const BUCKET = 'cupmark-test-photos';
const SECOND_OPERATOR = '5a6b7c8d-1e2f-4a3b-9c4d-0e1f2a3b4c5d';
const SECOND_CLAIMS = { sub: SECOND_OPERATOR, token_use: 'access', client_id: OPERATOR_CLIENT } as const;
const APP_CLAIMS = { sub: ALICE, token_use: 'access', client_id: APP_CLIENT } as const;
const CONFIRMATION = /^[0-9A-HJKMNP-TV-Z]{26}$/;
const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 1, 2, 3]);

type Claims = Record<string, string | number | boolean | string[]> | undefined;
type Json = Record<string, unknown>;

interface World {
  readonly table: CuratedTable;
  readonly bucket: VersionedBucket;
  readonly logs: LogEntry[];
  readonly store: CuratedStore;
  readonly repository: Repository;
  now: Date;
  post(path: string, body: unknown, ...claims: [] | [Claims]): Promise<ApiResult>;
  json(result: ApiResult): Json;
  dry(path: string, body: Json, claims?: Claims): Promise<string>;
  /** Dry run, then the write with the confirmation; returns the write's answer. */
  save(path: string, body: Json, claims?: Claims): Promise<ApiResult>;
  get(path: string, query?: string, claims?: Claims): Promise<ApiResult>;
  getJson(path: string, query?: string): Promise<Json>;
  audit(): Json[];
  pending(): Json[];
  seedContribution(contributionId: string, photoIds: string[], createdAt?: string): void;
}

function world(options: { photos?: boolean } = {}): World {
  const table = new CuratedTable();
  const bucket = new VersionedBucket(BUCKET);
  const logs: LogEntry[] = [];
  const clock = { now: NOW };
  const now = (): Date => clock.now;
  const photos: AdminPhotoStore | undefined = options.photos === false ? undefined : s3AdminPhotoStore(bucket.client, BUCKET);
  const store = new CuratedStore({ client: table.client, tableName: TABLE, now });
  const write = createAdminWriteApi({
    store: new AdminWriteRepository({ client: table.client, tableName: TABLE, now, photos }),
    operatorClientId: OPERATOR_CLIENT,
    log: (entry) => logs.push(entry),
  });
  const read = createAdminReadApi({
    store: new AdminRepository({ client: table.client, tableName: TABLE, now }),
    operatorClientId: OPERATOR_CLIENT,
    now,
    curated: {
      listMakers: (o) => store.listMakers(o),
      listEntries: (o) => store.listEntries(o),
      listContributions: (o) => store.listContributions(o),
      findPhoto: (id) => store.findPhoto(id),
      listUnverifiedBeans: (o) => listUnverifiedBeans(table.client, TABLE, o),
    },
    photos,
    log: (entry) => logs.push(entry),
  });
  const eventFor = (path: string, body: unknown, claims: Claims): APIGatewayProxyEventV2WithJWTAuthorizer => ({
    ...adminEvent(path, '', claims, 'POST'),
    headers: { 'content-type': 'application/json' },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  });
  const json = (result: ApiResult): Json => JSON.parse(result.body ?? '{}') as Json;
  const w: World = {
    table,
    bucket,
    logs,
    store,
    repository: new Repository({ client: table.client, tableName: TABLE }),
    get now() {
      return clock.now;
    },
    set now(value: Date) {
      clock.now = value;
    },
    post: (path, body, ...claims) => write(eventFor(path, body, claims.length === 0 ? OPERATOR_CLAIMS : claims[0])),
    json,
    dry: async (path, body, claims = OPERATOR_CLAIMS) => {
      const result = await write(eventFor(`${path}/dry_run`, body, claims));
      expect(result.statusCode, JSON.stringify(logs.at(-1))).toBe(200);
      const id = (json(result) as { confirmation_id?: string }).confirmation_id ?? '';
      expect(id).toMatch(CONFIRMATION);
      return id;
    },
    save: async (path, body, claims = OPERATOR_CLAIMS) => w.post(path, { ...body, confirmation_id: await w.dry(path, body, claims) }, claims),
    get: (path, query = '', claims = OPERATOR_CLAIMS) => read(adminEvent(path, query, claims)),
    getJson: async (path, query = '') => json(await w.get(path, query)),
    audit: () => [...table.items.values()].filter((item) => String(item.pk).startsWith('AUDIT#')),
    pending: () => [...table.items.values()].filter((item) => String(item.pk).startsWith('ADMIN_CONFIRM#')),
    seedContribution: (contributionId, photoIds, createdAt = '2026-12-08T09:00:00.000Z') => {
      for (const item of store.newContributionItems({
        contributionId,
        createdAt,
        contributorCode: 'ABCD234567',
        barcode: BARCODE,
        name: 'Typed Name',
        maker: 'Typed Maker',
        vocabularyVersion: 2,
        attributes: { process: 'washed' },
        photoIds,
        expiresAt: 2000000000,
      })) {
        table.put(item);
      }
      for (const photoId of photoIds) bucket.put(`contributions/${photoId}.jpg`);
    },
  };
  table.put(makerDoc(MAKER_X, 'Maker One'));
  table.put(makerDoc(MAKER_Y, 'Maker Two'));
  return w;
}

const entry = { maker_id: MAKER_X, name: 'Ethiopia Guji', vocabulary_version: 2, attributes: { process: 'natural', roast_level: 'light' } } as const;

/** Makes a new draft through the API and returns its bean id. */
async function draft(w: World, extra: Json = {}): Promise<string> {
  const result = await w.save('/admin/curated_entries', { ...entry, ...extra });
  expect(result.statusCode).toBe(200);
  const id = w.json(result).created_id;
  expect(typeof id).toBe('string');
  return String(id);
}

const publishBody = (beanId: string, publish: boolean, revision: number): Json => ({ bean_id: beanId, publish, expected_revision: revision, reason_id: 'owner_decision' });

describe('makers (POST /admin/curated_makers)', () => {
  it('a dry run writes only its confirmation; the write creates the maker, answers created_id and writes one audit record', async () => {
    const w = world();
    const dry = await w.post('/admin/curated_makers/dry_run', { name: 'New Roastery' });
    expect(dry.statusCode).toBe(200);
    expect(w.json(dry).effect).toMatchObject({ items_affected: 0 });
    expect(w.pending()).toHaveLength(1);
    expect(w.audit()).toEqual([]);
    const result = await w.save('/admin/curated_makers', { name: 'New Roastery' });
    expect(result.statusCode).toBe(200);
    const body = w.json(result);
    expect(body.created_id).toMatch(CONFIRMATION);
    expect((await w.getJson('/admin/curated_makers')).items).toContainEqual(expect.objectContaining({ maker_id: body.created_id, name: 'New Roastery' }));
    const [record, ...others] = w.audit();
    expect(others).toEqual([]);
    expect(record).toMatchObject({ audit_id: body.audit_id, actor: 'operator', subject_kind: 'curated_maker', subject_id: body.created_id, operator_id: OPERATOR_SUB, reason_id: 'owner_decision' });
  });

  it('a rename changes the maker name of its published entries and raises their revision', async () => {
    const w = world();
    const beanId = await draft(w);
    expect((await w.post('/admin/curated_publications', { ...publishBody(beanId, true, 1), confirmation_id: await w.dry('/admin/curated_publications', publishBody(beanId, true, 1)) })).statusCode).toBe(200);
    expect((await w.repository.getBean(beanId))?.bean.curated).toMatchObject({ maker: 'Maker One', revision: 2 });
    const rename = { maker_id: MAKER_X, name: 'Maker Renamed' };
    expect(w.json(await w.post('/admin/curated_makers/dry_run', rename)).effect).toMatchObject({ items_affected: 1 });
    expect((await w.save('/admin/curated_makers', rename)).statusCode).toBe(200);
    expect((await w.repository.getBean(beanId))?.bean.curated).toMatchObject({ maker: 'Maker Renamed', revision: 3 });
  });

  it('an unknown maker is 404', async () => {
    const w = world();
    expect((await w.post('/admin/curated_makers/dry_run', { maker_id: newUlid(NOW.getTime()), name: 'Nobody' })).statusCode).toBe(404);
  });
});

describe('entries (POST /admin/curated_entries)', () => {
  it('without bean_id makes a draft bean: hidden from the app, revision 1, one audit record', async () => {
    const w = world();
    const beanId = await draft(w);
    expect(await w.repository.getBean(beanId)).toBeDefined();
    const { items } = (await w.getJson('/admin/curated_entries')) as { items: Json[] };
    expect(items).toEqual([expect.objectContaining({ bean_id: beanId, maker_id: MAKER_X, name: 'Ethiopia Guji', revision: 1 })]);
    expect(items[0]).not.toHaveProperty('published_revision');
    expect(w.audit()).toHaveLength(1);
    expect(w.audit()[0]).toMatchObject({ subject_kind: 'bean', subject_id: beanId, operator_id: OPERATOR_SUB });
  });

  it('saving an existing draft with its revision raises it; a stale revision is 409 and changes nothing', async () => {
    const w = world();
    const beanId = await draft(w);
    const again = await w.save('/admin/curated_entries', { ...entry, bean_id: beanId, name: 'Ethiopia Guji Natural', expected_revision: 1 });
    expect(again.statusCode).toBe(200);
    const audits = w.audit().length;
    const stale = { ...entry, bean_id: beanId, name: 'Third', expected_revision: 1 };
    const id = await w.dry('/admin/curated_entries', { ...stale, expected_revision: 2 });
    expect((await w.post('/admin/curated_entries', { ...stale, confirmation_id: id })).statusCode).toBe(409);
    expect(w.audit()).toHaveLength(audits);
    expect(((await w.getJson('/admin/curated_entries')).items as Json[])[0]).toMatchObject({ name: 'Ethiopia Guji Natural', revision: 2 });
  });

  it('a confirmation of one body does not apply another body (409)', async () => {
    const w = world();
    const id = await w.dry('/admin/curated_entries', entry);
    const result = await w.post('/admin/curated_entries', { ...entry, name: 'Another Name', confirmation_id: id });
    expect(result.statusCode).toBe(409);
    expect(w.audit()).toEqual([]);
  });
});

describe('publishing (POST /admin/curated_publications)', () => {
  it('publishing makes the entry visible at the next app read, verified, with the revision; unpublishing keeps the operator attributes and verified and raises the revision again', async () => {
    const w = world();
    const beanId = await draft(w);
    expect((await w.repository.getBean(beanId))?.bean.curated).toBeUndefined();
    const body = publishBody(beanId, true, 1);
    const result = await w.post('/admin/curated_publications', { ...body, confirmation_id: await w.dry('/admin/curated_publications', body) });
    expect(result.statusCode).toBe(200);
    let bean = await w.repository.getBean(beanId);
    expect(bean).toMatchObject({ status: 'verified', bean: { curated: { name: 'Ethiopia Guji', maker: 'Maker One', maker_id: MAKER_X, revision: 2 } } });
    expect(bean?.bean.operator_attributes).toMatchObject({ process: 'natural', roast_level: 'light' });
    expect(((await w.repository.curatedRevisions([beanId])).get(beanId))).toBe(2);
    const off = publishBody(beanId, false, 2);
    expect((await w.post('/admin/curated_publications', { ...off, confirmation_id: await w.dry('/admin/curated_publications', off) })).statusCode).toBe(200);
    bean = await w.repository.getBean(beanId);
    expect(bean?.bean.curated).toBeUndefined();
    expect(bean?.status).toBe('verified');
    expect(bean?.bean.operator_attributes).toMatchObject({ process: 'natural', roast_level: 'light' });
    expect((await w.repository.curatedRevisions([beanId])).get(beanId)).toBeUndefined();
    expect(((await w.getJson('/admin/curated_entries')).items as Json[])[0]).toMatchObject({ revision: 3 });
    const records = w.audit();
    expect(records.map((record) => record.decision_id)).toEqual(expect.arrayContaining(['curated_entry_published', 'curated_entry_unpublished']));
  });

  it('a stale expected_revision is 409; an unknown bean is 404', async () => {
    const w = world();
    const beanId = await draft(w);
    expect((await w.post('/admin/curated_publications/dry_run', publishBody(beanId, true, 5))).statusCode).toBe(409);
    expect((await w.post('/admin/curated_publications/dry_run', publishBody(newUlid(NOW.getTime()), true, 1))).statusCode).toBe(404);
  });
});

describe('the confirmation', () => {
  it('a replayed confirmation is 409 and writes nothing more', async () => {
    const w = world();
    const id = await w.dry('/admin/curated_makers', { name: 'Once' });
    expect((await w.post('/admin/curated_makers', { name: 'Once', confirmation_id: id })).statusCode).toBe(200);
    expect((await w.post('/admin/curated_makers', { name: 'Once', confirmation_id: id })).statusCode).toBe(409);
    expect(w.audit()).toHaveLength(1);
  });

  it('an expired confirmation is 409', async () => {
    const w = world();
    const id = await w.dry('/admin/curated_makers', { name: 'Late' });
    w.now = new Date(NOW.getTime() + 11 * 60 * 1000);
    expect((await w.post('/admin/curated_makers', { name: 'Late', confirmation_id: id })).statusCode).toBe(409);
    expect(w.audit()).toEqual([]);
  });

  it('every admin may write, each with their own dry run; another operator\'s confirmation is 409; each audit record names its operator', async () => {
    const w = world();
    const first = await w.dry('/admin/curated_makers', { name: 'Shared' });
    expect((await w.post('/admin/curated_makers', { name: 'Shared', confirmation_id: first }, SECOND_CLAIMS)).statusCode).toBe(409);
    expect(w.audit()).toEqual([]);
    expect((await w.post('/admin/curated_makers', { name: 'Shared', confirmation_id: first })).statusCode).toBe(200);
    expect((await w.save('/admin/curated_makers', { name: 'Second' }, SECOND_CLAIMS)).statusCode).toBe(200);
    expect(w.audit().map((record) => record.operator_id).sort()).toEqual([OPERATOR_SUB, SECOND_OPERATOR].sort());
  });
});

describe('who may call', () => {
  const paths = ['/admin/curated_makers', '/admin/curated_entries', '/admin/curated_publications', '/admin/contribution_rejections'];
  const bodies: Record<string, Json> = {
    '/admin/curated_makers': { name: 'X Roastery' },
    '/admin/curated_entries': entry,
    '/admin/curated_publications': publishBody(BEAN_A, true, 1),
    '/admin/contribution_rejections': { contribution_id: CONTRIBUTION_1, reason_id: 'copied_text' },
  };
  const callers: [string, Claims][] = [
    ['no authorizer context', undefined],
    ['a token of the app pool', APP_CLAIMS],
    ['an id token of the operator client', { ...OPERATOR_CLAIMS, token_use: 'id' }],
    ['a token of another client', { ...OPERATOR_CLAIMS, client_id: 'other-client' }],
    ['a subject that is not an opaque id', { ...OPERATOR_CLAIMS, sub: 'admin' }],
  ];

  it.each(paths.flatMap((path) => callers.flatMap(([name, claims]) => [[`${path}/dry_run`, name, claims] as const, [path, name, claims] as const])))('%s is 403 for %s and nothing is written', async (path, _name, claims) => {
    const w = world();
    const base = path.replace('/dry_run', '');
    const body = path.endsWith('/dry_run') ? bodies[base] : { ...bodies[base], confirmation_id: newUlid(NOW.getTime()) };
    const before = w.table.items.size;
    const result = await w.post(path, body, claims);
    expect(result.statusCode).toBe(403);
    expect(w.table.items.size).toBe(before);
    expect(w.table.transactions).toHaveLength(0);
  });

  it.each(['/admin/contributions', '/admin/unverified_beans', '/admin/curated_makers', '/admin/curated_entries', `/admin/photos/${PHOTO_1}`])('the read route %s is 403 for the app pool', async (path) => {
    const w = world();
    expect((await w.get(path, '', APP_CLAIMS)).statusCode).toBe(403);
  });
});

describe('validation', () => {
  const bad: [string, string, unknown][] = [
    ['an unknown property', '/admin/curated_makers/dry_run', { name: 'Fine', extra: 1 }],
    ['an unknown property in an entry', '/admin/curated_entries/dry_run', { ...entry, note: 'x' }],
    ['a process that is not in the vocabulary', '/admin/curated_entries/dry_run', { ...entry, attributes: { process: 'moonlit' } }],
    ['a maker id that is not an id', '/admin/curated_entries/dry_run', { ...entry, maker_id: 'not-an-id' }],
    ['a barcode that is not a barcode', '/admin/curated_entries/dry_run', { ...entry, barcode: '12ab' }],
    ['a control character in a name', '/admin/curated_makers/dry_run', { name: 'Bad\u0007Name' }],
    ['a line separator in a name', '/admin/curated_entries/dry_run', { ...entry, name: 'Two Lines' }],
    ['a name over the limit', '/admin/curated_entries/dry_run', { ...entry, name: 'x'.repeat(81) }],
    ['a maker name over the limit', '/admin/curated_makers/dry_run', { name: 'x'.repeat(61) }],
    ['an empty name', '/admin/curated_makers/dry_run', { name: '   ' }],
    ['a reason that is not in the list', '/admin/curated_publications/dry_run', { ...publishBody(BEAN_A, true, 1), reason_id: 'because' }],
    ['a rejection reason typed as text', '/admin/contribution_rejections/dry_run', { contribution_id: CONTRIBUTION_1, reason_id: 'it looks copied' }],
    ['a body that is not JSON', '/admin/curated_makers/dry_run', '{not json'],
  ];

  it.each(bad)('%s is 400 and writes nothing', async (_name, path, body) => {
    const w = world();
    const before = w.table.items.size;
    expect((await w.post(path, body)).statusCode).toBe(400);
    expect(w.table.items.size).toBe(before);
  });

  it('the typed text is stored as it was sent (NFC), never cleaned', async () => {
    const w = world();
    const result = await w.save('/admin/curated_makers', { name: '  Café Roasters  ' });
    expect(result.statusCode).toBe(200);
    const names = ((await w.getJson('/admin/curated_makers')).items as Json[]).map((item) => item.name);
    expect(names).toContain('Café Roasters');
  });
});

describe('deciding a submission and its photos', () => {
  it('rejecting deletes every version of its photos after the transaction and marks it rejected', async () => {
    const w = world();
    w.seedContribution(CONTRIBUTION_1, [PHOTO_1, PHOTO_2]);
    w.bucket.put(`contributions/${PHOTO_1}.jpg`);
    w.bucket.put(`contributions/${PHOTO_2}.jpg`, '', true);
    w.bucket.put('contributions/other.jpg');
    const body = { contribution_id: CONTRIBUTION_1, reason_id: 'copied_text' };
    const result = await w.save('/admin/contribution_rejections', body);
    expect(result.statusCode).toBe(200);
    expect(w.bucket.keys()).toEqual(['contributions/other.jpg']);
    expect(((await w.getJson('/admin/contributions', 'state=rejected')).items as Json[]).map((item) => item.contribution_id)).toEqual([CONTRIBUTION_1]);
    expect(((await w.getJson('/admin/contributions')).items as Json[])).toEqual([]);
    const [record, ...others] = w.audit();
    expect(others).toEqual([]);
    expect(record).toMatchObject({ subject_kind: 'contribution', subject_id: CONTRIBUTION_1, decision_id: 'contribution_rejected', reason_id: 'copied_text', operator_id: OPERATOR_SUB });
    expect(JSON.stringify(record)).not.toContain('Typed');
    // A decided submission cannot be rejected again.
    expect((await w.post('/admin/contribution_rejections/dry_run', body)).statusCode).toBe(409);
  });

  it('accepting through an entry save with contribution_id deletes its photos too, and the submission becomes accepted', async () => {
    const w = world();
    w.seedContribution(CONTRIBUTION_1, [PHOTO_1]);
    const result = await w.save('/admin/curated_entries', { ...entry, contribution_id: CONTRIBUTION_1 });
    expect(result.statusCode).toBe(200);
    expect(w.bucket.keys()).toEqual([]);
    expect(((await w.getJson('/admin/contributions', 'state=accepted')).items as Json[]).map((item) => item.contribution_id)).toEqual([CONTRIBUTION_1]);
  });

  it('with no photo store configured a write with photos to delete is 500 and writes nothing', async () => {
    const w = world({ photos: false });
    w.seedContribution(CONTRIBUTION_1, [PHOTO_1]);
    const body = { contribution_id: CONTRIBUTION_1, reason_id: 'not_coffee' };
    const id = await w.dry('/admin/contribution_rejections', body);
    const audits = w.audit().length;
    const items = w.table.items.size;
    const result = await w.post('/admin/contribution_rejections', { ...body, confirmation_id: id });
    expect(result.statusCode).toBe(500);
    expect(w.audit()).toHaveLength(audits);
    expect(w.table.items.size).toBe(items);
    expect(w.bucket.keys()).toEqual([`contributions/${PHOTO_1}.jpg`]);
    expect(((await w.getJson('/admin/contributions')).items as Json[]).map((item) => item.contribution_id)).toEqual([CONTRIBUTION_1]);
  });

  it('a failed deletion leaves the write standing and the log names it, with no id of a photo', async () => {
    const w = world();
    w.seedContribution(CONTRIBUTION_1, [PHOTO_1]);
    w.bucket.failWith = (command) => (command.name === 'ListObjectVersions' ? new Error('s3 down') : undefined);
    const result = await w.save('/admin/contribution_rejections', { contribution_id: CONTRIBUTION_1, reason_id: 'not_coffee' });
    expect(result.statusCode).toBe(200);
    expect(w.logs.at(-1)).toMatchObject({ operation: 'adminRejectContribution', status: 200, error: 'PhotoDeletionIncomplete' });
    expect(w.audit()).toHaveLength(1);
  });
});

describe('the admin read routes', () => {
  it('lists submissions oldest first, in pages', async () => {
    const w = world();
    w.seedContribution(CONTRIBUTION_2, [], '2026-12-08T11:00:00.000Z');
    w.seedContribution(CONTRIBUTION_1, [PHOTO_1], '2026-12-08T09:00:00.000Z');
    const first = await w.getJson('/admin/contributions', 'limit=1');
    expect((first.items as Json[]).map((item) => item.contribution_id)).toEqual([CONTRIBUTION_1]);
    expect(first.items).toEqual([expect.objectContaining({ contributor_code: 'ABCD234567', photo_ids: [PHOTO_1], name: 'Typed Name', maker: 'Typed Maker', barcode: BARCODE })]);
    expect(typeof first.next_cursor).toBe('string');
    const second = await w.getJson('/admin/contributions', `limit=1&cursor=${encodeURIComponent(String(first.next_cursor))}`);
    expect((second.items as Json[]).map((item) => item.contribution_id)).toEqual([CONTRIBUTION_2]);
    // A page that reaches its limit carries a cursor, as DynamoDB's does; the next page is empty and has none.
    const third = await w.getJson('/admin/contributions', `limit=1&cursor=${encodeURIComponent(String(second.next_cursor))}`);
    expect(third).toEqual({ items: [] });
    expect((await w.get('/admin/contributions', 'state=archived')).statusCode).toBe(400);
    expect((await w.get('/admin/contributions', 'user=x')).statusCode).toBe(400);
  });

  it('lists the unverified beans, and not a draft or a verified one', async () => {
    const w = world();
    w.table.put(beanDoc(BEAN_A, { barcode: BARCODE }));
    const beanId = await draft(w);
    const { items } = (await w.getJson('/admin/unverified_beans')) as { items: Json[] };
    expect(items.map((item) => item.bean_id)).toEqual([BEAN_A]);
    expect(items.map((item) => item.bean_id)).not.toContain(beanId);
  });

  it('lists makers with their entries and filters entries by maker', async () => {
    const w = world();
    const beanId = await draft(w);
    await draft(w, { maker_id: MAKER_Y, name: 'Kenya AA' });
    const entries = (await w.getJson('/admin/curated_entries', `maker_id=${MAKER_X}`)).items as Json[];
    expect(entries.map((item) => item.bean_id)).toEqual([beanId]);
    expect(((await w.getJson('/admin/curated_makers')).items as Json[]).map((item) => item.maker_id).sort()).toEqual([MAKER_X, MAKER_Y]);
    expect((await w.get('/admin/curated_entries', 'maker_id=bad')).statusCode).toBe(400);
  });

  it('serves a submission photo as a JPEG that is not cached, and refuses bytes that are not a JPEG', async () => {
    const w = world();
    w.seedContribution(CONTRIBUTION_1, [PHOTO_1, PHOTO_2]);
    await w.bucket.client.send(new PutObjectCommand({ Bucket: BUCKET, Key: `contributions/${PHOTO_1}.jpg`, Body: JPEG, ContentType: 'image/jpeg' }));
    const result = await w.get(`/admin/photos/${PHOTO_1}`);
    expect(result.statusCode).toBe(200);
    expect(result.headers).toMatchObject({ 'content-type': 'image/jpeg', 'cache-control': 'private, no-store', 'x-content-type-options': 'nosniff' });
    expect(result.isBase64Encoded).toBe(true);
    expect(Buffer.from(result.body ?? '', 'base64')).toEqual(Buffer.from(JPEG));
    await w.bucket.client.send(new PutObjectCommand({ Bucket: BUCKET, Key: `contributions/${PHOTO_2}.jpg`, Body: new Uint8Array([1, 2, 3, 4]), ContentType: 'image/jpeg' }));
    expect((await w.get(`/admin/photos/${PHOTO_2}`)).statusCode).toBe(500);
  });

  it('a label photo is served only while its bean is unverified; an unknown photo is 404', async () => {
    const w = world();
    w.table.put(beanDoc(BEAN_A));
    w.table.put({ pk: `BEAN#${BEAN_A}`, sk: `PHOTO#${PHOTO_1}`, type: 'LABEL_PHOTO', photoId: PHOTO_1, ...beanLabelPhotoIndexKey(PHOTO_1, '2026-11-01T10:00:00.000Z') });
    expect((await w.get(`/admin/photos/${PHOTO_1}`)).statusCode).toBe(404); // known, but the object is not in the bucket
    w.table.put(beanDoc(BEAN_A, { status: 'verified' }));
    expect((await w.get(`/admin/photos/${PHOTO_1}`)).statusCode).toBe(404);
    expect((await w.get(`/admin/photos/${PHOTO_2}`)).statusCode).toBe(404);
    expect((await w.get('/admin/photos/not-an-id')).statusCode).toBe(400);
  });
});

describe('logs', () => {
  it('a log line holds the operation, status and request id, never a name, a code or an id from the body', async () => {
    const w = world();
    w.seedContribution(CONTRIBUTION_1, [PHOTO_1]);
    await draft(w, { name: 'Secret Entry Name' });
    await w.save('/admin/contribution_rejections', { contribution_id: CONTRIBUTION_1, reason_id: 'copied_text' });
    await w.get('/admin/contributions');
    const text = JSON.stringify(w.logs);
    expect(w.logs.length).toBeGreaterThan(0);
    for (const forbidden of ['Secret Entry Name', 'Typed Name', 'Typed Maker', 'ABCD234567', CONTRIBUTION_1, PHOTO_1, MAKER_X, OPERATOR_SUB, BARCODE]) expect(text).not.toContain(forbidden);
    for (const line of w.logs) expect(Object.keys(line).sort().every((key) => ['operation', 'status', 'request_id', 'error', 'reason'].includes(key))).toBe(true);
  });
});

describe('the coffee directory (ADR 0118 point 5)', () => {
  it('gets the bean\'s row in the same transaction as the saved entry', async () => {
    const w = world();
    w.table.put(makerDoc(MAKER_X, 'Maker One'));
    expect((await w.save('/admin/curated_entries', { maker_id: MAKER_X, name: 'Guji', vocabulary_version: 2, attributes: {} })).statusCode).toBe(200);
    expect(w.table.keys('ADMIN_COFFEES')).toHaveLength(1);
    const transaction = w.table.transactions.at(-1) ?? [];
    const puts = transaction.flatMap((entry) => (entry.Put === undefined ? [] : [(entry.Put as { Item: { pk: string } }).Item.pk]));
    expect(puts).toEqual(expect.arrayContaining(['ADMIN_COFFEES', 'CURATED_ENTRIES']));
  });
});
