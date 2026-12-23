// The brew session cap and the brew route's own windows (ADR 0078 addendum of 2026-12-20, "Help me brew"; owner's
// numbers: 12 steps per brew, 12 credits in 3 minutes, 100 credits a day). Real coach repository on an in-memory
// table, in-memory profiles and a fake model: the cap refuses before any model call, credit or reservation; a
// session ends after 3 hours; a foreign or unknown id starts nothing; every admitted step counts, whatever its
// answer; the brew windows are apart from the explanation routes', and the month and the global cap are shared.
import { describe, expect, it } from 'vitest';
import type { CoachDependencies } from '../../src/coach/api.ts';
import { CoachConfigError, coachConfigOf } from '../../src/coach/config.ts';
import { CoachModelError } from '../../src/coach/model-client.ts';
import type { CoachModelClient, CoachModelRequest, CoachModelResponse } from '../../src/coach/model-client.ts';
import { CoachBrewStepSchema, CoachErrorSchema, CoachExplanationSchema } from '../../src/generated/contract.ts';
import type { CoachBrewStepRequest } from '../../src/generated/contract.ts';
import { CoachRepository, Repository, userPk } from '../../src/repository/index.ts';
import { verifiedUserId } from '../events.ts';
import { FakeStore } from '../api/fake-store.ts';
import { ALICE_SUB, BOB_SUB, harness } from '../api/helpers.ts';
import type { Response } from '../api/helpers.ts';
import { FakeReviewRecords } from './fake-review.ts';
import { FakeTable } from './fake-table.ts';
import { CONFIG_JSON, answerText, espressoRequest, goodAnswer, testConfig } from './support.ts';

const T0 = new Date('2026-12-20T10:00:00.000Z');
const T0_SECONDS = Math.floor(T0.getTime() / 1000);
const ALICE = verifiedUserId(ALICE_SUB);
const BOB = verifiedUserId(BOB_SUB);
const TEXT_EN = 'Start the shot with the cup on the scale and watch the weight rise toward 36 g. Stop when you have the amount of water in your recipe, after about 28 seconds.';
const STATE = 'COACH#STATE';
const WORST_NANO = 1500 * 1100 + 500 * 5500;

/** A question at a step of an espresso brew; without `brew_session` it starts a brew. */
function step(session: string | undefined, index = 0): CoachBrewStepRequest {
  return {
    vocabulary_version: 7,
    language: 'en',
    method: 'espresso',
    step: 'pull_shot',
    step_index: Math.min(index, 11),
    step_total: 12,
    elapsed_seconds: 31,
    ...(session === undefined ? {} : { brew_session: session }),
    dose_dg: 180,
    water_g: 36,
    water_temp_c: 93,
    grind_normalised: 3,
    brew_time_s: 28,
    question: 'What should I watch for here?',
  };
}

class FakeModel implements CoachModelClient {
  public readonly calls: CoachModelRequest[] = [];
  public reply: (request: CoachModelRequest) => Promise<CoachModelResponse> = (request) =>
    Promise.resolve(answered(request.user.startsWith('STEP') ? answerText({ topic: 'preparation', text: TEXT_EN }) : goodAnswer()));
  public explain(request: CoachModelRequest): Promise<CoachModelResponse> {
    this.calls.push(request);
    return this.reply(request);
  }
}

function answered(text: string, inputTokens = 700, outputTokens = 100): CoachModelResponse {
  return { text, stopReason: 'end_turn', usage: { inputTokens, outputTokens } };
}

function paidProfile(store: FakeStore, sub: string): void {
  const pk = userPk(verifiedUserId(sub));
  store.profiles.set(pk, { locale: 'en', consent: { contribute_to_aggregates: false, ai_coach: true } });
  store.profileMeta.set(pk, {
    createdAt: '2026-01-01T00:00:00.000Z',
    subscription: { product_id: 'explore_annual', source: 'apple_transaction', environment: 'production', expires_at: '2099-01-01T00:00:00.000Z' },
  });
}

