// Confirming a suggest_verify proposal at POST /admin/proposal_decisions (M4-T41): the verify, the
// closing marker and the audit record in one transaction; dry run, stale and replay; and the paths
// that must stay as they were (reject, brand link, hide). The real router and AdminWriteRepository on
// an in-memory table that evaluates the transaction conditions.
import type { APIGatewayProxyEventV2WithJWTAuthorizer } from 'aws-lambda';
import { describe, expect, it } from 'vitest';
import { createAdminWriteApi } from '../../src/admin/write-api.ts';
import { runBeanValidation } from '../../src/admin/validation/runner.ts';
import { BEAN_RULES_VERSION } from '../../src/audit/writer.ts';
import { AdminWriteRepository, ValidationRepository } from '../../src/repository/index.ts';
import { ulid } from '../repository/aggregate-fixtures.ts';
import { AdminTable } from './admin-table.ts';
import { NOW, OPERATOR_CLAIMS, OPERATOR_CLIENT, TABLE, adminEvent } from './support.ts';

const EAN = '4006381333931';
const BEAN = ulid(3);
const PATH = '/admin/proposal_decisions';

function strongBean(extra: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    pk: `BEAN#${BEAN}`,
    sk: 'META',
    type: 'BEAN',
    beanId: BEAN,
    status: 'unverified',
    createdAt: '2026-11-01T10:03:00.000Z',
    updatedAt: '2026-11-01T10:03:00.000Z',
    gsi1pk: 'REVIEW#UNVERIFIED',
    gsi1sk: `2026-11-01T10:03:00.000Z#${BEAN}`,
    vocabularyVersion: 7,
    barcode: EAN,
    openFoodFactsMatch: true,
    openFoodFacts: { name: 'Product', brand: 'Brand' },
    pickedAttributes: { roast_level: 'medium', process: 'washed' },
    operatorAttributes: {},
    ...extra,
  };
}

