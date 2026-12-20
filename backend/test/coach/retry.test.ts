// The one retry of a dropped answer (ADR 0078 addendum of 2026-12-20) on both explanation routes:
// which drops are asked again, which never are, what the reservation and the settlement count for two
// calls, the brake, the time rule and the log line. The real coach repository on an in-memory table,
// in-memory profiles and a fake model client.
import { describe, expect, it } from 'vitest';
import { TransactWriteCommand } from '@aws-sdk/lib-dynamodb';
import type { DynamoDBDocumentClient } from '@aws-sdk/lib-dynamodb';
import { createCoachApi, retryDeadlineMs } from '../../src/coach/api.ts';
import type { CoachLogEntry } from '../../src/coach/api.ts';
import { ANSWER_RULES, retryableDrop } from '../../src/coach/answer.ts';
import type { CoachConfig } from '../../src/coach/config.ts';
import { RETRY_LATEST_START_MS } from '../../src/coach/config.ts';
import { EMPTY_ACCOUNT, admit, extended, settled } from '../../src/coach/limits.ts';
import { CoachModelError } from '../../src/coach/model-client.ts';
import type { CoachModelClient, CoachModelRequest, CoachModelResponse } from '../../src/coach/model-client.ts';
import { CoachRepository, userPk } from '../../src/repository/index.ts';
import { verifiedUserId } from '../events.ts';
import { FakeStore } from '../api/fake-store.ts';
import { ALICE_SUB, apiEvent } from '../api/helpers.ts';
import { FakeReviewRecords } from './fake-review.ts';
import { FakeTable } from './fake-table.ts';
import { answerText, espressoRequest, goodAnswer, testConfig } from './support.ts';

const T0 = new Date('2026-12-14T10:00:00.000Z');
const ALICE = verifiedUserId(ALICE_SUB);
/** 1,500 + 5 x 500. */
const WORST_UNITS = 4000;
/** 1,500 x 1,100 + 500 x 5,500. */
const WORST_NANO = 4_400_000;
/** The default fake answer: 1,200 input and 300 output tokens. */
const REAL_UNITS = 2700;
const REAL_NANO = 1200 * 1100 + 300 * 5500;

const SHOP_TEXT = 'Bag 2 is ranked first because its medium roast and its washed process are close to the coffees you rated well, and bag 1 follows because it shares the fruity side.';
const shopRequest = {
  vocabulary_version: 7,
  language: 'en',
  candidates: [
    { position: 1, rank: 2, fit_percent: 71, roast_level: 'light', process: 'natural', origin: 'ethiopia', species: 'arabica', flavour_categories: ['fruity'] },
    { position: 2, rank: 1, fit_percent: 88, roast_level: 'medium', process: 'washed', origin: 'kenya', variety: 'typica' },
    { position: 3, rank: 3, fit_percent: 40 },
  ],
  unknown_bags: 2,
  taste: { rated_brews: 12, well_rated_brews: 5, roast_levels: ['medium'], processes: ['washed'], origins: ['kenya'], flavour_categories: ['fruity'] },
};
const shopGood = (): string => answerText({ topic: 'tasting', candidate_positions: [2, 1, 3], text: SHOP_TEXT });
const shopBad = (): string => answerText({ topic: 'tasting', candidate_positions: [4], text: SHOP_TEXT });

const answered = (text: string, stopReason = 'end_turn', inputTokens = 1200, outputTokens = 300): CoachModelResponse => ({ text, stopReason, usage: { inputTokens, outputTokens } });
const BAD = `Sure! ${goodAnswer()}`;

type Route = 'dialin' | 'shop';
const ROUTES: Record<Route, { path: string; body: () => unknown; good: () => string; bad: () => string }> = {
  dialin: { path: '/coach/explanations', body: espressoRequest, good: goodAnswer, bad: () => BAD },
  shop: { path: '/coach/shop_explanations', body: () => shopRequest, good: shopGood, bad: shopBad },
};