function world(config = testConfig()) {
  const table = new FakeTable();
  const store = new FakeStore();
  const model = new FakeModel();
  const coach = new CoachRepository({ client: table.client, tableName: 'cupmark-test-main', config, sleep: () => new Promise((resolve) => setImmediate(resolve)) });
  let clock = T0.getTime();
  const deps: CoachDependencies = { config, enabled: () => Promise.resolve(true), store: coach, model, review: { enabled: () => Promise.resolve(false), records: new FakeReviewRecords() } };
  const h = harness({ store, now: () => new Date(clock), retryDelayMs: () => 0, coach: deps });
  paidProfile(store, ALICE_SUB);
  paidProfile(store, BOB_SUB);
  return {
    h,
    table,
    model,
    coach,
    advance: (seconds: number) => {
      clock += seconds * 1000;
    },
    post: (body: unknown, sub = ALICE_SUB) => h.call('POST', '/coach/brew_steps', { sub, json: body }),
    explain: (sub = ALICE_SUB) => h.call('POST', '/coach/explanations', { sub, json: espressoRequest() }),
    state: (user = ALICE) => table.get(userPk(user), STATE),
    session: (id: string, user = ALICE) => table.get(userPk(user), `COACH#BREW#${id}`),
    spend: () => table.get('COACH_SPEND#2026-12', 'META')?.spendNano,
    snapshot: () => JSON.stringify([...table.items.entries()]),
  };
}

type World = ReturnType<typeof world>;

function expectRefusal(response: Response, status: number, code: string): void {
  expect(response.status).toBe(status);
  expect(CoachErrorSchema.parse(response.body).code).toBe(code);
}

/** Starts a brew: the first step, which returns the new session id. */
async function start(w: World, sub = ALICE_SUB): Promise<string> {
  const response = await w.post(step(undefined), sub);
  expect(response.status).toBe(200);
  return CoachBrewStepSchema.parse(response.body).brew_session;
}

