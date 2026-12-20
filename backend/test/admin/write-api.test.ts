// The admin write routes (M4-T37; ADR 0048 point 6, ADR 0051; contracts/admin.openapi.yaml):
// the real router and AdminWriteRepository on an in-memory table that evaluates
// the conditions of the transactions. Dry run against write, the single-use and
// expiring confirmation, a stale confirmation, the audit record written in the
// same transaction, and who may call.
import { createHash } from 'node:crypto';
import { TransactWriteCommand } from '@aws-sdk/lib-dynamodb';
import type { APIGatewayProxyEventV2WithJWTAuthorizer } from 'aws-lambda';
import { describe, expect, it } from 'vitest';
import { bodyHash, createAdminWriteApi } from '../../src/admin/write-api.ts';
import { createAdminReadApi } from '../../src/admin/read-api.ts';
import type { ApiResult } from '../../src/api/http.ts';
import type { LogEntry } from '../../src/api/router.ts';
import { AUDIT_REASONS } from '../../src/generated/audit.ts';
import { newUlid } from '../../src/ids/ulid.ts';
import { AdminRepository, AdminWriteRepository, AggregateRepository, CONFIRMATION_TTL_MS } from '../../src/repository/index.ts';
import { BEAN, OTHER_BEAN, RUN_DAY, aggItem, beanItem, storedAggregate, storedRanking, storedTop } from '../repository/aggregate-fixtures.ts';
import { adminEvent, ALICE, APP_CLIENT, NOW, OPERATOR_CLAIMS, OPERATOR_CLIENT, OPERATOR_SUB, TABLE } from './support.ts';
import { AdminTable } from './admin-table.ts';

const SECOND_OPERATOR = '5a6b7c8d-1e2f-4a3b-9c4d-0e1f2a3b4c5d';
const SECOND_CLAIMS = { sub: SECOND_OPERATOR, token_use: 'access', client_id: OPERATOR_CLIENT } as const;
const APP_CLAIMS = { sub: ALICE, token_use: 'access', client_id: APP_CLIENT } as const;
const MISSING_BEAN = newUlid(Date.parse('2026-11-01T00:00:00.000Z'));
const CONFIRMATION = /^[0-9A-HJKMNP-TV-Z]{26}$/;

type Claims = Record<string, string | number | boolean | string[]> | undefined;

interface World {
  readonly table: AdminTable;
  readonly logs: LogEntry[];
  now: Date;
  post(path: string, body: unknown, ...claims: [] | [Claims]): Promise<ApiResult>;
  json(result: ApiResult): Record<string, unknown>;
  /** A dry run, then its confirmation id; the dry run must have answered 200. */
  dry(path: string, body: Record<string, unknown>, claims?: Claims): Promise<string>;
  get(path: string, query?: string): Promise<Record<string, unknown>>;
  auditItems(): Record<string, unknown>[];
  moderated(): Record<string, unknown>[];
  pending(): Record<string, unknown>[];
  aggregates: AggregateRepository;
}

function world(): World {
  const table = new AdminTable();
  const logs: LogEntry[] = [];
  const w: { now: Date } = { now: NOW };
  const now = (): Date => w.now;
  const store = new AdminWriteRepository({ client: table.client, tableName: TABLE, now });
  const write = createAdminWriteApi({ store, operatorClientId: OPERATOR_CLIENT, log: (entry) => logs.push(entry) });
  const read = createAdminReadApi({ store: new AdminRepository({ client: table.client, tableName: TABLE, now }), operatorClientId: OPERATOR_CLIENT, now });
  table.put(beanItem(BEAN));
  table.put(beanItem(OTHER_BEAN));
  const eventFor = (path: string, body: unknown, claims: Claims): APIGatewayProxyEventV2WithJWTAuthorizer => ({
    ...adminEvent(path, '', claims, 'POST'),
    headers: { 'content-type': 'application/json' },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  });
  const world_: World = {
    table,
    logs,
    get now() {
      return w.now;
    },
    set now(value: Date) {
      w.now = value;
    },
    post: (path, body, ...claims) => write(eventFor(path, body, claims.length === 0 ? OPERATOR_CLAIMS : claims[0])),
    json: (result) => JSON.parse(result.body ?? '{}') as Record<string, unknown>,
    dry: async (path, body, claims = OPERATOR_CLAIMS) => {
      const result = await write(eventFor(`${path}/dry_run`, body, claims));
      expect(result.statusCode).toBe(200);
      const id = (JSON.parse(result.body ?? '{}') as { confirmation_id?: string }).confirmation_id ?? '';
      expect(id).toMatch(CONFIRMATION);
      return id;
    },
    get: async (path, query = '') => {
      const result = await read({ ...adminEvent(path, query, OPERATOR_CLAIMS) });
      return JSON.parse(result.body ?? '{}') as Record<string, unknown>;
    },
    auditItems: () => [...table.items.values()].filter((item) => String(item.pk).startsWith('AUDIT#')),
    moderated: () => [...table.items.values()].filter((item) => item.pk === 'MODERATED_BEANS'),
    pending: () => [...table.items.values()].filter((item) => String(item.pk).startsWith('ADMIN_CONFIRM#')),
    aggregates: new AggregateRepository({ client: table.client, tableName: TABLE, now: () => new Date(`${RUN_DAY}T12:00:00.000Z`) }),
  };
  return world_;
}

const hide = { bean_id: BEAN, state: 'hidden', reason_id: 'confirmed_abuse' } as const;