interface World {
  readonly table: FakeTable;
  readonly requests: CoachModelRequest[];
  readonly logs: CoachLogEntry[];
  readonly deadlines: number[];
  /** The scripted replies, one per model call; the last one repeats. A function runs at the call. */
  script(...replies: (CoachModelResponse | Error | (() => CoachModelResponse))[]): void;
  advanceClock(ms: number): void;
  /** Runs just before the write that raises the reservation, as slow work would. */
  beforeExtend(work: () => void): void;
  ask(route?: Route): Promise<{ status: number; body: unknown }>;
}

function world(config: CoachConfig = testConfig()): World {
  const table = new FakeTable();
  const store = new FakeStore();
  const pk = userPk(ALICE);
  store.profiles.set(pk, { locale: 'en', consent: { contribute_to_aggregates: false, ai_coach: true } });
  store.profileMeta.set(pk, {
    createdAt: '2026-01-01T00:00:00.000Z',
    subscription: { product_id: 'explore_annual', source: 'apple_transaction', environment: 'production', expires_at: '2099-01-01T00:00:00.000Z' },
  });
  const requests: CoachModelRequest[] = [];
  const logs: CoachLogEntry[] = [];
  const deadlines: number[] = [];
  let replies: (CoachModelResponse | Error | (() => CoachModelResponse))[] = [answered(goodAnswer())];
  let clock = 0;
  let beforeExtend: (() => void) | undefined;
  const client = {
    send: (command: unknown): Promise<unknown> => {
      if (command instanceof TransactWriteCommand && command.input.TransactItems?.[0]?.Put?.Item?.rev === 2) beforeExtend?.();
      return (table.client.send as (command: unknown) => Promise<unknown>)(command);
    },
  } as unknown as DynamoDBDocumentClient;
  const model: CoachModelClient = {
    explain: (request) => {
      requests.push(request);
      const next = replies[Math.min(requests.length, replies.length) - 1];
      if (next === undefined) return Promise.reject(new Error('no reply'));
      if (next instanceof Error) return Promise.reject(next);
      return Promise.resolve(typeof next === 'function' ? next() : next);
    },
  };
  const api = createCoachApi({
    coach: {
      config,
      enabled: () => Promise.resolve(true),
      store: new CoachRepository({ client, tableName: 'cupmark-test-main', config, sleep: () => Promise.resolve() }),
      model,
      review: { enabled: () => Promise.resolve(false), records: new FakeReviewRecords() },
    },
    profiles: store,
    now: () => T0,
    clock: () => clock,
    deadlineSignal: (ms) => {
      deadlines.push(ms);
      return new AbortController().signal;
    },
    log: (entry) => logs.push(entry),
  });
  return {
    table,
    requests,
    logs,
    deadlines,
    script: (...next) => {
      replies = next;
    },
    advanceClock: (ms) => {
      clock += ms;
    },
    beforeExtend: (work) => {
      beforeExtend = work;
    },
    ask: async (route = 'dialin') => {
      const result = await api(apiEvent('POST', ROUTES[route].path, { json: ROUTES[route].body() }));
      return { status: result.statusCode ?? 0, body: result.body === undefined ? undefined : (JSON.parse(result.body) as unknown) };
    },
  };
}

const state = (w: World): Record<string, unknown> | undefined => w.table.get(userPk(ALICE), 'COACH#STATE');
const spend = (w: World): unknown => w.table.get('COACH_SPEND#2026-12', 'META')?.spendNano;
const windowUnits = (w: World): number => (state(w)?.window as { units: number }[]).reduce((sum, entry) => sum + entry.units, 0);