describe('the brew session cap', () => {
  it('12 steps are answered with the steps left counting down; the 13th is 409 brew_cap_reached with no model call, credit or reservation', async () => {
    const w = world();
    const session = await start(w);
    const left = [11];
    for (let n = 1; n < 12; n += 1) {
      // 20 seconds apart: within the spacing and the brew window (9 steps of 1,200 units in any 3 minutes).
      w.advance(20);
      const response = await w.post(step(session, n));
      expect(response.status).toBe(200);
      left.push(CoachBrewStepSchema.parse(response.body).steps_left);
    }
    expect(left).toEqual([11, 10, 9, 8, 7, 6, 5, 4, 3, 2, 1, 0]);
    expect(w.session(session)).toMatchObject({ steps: 12 });
    expect(w.model.calls).toHaveLength(12);

    w.advance(20);
    const before = w.snapshot();
    const capped = await w.post(step(session, 11));
    expectRefusal(capped, 409, 'brew_cap_reached');
    expect(capped.body).toEqual({ code: 'brew_cap_reached' });
    expect(w.model.calls).toHaveLength(12);
    // Nothing written: no lock, no credit on the month, the windows or the global spend, the count unchanged.
    expect(w.snapshot()).toBe(before);
    expect(w.state()?.lock).toBeUndefined();
    expect(w.h.logs.at(-1)).toMatchObject({ operation: 'postCoachBrewStep', status: 409, outcome: 'brew_cap_reached' });
  });

  it('the cap is refused before a busy lock or a full window is even looked at', async () => {
    const w = world();
    const session = await start(w);
    w.table.put({ ...w.session(session), steps: 12 });
    // Alice has a request in flight: the cap still answers first, and writes nothing.
    await w.coach.reserve(ALICE, T0, 500_000);
    const before = w.snapshot();
    expectRefusal(await w.post(step(session, 3)), 409, 'brew_cap_reached');
    expect(w.snapshot()).toBe(before);
  });

  it('the cap comes from the stage configuration', async () => {
    const w = world(testConfig({ brew_step_cap: 3 }));
    const session = await start(w);
    w.advance(11);
    expect(CoachBrewStepSchema.parse((await w.post(step(session, 1))).body).steps_left).toBe(1);
    w.advance(11);
    expect(CoachBrewStepSchema.parse((await w.post(step(session, 2))).body).steps_left).toBe(0);
    w.advance(11);
    expectRefusal(await w.post(step(session, 3)), 409, 'brew_cap_reached');
    expect(w.model.calls).toHaveLength(3);
  });

  it('a dropped answer, a failed call and a call with no time left all count toward the cap, so Back and Next cannot ask more', async () => {
    const w = world(testConfig({ brew_step_cap: 4 }));
    const session = await start(w);
    w.advance(11);
    w.model.reply = () => Promise.resolve(answered('not json'));
    expect((await w.post(step(session, 1))).status).toBe(502);
    expect(w.session(session)).toMatchObject({ steps: 2 });
    w.advance(11);
    w.model.reply = () => Promise.reject(new CoachModelError('error', 'InternalServerException'));
    expect((await w.post(step(session, 2))).status).toBe(502);
    expect(w.session(session)).toMatchObject({ steps: 3 });
    w.advance(11);
    // Back to step 1: the same step asked again is one more step of the session.
    w.model.reply = () => Promise.resolve(answered(answerText({ topic: 'preparation', text: TEXT_EN })));
    expect(CoachBrewStepSchema.parse((await w.post(step(session, 1))).body).steps_left).toBe(0);
    w.advance(11);
    expectRefusal(await w.post(step(session, 1)), 409, 'brew_cap_reached');
  });

  it('a session ends 3 hours after its first step: its id is then unknown (400) and starts nothing', async () => {
    const w = world();
    const session = await start(w);
    expect(w.session(session)?.expires_at).toBe(T0_SECONDS + 10_800);
    // A second before the end the id is still known.
    w.advance(3 * 3600 - 1);
    expect((await w.post(step(session, 1))).status).toBe(200);
    w.advance(1);
    const before = w.snapshot();
    const response = await w.post(step(session, 2));
    expect(response.status).toBe(400);
    expect(response.result.body).toBeUndefined();
    expect(w.snapshot()).toBe(before);
    expect(w.model.calls).toHaveLength(2);
    expect(w.h.logs.at(-1)).toMatchObject({ status: 400, outcome: 'brew_session_unknown' });
  });

  it('an expired session the table has not yet deleted is refused too (the TTL is checked on every read and in the write)', async () => {
    const w = world();
    const session = await start(w);
    w.advance(4 * 3600);
    expect(w.session(session)).toBeDefined();
    expect((await w.post(step(session, 1))).status).toBe(400);
    expect(w.session(session)).toMatchObject({ steps: 1 });
  });

  it('another person’s session id is unknown to the caller: 400, nothing starts, her count is unchanged', async () => {
    const w = world();
    const alices = await start(w);
    const before = w.snapshot();
    const response = await w.post(step(alices, 1), BOB_SUB);
    expect(response.status).toBe(400);
    expect(w.snapshot()).toBe(before);
    expect(w.table.partition(userPk(BOB))).toHaveLength(0);
    expect(w.session(alices)).toMatchObject({ steps: 1 });
    expect(w.model.calls).toHaveLength(1);
  });

  it('an id the server never gave is 400 and starts nothing', async () => {
    const w = world();
    const response = await w.post(step('01HZX3V9K5M7N2P4Q6R8S0T1VW', 1));
    expect(response.status).toBe(400);
    expect(w.table.items.size).toBe(0);
    expect(w.model.calls).toHaveLength(0);
  });

  it('a request without a question is 400 before any counter is read or written', async () => {
    const w = world();
    expect((await w.post({ ...step(undefined), question: undefined })).status).toBe(400);
    // Only the brake was read (before the entitlement); no reservation was tried.
    expect(w.table.commands).toEqual(['GetCommand']);
    expect(w.table.items.size).toBe(0);
  });

  it('a first question at a later step starts a session, and its count runs to 12 from there', async () => {
    const w = world();
    const response = await w.post(step(undefined, 7));
    expect(response.status).toBe(200);
    const body = CoachBrewStepSchema.parse(response.body);
    expect(body.steps_left).toBe(11);
    expect(w.session(body.brew_session)).toMatchObject({ steps: 1 });
  });

  it('every request without a session starts a new one, each with its own count', async () => {
    const w = world();
    const first = await start(w);
    w.advance(11);
    const second = await start(w);
    expect(second).not.toBe(first);
    expect(w.session(first)).toMatchObject({ steps: 1 });
    expect(w.session(second)).toMatchObject({ steps: 1 });
  });

  it('the session item holds the count and its end only, in the caller’s partition', async () => {
    const w = world();
    const session = await start(w);
    expect(w.session(session)).toEqual({ pk: userPk(ALICE), sk: `COACH#BREW#${session}`, type: 'COACH_BREW', steps: 1, memoryKey: expect.any(Uint8Array) as unknown, expires_at: T0_SECONDS + 3 * 3600 });
  });

  it('a step refused by a limit is not counted on the session and not charged', async () => {
    const w = world();
    const session = await start(w);
    w.advance(4);
    const before = w.snapshot();
    expectRefusal(await w.post(step(session, 1)), 409, 'busy');
    expect(w.snapshot()).toBe(before);
    expect(w.session(session)).toMatchObject({ steps: 1 });
  });

  it('account deletion removes the session with the other coach counters', async () => {
    const w = world();
    const session = await start(w);
    expect(w.session(session)).toBeDefined();
    await new Repository({ client: w.table.client, tableName: 'cupmark-test-main' }).deleteUserPartition(ALICE);
    expect(w.session(session)).toBeUndefined();
    expect(w.state()).toBeUndefined();
    expect(w.table.partition(userPk(ALICE))).toHaveLength(0);
  });

  it('a deleted account starts no session: 401 and nothing written', async () => {
    const w = world();
    w.table.put({ pk: `DELETED#${ALICE_SUB}`, sk: 'META', deletedAt: T0.toISOString(), expires_at: T0_SECONDS + 7200 });
    expect((await w.post(step(undefined))).status).toBe(401);
    expect(w.table.partition(userPk(ALICE))).toHaveLength(0);
  });
});

