// GET /admin/coach_sessions (ADR 0078 addendum section 7, contracts/admin.openapi.yaml 0.15.0): the operator check, the stage
// switch, the expiry filter, the filters, the paging, and that nothing that names a person is in the answer.
import { describe, expect, it } from 'vitest';
import { createAdminReadApi } from '../../src/admin/read-api.ts';
import { ANSWER_RULES } from '../../src/coach/answer.ts';
import { CoachSessionReader } from '../../src/coach/sessions-read.ts';
import { AdminCoachSessionPageSchema } from '../../src/generated/admin.ts';
import { AdminRepository } from '../../src/repository/index.ts';
import { coachReviewExpiry } from '../../src/repository/coach-review-repository.ts';
import { COACH_REVIEW_KEY_ATTRIBUTE, coachReviewIndexKey, coachReviewRecordKey } from '../../src/repository/keys.ts';
import { espressoRequest } from '../coach/support.ts';
import { AdminTable } from './admin-table.ts';
import type { Item } from './admin-table.ts';
import { ALICE, OPERATOR_CLAIMS, TABLE, adminEvent } from './support.ts';

const PATH = '/admin/coach_sessions';
const NOW = new Date('2026-12-19T12:00:00.000Z');
const REVIEW_KEY_ALICE = '11111111-1111-4111-8111-111111111111';
const REVIEW_KEY_BOB = '22222222-2222-4222-9222-222222222222';
const TEXT = 'A finer grind slows the water down, so more of the sweet parts dissolve and the sharp edge softens.';

/** The item without the named attributes. */
function without(item: Item, ...names: string[]): Item {
  return Object.fromEntries(Object.entries(item).filter(([name]) => !names.includes(name)));
}

const recordId = (n: number): string => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

/** A stored record exactly as the writer builds it (coach-review-repository.ts), under a review key. */
function record(n: number, day: string, over: Record<string, unknown> = {}, reviewKey = REVIEW_KEY_ALICE): Item {
  return {
    ...coachReviewRecordKey(reviewKey, day, recordId(n)),
    ...coachReviewIndexKey(day, recordId(n)),
    type: 'COACH_REVIEW',
    day,
    request: espressoRequest(),
    outcome: 'answered',
    topic: 'preparation',
    change_ids: ['grind_finer'],
    text: TEXT,
    units: 640,
    expires_at: coachReviewExpiry(day),
    ...over,
  };
}

function setup(o: { on?: boolean; configured?: boolean; records?: Item[] } = {}) {
  const table = new AdminTable();
  for (const item of o.records ?? []) table.put(item);
  let on = o.on ?? true;
  const reader = new CoachSessionReader({ client: table.client, tableName: TABLE, now: () => NOW });
  const api = createAdminReadApi({
    store: new AdminRepository({ client: table.client, tableName: TABLE }),
    ...(o.configured === false ? {} : { coachSessions: { enabled: () => Promise.resolve(on), readPage: (options) => reader.readPage(options) } }),
    operatorClientId: 'operator-client-id',
  });
  const call = async (query = '', ...claims: [] | [Record<string, string | number | boolean | string[]> | undefined]) => {
    const result = await api(adminEvent(PATH, query, claims.length === 0 ? OPERATOR_CLAIMS : claims[0]));
    return { status: result.statusCode, body: result.body === undefined ? undefined : (JSON.parse(result.body) as Record<string, unknown>), raw: result.body };
  };
  return { table, call, setSwitch: (value: boolean) => (on = value) };
}

const ids = (body: Record<string, unknown> | undefined): string[] => ((body?.items ?? []) as { record_id: string }[]).map((item) => item.record_id);