describe.each<Route>(['dialin', 'shop'])('the retry on the %s route', (route) => {
  const { good, bad } = ROUTES[route];

  it('a dropped first answer and a good second one: 200, the same prompt twice, the month charged once, both calls in the windows and the spend', async () => {
    const w = world();
    w.script(answered(bad()), answered(good()));
    const response = await w.ask(route);
    expect(response.status).toBe(200);
    expect(w.requests).toHaveLength(2);
    expect(w.requests[1]?.system).toBe(w.requests[0]?.system);
    expect(w.requests[1]?.user).toBe(w.requests[0]?.user);
    expect(state(w)).toMatchObject({ monthUnits: REAL_UNITS, dayUnits: 2 * REAL_UNITS });
    expect(state(w)?.lock).toBeUndefined();
    expect(windowUnits(w)).toBe(2 * REAL_UNITS);
    expect(spend(w)).toBe(2 * REAL_NANO);
    expect(response.body).toMatchObject({ credits_left_this_month: 497 });
    expect(w.table.get('COACH_BRAKE', 'META')).toBeUndefined();
    expect(w.logs.at(-1)).toMatchObject({ outcome: 'answered', attempts: 2, input_tokens: 2400, output_tokens: 600 });
    expect(w.logs.at(-1)?.first_rule).toBeDefined();
  });

  it('a good first answer is one call, one reservation, attempts 1', async () => {
    const w = world();
    w.script(answered(good()));
    expect((await w.ask(route)).status).toBe(200);
    expect(w.requests).toHaveLength(1);
    expect(state(w)).toMatchObject({ monthUnits: REAL_UNITS, dayUnits: REAL_UNITS });
    expect(spend(w)).toBe(REAL_NANO);
    expect(w.logs.at(-1)).toMatchObject({ attempts: 1 });
    expect(w.logs.at(-1)).not.toHaveProperty('first_rule');
  });

  it('two dropped answers: 502, nothing charged to the month, both calls in the windows, two worst cases kept in the spend, no brake failure', async () => {
    const w = world();
    w.script(answered(bad()));
    const response = await w.ask(route);
    expect(response).toEqual({ status: 502, body: { code: 'unusable_answer' } });
    expect(w.requests).toHaveLength(2);
    expect(state(w)).toMatchObject({ monthUnits: 0, dayUnits: 2 * REAL_UNITS });
    expect(state(w)?.lock).toBeUndefined();
    expect(windowUnits(w)).toBe(2 * REAL_UNITS);
    expect(spend(w)).toBe(2 * WORST_NANO);
    expect(w.table.get('COACH_BRAKE', 'META')).toBeUndefined();
    expect(w.logs.at(-1)).toMatchObject({ outcome: 'unusable_answer', attempts: 2 });
  });

  it('a second call that fails counts one failure for the brake, releases both reservations and keeps two worst cases in the windows', async () => {
    const w = world();
    w.script(answered(bad()), new CoachModelError('error', 'InternalServerException'));
    expect((await w.ask(route)).status).toBe(502);
    expect(w.requests).toHaveLength(2);
    expect(w.table.get('COACH_BRAKE', 'META')?.failures).toHaveLength(1);
    expect(state(w)).toMatchObject({ monthUnits: 0, dayUnits: 2 * WORST_UNITS });
    expect(spend(w)).toBe(2 * WORST_NANO);
    expect(w.logs.at(-1)).toMatchObject({ outcome: 'unusable_answer', attempts: 2, model_failure: 'error' });
  });

  it.each([
    ['an error', new CoachModelError('error', 'InternalServerException')],
    ['a timeout', new CoachModelError('timeout', 'TimeoutError')],
    ['a throttle', new CoachModelError('throttle', 'ThrottlingException')],
    ['an unexpected failure', new Error('boom')],
  ])('%s of the first call is not asked again; one brake failure', async (_, error) => {
    const w = world();
    w.script(error, answered(good()));
    expect((await w.ask(route)).status).toBe(502);
    expect(w.requests).toHaveLength(1);
    expect(w.table.get('COACH_BRAKE', 'META')?.failures).toHaveLength(1);
    expect(state(w)).toMatchObject({ monthUnits: 0, dayUnits: WORST_UNITS });
    expect(spend(w)).toBe(WORST_NANO);
    expect(w.logs.at(-1)).toMatchObject({ attempts: 1 });
  });

  it('a model refusal (a stop reason other than a complete answer or the output cap) is not asked again', async () => {
    for (const stopReason of ['content_filtered', 'guardrail_intervened', 'unknown']) {
      const w = world();
      w.script(answered('', stopReason), answered(good()));
      expect((await w.ask(route)).status).toBe(502);
      expect(w.requests).toHaveLength(1);
      expect(w.logs.at(-1)).toMatchObject({ answer_rule: 'incomplete', attempts: 1 });
    }
  });

  it('an answer cut off by the output cap is asked again', async () => {
    const w = world();
    w.script(answered(good().slice(0, 40), 'max_tokens'), answered(good()));
    expect((await w.ask(route)).status).toBe(200);
    expect(w.requests).toHaveLength(2);
  });

  it('a not_coffee answer is a real answer: one call, charged', async () => {
    const w = world();
    w.script(answered(answerText({ topic: 'not_coffee', ...(route === 'shop' ? { candidate_positions: [] } : { change_ids: [] }), text: 'Football.' })), answered(good()));
    const response = await w.ask(route);
    expect(response.status).toBe(200);
    expect(response.body).toMatchObject({ topic: 'not_coffee' });
    expect(w.requests).toHaveLength(1);
    expect(w.logs.at(-1)).toMatchObject({ outcome: 'not_coffee', attempts: 1 });
  });

  it('no second call when more than the latest start time has passed; the first drop stands', async () => {
    const w = world();
    w.script(() => {
      w.advanceClock(RETRY_LATEST_START_MS + 1);
      return answered(bad());
    }, answered(good()));
    expect((await w.ask(route)).status).toBe(502);
    expect(w.requests).toHaveLength(1);
    expect(state(w)).toMatchObject({ monthUnits: 0, dayUnits: REAL_UNITS });
    expect(spend(w)).toBe(WORST_NANO);
    expect(w.logs.at(-1)).toMatchObject({ answer_rule: expect.any(String) as string, attempts: 1 });
  });

  it('exactly at the latest start time the second call is made, with a deadline that ends before the Lambda timeout', async () => {
    const w = world();
    w.script(() => {
      w.advanceClock(RETRY_LATEST_START_MS);
      return answered(bad());
    }, answered(good()));
    expect((await w.ask(route)).status).toBe(200);
    expect(w.requests).toHaveLength(2);
    // 28 s function timeout - 1 s for the settlement - 10 s elapsed; the API timeout (29 s here) does not decide.
    expect(w.deadlines).toEqual([20_000, 17_000]);
  });

  it('a slow second call is aborted before the function timeout and settles normally: one brake failure, nothing charged, attempts 2', async () => {
    const w = world();
    w.script(() => {
      w.advanceClock(RETRY_LATEST_START_MS);
      return answered(bad());
    }, new CoachModelError('timeout', 'AbortError'));
    expect((await w.ask(route)).status).toBe(502);
    // The call was given a deadline that ends at 27 s of the 28 s the function lives.
    expect(RETRY_LATEST_START_MS + (w.deadlines[1] ?? Infinity)).toBeLessThanOrEqual(27_000);
    expect(w.table.get('COACH_BRAKE', 'META')?.failures).toHaveLength(1);
    expect(state(w)).toMatchObject({ monthUnits: 0 });
    expect(state(w)?.lock).toBeUndefined();
    expect(w.logs.at(-1)).toMatchObject({ outcome: 'unusable_answer', attempts: 2, model_failure: 'timeout' });
  });

  it('the time the extension takes counts: the deadline is cut after it, and with under 2 seconds left no second call is made', async () => {
    const slow = world();
    slow.script(() => {
      slow.advanceClock(9000);
      return answered(bad());
    }, answered(good()));
    slow.beforeExtend(() => {
      slow.advanceClock(12_000);
    });
    expect((await slow.ask(route)).status).toBe(200);
    // 21 s have passed when the call starts: 28 - 1 - 21.
    expect(slow.deadlines).toEqual([20_000, 6000]);

    const late = world();
    late.script(() => {
      late.advanceClock(9000);
      return answered(bad());
    }, answered(good()));
    late.beforeExtend(() => {
      late.advanceClock(17_000);
    });
    expect((await late.ask(route)).status).toBe(502);
    expect(late.requests).toHaveLength(1);
    expect(state(late)).toMatchObject({ monthUnits: 0, dayUnits: REAL_UNITS });
    expect(state(late)?.lock).toBeUndefined();
    expect(late.table.get('COACH_BRAKE', 'META')).toBeUndefined();
    expect(late.logs.at(-1)).toMatchObject({ outcome: 'unusable_answer', attempts: 1 });
  });

  it('no second call when one more worst case does not fit the month allowance', async () => {
    const w = world();
    w.table.put({ pk: userPk(ALICE), sk: 'COACH#STATE', type: 'COACH_STATE', rev: 1, month: '2026-12', monthUnits: 494_000, day: '2026-12-14', dayUnits: 0, window: [], expires_at: 1 });
    w.script(answered(bad()), answered(good()));
    expect((await w.ask(route)).status).toBe(502);
    expect(w.requests).toHaveLength(1);
    expect(state(w)).toMatchObject({ monthUnits: 494_000, dayUnits: REAL_UNITS });
    expect(state(w)?.lock).toBeUndefined();
  });

  it('no second call when one more worst case does not fit the global cap (a 1 cent cap here)', async () => {
    const w = world(testConfig({ global_cap_usd_cents: 1 }));
    w.table.put({ pk: 'COACH_SPEND#2026-12', sk: 'META', type: 'COACH_SPEND', spendNano: 4_000_000, expires_at: 1 });
    w.script(answered(bad()), answered(good()));
    expect((await w.ask(route)).status).toBe(502);
    expect(w.requests).toHaveLength(1);
    // The first reservation stands and is kept for a dropped answer.
    expect(spend(w)).toBe(4_000_000 + WORST_NANO);
  });

  it('two calls under a cap that fits exactly two worst cases', async () => {
    const w = world(testConfig({ global_cap_usd_cents: 1 }));
    w.script(answered(bad()), answered(good()));
    expect((await w.ask(route)).status).toBe(200);
    expect(w.requests).toHaveLength(2);
    expect(spend(w)).toBe(2 * REAL_NANO);
  });
});