describe('the brew route’s own windows', () => {
  it('12 credits in 3 minutes: steps beyond are refused with short_window_limit, not charged and not counted', async () => {
    const w = world();
    // 3,000 units a step: admitted while the brew window is under 12,000.
    w.model.reply = () => Promise.resolve(answered(answerText({ topic: 'preparation', text: TEXT_EN }), 1500, 300));
    const session = await start(w);
    for (let n = 1; n < 4; n += 1) {
      w.advance(10);
      expect((await w.post(step(session, n))).status).toBe(200);
    }
    w.advance(10);
    const before = w.snapshot();
    expectRefusal(await w.post(step(session, 4)), 429, 'short_window_limit');
    expect(w.snapshot()).toBe(before);
    expect(w.session(session)).toMatchObject({ steps: 4 });
    // After the oldest step leaves the window, the brew goes on.
    w.advance(150);
    expect((await w.post(step(session, 4))).status).toBe(200);
  });

  it('the brew window’s length comes from the stage configuration, apart from the explanation routes’ window', async () => {
    const w = world(testConfig({ brew_window_seconds: 60, brew_window_credits: 4 }));
    w.model.reply = () => Promise.resolve(answered(answerText({ topic: 'preparation', text: TEXT_EN }), 1500, 300));
    const session = await start(w);
    w.advance(10);
    expect((await w.post(step(session, 1))).status).toBe(200);
    w.advance(10);
    const refused = await w.post(step(session, 2));
    expectRefusal(refused, 429, 'short_window_limit');
    // The first step leaves a 60-second window 40 seconds later (the explanation window is 180 seconds).
    expect(CoachErrorSchema.parse(refused.body).retry_after_seconds).toBe(40);
    w.advance(40);
    expect((await w.post(step(session, 2))).status).toBe(200);
  });

  it('100 credits a day: a step beyond is refused with day_limit until the next UTC day', async () => {
    const w = world();
    w.table.put({ pk: userPk(ALICE), sk: STATE, type: 'COACH_STATE', rev: 1, month: '2026-12', monthUnits: 100_000, day: '2026-12-20', dayUnits: 0, window: [], brewDay: '2026-12-20', brewDayUnits: 99_999, expires_at: 1 });
    const session = await start(w);
    w.advance(11);
    const response = await w.post(step(session, 1));
    expectRefusal(response, 429, 'day_limit');
    expect(CoachErrorSchema.parse(response.body).retry_after_seconds).toBe(14 * 3600 - 11);
    expect(w.state()).toMatchObject({ brewDayUnits: 99_999 + 1200 });
    // The next UTC day starts a fresh brew day.
    w.advance(14 * 3600);
    expect((await w.post(step(session, 1))).status).toBe(400);
    expect((await w.post(step(undefined))).status).toBe(200);
    expect(w.state()).toMatchObject({ brewDay: '2026-12-21', brewDayUnits: 1200 });
  });

  it('the brew windows are apart from the explanation routes’: a full brew window does not stop an explanation, nor the reverse', async () => {
    const w = world();
    w.model.reply = (request) => Promise.resolve(answered(request.user.startsWith('STEP') ? answerText({ topic: 'preparation', text: TEXT_EN }) : goodAnswer(), 1500, 300));
    const session = await start(w);
    for (let n = 1; n < 4; n += 1) {
      w.advance(10);
      await w.post(step(session, n));
    }
    w.advance(10);
    expectRefusal(await w.post(step(session, 4)), 429, 'short_window_limit');
    // The explanation routes' window is empty: an explanation is answered.
    expect((await w.explain()).status).toBe(200);
    w.advance(10);
    expect((await w.explain()).status).toBe(200);
    w.advance(10);
    expectRefusal(await w.explain(), 429, 'short_window_limit');
    expect(w.state()).toMatchObject({ dayUnits: 6000, brewDayUnits: 12_000, monthUnits: 18_000 });
  });

  it('the month allowance and the global cap are shared with the other routes', async () => {
    const month = world();
    month.table.put({ pk: userPk(ALICE), sk: STATE, type: 'COACH_STATE', rev: 1, month: '2026-12', monthUnits: 497_000, day: '2026-12-20', dayUnits: 0, window: [], expires_at: 1 });
    expectRefusal(await month.post(step(undefined)), 429, 'allowance_used_up');
    expect(month.table.partition(userPk(ALICE)).filter((item) => String(item.sk).startsWith('COACH#BREW#'))).toHaveLength(0);

    const cap = world(testConfig({ global_cap_usd_cents: 1 }));
    cap.table.put({ pk: 'COACH_SPEND#2026-12', sk: 'META', type: 'COACH_SPEND', spendNano: 10_000_000 - 1000, expires_at: 1 });
    expectRefusal(await cap.post(step(undefined)), 503, 'not_available');
    expect(cap.table.partition(userPk(ALICE))).toHaveLength(0);

    // A brew step and an explanation draw on the one month and the one spend.
    const shared = world();
    await start(shared);
    shared.advance(11);
    expect(CoachExplanationSchema.parse((await shared.explain()).body).credits_left_this_month).toBe(497);
    // 700 input and 100 output tokens each: 1,200 units a call.
    expect(shared.state()).toMatchObject({ monthUnits: 2400, dayUnits: 1200, brewDayUnits: 1200 });
  });

  it('one request in flight and the 10-second spacing are shared with the other routes', async () => {
    const w = world();
    expect((await w.explain()).status).toBe(200);
    w.advance(5);
    expectRefusal(await w.post(step(undefined)), 409, 'busy');
    w.advance(5);
    expect((await w.post(step(undefined))).status).toBe(200);
  });

  it('a failed call releases the month but keeps the brew window and day, and the step still counts', async () => {
    const w = world();
    w.model.reply = () => Promise.reject(new CoachModelError('timeout', 'TimeoutError'));
    const response = await w.post(step(undefined));
    expectRefusal(response, 502, 'unusable_answer');
    const state = w.state();
    expect(state).toMatchObject({ monthUnits: 0, brewDayUnits: 4000, dayUnits: 0 });
    expect(state?.window).toEqual([]);
    expect((state?.brewWindow as { units: number }[]).map((entry) => entry.units)).toEqual([4000]);
    expect(w.spend()).toBe(WORST_NANO);
    const sessions = w.table.partition(userPk(ALICE)).filter((item) => String(item.sk).startsWith('COACH#BREW#'));
    expect(sessions.map((item) => item.steps)).toEqual([1]);
  });

  it('a dropped answer after the one retry keeps both calls in the brew window and day, nothing on the month', async () => {
    const w = world();
    w.model.reply = () => Promise.resolve(answered('not json'));
    expectRefusal(await w.post(step(undefined)), 502, 'unusable_answer');
    expect(w.model.calls).toHaveLength(2);
    expect(w.state()).toMatchObject({ monthUnits: 0, brewDayUnits: 2400, dayUnits: 0 });
  });

  it('an explanation leaves the item as it was before the brew route: no brew fields are written', async () => {
    const w = world();
    expect((await w.explain()).status).toBe(200);
    const state = w.state() ?? {};
    expect(Object.keys(state).sort()).toEqual(['day', 'dayUnits', 'expires_at', 'lastStartMs', 'month', 'monthUnits', 'pk', 'rev', 'sk', 'type', 'window']);
  });
});

