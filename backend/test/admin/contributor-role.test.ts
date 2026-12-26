// The trusted contributor role on the admin page (ADR 0069 point 4; contracts/admin.openapi.yaml): the real admin routers,
// AdminWriteRepository and ContributorStore on an in-memory table. Lookup by code, dry run then confirm, the audit record
// naming the admin and the account, and no account id in any answer.
import { describe, expect, it } from 'vitest';
import { createAdminReadApi } from '../../src/admin/read-api.ts';
import { createAdminWriteApi } from '../../src/admin/write-api.ts';
import type { ApiResult } from '../../src/api/http.ts';
import type { LogEntry } from '../../src/api/router.ts';
import { AdminRepository, AdminWriteRepository } from '../../src/repository/index.ts';
import { ContributorStore } from '../../src/repository/contributor-store.ts';
import { verifiedUserId } from '../events.ts';
import { CuratedTable } from '../repository/curated-table.ts';
import { adminEvent, ALICE, APP_CLIENT, NOW, OPERATOR_CLAIMS, OPERATOR_CLIENT, OPERATOR_SUB, TABLE } from './support.ts';

const BOB = '0a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d';
const UNKNOWN = 'ZZZZZZZZZZ';

type Json = Record<string, unknown>;

function world() {
  const table = new CuratedTable();
  const logs: LogEntry[] = [];
  const clock = { now: NOW };
  const now = (): Date => clock.now;
  const store = new ContributorStore({ client: table.client, tableName: TABLE, now });
  const write = createAdminWriteApi({ store: new AdminWriteRepository({ client: table.client, tableName: TABLE, now }), operatorClientId: OPERATOR_CLIENT, log: (e) => logs.push(e) });
  const read = createAdminReadApi({ store: new AdminRepository({ client: table.client, tableName: TABLE }), contributors: store, operatorClientId: OPERATOR_CLIENT, log: (e) => logs.push(e), now });
  const json = (result: ApiResult): Json => JSON.parse(result.body ?? '{}') as Json;
  const post = async (path: string, body: unknown, claims: Record<string, string> | undefined = OPERATOR_CLAIMS): Promise<ApiResult> => {
    const event = { ...adminEvent(path, '', claims, 'POST'), headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) };
    return write(event);
  };
  const get = (path: string, query = '', claims: Record<string, string> | undefined = OPERATOR_CLAIMS): Promise<ApiResult> => read(adminEvent(path, query, claims));
  const change = async (code: string, grant: boolean): Promise<ApiResult> => {
    const body = { contributor_code: code, grant, reason_id: 'owner_decision' };
    const dry = await post('/admin/contributors/dry_run', body);
    if (dry.statusCode !== 200) return dry;
    return post('/admin/contributors', { ...body, confirmation_id: json(dry).confirmation_id });
  };
  const code = async (sub: string): Promise<string> => (await store.ensure(verifiedUserId(sub))).contributorCode;
  const audit = (): Json[] => [...table.items.values()].filter((item) => String(item.pk).startsWith('AUDIT#'));
  return { table, logs, clock, store, post, get, json, change, code, audit };
}

describe('GET /admin/contributors/{contributor_code}', () => {
  it('answers one code\'s role and consent state, without any account id', async () => {
    const w = world();
    const code = await w.code(ALICE);
    const result = await w.get(`/admin/contributors/${code}`);
    expect(result.statusCode).toBe(200);
    expect(w.json(result)).toEqual({ contributor_code: code, contributor: false, publication_consent: false, pending: 0 });
    expect(result.body).not.toContain(ALICE);
  });

  it('is 404 for an unknown code, 400 for text that is no code, and 403 for an app token', async () => {
    const w = world();
    const code = await w.code(ALICE);
    expect((await w.get(`/admin/contributors/${UNKNOWN}`)).statusCode).toBe(404);
    expect((await w.get('/admin/contributors/abc')).statusCode).toBe(400);
    expect((await w.get(`/admin/contributors/${code.toLowerCase().replaceAll(/[0-9]/g, 'a')}`)).statusCode).toBe(400);
    expect((await w.get(`/admin/contributors/${code}`, '', { sub: BOB, token_use: 'access', client_id: APP_CLIENT })).statusCode).toBe(403);
  });
});