describe.each<[Route, () => string]>([
  ['dialin', () => answerText({ topic: 'preparation', change_ids: ['grind_finer', 'water_hotter'], text: 'Try 90 °C instead of 93 °C and grind finer, so the water takes more out of the coffee and the sourness fades.' })],
  ['shop', () => answerText({ topic: 'tasting', candidate_positions: [1, 2, 3], text: SHOP_TEXT })],
])('a content drop on the %s route', (route, dropped) => {
  const { good } = ROUTES[route];
  const rule = route === 'dialin' ? 'invented_numbers' : 'positions_out_of_order';

  it('is asked again once, and a good second answer is given', async () => {
    const w = world();
    w.script(answered(dropped()), answered(good()));
    expect((await w.ask(route)).status).toBe(200);
    expect(w.requests).toHaveLength(2);
    expect(state(w)).toMatchObject({ monthUnits: REAL_UNITS });
    expect(w.logs.at(-1)).toMatchObject({ outcome: 'answered', attempts: 2, first_rule: rule });
  });

  it('twice: the fixed fallback, nothing charged to the month, the rule in the log and never the text', async () => {
    const w = world();
    w.script(answered(dropped()));
    expect(await w.ask(route)).toEqual({ status: 502, body: { code: 'unusable_answer' } });
    expect(w.requests).toHaveLength(2);
    expect(state(w)).toMatchObject({ monthUnits: 0 });
    expect(w.table.get('COACH_BRAKE', 'META')).toBeUndefined();
    expect(w.logs.at(-1)).toMatchObject({ outcome: 'unusable_answer', attempts: 2, answer_rule: rule });
    expect(JSON.stringify(w.logs)).not.toContain('instead of');
  });
});