describe('hide, block and show a bean (POST /admin/bean_states)', () => {
  it('a dry run changes nothing but its confirmation, and answers the effect and an id valid for 10 minutes', async () => {
    const w = world();
    const result = await w.post('/admin/bean_states/dry_run', hide);
    expect(result.statusCode).toBe(200);
    const body = w.json(result);
    expect(body.effect).toEqual({ items_affected: 1, from_state: 'visible', to_state: 'hidden' });
    expect(body.expires_at).toBe(new Date(NOW.getTime() + CONFIRMATION_TTL_MS).toISOString());
    expect(w.moderated()).toEqual([]);
    expect(w.auditItems()).toEqual([]);
    expect(w.pending()).toHaveLength(1);
  });

  it('the write applies it and writes the audit record in the same transaction: who, what, reason id, version, when', async () => {
    const w = world();
    const id = await w.dry('/admin/bean_states', hide);
    const before = w.table.transactions;
    const result = await w.post('/admin/bean_states', { ...hide, confirmation_id: id });
    expect(result.statusCode).toBe(200);
    expect(w.table.transactions - before).toBe(1);
    const { audit_id: auditId } = w.json(result);
    const [record, ...others] = w.auditItems();
    expect(others).toEqual([]);
    expect(record).toMatchObject({
      audit_id: auditId,
      at: NOW.toISOString(),
      actor: 'operator',
      process_id: 'operator_write',
      subject_kind: 'bean',
      subject_id: BEAN,
      mode: 'decided',
      decision_id: 'hide',
      reason_id: 'confirmed_abuse',
      version: 'none',
      operator_id: OPERATOR_SUB,
    });
    expect(w.moderated()).toMatchObject([{ sk: BEAN, state: 'hidden', auditId, since: NOW.toISOString() }]);
    expect(w.pending()).toEqual([]);
    // The operator's read of the moderated list and of the audit log show it.
    expect((await w.get('/admin/moderated_beans')).items).toEqual([{ bean_id: BEAN, state: 'hidden', audit_id: auditId, since: NOW.toISOString() }]);
    expect(((await w.get('/admin/audit')).items as unknown[]).length).toBe(1);
  });

  it('a replayed confirmation is 409 and writes nothing more', async () => {
    const w = world();
    const id = await w.dry('/admin/bean_states', hide);
    expect((await w.post('/admin/bean_states', { ...hide, confirmation_id: id })).statusCode).toBe(200);
    expect((await w.post('/admin/bean_states', { ...hide, confirmation_id: id })).statusCode).toBe(409);
    expect(w.auditItems()).toHaveLength(1);
  });

  it('an expired confirmation is 409; one second before its end it still applies', async () => {
    const w = world();
    const late = await w.dry('/admin/bean_states', hide);
    w.now = new Date(NOW.getTime() + CONFIRMATION_TTL_MS);
    expect((await w.post('/admin/bean_states', { ...hide, confirmation_id: late })).statusCode).toBe(409);
    expect(w.moderated()).toEqual([]);
    expect(w.auditItems()).toEqual([]);
    w.now = NOW;
    const fresh = await w.dry('/admin/bean_states', hide);
    w.now = new Date(NOW.getTime() + CONFIRMATION_TTL_MS - 1000);
    expect((await w.post('/admin/bean_states', { ...hide, confirmation_id: fresh })).statusCode).toBe(200);
  });

  it('an unknown confirmation id is 409', async () => {
    const w = world();
    expect((await w.post('/admin/bean_states', { ...hide, confirmation_id: newUlid(NOW.getTime()) })).statusCode).toBe(409);
  });

  it('a confirmation is bound to its body: another bean, state or reason is 409, and the id stays usable for the right body', async () => {
    const w = world();
    const id = await w.dry('/admin/bean_states', hide);
    for (const other of [{ ...hide, bean_id: OTHER_BEAN }, { ...hide, state: 'blocked' }, { ...hide, reason_id: 'data_error' }]) {
      expect((await w.post('/admin/bean_states', { ...other, confirmation_id: id })).statusCode).toBe(409);
    }
    expect(w.moderated()).toEqual([]);
    expect((await w.post('/admin/bean_states', { ...hide, confirmation_id: id })).statusCode).toBe(200);
  });

  it('a confirmation is bound to its operator and to its action', async () => {
    const w = world();
    const id = await w.dry('/admin/bean_states', hide);
    expect((await w.post('/admin/bean_states', { ...hide, confirmation_id: id }, SECOND_CLAIMS)).statusCode).toBe(409);
    const threshold = { setting_id: 'daily_cap', value: 5, reason_id: 'owner_decision' };
    expect((await w.post('/admin/thresholds', { ...threshold, confirmation_id: id })).statusCode).toBe(409);
    expect(w.auditItems()).toEqual([]);
    expect((await w.post('/admin/bean_states', { ...hide, confirmation_id: id })).statusCode).toBe(200);
  });

  it('a stale confirmation fails: the bean changed between the dry run and the write', async () => {
    const w = world();
    const first = await w.dry('/admin/bean_states', hide);
    const block = { ...hide, state: 'blocked' } as const;
    const second = await w.dry('/admin/bean_states', block);
    expect((await w.post('/admin/bean_states', { ...block, confirmation_id: second })).statusCode).toBe(200);
    // `first` saw a visible bean; it is blocked now.
    expect((await w.post('/admin/bean_states', { ...hide, confirmation_id: first })).statusCode).toBe(409);
    expect(w.moderated()).toMatchObject([{ state: 'blocked' }]);
    expect(w.auditItems()).toHaveLength(1);
  });

  it('shows a hidden bean again: the item goes, an unhide record is written, and the user data was never touched', async () => {
    const w = world();
    await w.post('/admin/bean_states', { ...hide, confirmation_id: await w.dry('/admin/bean_states', hide) });
    const show = { bean_id: BEAN, state: 'visible', reason_id: 'restored' } as const;
    const dry = await w.post('/admin/bean_states/dry_run', show);
    expect(w.json(dry).effect).toEqual({ items_affected: 1, from_state: 'hidden', to_state: 'visible' });
    const id = (w.json(dry) as { confirmation_id: string }).confirmation_id;
    w.now = new Date(NOW.getTime() + 1000);
    expect((await w.post('/admin/bean_states', { ...show, confirmation_id: id })).statusCode).toBe(200);
    expect(w.moderated()).toEqual([]);
    expect(w.auditItems().map((item) => item.decision_id).sort()).toEqual(['hide', 'unhide']);
    expect(w.table.items.get(`BEAN#${BEAN}\u0000META`)).toBeDefined();
  });

  it('hidden to blocked and blocked to unblocked name the right decision', async () => {
    const w = world();
    const steps = [
      { state: 'hidden', decision: 'hide' },
      { state: 'blocked', decision: 'block' },
      { state: 'visible', decision: 'unblock' },
    ] as const;
    for (const [index, step] of steps.entries()) {
      w.now = new Date(NOW.getTime() + index * 1000);
      const body = { bean_id: BEAN, state: step.state, reason_id: 'owner_decision' };
      expect((await w.post('/admin/bean_states', { ...body, confirmation_id: await w.dry('/admin/bean_states', body) })).statusCode).toBe(200);
    }
    expect(w.auditItems().map((item) => item.decision_id)).toEqual(['hide', 'block', 'unblock']);
  });

  it('an unknown bean is 404, a change that changes nothing is 400, and neither leaves a confirmation', async () => {
    const w = world();
    expect((await w.post('/admin/bean_states/dry_run', { ...hide, bean_id: MISSING_BEAN })).statusCode).toBe(404);
    expect((await w.post('/admin/bean_states/dry_run', { ...hide, state: 'visible' })).statusCode).toBe(400);
    expect(w.pending()).toEqual([]);
  });

  it('removes the bean from the community, ranking and top reads at the next read, and brings it back when shown', async () => {
    const w = world();
    w.table.put(storedAggregate(aggItem({ bean: BEAN })));
    w.table.put(storedAggregate(aggItem({ bean: BEAN, method: 'v60' })));
    w.table.put(storedAggregate(aggItem({ bean: OTHER_BEAN })));
    w.table.put(storedRanking({ facet: { kind: 'all' }, run_day: RUN_DAY, bean_ids: [BEAN, OTHER_BEAN] }));
    const ranked = async (): Promise<string[]> => {
      const page = await w.aggregates.readRanking({ kind: 'all' }, { limit: 10 });
      return page.kind === 'served' ? page.items.map((item) => item.bean_id) : [];
    };
    expect((await w.aggregates.readAggregate(BEAN)).kind).toBe('served');
    expect((await w.aggregates.readAggregate(BEAN, 'v60')).kind).toBe('served');
    expect(await ranked()).toEqual([BEAN, OTHER_BEAN]);

    await w.post('/admin/bean_states', { ...hide, confirmation_id: await w.dry('/admin/bean_states', hide) });
    // Hidden: nothing of it is served, the other bean is unchanged, and no user data is deleted.
    expect((await w.aggregates.readAggregate(BEAN)).kind).toBe('not_available');
    expect((await w.aggregates.readAggregate(BEAN, 'v60')).kind).toBe('not_available');
    expect(await ranked()).toEqual([OTHER_BEAN]);
    expect((await w.aggregates.readAggregate(OTHER_BEAN)).kind).toBe('served');
    expect(w.table.items.get(`AGG#ALL`)).toBeUndefined();
    expect([...w.table.items.keys()].some((key) => key.startsWith(`BEAN#${BEAN}\u0000AGG#`))).toBe(true);

    w.now = new Date(NOW.getTime() + 1000);
    const show = { bean_id: BEAN, state: 'visible', reason_id: 'restored' };
    await w.post('/admin/bean_states', { ...show, confirmation_id: await w.dry('/admin/bean_states', show) });
    expect((await w.aggregates.readAggregate(BEAN)).kind).toBe('served');
    expect(await ranked()).toEqual([BEAN, OTHER_BEAN]);
  });

  it('a bean with too few raters is still "not enough raters" when hidden: the moderation check follows the 3-rater rule, it does not replace it', async () => {
    const w = world();
    w.table.put(storedAggregate(aggItem({ bean: BEAN, raters: 2 })));
    await w.post('/admin/bean_states', { ...hide, confirmation_id: await w.dry('/admin/bean_states', hide) });
    expect((await w.aggregates.readAggregate(BEAN)).kind).toBe('not_enough_raters');
  });

  it('a hidden bean has no top recipes either, and they are back when it is shown', async () => {
    const w = world();
    const L = 2520;
    const votes = (n: number): number => n * L;
    w.table.put(
      storedTop({
        bean_id: BEAN,
        method: 'v60',
        run_day: RUN_DAY,
        weight_denominator: L,
        raters: 5,
        histograms: { ratio: { ratio_filter_from_140: votes(5), ratio_filter_from_150: votes(10), ratio_filter_from_160: votes(5) } },
        raters_by_part: { histograms: { ratio: 5 } },
        cut_overall: 16,
      }),
    );
    expect((await w.aggregates.readTopRecipes(BEAN, 'v60')).kind).toBe('served');
    await w.post('/admin/bean_states', { ...hide, confirmation_id: await w.dry('/admin/bean_states', hide) });
    expect((await w.aggregates.readTopRecipes(BEAN, 'v60')).kind).toBe('not_available');
  });
});