describe('the brew settings of the stage configuration', () => {
  it('the test configuration carries the owner’s numbers', () => {
    expect(coachConfigOf(CONFIG_JSON)).toMatchObject({ brewWindowCredits: 12, brewWindowMs: 180_000, brewDayCredits: 100, brewStepCap: 12, brewSessionMs: 3 * 3600 * 1000 });
  });

  it.each(['brew_window_credits', 'brew_window_seconds', 'brew_day_credits', 'brew_step_cap', 'brew_session_seconds'])('refuses a configuration without %s (no default: the coach is off)', (key) => {
    const without = Object.fromEntries(Object.entries(CONFIG_JSON).filter(([k]) => k !== key));
    expect(() => coachConfigOf(without)).toThrow(CoachConfigError);
  });

  it('takes the brew keys from the configuration', () => {
    expect(coachConfigOf({ ...CONFIG_JSON, brew_window_credits: 20, brew_window_seconds: 120, brew_day_credits: 150, brew_step_cap: 8, brew_session_seconds: 7200 })).toMatchObject({
      brewWindowCredits: 20,
      brewWindowMs: 120_000,
      brewDayCredits: 150,
      brewStepCap: 8,
      brewSessionMs: 7_200_000,
    });
  });

  it.each([
    ['a cap above the contract’s 12', { brew_step_cap: 13 }],
    ['a cap of 0', { brew_step_cap: 0 }],
    ['a window of 0 credits', { brew_window_credits: 0 }],
    ['a window of 0 seconds', { brew_window_seconds: 0 }],
    ['a window longer than an hour', { brew_window_seconds: 3601 }],
    ['a day of 0 credits', { brew_day_credits: 0 }],
    ['a session shorter than a minute', { brew_session_seconds: 59 }],
    ['a session longer than a day', { brew_session_seconds: 86_401 }],
    ['a cap that is not a whole number', { brew_step_cap: 2.5 }],
  ])('refuses %s', (_, overrides) => {
    expect(() => coachConfigOf({ ...CONFIG_JSON, ...overrides })).toThrow(CoachConfigError);
  });

  // A global cap of 1 US cent is 10,000,000 nano-USD. The allowance cannot show the difference: the contract's
  // smallest one is 150 credits.
  it('refuses a global cap that fits the worst case of 4 credits but not the one of 5', () => {
    const overrides = { global_cap_usd_cents: 1, input_nano_usd_per_token: 4500 };
    expect(1500 * 4500 + 500 * 5500).toBeLessThanOrEqual(10_000_000);
    expect(2500 * 4500 + 500 * 5500).toBeGreaterThan(10_000_000);
    expect(() => coachConfigOf({ ...CONFIG_JSON, ...overrides })).toThrow('the worst case of one request does not fit the global cap');
  });

  it('takes a global cap of exactly the worst case with memory, and not one nano-USD per token more', () => {
    const exact = { ...CONFIG_JSON, global_cap_usd_cents: 1, input_nano_usd_per_token: 2900 };
    expect(coachConfigOf(exact)).toMatchObject({ globalCapNano: 10_000_000 });
    expect(() => coachConfigOf({ ...exact, input_nano_usd_per_token: 2901 })).toThrow(CoachConfigError);
  });
});
