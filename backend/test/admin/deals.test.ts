// GET /admin/deals and the confirmed removal of a deal (ADR 0121 point 5): the real admin
// routers, stores, scan and public deal routes on one in-memory table. The shop is a
// placeholder under example.org.
import { describe, expect, it } from 'vitest';
import { createAdminReadApi } from '../../src/admin/read-api.ts';
import { createAdminWriteApi } from '../../src/admin/write-api.ts';
import type { ApiResult } from '../../src/api/http.ts';
import type { LogEntry } from '../../src/api/router.ts';
import { checkPromotions } from '../../src/awin/scan.ts';
import { currentDeals } from '../../src/offers/deals.ts';
import { AdminDealListSchema } from '../../src/generated/admin.ts';
import { DealsSchema } from '../../src/generated/contract.ts';
import { runAwinScanHandler } from '../../src/handlers/awin-scan.ts';
import { AwinDealStore } from '../../src/repository/awin-deal-store.ts';
import { MAX_REMOVED_DEALS } from '../../src/repository/admin-write-repository.ts';
import { AdminRepository, AdminWriteRepository } from '../../src/repository/index.ts';
import { awinRemovedDealsKey, placementCounterKey } from '../../src/repository/keys.ts';
import { harness } from '../api/helpers.ts';
import { answer, item, MERCHANT_ID, NOW, PUBLISHER_ID, TOKEN } from '../awin/fixtures.ts';
import { AdminTable } from './admin-table.ts';
import { adminEvent, ALICE, APP_CLIENT, OPERATOR_CLAIMS, OPERATOR_CLIENT, OPERATOR_SUB, TABLE } from './support.ts';

const HOST = 'shop.example.org';
const MERCHANTS = new Map([[MERCHANT_ID, new Set([HOST])]]);
const APP_CLAIMS = { sub: ALICE, token_use: 'access', client_id: APP_CLIENT } as const;
const ONE = 'awin_1000001';
const TWO = 'awin_1000002';
const TITLE = 'SYNTHETIC-TITLE';
const CODE = 'SYNTHCODE1';

const promotion = (promotionId: number): Record<string, unknown> =>
  item({ promotionId, title: TITLE, description: 'SYNTHETIC-SHORT', type: 'voucher', voucher: { code: CODE }, url: `https://${HOST}/synthetic-${String(promotionId)}` });

type Claims = Record<string, string> | undefined;