describe('change a threshold (POST /admin/thresholds)', () => {
  const change = { setting_id: 'daily_cap', value: 5, reason_id: 'owner_decision' } as const;

  it('dry run, then write: the stored value, the effect, and the audit record naming the setting', async () => {
    const w = world();
    const dry = w.json(await w.post('/admin/thresholds/dry_run', change));
    expect(dry.effect).toEqual({ items_affected: 1, from_value: 10, to_value: 5 });
    expect(w.table.items.size).toBeGreaterThan(0);
    expect([...w.table.items.keys()].some((key) => key.startsWith('CONFIG#THRESHOLDS'))).toBe(false);
    const result = await w.post('/admin/thresholds', { ...change, confirmation_id: dry.confirmation_id });
    expect(result.statusCode).toBe(200);
    expect(w.auditItems()).toMatchObject([{ decision_id: 'threshold_changed', subject_kind: 'setting', subject_id: 'daily_cap', reason_id: 'owner_decision', operator_id: OPERATOR_SUB }]);
    const list = (await w.get('/admin/thresholds')).items as { setting_id: string; value: number }[];
    expect(list.find((item) => item.setting_id === 'daily_cap')?.value).toBe(5);
    expect(list.find((item) => item.setting_id === 'burst_count')?.value).toBe(5);
  });

  it('the next dry run starts from the stored value, and a second change is guarded by it', async () => {
    const w = world();
    const first = await w.dry('/admin/thresholds', change);
    const raced = await w.dry('/admin/thresholds', { ...change, value: 7 });
    expect((await w.post('/admin/thresholds', { ...change, confirmation_id: first })).statusCode).toBe(200);
    // `raced` was computed from the configured 10; the stored value is 5 now.
    expect((await w.post('/admin/thresholds', { ...change, value: 7, confirmation_id: raced })).statusCode).toBe(409);
    const next = w.json(await w.post('/admin/thresholds/dry_run', { ...change, value: 7 }));
    expect(next.effect).toEqual({ items_affected: 1, from_value: 5, to_value: 7 });
  });

  it.each([
    ['below the minimum', { setting_id: 'daily_cap', value: 0 }],
    ['above the maximum', { setting_id: 'daily_cap', value: 11 }],
    ['off the step', { setting_id: 'future_skew_ms', value: 1500 }],
    ['above the maximum of another setting', { setting_id: 'burst_count', value: 101 }],
  ])('a value %s is 400, on the dry run and on the write, and nothing is stored', async (_name, bad) => {
    const w = world();
    const body = { ...bad, reason_id: 'owner_decision' };
    expect((await w.post('/admin/thresholds/dry_run', body)).statusCode).toBe(400);
    expect((await w.post('/admin/thresholds', { ...body, confirmation_id: newUlid(NOW.getTime()) })).statusCode).toBe(400);
    expect(w.pending()).toEqual([]);
    expect(w.auditItems()).toEqual([]);
  });

  it('the bounds are inclusive', async () => {
    const w = world();
    for (const [index, value] of [1, 9].entries()) {
      w.now = new Date(NOW.getTime() + index * 1000);
      const body = { ...change, value };
      expect((await w.post('/admin/thresholds', { ...body, confirmation_id: await w.dry('/admin/thresholds', body) })).statusCode).toBe(200);
    }
  });

  it('the same value as now, an unknown setting and a free-text reason are 400', async () => {
    const w = world();
    expect((await w.post('/admin/thresholds/dry_run', { ...change, value: 10 })).statusCode).toBe(400);
    expect((await w.post('/admin/thresholds/dry_run', { ...change, setting_id: 'made_up' })).statusCode).toBe(400);
    expect((await w.post('/admin/thresholds/dry_run', { ...change, reason_id: 'because I said so' })).statusCode).toBe(400);
  });
});