describe('GET /admin/coach_sessions', () => {
  it('serves a record with its expiry date to the operator, newest day first and then by record id', async () => {
    const { call } = setup({ records: [record(1, '2026-12-16'), record(2, '2026-12-18'), record(3, '2026-12-18'), record(4, '2026-12-17')] });
    const { status, body } = await call();
    expect(status).toBe(200);
    expect(AdminCoachSessionPageSchema.safeParse(body).success).toBe(true);
    expect(body?.enabled).toBe(true);
    expect(ids(body)).toEqual([3, 2, 4, 1].map(recordId));
    expect((body?.items as unknown[])[0]).toEqual({
      record_id: recordId(3),
      day: '2026-12-18',
      expires_on: '2027-01-17',
      outcome: 'answered',
      request: espressoRequest(),
      topic: 'preparation',
      change_ids: ['grind_finer'],
      text: TEXT,
      units: 640,
    });
  });

  it('shows each outcome with its own fields: no text and no rule for not_coffee, the rule only for a dropped answer', async () => {
    const dropped = without(record(2, '2026-12-18', { outcome: 'unusable_answer', answer_rule: 'text_length' }), 'topic', 'change_ids', 'text');
    const notCoffee = without(record(1, '2026-12-18', { outcome: 'not_coffee', topic: 'not_coffee', change_ids: [] }), 'text');
    const { call } = setup({ records: [notCoffee, dropped] });
    const { status, body } = await call();
    expect(status).toBe(200);
    const [first, second] = body?.items as Record<string, unknown>[];
    expect(first).toMatchObject({ outcome: 'unusable_answer', answer_rule: 'text_length' });
    expect(first).not.toHaveProperty('text');
    expect(first).not.toHaveProperty('topic');
    expect(second).toMatchObject({ outcome: 'not_coffee', topic: 'not_coffee', change_ids: [] });
    expect(second).not.toHaveProperty('text');
    expect(second).not.toHaveProperty('answer_rule');
  });

  it('every rule the answer check has is accepted for a dropped answer', async () => {
    const records = ANSWER_RULES.map((rule, index) => {
      return without(record(index + 1, '2026-12-18', { outcome: 'unusable_answer', answer_rule: rule }), 'topic', 'change_ids', 'text');
    });
    const { call } = setup({ records });
    expect((await call()).status).toBe(200);
  });

  describe('expired records', () => {
    it('does not list a record whose deletion time has come, though it is still in the table; the day before it stays', async () => {
      // A record of day D is deleted at the start of D + 30 days: 2026-11-19 is gone at 2026-12-19 00:00, 2026-11-20 lives until 2026-12-20 00:00.
      const { call, table } = setup({ records: [record(1, '2026-11-18'), record(2, '2026-11-19'), record(3, '2026-11-20'), record(4, '2026-12-18')] });
      expect(table.items.size).toBe(4);
      const { body } = await call();
      expect(ids(body)).toEqual([4, 3].map(recordId));
      expect((body?.items as { expires_on: string }[]).map((item) => item.expires_on)).toEqual(['2027-01-17', '2026-12-20']);
    });

    it('skips them on every read and still fills a page from the live records behind them', async () => {
      const old = Array.from({ length: 5 }, (_, n) => record(10 + n, '2026-10-01'));
      const { call } = setup({ records: [...old, record(1, '2026-12-17'), record(2, '2026-12-16')] });
      const first = await call('limit=1');
      expect(ids(first.body)).toEqual([recordId(1)]);
      const second = await call(`limit=1&cursor=${String(first.body?.next_cursor)}`);
      expect(ids(second.body)).toEqual([recordId(2)]);
      const third = await call(`limit=1&cursor=${String(second.body?.next_cursor)}`);
      expect(ids(third.body)).toEqual([]);
      expect(third.body?.next_cursor).toBeUndefined();
    });

    it('the list keeps a record 30 days as the writer does: the two rules agree', () => {
      for (const day of ['2026-12-18', '2027-02-01', '2028-02-15']) {
        const expiresOn = new Date(coachReviewExpiry(day) * 1000).toISOString().slice(0, 10);
        expect(new Date(`${day}T00:00:00Z`).getTime() + 30 * 86_400_000).toBe(new Date(`${expiresOn}T00:00:00Z`).getTime());
      }
    });
  });

  describe('filters', () => {
    const mixed = (): Item[] => {
      const dropped = without(record(4, '2026-12-17', { outcome: 'unusable_answer', answer_rule: 'link' }), 'topic', 'change_ids', 'text');
      const notCoffee = without(record(3, '2026-12-17', { outcome: 'not_coffee', topic: 'not_coffee', change_ids: [] }), 'text');
      return [record(1, '2026-12-18'), record(2, '2026-12-17', { topic: 'tasting' }), notCoffee, dropped, record(5, '2026-12-16', { topic: 'tasting' })];
    };

    it('day: only that UTC day', async () => {
      const { call } = setup({ records: mixed() });
      expect(ids((await call('day=2026-12-17')).body)).toEqual([4, 3, 2].map(recordId));
      expect(ids((await call('day=2026-12-15')).body)).toEqual([]);
    });

    it('outcome', async () => {
      const { call } = setup({ records: mixed() });
      expect(ids((await call('outcome=answered')).body)).toEqual([1, 2, 5].map(recordId));
      expect(ids((await call('outcome=not_coffee')).body)).toEqual([recordId(3)]);
      expect(ids((await call('outcome=unusable_answer')).body)).toEqual([recordId(4)]);
    });

    it('topic never lists a dropped answer, which has no topic', async () => {
      const { call } = setup({ records: mixed() });
      expect(ids((await call('topic=tasting')).body)).toEqual([2, 5].map(recordId));
      expect(ids((await call('topic=not_coffee')).body)).toEqual([recordId(3)]);
      const all = [...ids((await call('topic=preparation')).body), ...ids((await call('topic=tasting')).body), ...ids((await call('topic=process')).body), ...ids((await call('topic=not_coffee')).body)];
      expect(all).not.toContain(recordId(4));
    });

    it('combine', async () => {
      const { call } = setup({ records: mixed() });
      expect(ids((await call('day=2026-12-17&topic=tasting&outcome=answered')).body)).toEqual([recordId(2)]);
      expect(ids((await call('day=2026-12-16&outcome=not_coffee')).body)).toEqual([]);
    });

    it('pages inside a filter without repeating or skipping a record', async () => {
      const records = Array.from({ length: 5 }, (_, n) => record(n + 1, '2026-12-17')).concat([record(9, '2026-12-18')]);
      const { call } = setup({ records });
      const seen: string[] = [];
      let cursor: string | undefined;
      let pages = 0;
      do {
        const { status, body } = await call(`day=2026-12-17&limit=2${cursor === undefined ? '' : `&cursor=${cursor}`}`);
        expect(status).toBe(200);
        seen.push(...ids(body));
        cursor = body?.next_cursor as string | undefined;
        pages += 1;
      } while (cursor !== undefined && pages < 10);
      expect(seen).toEqual([5, 4, 3, 2, 1].map(recordId));
    });

    it('is 400 for a value that is not an id or a date, for a repeated or unknown name and for a cursor of another day', async () => {
      const { call } = setup({ records: mixed() });
      for (const query of ['day=yesterday', 'day=2026-02-30', 'topic=cooking', 'topic=', 'outcome=maybe', 'user_id=x', 'review_key=x', 'day=2026-12-17&day=2026-12-18']) {
        expect((await call(query)).status, query).toBe(400);
      }
      const first = await call('limit=1');
      expect((await call(`day=2026-12-10&cursor=${String(first.body?.next_cursor)}`)).status).toBe(400);
    });
  });

  describe('paging', () => {
    it('pages newest first with a cursor that holds a day and a record id only', async () => {
      const { call } = setup({ records: [1, 2, 3, 4, 5].map((n) => record(n, n < 3 ? '2026-12-17' : '2026-12-18')) });
      const seen: string[] = [];
      let cursor: string | undefined;
      let pages = 0;
      do {
        const { status, body } = await call(`limit=2${cursor === undefined ? '' : `&cursor=${cursor}`}`);
        expect(status).toBe(200);
        expect(ids(body).length).toBeLessThanOrEqual(2);
        seen.push(...ids(body));
        cursor = body?.next_cursor as string | undefined;
        if (cursor !== undefined) expect(Buffer.from(cursor, 'base64url').toString('utf8')).toMatch(/^\d{4}-\d{2}-\d{2}#[0-9a-f-]{36}$/);
        pages += 1;
      } while (cursor !== undefined && pages < 10);
      expect(seen).toEqual([5, 4, 3, 2, 1].map(recordId));
    });

    it('is 400 for a bad limit, a malformed cursor and a cursor that is a key of another list', async () => {
      const { call } = setup({ records: [record(1, '2026-12-18')] });
      for (const query of ['limit=0', 'limit=101', 'limit=x', 'cursor=not*a*cursor', `cursor=${Buffer.from('USER#x', 'utf8').toString('base64url')}`, `cursor=${Buffer.from(`COACH_REVIEW#${REVIEW_KEY_ALICE}`, 'utf8').toString('base64url')}`]) {
        expect((await call(query)).status, query).toBe(400);
      }
    });
  });

  it('answers enabled false with no records and no read of the table while the switch is off', async () => {
    const { call, table, setSwitch } = setup({ on: false, records: [record(1, '2026-12-18')] });
    const { status, body } = await call();
    expect(status).toBe(200);
    expect(body).toEqual({ enabled: false, items: [] });
    expect(table.queries).toEqual([]);
    setSwitch(true);
    expect((await call()).body).toMatchObject({ enabled: true });
  });

  it('is 404 when the list is not wired into the function', async () => {
    expect((await setup({ configured: false }).call()).status).toBe(404);
  });

  describe('is 403 with no body and no read of the table for a caller who is not the operator', () => {
    const REFUSED: [string, Record<string, string | number | boolean | string[]> | undefined][] = [
      ['no authorizer context', undefined],
      ['a token of the app pool', { sub: ALICE, token_use: 'access', client_id: 'app-client-id' }],
      ['an id token of the operator client', { sub: ALICE, token_use: 'id', client_id: 'operator-client-id' }],
      ['a token without a client id', { sub: ALICE, token_use: 'access' }],
      ['empty claims', {}],
    ];
    for (const [name, claims] of REFUSED) {
      it(name, async () => {
        const { call, table } = setup({ records: [record(1, '2026-12-18')] });
        const { status, raw } = await call('', claims);
        expect(status).toBe(403);
        expect(raw).toBeUndefined();
        expect(table.queries).toEqual([]);
      });
    }
  });

  it('is 403 when the operator client is not configured', async () => {
    const table = new AdminTable();
    const api = createAdminReadApi({
      store: new AdminRepository({ client: table.client, tableName: TABLE }),
      coachSessions: { enabled: () => Promise.resolve(true), readPage: () => Promise.reject(new Error('must not be read')) },
      operatorClientId: undefined,
    });
    expect((await api(adminEvent(PATH, '', OPERATOR_CLAIMS))).statusCode).toBe(403);
  });

  it('only the operator answers: the route is not served for any other method', async () => {
    const { table } = setup();
    const api = createAdminReadApi({ store: new AdminRepository({ client: table.client, tableName: TABLE }), operatorClientId: 'operator-client-id' });
    expect((await api(adminEvent(PATH, '', OPERATOR_CLAIMS, 'POST'))).statusCode).toBe(404);
  });

  describe('nothing in the answer names or reaches a person', () => {
    it('carries no user id, review key, partition or sort key, index key, type or expiry second, for records of two people', async () => {
      const { call } = setup({ records: [record(1, '2026-12-18'), record(2, '2026-12-18', {}, REVIEW_KEY_BOB)] });
      const { body, raw } = await call();
      expect(ids(body)).toHaveLength(2);
      for (const item of body?.items as Record<string, unknown>[]) {
        expect(Object.keys(item).sort()).toEqual(['change_ids', 'day', 'expires_on', 'outcome', 'record_id', 'request', 'text', 'topic', 'units']);
      }
      for (const secret of [REVIEW_KEY_ALICE, REVIEW_KEY_BOB, 'COACH_REVIEW', 'REC#', 'gsi1', 'pk', '"sk"', 'expires_at', COACH_REVIEW_KEY_ATTRIBUTE, ALICE, 'user']) {
        expect(raw, secret).not.toContain(secret);
      }
    });

    it('is a Query of the index partition only: never a Scan, never a read by review key', async () => {
      const { call, table } = setup({ records: [record(1, '2026-12-18')] });
      await call('day=2026-12-18');
      expect(table.queries).toEqual([{ index: 'gsi1', condition: '#p = :p AND #s BETWEEN :from AND :to' }]);
    });
  });

  it('is 500, and sends nothing, for a stored record that does not fit (an unknown outcome, a day that is not its key\'s, a request outside the contract)', async () => {
    for (const bad of [{ outcome: 'other' }, { day: '2026-12-10' }, { request: { ...espressoRequest(), user_id: ALICE } }, { units: -1 }]) {
      const { call } = setup({ records: [record(1, '2026-12-18', bad)] });
      const { status, raw } = await call();
      expect(status, JSON.stringify(Object.keys(bad))).toBe(500);
      expect(raw).toBeUndefined();
    }
  });

  it('is 500 for a dropped answer whose rule the contract does not know', async () => {
    const { call } = setup({ records: [record(1, '2026-12-18', { outcome: 'unusable_answer', answer_rule: 'invented_rule' })] });
    expect((await call()).status).toBe(500);
  });
});