function world() {
  const table = new AdminTable();
  const logs: LogEntry[] = [];
  const now = (): Date => NOW;
  const deals = new AwinDealStore({ client: table.client, tableName: TABLE });
  const scan = (ids: readonly number[]): Promise<void> =>
    deals.writeScan({ scannedAt: NOW, ...checkPromotions([...ids.map(promotion), {}], { merchants: MERCHANTS, publisherId: PUBLISHER_ID, now: NOW }) });
  const log = (entry: LogEntry): void => {
    logs.push(entry);
  };
  const read = createAdminReadApi({ store: new AdminRepository({ client: table.client, tableName: TABLE, now }), deals, operatorClientId: OPERATOR_CLIENT, log, now });
  const write = createAdminWriteApi({ store: new AdminWriteRepository({ client: table.client, tableName: TABLE, now }), operatorClientId: OPERATOR_CLIENT, log });
  const post = (path: string, body: unknown, ...claims: [] | [Claims]): Promise<ApiResult> =>
    write({ ...adminEvent(path, '', claims.length === 0 ? OPERATOR_CLAIMS : claims[0], 'POST'), headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  const list = async () => {
    const result = await read(adminEvent('/admin/deals', '', OPERATOR_CLAIMS));
    expect(result.statusCode).toBe(200);
    return AdminDealListSchema.parse(JSON.parse(result.body ?? '{}'));
  };
  const dry = async (id: string): Promise<string> => {
    const result = await post(`/admin/deals/${id}/removal/dry_run`, {});
    expect(result.statusCode).toBe(200);
    return (JSON.parse(result.body ?? '{}') as { confirmation_id: string }).confirmation_id;
  };
  const apply = (id: string, confirmationId: string): Promise<ApiResult> => post(`/admin/deals/${id}/removal`, { confirmation_id: confirmationId });
  const remove = async (id: string): Promise<ApiResult> => apply(id, await dry(id));
  const stored = (type: string): Record<string, unknown>[] => [...table.items.values()].filter((entry) => entry.type === type);
  const removedIds = (): unknown => table.items.get(`${awinRemovedDealsKey().pk}\u0000${awinRemovedDealsKey().sk}`)?.placement_ids;
  const audits = (): Record<string, unknown>[] => [...table.items.values()].filter((entry) => entry.decision_id === 'deal_removed');
  return { table, logs, deals, scan, read, post, list, dry, apply, remove, stored, removedIds, audits };
}

describe('GET /admin/deals', () => {
  it('is an empty list without a run before the first scan', async () => {
    const w = world();
    expect(await w.list()).toEqual({ deals: [] });
  });

  it('lists the scanned deals with their link, the counters of the last 30 days and the last run', async () => {
    const w = world();
    await w.scan([1000002, 1000001]);
    const day = (back: number): string => new Date(NOW.getTime() - back * 86_400_000).toISOString().slice(0, 10);
    for (const [back, shown] of [[0, 1], [29, 2], [30, 100]] as const) w.table.put({ ...placementCounterKey(ONE, day(back)), shown, tapped: 1 });
    const body = await w.list();
    expect(body.deals.map((deal) => deal.placement_id)).toEqual([ONE, TWO]);
    expect(body.deals[0]).toMatchObject({ title: TITLE, code: CODE, removed: false, counts_30_days: { shown: 3, tapped: 2, opened_in_store: 0 } });
    expect(body.deals[0]?.link).toContain(`ued=${encodeURIComponent(`https://${HOST}/synthetic-1000001`)}`);
    expect(body.last_run).toEqual({ at: NOW.toISOString(), published: 2, repaired: 0, dropped: [{ drop_reason: 'bad_item', count: 1 }] });
  });

  it('refuses everyone but the operator, on all three routes, and changes nothing', async () => {
    const w = world();
    await w.scan([1000001]);
    const before = w.table.items.size;
    for (const claims of [APP_CLAIMS, undefined]) {
      expect((await w.read(adminEvent('/admin/deals', '', claims))).statusCode).toBe(403);
      expect((await w.post(`/admin/deals/${ONE}/removal/dry_run`, {}, claims)).statusCode).toBe(403);
      expect((await w.post(`/admin/deals/${ONE}/removal`, { confirmation_id: '01HZX3K9Q7M2N4P5R6S8T0V1WX' }, claims)).statusCode).toBe(403);
    }
    expect(w.table.items.size).toBe(before);
  });
});

describe('the removal of a deal', () => {
  it('changes nothing on the dry run, then writes the removed item and an audit record with ids only', async () => {
    const w = world();
    await w.scan([1000001, 1000002]);
    const confirmation = await w.dry(ONE);
    expect(w.removedIds()).toBeUndefined();
    expect(w.audits()).toEqual([]);
    expect((await w.apply(ONE, confirmation)).statusCode).toBe(200);
    expect(w.removedIds()).toEqual([ONE]);
    expect((await w.list()).deals.map((deal) => deal.removed)).toEqual([true, false]);
    expect(w.audits().length).toBeGreaterThan(0);
    for (const record of w.audits()) expect(record).toMatchObject({ subject_kind: 'placement', subject_id: ONE, operator_id: OPERATOR_SUB, actor: 'operator' });
    const written = JSON.stringify([w.audits(), w.stored('awin_removed_deals'), w.stored('ADMIN_CONFIRMATION'), w.logs]);
    for (const secret of ['SYNTHETIC', 'Synthetic', CODE, 'awin1.com', HOST]) expect(written).not.toContain(secret);
  });

  it('answers 404 for a deal that is not scanned and 400 for another id, a field in the body or a removed deal', async () => {
    const w = world();
    await w.scan([1000001]);
    expect((await w.post('/admin/deals/awin_999/removal/dry_run', {})).statusCode).toBe(404);
    expect((await w.apply('awin_999', '01HZX3K9Q7M2N4P5R6S8T0V1WX')).statusCode).toBe(404);
    expect((await w.post('/admin/deals/home_banner/removal/dry_run', {})).statusCode).toBe(400);
    expect((await w.post(`/admin/deals/${ONE}/removal/dry_run`, { placement_id: ONE })).statusCode).toBe(400);
    expect((await w.remove(ONE)).statusCode).toBe(200);
    expect((await w.post(`/admin/deals/${ONE}/removal/dry_run`, {})).statusCode).toBe(400);
  });

  it('refuses a replayed confirmation, one for another deal and one made before another removal', async () => {
    const w = world();
    await w.scan([1000001, 1000002]);
    const forTwo = await w.dry(TWO);
    expect((await w.apply(ONE, forTwo)).statusCode).toBe(409);
    const forOne = await w.dry(ONE);
    expect((await w.apply(ONE, forOne)).statusCode).toBe(200);
    expect((await w.apply(ONE, forOne)).statusCode).toBe(409);
    expect((await w.apply(TWO, forTwo)).statusCode).toBe(409);
    expect(w.removedIds()).toEqual([ONE]);
    expect((await w.remove(TWO)).statusCode).toBe(200);
    expect(w.removedIds()).toEqual([ONE, TWO]);
  });

  it('keeps a removal while a scan does not list the deal, so that it stays removed when it returns', async () => {
    const w = world();
    await w.scan([1000001, 1000002]);
    await w.remove(ONE);
    await w.scan([1000002]);
    await w.remove(TWO);
    expect(w.removedIds()).toEqual([ONE, TWO]);
    await w.scan([1000001, 1000002]);
    expect((await w.list()).deals.map((deal) => deal.removed)).toEqual([true, true]);
    expect(await currentDeals(w.deals, NOW)).toEqual([]);
  });

  it('keeps the newest removals only, to bound the size of the item', async () => {
    const w = world();
    await w.scan([1000001]);
    const older = Array.from({ length: MAX_REMOVED_DEALS }, (_, index) => `awin_${String(index + 1)}`);
    w.table.put({ ...awinRemovedDealsKey(), type: 'awin_removed_deals', placement_ids: older, revision: 7 });
    expect((await w.remove(ONE)).statusCode).toBe(200);
    expect(w.removedIds()).toEqual([...older.slice(1), ONE]);
  });

  it('is gone from /deals and /go at once and stays gone after the next scan', async () => {
    const w = world();
    await w.scan([1000001, 1000002]);
    const app = harness({
      now: () => NOW,
      offers: { switchOn: () => Promise.resolve(true), deals: w.deals, bags: { read: () => Promise.resolve({ scannedAt: NOW, bags: [], retiredImageIds: [] }) }, coffees: { read: () => Promise.resolve({ scannedAt: NOW, coffees: [] }) }, merchants: MERCHANTS, counter: { countRedirect: () => Promise.resolve() }, dailyCap: 10 },
    });
    const shown = async (): Promise<string[]> => DealsSchema.parse((await app.call('GET', '/deals')).body).deals.map((deal) => deal.placement_id);
    const go = async (): Promise<number> => (await app.call('GET', `/go/${ONE}`, { sub: null })).status;
    expect(await shown()).toEqual([ONE, TWO]);
    expect(await go()).toBe(302);
    await w.remove(ONE);
    expect(await shown()).toEqual([TWO]);
    expect(await go()).toBe(404);
    const lines: object[] = [];
    await runAwinScanHandler({
      offersSwitch: () => Promise.resolve('on'),
      token: () => Promise.resolve(TOKEN),
      publisherId: PUBLISHER_ID,
      merchants: JSON.stringify([{ id: MERCHANT_ID, hosts: [HOST] }]),
      fetch: () => Promise.resolve(answer([promotion(1000001), promotion(1000002)])),
      store: w.deals,
      now: () => NOW,
      log: (line) => lines.push(line),
    });
    expect((await w.deals.readScan())?.deals).toHaveLength(2);
    expect(await shown()).toEqual([TWO]);
    expect(await go()).toBe(404);
    expect((await w.list()).deals[0]?.removed).toBe(true);
  });
});