describe('what a retried request holds while it is open', () => {
  it('the month, the day, the window and the lock carry two worst cases between the calls, and the spend two worst-case costs', async () => {
    const w = world();
    let between: { state: Record<string, unknown> | undefined; spend: unknown } | undefined;
    w.script(answered(BAD), () => {
      between = { state: state(w), spend: spend(w) };
      return answered(goodAnswer());
    });
    expect((await w.ask()).status).toBe(200);
    expect(between?.state).toMatchObject({ monthUnits: 2 * WORST_UNITS, dayUnits: 2 * WORST_UNITS, lock: { reservedUnits: 2 * WORST_UNITS } });
    expect((between?.state?.window as { units: number }[])[0]?.units).toBe(2 * WORST_UNITS);
    expect(between?.spend).toBe(2 * WORST_NANO);
  });
});

describe('the pure parts', () => {
  const config = testConfig();

  it('the retry deadline is cut against the function timeout (28 s) less 1 s, whatever the API timeout is', () => {
    for (const api of [29_000, 30_000]) {
      const c = testConfig({ api_timeout_ms: api, model_timeout_ms: 25_000 });
      expect(retryDeadlineMs(c, 0)).toBe(25_000);
      expect(retryDeadlineMs(c, 2000)).toBe(25_000);
      expect(retryDeadlineMs(c, 4000)).toBe(23_000);
      expect(retryDeadlineMs(c, 10_000)).toBe(17_000);
      expect(retryDeadlineMs(c, 25_000)).toBe(2000);
      expect(retryDeadlineMs(c, 25_001)).toBeUndefined();
    }
    // A short API timeout still wins when it is the earlier one: 10 s - 1 s margin - 1 s.
    expect(retryDeadlineMs(testConfig({ api_timeout_ms: 10_000, model_timeout_ms: 5000 }), 3000)).toBe(5000);
    expect(retryDeadlineMs(testConfig({ api_timeout_ms: 10_000, model_timeout_ms: 5000 }), 7000)).toBeUndefined();
  });

  it('retryableDrop: every form rule, and only the output cap of the incomplete ones', () => {
    for (const rule of ANSWER_RULES) {
      expect(retryableDrop(rule, 'end_turn')).toBe(rule !== 'incomplete');
    }
    expect(retryableDrop('incomplete', 'max_tokens')).toBe(true);
    expect(retryableDrop('incomplete', 'content_filtered')).toBe(false);
    expect(retryableDrop('incomplete', 'unknown')).toBe(false);
  });

  it('extended raises the reservation by one worst case everywhere, and only while it fits', () => {
    const lockId = '11111111-1111-4111-8111-111111111111';
    const admitted = admit(EMPTY_ACCOUNT, T0, config, 500_000, lockId);
    if (!admitted.ok) throw new Error('not admitted');
    const raised = extended(admitted.state, lockId, T0, config, 500_000);
    expect(raised).toMatchObject({ monthUnits: 8000, dayUnits: 8000, lock: { reservedUnits: 8000 } });
    expect(raised?.window[0]?.units).toBe(8000);
    // Not for another lock, not once the lock is past its end, not when the allowance cannot take it.
    expect(extended(admitted.state, '22222222-2222-4222-8222-222222222222', T0, config, 500_000)).toBeUndefined();
    expect(extended(admitted.state, lockId, new Date(T0.getTime() + config.apiTimeoutMs), config, 500_000)).toBeUndefined();
    expect(extended(admitted.state, lockId, T0, config, 7999)).toBeUndefined();
    expect(extended(admitted.state, lockId, T0, config, 8000)).toBeDefined();
  });

  it('a charged settlement charges the month the units given and the windows the billed units', () => {
    const lockId = '11111111-1111-4111-8111-111111111111';
    const admitted = admit(EMPTY_ACCOUNT, T0, config, 500_000, lockId);
    if (!admitted.ok) throw new Error('not admitted');
    const raised = extended(admitted.state, lockId, T0, config, 500_000);
    if (raised === undefined) throw new Error('not extended');
    const after = settled(raised, lockId, { kind: 'charged', units: 2700, billedUnits: 5400 }, T0, config);
    expect(after).toMatchObject({ monthUnits: 2700, dayUnits: 5400 });
    expect(after?.window[0]?.units).toBe(5400);
    // Without billed units the old rule holds: everything at the given units.
    expect(settled(admitted.state, lockId, { kind: 'charged', units: 2700 }, T0, config)).toMatchObject({ monthUnits: 2700, dayUnits: 2700 });
  });
});