describe('edit the placement registry (POST /admin/placements)', () => {
  const placement = { placement_id: 'roaster_shelf', kind: 'premium', region_id: 'de', active: true } as const;
  const body = { placement };

  it('creates a placement: the registry item, the ids the app accepts, a revision and the audit record', async () => {
    const w = world();
    const dry = w.json(await w.post('/admin/placements/dry_run', body));
    expect(dry.effect).toEqual({ items_affected: 1 });
    expect(w.table.items.get('CONFIG#PLACEMENTS\u0000META')).toBeUndefined();
    expect((await w.post('/admin/placements', { ...body, confirmation_id: dry.confirmation_id })).statusCode).toBe(200);
    expect(w.table.items.get('CONFIG#PLACEMENTS\u0000META')).toMatchObject({
      placementIds: ['roaster_shelf'],
      placements: [{ placementId: 'roaster_shelf', kind: 'premium', regionId: 'de', active: true }],
      revision: 1,
    });
    expect(w.auditItems()).toMatchObject([{ decision_id: 'placement_changed', subject_kind: 'placement', subject_id: 'roaster_shelf', reason_id: 'owner_decision', operator_id: OPERATOR_SUB }]);
    expect((await w.get('/admin/placements')).items).toEqual([{ placement_id: 'roaster_shelf', kind: 'premium', region_id: 'de', active: true }]);
  });

  it('deactivating takes the id out of the ones the app accepts events for, and keeps its details and its older ids', async () => {
    const w = world();
    w.table.put({ pk: 'CONFIG#PLACEMENTS', sk: 'META', placementIds: ['older_one', 'roaster_shelf'] });
    const off = { placement: { ...placement, active: false } };
    expect((await w.post('/admin/placements', { ...off, confirmation_id: await w.dry('/admin/placements', off) })).statusCode).toBe(200);
    expect(w.table.items.get('CONFIG#PLACEMENTS\u0000META')).toMatchObject({ placementIds: ['older_one'], placements: [{ placementId: 'roaster_shelf', active: false }], revision: 1 });
  });

  it('a stale registry fails: another edit landed between the dry run and the write', async () => {
    const w = world();
    const slow = await w.dry('/admin/placements', body);
    const other = { placement: { placement_id: 'affiliate_roasts', kind: 'affiliate', active: true } };
    expect((await w.post('/admin/placements', { ...other, confirmation_id: await w.dry('/admin/placements', other) })).statusCode).toBe(200);
    expect((await w.post('/admin/placements', { ...body, confirmation_id: slow })).statusCode).toBe(409);
    expect((w.table.items.get('CONFIG#PLACEMENTS\u0000META') as { placementIds: string[] }).placementIds).toEqual(['affiliate_roasts']);
  });

  it('an edit that changes nothing, a bad id, a bad kind and an unknown property are 400', async () => {
    const w = world();
    await w.post('/admin/placements', { ...body, confirmation_id: await w.dry('/admin/placements', body) });
    expect((await w.post('/admin/placements/dry_run', body)).statusCode).toBe(400);
    for (const bad of [{ placement: { ...placement, placement_id: 'Bad Id' } }, { placement: { ...placement, kind: 'free' } }, { placement: { ...placement, note: 'x' } }, { placement, extra: 1 }]) {
      expect((await w.post('/admin/placements/dry_run', bad)).statusCode).toBe(400);
    }
  });
});

function proposal(id: string, decision: string, subjectKind = 'bean', subjectId: string = BEAN): Record<string, unknown> {
  return {
    pk: 'AUDIT#2026-12',
    sk: id,
    type: 'AUDIT',
    audit_id: id,
    at: '2026-12-06T10:00:00.000Z',
    actor: 'rule',
    process_id: 'bean_rules_validation',
    subject_kind: subjectKind,
    subject_id: subjectId,
    mode: 'proposed',
    decision_id: decision,
    reason_id: 'impossible_combination',
    version: 'none',
    expires_at: Math.floor(Date.parse('2028-12-01T00:00:00.000Z') / 1000),
  };
}

const PROPOSAL_TIME = Date.parse('2026-12-06T10:00:00.000Z');