async function world(bean: Record<string, unknown> = strongBean()) {
  const table = new AdminTable();
  const w = { now: NOW };
  const clock = (): Date => w.now;
  table.put(bean);
  const store = new AdminWriteRepository({ client: table.client, tableName: TABLE, now: clock });
  const api = createAdminWriteApi({ store, operatorClientId: OPERATOR_CLIENT });
  await runBeanValidation({ store: new ValidationRepository({ client: table.client, tableName: TABLE, now: clock }), now: clock }, { dryRun: false });
  const proposals = [...table.items.values()].filter((item) => String(item.pk).startsWith('AUDIT#') && item.mode === 'proposed');
  const eventFor = (path: string, body: unknown, claims = OPERATOR_CLAIMS): APIGatewayProxyEventV2WithJWTAuthorizer => ({
    ...adminEvent(path, '', claims, 'POST'),
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
  const post = (path: string, body: unknown, claims = OPERATOR_CLAIMS) => api(eventFor(path, body, claims));
  const proposalId = String(proposals[0]?.audit_id);
  const decide = { proposal_id: proposalId, confirm: true, reason_id: 'owner_decision' };
  return {
    table,
    post,
    proposals,
    proposalId,
    decide,
    clock: w,
    dry: async (body: Record<string, unknown> = decide) => {
      const result = await post(`${PATH}/dry_run`, body);
      return { result, id: (JSON.parse(result.body ?? '{}') as { confirmation_id?: string }).confirmation_id ?? '', body: JSON.parse(result.body ?? '{}') as Record<string, unknown> };
    },
    beanItem: () => table.items.get(`BEAN#${BEAN}\u0000META`),
    records: () => [...table.items.values()].filter((item) => String(item.pk).startsWith('AUDIT#')),
    closed: () => [...table.items.values()].filter((item) => String(item.pk).startsWith('ADMIN_CLOSED#')),
  };
}

describe('confirming a suggest_verify proposal', () => {
  it('has a proposal to confirm (the fixture is a verify suggestion)', async () => {
    const w = await world();
    expect(w.proposals).toHaveLength(1);
    expect(w.proposals[0]).toMatchObject({ decision_id: 'suggest_verify', reason_id: 'none', version: BEAN_RULES_VERSION });
  });

  it('a dry run changes nothing but the confirmation and says two items would change', async () => {
    const w = await world();
    const before = structuredClone(w.beanItem());
    const { result, body } = await w.dry();
    expect(result.statusCode).toBe(200);
    expect(body.effect).toEqual({ items_affected: 2 });
    expect(w.beanItem()).toEqual(before);
    expect(w.closed()).toHaveLength(0);
    expect(w.records()).toHaveLength(1);
  });

  it('the write verifies the bean, closes the proposal and writes the audit record together', async () => {
    const w = await world();
    const { id } = await w.dry();
    const result = await w.post(PATH, { ...w.decide, confirmation_id: id });
    expect(result.statusCode).toBe(200);
    const bean = w.beanItem();
    expect(bean).toMatchObject({ status: 'verified', operatorAttributes: { roast_level: 'medium', process: 'washed' }, pickedAttributes: { roast_level: 'medium', process: 'washed' }, barcode: EAN });
    // It leaves the review queue.
    expect(bean?.gsi1pk).toBeUndefined();
    expect(bean?.gsi1sk).toBeUndefined();
    expect(w.closed()).toHaveLength(1);
    const written = w.records().filter((item) => item.mode === 'decided');
    expect(written).toHaveLength(1);
    expect(written[0]).toMatchObject({ actor: 'operator', process_id: 'operator_write', decision_id: 'verify', reason_id: 'owner_decision', subject_kind: 'bean', subject_id: BEAN, overrides: w.proposalId, operator_id: OPERATOR_CLAIMS.sub, version: 'none' });
    // The confirmation is spent.
    expect([...w.table.items.values()].filter((item) => String(item.pk).startsWith('ADMIN_CONFIRM#'))).toHaveLength(0);
  });

  it('a replayed confirmation is 409 and changes nothing more', async () => {
    const w = await world();
    const { id } = await w.dry();
    expect((await w.post(PATH, { ...w.decide, confirmation_id: id })).statusCode).toBe(200);
    const snapshot = structuredClone([...w.table.items.entries()]);
    expect((await w.post(PATH, { ...w.decide, confirmation_id: id })).statusCode).toBe(409);
    expect([...w.table.items.entries()]).toEqual(snapshot);
  });

  it('a second dry run on a closed proposal is 400', async () => {
    const w = await world();
    const { id } = await w.dry();
    await w.post(PATH, { ...w.decide, confirmation_id: id });
    expect((await w.dry()).result.statusCode).toBe(400);
  });

  it('a bean that changed since the dry run makes the confirmation stale (409), nothing written', async () => {
    const w = await world();
    const { id } = await w.dry();
    w.table.put({ ...strongBean(), updatedAt: '2026-11-02T00:00:00.000Z' });
    const snapshot = structuredClone([...w.table.items.entries()]);
    expect((await w.post(PATH, { ...w.decide, confirmation_id: id })).statusCode).toBe(409);
    expect([...w.table.items.entries()]).toEqual(snapshot);
  });

  it('a bean that changes between the last read and the write is caught by the write itself', async () => {
    const w = await world();
    const { id } = await w.dry();
    w.table.beforeTransaction = () => {
      w.table.beforeTransaction = undefined;
      w.table.put({ ...strongBean(), updatedAt: '2026-11-02T00:00:00.000Z' });
    };
    expect((await w.post(PATH, { ...w.decide, confirmation_id: id })).statusCode).toBe(409);
    expect(w.beanItem()?.status).toBe('unverified');
    expect(w.closed()).toHaveLength(0);
  });

  it('a bean verified meanwhile (by a curated publication) is 400 on a new dry run and 409 on an old confirmation', async () => {
    const w = await world();
    const { id } = await w.dry();
    w.table.put({ ...strongBean({ status: 'verified' }), gsi1pk: undefined, gsi1sk: undefined });
    expect((await w.post(PATH, { ...w.decide, confirmation_id: id })).statusCode).toBe(409);
    expect((await w.dry()).result.statusCode).toBe(400);
  });

  it('is refused for a confirmation of another operator, another body or after it expired', async () => {
    const w = await world();
    const { id } = await w.dry();
    const other = { sub: '5a6b7c8d-1e2f-4a3b-9c4d-0e1f2a3b4c5d', token_use: 'access', client_id: OPERATOR_CLIENT } as unknown as typeof OPERATOR_CLAIMS;
    expect((await w.post(PATH, { ...w.decide, confirmation_id: id }, other)).statusCode).toBe(409);
    expect((await w.post(PATH, { ...w.decide, reason_id: 'data_error', confirmation_id: id })).statusCode).toBe(409);
    w.clock.now = new Date(NOW.getTime() + 11 * 60 * 1000);
    expect((await w.post(PATH, { ...w.decide, confirmation_id: id })).statusCode).toBe(409);
    expect(w.beanItem()?.status).toBe('unverified');
  });

  it('is 404 for a bean that is gone, and 403 for a caller that is not the operator', async () => {
    const w = await world();
    const { id } = await w.dry();
    w.table.items.delete(`BEAN#${BEAN}\u0000META`);
    expect((await w.post(PATH, { ...w.decide, confirmation_id: id })).statusCode).toBe(404);
    expect((await w.dry()).result.statusCode).toBe(404);
    const app = { sub: '3f1c2b4a-9d8e-4f70-a1b2-c3d4e5f60718', token_use: 'access', client_id: 'app-client-id' } as const;
    expect((await w.post(`${PATH}/dry_run`, w.decide, app as never)).statusCode).toBe(403);
  });

  it('rejecting the proposal still only closes it: the bean stays unverified', async () => {
    const w = await world();
    const reject = { ...w.decide, confirm: false };
    const { id } = await w.dry(reject);
    expect((await w.post(PATH, { ...reject, confirmation_id: id })).statusCode).toBe(200);
    expect(w.beanItem()?.status).toBe('unverified');
    expect(w.closed()).toHaveLength(1);
    expect(w.records().find((item) => item.mode === 'decided')).toMatchObject({ decision_id: 'reject_proposal' });
  });

  it('a bean without an updatedAt can still be verified (the guard is on its absence)', async () => {
    const bean = strongBean();
    delete bean.updatedAt;
    const w = await world(bean);
    const { id } = await w.dry();
    expect((await w.post(PATH, { ...w.decide, confirmation_id: id })).statusCode).toBe(200);
    expect(w.beanItem()?.status).toBe('verified');
  });

  it('confirming a suggest_hide proposal still hides and does not verify', async () => {
    const w = await world(strongBean({ vocabularyVersion: 1, pickedAttributes: { origin: 'ethiopia' } }));
    expect(w.proposals[0]).toMatchObject({ decision_id: 'suggest_hide', reason_id: 'unknown_vocabulary_id' });
    const { id } = await w.dry();
    expect((await w.post(PATH, { ...w.decide, confirmation_id: id })).statusCode).toBe(200);
    expect(w.beanItem()?.status).toBe('unverified');
    expect([...w.table.items.values()].filter((item) => item.pk === 'MODERATED_BEANS')).toHaveLength(1);
  });
});