describe('POST /admin/contributors', () => {
  it('gives and takes back the role, dry run then confirm, with an audit record naming the admin and the account', async () => {
    const w = world();
    const code = await w.code(ALICE);
    const given = await w.change(code, true);
    expect(given.statusCode).toBe(200);
    expect(await w.store.get(verifiedUserId(ALICE))).toMatchObject({ contributor: true, roleGrantedAt: NOW.toISOString() });
    expect(w.json(await w.get(`/admin/contributors/${code}`))).toMatchObject({ contributor: true, since: NOW.toISOString() });
    expect(w.audit()).toEqual([expect.objectContaining({ decision_id: 'contributor_granted', subject_kind: 'user', subject_id: ALICE, operator_id: OPERATOR_SUB, reason_id: 'owner_decision' })]);
    expect(w.table.keys('AUDIT_SUBJECT#')).toEqual([expect.stringContaining(`AUDIT_SUBJECT#${ALICE} |`)]);

    w.clock.now = new Date(NOW.getTime() + 1000);
    expect((await w.change(code, false)).statusCode).toBe(200);
    expect(await w.store.get(verifiedUserId(ALICE))).toMatchObject({ contributor: false });
    expect(w.table.get(`USER#${ALICE}`, 'CONTRIBUTOR')).not.toHaveProperty('gsi1pk');
    expect(w.audit().map((r) => r.decision_id)).toEqual(['contributor_granted', 'contributor_revoked']);
    // No log line holds the code or an account id.
    for (const line of w.logs) expect(JSON.stringify(line)).not.toMatch(new RegExp(`${code}|${ALICE}`));
  });

  it('changes nothing on a dry run, and refuses a change that changes nothing (400), an unknown code (404) and a spent confirmation (409)', async () => {
    const w = world();
    const code = await w.code(ALICE);
    const body = { contributor_code: code, grant: true, reason_id: 'owner_decision' };
    const dry = await w.post('/admin/contributors/dry_run', body);
    expect(w.json(dry).effect).toEqual({ items_affected: 0 });
    expect((await w.store.get(verifiedUserId(ALICE)))?.contributor).toBe(false);
    expect(w.audit()).toEqual([]);
    expect((await w.post('/admin/contributors/dry_run', { ...body, grant: false })).statusCode).toBe(400);
    expect((await w.post('/admin/contributors/dry_run', { ...body, contributor_code: UNKNOWN })).statusCode).toBe(404);
    expect((await w.post('/admin/contributors/dry_run', { ...body, user_id: BOB })).statusCode).toBe(400);
    const confirmed = { ...body, confirmation_id: w.json(dry).confirmation_id };
    expect((await w.post('/admin/contributors', confirmed)).statusCode).toBe(200);
    expect((await w.post('/admin/contributors', confirmed)).statusCode).not.toBe(200);
    expect(w.audit()).toHaveLength(1);
  });

  it('refuses a confirmation whose state moved since the dry run', async () => {
    const w = world();
    const code = await w.code(ALICE);
    const body = { contributor_code: code, grant: true, reason_id: 'owner_decision' };
    const stale = w.json(await w.post('/admin/contributors/dry_run', body)).confirmation_id;
    await w.change(code, true);
    await w.change(code, false);
    w.table.beforeTransaction = () => {
      const item = w.table.get(`USER#${ALICE}`, 'CONTRIBUTOR') as Json;
      w.table.put({ ...item, contributor: true });
    };
    expect((await w.post('/admin/contributors', { ...body, confirmation_id: stale })).statusCode).toBe(409);
  });
});

describe('GET /admin/contributors', () => {
  it('lists the accounts with the role by code, in the order it was given, in pages', async () => {
    const w = world();
    const alice = await w.code(ALICE);
    const bob = await w.code(BOB);
    await w.change(bob, true);
    w.clock.now = new Date(NOW.getTime() + 1000);
    await w.change(alice, true);
    const first = w.json(await w.get('/admin/contributors', 'limit=1'));
    expect(first.items).toEqual([{ contributor_code: bob, since: NOW.toISOString(), publication_consent: false, pending: 0 }]);
    const second = w.json(await w.get('/admin/contributors', `limit=1&cursor=${String(first.next_cursor)}`));
    expect((second.items as Json[]).map((i) => i.contributor_code)).toEqual([alice]);
    expect((await w.get('/admin/contributors', 'cursor=abc')).statusCode).toBe(400);
  });
});