describe('confirm or reject a proposal (POST /admin/proposal_decisions)', () => {
  it('confirming a hide proposal hides the bean, closes the proposal and writes one confirm_proposal record that points at it', async () => {
    const w = world();
    const id = newUlid(PROPOSAL_TIME);
    w.table.put(proposal(id, 'suggest_hide'));
    const body = { proposal_id: id, confirm: true, reason_id: 'confirmed_abuse' };
    const dry = w.json(await w.post('/admin/proposal_decisions/dry_run', body));
    expect(dry.effect).toEqual({ items_affected: 2, from_state: 'visible', to_state: 'hidden' });
    expect(((await w.get('/admin/proposals')).items as unknown[]).length).toBe(1);
    const result = await w.post('/admin/proposal_decisions', { ...body, confirmation_id: dry.confirmation_id });
    expect(result.statusCode).toBe(200);
    expect(w.moderated()).toMatchObject([{ sk: BEAN, state: 'hidden' }]);
    const written = w.auditItems().find((item) => item.actor === 'operator');
    expect(written).toMatchObject({ decision_id: 'confirm_proposal', mode: 'decided', process_id: 'operator_write', overrides: id, subject_id: BEAN, operator_id: OPERATOR_SUB });
    expect(w.moderated()[0]).toMatchObject({ auditId: written?.audit_id });
    // Closed: it leaves the queue, and a second decision (a new dry run) is 400.
    expect((await w.get('/admin/proposals')).items).toEqual([]);
    expect((await w.post('/admin/proposal_decisions/dry_run', { ...body, confirm: false })).statusCode).toBe(400);
  });

  it('rejecting writes only the reject_proposal record and leaves the bean visible', async () => {
    const w = world();
    const id = newUlid(PROPOSAL_TIME);
    w.table.put(proposal(id, 'suggest_block'));
    const body = { proposal_id: id, confirm: false, reason_id: 'false_positive' };
    expect((await w.post('/admin/proposal_decisions', { ...body, confirmation_id: await w.dry('/admin/proposal_decisions', body) })).statusCode).toBe(200);
    expect(w.moderated()).toEqual([]);
    expect(w.auditItems().find((item) => item.actor === 'operator')).toMatchObject({ decision_id: 'reject_proposal', overrides: id, reason_id: 'false_positive' });
  });

  it('a confirmation of an already closed proposal fails: two operators with two dry runs, one wins', async () => {
    const w = world();
    const id = newUlid(PROPOSAL_TIME);
    w.table.put(proposal(id, 'suggest_hide'));
    const body = { proposal_id: id, confirm: true, reason_id: 'confirmed_abuse' };
    const mine = await w.dry('/admin/proposal_decisions', body);
    const theirs = await w.dry('/admin/proposal_decisions', body, SECOND_CLAIMS);
    expect((await w.post('/admin/proposal_decisions', { ...body, confirmation_id: mine })).statusCode).toBe(200);
    expect((await w.post('/admin/proposal_decisions', { ...body, confirmation_id: theirs }, SECOND_CLAIMS)).statusCode).toBe(409);
    expect(w.auditItems().filter((item) => item.actor === 'operator')).toHaveLength(1);
  });

  it('a stale confirmation fails when the bean moved after the dry run', async () => {
    const w = world();
    const id = newUlid(PROPOSAL_TIME);
    w.table.put(proposal(id, 'suggest_hide'));
    const body = { proposal_id: id, confirm: true, reason_id: 'confirmed_abuse' };
    const confirmation = await w.dry('/admin/proposal_decisions', body);
    const block = { bean_id: BEAN, state: 'blocked', reason_id: 'owner_decision' };
    await w.post('/admin/bean_states', { ...block, confirmation_id: await w.dry('/admin/bean_states', block) });
    expect((await w.post('/admin/proposal_decisions', { ...body, confirmation_id: confirmation })).statusCode).toBe(409);
    expect(w.moderated()).toMatchObject([{ state: 'blocked' }]);
  });

  it('a roaster-link proposal is only rejected here: confirm true is 400 on the dry run and the write (ADR 0051)', async () => {
    const w = world();
    const id = newUlid(PROPOSAL_TIME);
    w.table.put(proposal(id, 'suggest_roaster_link', 'bean', BEAN));
    const body = { proposal_id: id, confirm: true, reason_id: 'owner_decision' };
    expect((await w.post('/admin/proposal_decisions/dry_run', body)).statusCode).toBe(400);
    expect((await w.post('/admin/proposal_decisions', { ...body, confirmation_id: newUlid(NOW.getTime()) })).statusCode).toBe(400);
    expect(w.pending()).toEqual([]);
    const reject = { ...body, confirm: false };
    expect((await w.post('/admin/proposal_decisions', { ...reject, confirmation_id: await w.dry('/admin/proposal_decisions', reject) })).statusCode).toBe(200);
  });

  it('an unknown proposal is 404; a record that is not a proposal is 400; a verify proposal is confirmed as a verify (M4-T41, test/admin/verify-proposal.test.ts)', async () => {
    const w = world();
    const body = { proposal_id: newUlid(PROPOSAL_TIME), confirm: false, reason_id: 'owner_decision' };
    expect((await w.post('/admin/proposal_decisions/dry_run', body)).statusCode).toBe(404);
    const decided = newUlid(PROPOSAL_TIME + 1);
    w.table.put({ ...proposal(decided, 'hide'), mode: 'decided' });
    expect((await w.post('/admin/proposal_decisions/dry_run', { ...body, proposal_id: decided })).statusCode).toBe(400);
    const verify = newUlid(PROPOSAL_TIME + 2);
    w.table.put(proposal(verify, 'suggest_verify'));
    expect((await w.post('/admin/proposal_decisions/dry_run', { ...body, proposal_id: verify, confirm: true })).statusCode).toBe(200);
    expect((await w.post('/admin/proposal_decisions/dry_run', { ...body, proposal_id: verify })).statusCode).toBe(200);
  });
});

describe('override an automated decision (POST /admin/overrides)', () => {
  function decided(id: string, decision = 'flag_unverified'): Record<string, unknown> {
    return { ...proposal(id, decision), actor: 'rule', mode: 'decided' };
  }

  it('writes a new record that points at the original, never changes the original, and closes it', async () => {
    const w = world();
    const id = newUlid(PROPOSAL_TIME);
    const original = decided(id);
    w.table.put(original);
    const body = { overrides: id, reason_id: 'false_positive' };
    const dry = w.json(await w.post('/admin/overrides/dry_run', body));
    expect(dry.effect).toEqual({ items_affected: 1 });
    const result = await w.post('/admin/overrides', { ...body, confirmation_id: dry.confirmation_id });
    expect(result.statusCode).toBe(200);
    expect(w.table.items.get(`AUDIT#2026-12\u0000${id}`)).toEqual(original);
    const written = w.auditItems().find((item) => item.actor === 'operator');
    expect(written).toMatchObject({ decision_id: 'override', overrides: id, process_id: 'operator_write', mode: 'decided', reason_id: 'false_positive', operator_id: OPERATOR_SUB, subject_id: BEAN });
    expect((w.json(result) as { audit_id: string }).audit_id).toBe(written?.audit_id);
    // A second override of the same record is 400 on a dry run, and 409 for a confirmation that was issued before.
    expect((await w.post('/admin/overrides/dry_run', body)).statusCode).toBe(400);
  });

  it('two confirmations of the same record: the second is 409', async () => {
    const w = world();
    const id = newUlid(PROPOSAL_TIME);
    w.table.put(decided(id));
    const body = { overrides: id, reason_id: 'false_positive' };
    const first = await w.dry('/admin/overrides', body);
    const second = await w.dry('/admin/overrides', body, SECOND_CLAIMS);
    expect((await w.post('/admin/overrides', { ...body, confirmation_id: first })).statusCode).toBe(200);
    expect((await w.post('/admin/overrides', { ...body, confirmation_id: second }, SECOND_CLAIMS)).statusCode).toBe(409);
    expect(w.auditItems().filter((item) => item.decision_id === 'override')).toHaveLength(1);
  });

  it.each(['suggest_roaster_link', 'link_roaster', 'unlink_roaster'])('a %s record is 400 on the dry run and on the write (ADR 0051)', async (decision) => {
    const w = world();
    const id = newUlid(PROPOSAL_TIME);
    w.table.put(decided(id, decision));
    const body = { overrides: id, reason_id: 'owner_decision' };
    expect((await w.post('/admin/overrides/dry_run', body)).statusCode).toBe(400);
    expect((await w.post('/admin/overrides', { ...body, confirmation_id: newUlid(NOW.getTime()) })).statusCode).toBe(400);
    expect(w.pending()).toEqual([]);
  });

  it('an unknown record is 404; a proposal, an expired record and an operator record are not overridden', async () => {
    const w = world();
    expect((await w.post('/admin/overrides/dry_run', { overrides: newUlid(PROPOSAL_TIME), reason_id: 'owner_decision' })).statusCode).toBe(404);
    const open = newUlid(PROPOSAL_TIME + 1);
    w.table.put(proposal(open, 'suggest_hide'));
    expect((await w.post('/admin/overrides/dry_run', { overrides: open, reason_id: 'owner_decision' })).statusCode).toBe(400);
    const old = newUlid(PROPOSAL_TIME + 2);
    w.table.put({ ...decided(old), expires_at: 1 });
    expect((await w.post('/admin/overrides/dry_run', { overrides: old, reason_id: 'owner_decision' })).statusCode).toBe(404);
    const own = newUlid(PROPOSAL_TIME + 3);
    w.table.put({ ...decided(own), actor: 'operator', operator_id: OPERATOR_SUB });
    expect((await w.post('/admin/overrides/dry_run', { overrides: own, reason_id: 'owner_decision' })).statusCode).toBe(400);
  });
});

describe('who may call, and what a request may carry', () => {
  const routes: [string, Record<string, unknown>][] = [
    ['/admin/bean_states', hide],
    ['/admin/thresholds', { setting_id: 'daily_cap', value: 5, reason_id: 'owner_decision' }],
    ['/admin/placements', { placement: { placement_id: 'roaster_shelf', kind: 'premium', active: true } }],
    ['/admin/proposal_decisions', { proposal_id: newUlid(PROPOSAL_TIME), confirm: false, reason_id: 'owner_decision' }],
    ['/admin/overrides', { overrides: newUlid(PROPOSAL_TIME), reason_id: 'owner_decision' }],
  ];
  const callers: [string, Claims][] = [
    ['no authorizer context', undefined],
    ['a token of the app pool', APP_CLAIMS],
    ['an id token of the operator client', { ...OPERATOR_CLAIMS, token_use: 'id' }],
    ['a token of another client', { ...OPERATOR_CLAIMS, client_id: 'other-client' }],
    ['a subject that is not an opaque id', { ...OPERATOR_CLAIMS, sub: 'admin' }],
  ];

  it.each(routes.flatMap(([path, body]) => callers.flatMap(([name, claims]) => [[`${path}/dry_run`, name, body, claims] as const, [path, name, { ...body, confirmation_id: newUlid(NOW.getTime()) }, claims] as const])))(
    '%s is 403 for %s, and nothing is read or written',
    async (path, _name, body, claims) => {
      const w = world();
      const before = w.table.items.size;
      const result = await w.post(path, body, claims);
      expect(result.statusCode).toBe(403);
      expect(result.body).toBeUndefined();
      expect(w.table.items.size).toBe(before);
      expect(w.table.transactions).toBe(0);
    },
  );

  it('with no operator client configured, every request is 403', async () => {
    const table = new AdminTable();
    const api = createAdminWriteApi({ store: new AdminWriteRepository({ client: table.client, tableName: TABLE }), operatorClientId: undefined });
    const event = { ...adminEvent('/admin/bean_states/dry_run', '', OPERATOR_CLAIMS, 'POST'), headers: { 'content-type': 'application/json' }, body: JSON.stringify(hide) };
    expect((await api(event)).statusCode).toBe(403);
  });

  it('the operator id comes from the token: one planted in the body, query or headers is not accepted or used', async () => {
    const w = world();
    expect((await w.post('/admin/bean_states/dry_run', { ...hide, operator_id: SECOND_OPERATOR })).statusCode).toBe(400);
    const event = { ...adminEvent('/admin/bean_states/dry_run', `operator_id=${SECOND_OPERATOR}`, OPERATOR_CLAIMS, 'POST'), headers: { 'content-type': 'application/json', 'x-operator-id': SECOND_OPERATOR }, body: JSON.stringify(hide) };
    const api = createAdminWriteApi({ store: new AdminWriteRepository({ client: w.table.client, tableName: TABLE, now: () => NOW }), operatorClientId: OPERATOR_CLIENT });
    expect((await api(event)).statusCode).toBe(400);
    const id = await w.dry('/admin/bean_states', hide);
    await w.post('/admin/bean_states', { ...hide, confirmation_id: id });
    expect(w.auditItems()[0]?.operator_id).toBe(OPERATOR_SUB);
  });

  it('unknown properties, wrong types, a missing confirmation id, a bad confirmation id and an empty or non-JSON body are 400', async () => {
    const w = world();
    const bad: unknown[] = [{ ...hide, extra: 1 }, { ...hide, bean_id: 'not-an-id' }, { ...hide, state: 'gone' }, { ...hide, reason_id: 'a typed sentence' }, {}, [], 'null', '{', ''];
    for (const body of bad) expect((await w.post('/admin/bean_states/dry_run', body)).statusCode).toBe(400);
    expect((await w.post('/admin/bean_states', hide)).statusCode).toBe(400);
    expect((await w.post('/admin/bean_states', { ...hide, confirmation_id: 'short' })).statusCode).toBe(400);
    // The dry run's twin does not take a confirmation id.
    expect((await w.post('/admin/bean_states/dry_run', { ...hide, confirmation_id: newUlid(NOW.getTime()) })).statusCode).toBe(400);
  });

  it('a body without the JSON content type is 400', async () => {
    const w = world();
    const event = { ...adminEvent('/admin/bean_states/dry_run', '', OPERATOR_CLAIMS, 'POST'), headers: {}, body: JSON.stringify(hide) };
    const api = createAdminWriteApi({ store: new AdminWriteRepository({ client: w.table.client, tableName: TABLE }), operatorClientId: OPERATOR_CLIENT });
    expect((await api(event)).statusCode).toBe(400);
  });

  it('only POST on the write routes: a GET or a PUT is 404, and so is a path of another task', async () => {
    const w = world();
    for (const method of ['GET', 'PUT', 'DELETE']) {
      const event = { ...adminEvent('/admin/bean_states', '', OPERATOR_CLAIMS, method), headers: { 'content-type': 'application/json' }, body: JSON.stringify(hide) };
      const api = createAdminWriteApi({ store: new AdminWriteRepository({ client: w.table.client, tableName: TABLE }), operatorClientId: OPERATOR_CLIENT });
      expect((await api(event)).statusCode).toBe(404);
    }
    expect((await w.post('/admin/contributors', {})).statusCode).toBe(404);
    expect((await w.post('/admin/brands/' + BEAN + '/roaster_link', {})).statusCode).toBe(404);
  });

  it('a log line has the operation, the status and the request id only: no id from the body, no token, no body', async () => {
    const w = world();
    await w.post('/admin/bean_states/dry_run', hide);
    await w.post('/admin/bean_states', { ...hide, confirmation_id: 'bad' });
    const text = JSON.stringify(w.logs);
    expect(w.logs).toEqual([
      { operation: 'adminSetBeanStateDryRun', status: 200, request_id: 'request' },
      { operation: 'adminSetBeanState', status: 400, request_id: 'request' },
    ]);
    for (const secret of [BEAN, OPERATOR_SUB, 'confirmed_abuse']) expect(text).not.toContain(secret);
  });

  it('a store failure is a 500 with the error class name only', async () => {
    const w = world();
    w.table.broken = true;
    const result = await w.post('/admin/bean_states/dry_run', hide);
    expect(result.statusCode).toBe(500);
    expect(w.logs.at(-1)).toEqual({ operation: 'adminSetBeanStateDryRun', status: 500, request_id: 'request', error: 'InternalServerError', fingerprint: (expect.stringMatching(/^[0-9a-f]{8}$/) as string) });
  });

  it('a failed transaction writes nothing at all: the confirmation stays, the state and the audit log are as they were', async () => {
    const w = world();
    const id = await w.dry('/admin/bean_states', hide);
    // The bean disappears between the dry run and the write.
    w.table.items.delete(`BEAN#${BEAN}\u0000META`);
    const before = [...w.table.items.keys()].sort();
    expect((await w.post('/admin/bean_states', { ...hide, confirmation_id: id })).statusCode).toBe(404);
    expect([...w.table.items.keys()].sort()).toEqual(before);
  });

  it('the body hash does not depend on key order or on the confirmation id', () => {
    expect(bodyHash({ b: 1, a: { d: 1, c: 2 } })).toBe(bodyHash({ a: { c: 2, d: 1 }, b: 1, confirmation_id: 'x' }));
    expect(bodyHash({ a: 1 })).not.toBe(bodyHash({ a: 2 }));
    expect(bodyHash({ a: 1 })).toBe(createHash('sha256').update('{"a":1}').digest('hex'));
  });
});

describe('every reason of the audit vocabulary the admin contract binds is writable', () => {
  it('the vocabulary is v3: its four newest reasons are in the list', () => {
    expect(AUDIT_REASONS).toEqual(expect.arrayContaining(['exact_name_match', 'suffix_name_match', 'copied_text', 'not_coffee']));
  });

  it.each(AUDIT_REASONS)('%s: bean state, threshold, proposal decision and override each dry run, write and record it', async (reason) => {
    const w = world();
    const state = { bean_id: BEAN, state: 'hidden', reason_id: reason };
    expect((await w.post('/admin/bean_states', { ...state, confirmation_id: await w.dry('/admin/bean_states', state) })).statusCode).toBe(200);
    const threshold = { setting_id: 'daily_cap', value: 4, reason_id: reason };
    expect((await w.post('/admin/thresholds', { ...threshold, confirmation_id: await w.dry('/admin/thresholds', threshold) })).statusCode).toBe(200);
    const proposalId = newUlid(PROPOSAL_TIME);
    w.table.put(proposal(proposalId, 'suggest_hide', 'bean', OTHER_BEAN));
    const decision = { proposal_id: proposalId, confirm: false, reason_id: reason };
    expect((await w.post('/admin/proposal_decisions', { ...decision, confirmation_id: await w.dry('/admin/proposal_decisions', decision) })).statusCode).toBe(200);
    const decidedId = newUlid(PROPOSAL_TIME + 1);
    w.table.put({ ...proposal(decidedId, 'flag_unverified', 'bean', OTHER_BEAN), mode: 'decided' });
    const override = { overrides: decidedId, reason_id: reason };
    expect((await w.post('/admin/overrides', { ...override, confirmation_id: await w.dry('/admin/overrides', override) })).statusCode).toBe(200);
    expect(w.auditItems().filter((item) => item.actor === 'operator').map((item) => item.reason_id)).toEqual([reason, reason, reason, reason]);
  });

  it.each([
    ['user', ALICE],
    ['bean', BEAN],
    ['run', newUlid(PROPOSAL_TIME)],
    ['brand', newUlid(PROPOSAL_TIME)],
    ['roaster', newUlid(PROPOSAL_TIME)],
    ['curated_maker', newUlid(PROPOSAL_TIME)],
    ['contribution', newUlid(PROPOSAL_TIME)],
  ])('an override of a record about a %s is written with that subject', async (kind, subject) => {
    const w = world();
    const id = newUlid(PROPOSAL_TIME + 5);
    w.table.put({ ...proposal(id, 'flag_unverified', kind, subject), mode: 'decided' });
    const body = { overrides: id, reason_id: 'false_positive' };
    expect((await w.post('/admin/overrides', { ...body, confirmation_id: await w.dry('/admin/overrides', body) })).statusCode).toBe(200);
    expect(w.auditItems().find((item) => item.decision_id === 'override')).toMatchObject({ subject_kind: kind, subject_id: subject });
  });

  it('a record whose subject id does not fit its kind gets no confirmation: the dry run is 400, as the write would be', async () => {
    const w = world();
    const id = newUlid(PROPOSAL_TIME + 6);
    // A word id passes the contract's subject pattern, but a roaster's id is a server id.
    w.table.put({ ...proposal(id, 'flag_unverified', 'roaster', 'some_word_id'), mode: 'decided' });
    expect((await w.post('/admin/overrides/dry_run', { overrides: id, reason_id: 'false_positive' })).statusCode).toBe(400);
    const open = newUlid(PROPOSAL_TIME + 7);
    w.table.put(proposal(open, 'suggest_roaster_link', 'brand', 'some_word_id'));
    expect((await w.post('/admin/proposal_decisions/dry_run', { proposal_id: open, confirm: false, reason_id: 'owner_decision' })).statusCode).toBe(400);
    expect(w.pending()).toEqual([]);
  });
});

describe('a suggest_hide on a bean that is already blocked', () => {
  it('closes the proposal and keeps the bean blocked, and the dry run says so', async () => {
    const w = world();
    const block = { bean_id: BEAN, state: 'blocked', reason_id: 'owner_decision' };
    await w.post('/admin/bean_states', { ...block, confirmation_id: await w.dry('/admin/bean_states', block) });
    const id = newUlid(PROPOSAL_TIME);
    w.table.put(proposal(id, 'suggest_hide'));
    const body = { proposal_id: id, confirm: true, reason_id: 'confirmed_abuse' };
    const dry = w.json(await w.post('/admin/proposal_decisions/dry_run', body));
    expect(dry.effect).toEqual({ items_affected: 1, from_state: 'blocked', to_state: 'blocked' });
    w.now = new Date(NOW.getTime() + 1000);
    expect((await w.post('/admin/proposal_decisions', { ...body, confirmation_id: dry.confirmation_id })).statusCode).toBe(200);
    expect(w.moderated()).toMatchObject([{ state: 'blocked' }]);
    expect((await w.get('/admin/proposals')).items).toEqual([]);
  });
});

describe('races inside the transaction', () => {
  it('two applies of one confirmation at once: one wins, the other is 409, one audit record', async () => {
    const w = world();
    const id = await w.dry('/admin/bean_states', hide);
    const body = { ...hide, confirmation_id: id };
    const codes = (await Promise.all([w.post('/admin/bean_states', body), w.post('/admin/bean_states', body)])).map((result) => result.statusCode).sort();
    expect(codes).toEqual([200, 409]);
    expect(w.auditItems()).toHaveLength(1);
    expect(w.moderated()).toHaveLength(1);
  });

  it('the confirmation is taken away between the check and the transaction: 409 and nothing written', async () => {
    const w = world();
    const id = await w.dry('/admin/bean_states', hide);
    w.table.beforeTransaction = () => {
      for (const key of [...w.table.items.keys()]) if (key.startsWith('ADMIN_CONFIRM#')) w.table.items.delete(key);
      w.table.beforeTransaction = undefined;
    };
    expect((await w.post('/admin/bean_states', { ...hide, confirmation_id: id })).statusCode).toBe(409);
    expect(w.auditItems()).toEqual([]);
    expect(w.moderated()).toEqual([]);
  });

  it('another decision closes the record inside the window: the ADMIN_CLOSED condition fails, 409, and nothing is written', async () => {
    const w = world();
    const id = newUlid(PROPOSAL_TIME);
    w.table.put({ ...proposal(id, 'flag_unverified'), mode: 'decided' });
    const body = { overrides: id, reason_id: 'false_positive' };
    const confirmation = await w.dry('/admin/overrides', body);
    w.table.beforeTransaction = () => {
      w.table.put({ pk: `ADMIN_CLOSED#${id}`, sk: 'META', type: 'ADMIN_CLOSED' });
      w.table.beforeTransaction = undefined;
    };
    expect((await w.post('/admin/overrides', { ...body, confirmation_id: confirmation })).statusCode).toBe(409);
    expect(w.auditItems().filter((item) => item.actor === 'operator')).toEqual([]);
    expect(w.pending()).toHaveLength(1);
  });

  it('the bean is moderated by another write inside the window: the guard fails, 409, nothing written', async () => {
    const w = world();
    const id = await w.dry('/admin/bean_states', hide);
    w.table.beforeTransaction = () => {
      w.table.put({ pk: 'MODERATED_BEANS', sk: BEAN, state: 'blocked', auditId: newUlid(NOW.getTime()), since: NOW.toISOString() });
      w.table.beforeTransaction = undefined;
    };
    expect((await w.post('/admin/bean_states', { ...hide, confirmation_id: id })).statusCode).toBe(409);
    expect(w.auditItems()).toEqual([]);
    expect(w.moderated()).toMatchObject([{ state: 'blocked' }]);
  });
});

describe('the in-memory table behaves as DynamoDB does where these tests rely on it', () => {
  it('refuses a transaction with two operations on one item', async () => {
    const table = new AdminTable();
    const put = { Put: { TableName: TABLE, Item: { pk: 'A', sk: 'B' } } };
    await expect(table.client.send(new TransactWriteCommand({ TransactItems: [put, { ConditionCheck: { TableName: TABLE, Key: { pk: 'A', sk: 'B' }, ConditionExpression: 'attribute_exists(pk)' } }] }))).rejects.toThrow(/multiple operations/);
  });

  it('a `<>` on an attribute that is not there is false', async () => {
    const table = new AdminTable();
    const check = (key: string): Promise<unknown> =>
      table.client.send(
        new TransactWriteCommand({ TransactItems: [{ ConditionCheck: { TableName: TABLE, Key: { pk: key, sk: 'B' }, ConditionExpression: '#a <> :v', ExpressionAttributeNames: { '#a': 'a' }, ExpressionAttributeValues: { ':v': 'x' } } }] }),
      );
    table.put({ pk: 'has', sk: 'B', a: 'y' });
    table.put({ pk: 'none', sk: 'B' });
    await expect(check('has')).resolves.toBeDefined();
    await expect(check('none')).rejects.toThrow(/cancelled/);
  });
});
