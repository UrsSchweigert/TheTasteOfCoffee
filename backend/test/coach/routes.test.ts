// The coach routes (M15-T7; ADR 0078 points 2, 3, 6, 10, addendum of 2026-12-09 sections 1, 3, 5,
// 6) through the API router, with the real coach repository on an in-memory table, the in-memory
// profile store and a fake model client: the order of checks (one test per refusal, each without a
// model call and without a credit charged), the answer, the credits, the brake, the log line and
// the profile flags.
import { describe, expect, it } from 'vitest';
import { createCoachApi, modelDeadlineMs } from '../../src/coach/api.ts';
import type { CoachDependencies, CoachLogEntry } from '../../src/coach/api.ts';
import type { CoachConfig } from '../../src/coach/config.ts';
import { CoachModelError } from '../../src/coach/model-client.ts';
import type { CoachModelClient, CoachModelRequest, CoachModelResponse } from '../../src/coach/model-client.ts';
import type { CoachReview, CoachReviewRecords } from '../../src/coach/review.ts';
import { coachSwitch } from '../../src/coffeedb/switch.ts';
import { CoachErrorSchema, CoachExplanationSchema, CoachStatusSchema } from '../../src/generated/contract.ts';
import { CoachRepository, userPk } from '../../src/repository/index.ts';
import { verifiedUserId } from '../events.ts';
import { FakeStore } from '../api/fake-store.ts';
import { ALICE_SUB, BOB_SUB, apiEvent, harness } from '../api/helpers.ts';
import type { Harness, Response } from '../api/helpers.ts';
import { FakeReviewRecords } from './fake-review.ts';
import { FakeTable } from './fake-table.ts';
import { GOOD_TEXT_EN, answerText, captureOutput, espressoRequest, goodAnswer, testConfig } from './support.ts';

const T0 = new Date('2026-12-14T10:00:00.000Z');

/** The review switch off: no session record is ever asked for (the review tests are in review.test.ts). */
function reviewOff(): CoachReview {
  return { enabled: () => Promise.resolve(false), records: new FakeReviewRecords() };
}
const ALICE = verifiedUserId(ALICE_SUB);

class FakeModel implements CoachModelClient {
  public readonly calls: CoachModelRequest[] = [];
  public reply: (request: CoachModelRequest) => Promise<CoachModelResponse> = () => Promise.resolve(answered(goodAnswer()));
  public explain(request: CoachModelRequest): Promise<CoachModelResponse> {
    this.calls.push(request);
    return this.reply(request);
  }
}

function answered(text: string, inputTokens = 1200, outputTokens = 300, stopReason = 'end_turn'): CoachModelResponse {
  return { text, stopReason, usage: { inputTokens, outputTokens } };
}

interface World {
  readonly h: Harness;
  readonly table: FakeTable;
  readonly model: FakeModel;
  readonly store: FakeStore;
  readonly coach: CoachRepository;
  setSwitch(on: boolean): void;
  advance(seconds: number): void;
  post(body?: unknown, sub?: string): ReturnType<Harness['call']>;
  status(sub?: string): ReturnType<Harness['call']>;
}

type Access = 'paid' | 'trial' | 'free' | 'expired';

function profile(store: FakeStore, sub: string, access: Access, consent: { ai_coach?: boolean; coach_review?: boolean } = { ai_coach: true }): void {
  const pk = userPk(verifiedUserId(sub));
  store.profiles.set(pk, { locale: 'en', consent: { contribute_to_aggregates: false, ...consent } });
  const subscription = { product_id: 'explore_annual' as const, source: 'apple_transaction' as const, environment: 'production' as const };
  store.profileMeta.set(pk, {
    createdAt: access === 'trial' ? '2026-12-10T00:00:00.000Z' : '2026-01-01T00:00:00.000Z',
    ...(access === 'paid' ? { subscription: { ...subscription, expires_at: '2099-01-01T00:00:00.000Z' } } : {}),
    ...(access === 'expired' ? { subscription: { ...subscription, expires_at: '2026-06-01T00:00:00.000Z' } } : {}),
  });
}

function world(options: { config?: CoachConfig | undefined; coachAbsent?: boolean; coachReview?: CoachReviewRecords; access?: Access } = {}): World {
  const table = new FakeTable();
  const store = new FakeStore();
  const model = new FakeModel();
  const config = 'config' in options ? options.config : testConfig();
  const coach = new CoachRepository({ client: table.client, tableName: 'cupmark-test-main', config: config ?? testConfig(), sleep: () => new Promise((resolve) => setImmediate(resolve)) });
  let on = true;
  let clock = T0.getTime();
  const deps: CoachDependencies = { config, enabled: () => Promise.resolve(on), store: coach, model, review: reviewOff() };
  const h = harness({
    store,
    now: () => new Date(clock),
    retryDelayMs: () => 0,
    ...(options.coachAbsent === true ? {} : { coach: deps }),
    ...(options.coachReview === undefined ? {} : { coachReview: options.coachReview }),
  });
  profile(store, ALICE_SUB, options.access ?? 'paid');
  return {
    h,
    table,
    model,
    store,
    coach,
    setSwitch: (value) => {
      on = value;
    },
    advance: (seconds) => {
      clock += seconds * 1000;
    },
    post: (body = espressoRequest(), sub = ALICE_SUB) => h.call('POST', '/coach/explanations', { sub, json: body }),
    status: (sub = ALICE_SUB) => h.call('GET', '/coach/status', { sub }),
  };
}

/** Everything the coach could have charged: the coach items in the table. */
const coachItems = (w: World): string => JSON.stringify([...w.table.items.entries()].filter(([key]) => key.includes('COACH')));

function expectRefusal(response: Response, status: number, code: string): void {
  expect(response.status).toBe(status);
  expect(CoachErrorSchema.parse(response.body).code).toBe(code);
  expect(response.result.headers?.['cache-control']).toBe('no-store');
}

describe('POST /coach/explanations: the order of checks, each refusal without a model call or a charge', () => {
  it('no token: 401, nothing read', async () => {
    const w = world();
    expect((await w.post(espressoRequest(), null as unknown as string)).status).toBe(401);
    expect(w.model.calls).toHaveLength(0);
    expect(w.table.commands).toHaveLength(0);
  });

  it('switch off: not_available, before the brake, the entitlement and the consent are read', async () => {
    const w = world({ access: 'free' });
    w.setSwitch(false);
    expectRefusal(await w.post({ junk: true }), 503, 'not_available');
    expect(w.model.calls).toHaveLength(0);
    expect(w.table.commands).toHaveLength(0);
    expect(w.store.calls).not.toContain('getProfileRecord');
  });

  it('no configuration (or no coach in this function): not_available', async () => {
    for (const w of [world({ config: undefined }), world({ coachAbsent: true })]) {
      expectRefusal(await w.post(), 503, 'not_available');
      expect(w.model.calls).toHaveLength(0);
      expect(coachItems(w)).toBe('[]');
    }
  });

  it('the error brake: not_available, before the entitlement', async () => {
    const w = world({ access: 'free' });
    for (let n = 0; n < 5; n += 1) await w.coach.recordFailure(T0);
    const before = coachItems(w);
    expectRefusal(await w.post(), 503, 'not_available');
    expect(w.model.calls).toHaveLength(0);
    expect(coachItems(w)).toBe(before);
    expect(w.store.calls).not.toContain('getProfileRecord');
  });

  it.each<Access>(['free', 'expired'])('a %s account: not_entitled, before the consent and the body', async (access) => {
    const w = world({ access });
    profile(w.store, ALICE_SUB, access, {});
    expectRefusal(await w.post({ junk: true }), 403, 'not_entitled');
    expect(w.model.calls).toHaveLength(0);
    expect(coachItems(w)).toBe('[]');
  });

  it('a caller without a profile: not_entitled', async () => {
    const w = world();
    expectRefusal(await w.post(espressoRequest(), BOB_SUB), 403, 'not_entitled');
  });

  it.each([
    ['absent', {}],
    ['false', { ai_coach: false }],
    ['only the review consent', { coach_review: true }],
  ])('consent %s: no_consent, before the body is read', async (_, consent) => {
    const w = world();
    profile(w.store, ALICE_SUB, 'paid', consent);
    expectRefusal(await w.post({ junk: true }), 403, 'no_consent');
    expect(w.model.calls).toHaveLength(0);
    expect(coachItems(w)).toBe('[]');
  });

  it.each([
    ['an unknown property', { ...espressoRequest(), note: 'please' }],
    ['a picture (no picture field exists)', { ...espressoRequest(), picture: '/9j/4AAQSkZJRg==' }],
    ['a user id', { ...espressoRequest(), user_id: BOB_SUB }],
    ['a change the dial-in file does not allow', espressoRequest({ change_ids: ['grind_coarser'] })],
    ['a change without a reading', espressoRequest({ criteria: [] })],
    ['an unknown language', { ...espressoRequest(), language: 'fr' }],
    ['a score outside the version', espressoRequest({ criteria: [{ criterion: 'acidity', direction: 'too_high', score: 9 }] })],
    ['a field the method does not have', espressoRequest({ parameters: { method: 'espresso', machine_strength: 'strong' } })],
    ['a draft or unknown vocabulary version', { ...espressoRequest(), vocabulary_version: 99 }],
    ['no change', espressoRequest({ change_ids: [] })],
    ['a free string as a change', { ...espressoRequest(), change_ids: ['make it nicer'] }],
  ])('%s: 400 with no body, before the lock and the counters', async (_, body) => {
    const w = world();
    const response = await w.post(body);
    expect(response.status).toBe(400);
    expect(response.result.body).toBeUndefined();
    expect(w.model.calls).toHaveLength(0);
    expect(coachItems(w)).toBe('[]');
  });

  it('a query string or a non-JSON body: 400', async () => {
    const w = world();
    expect((await w.h.call('POST', '/coach/explanations', { json: espressoRequest(), query: 'sub=x' })).status).toBe(400);
    expect((await w.h.call('POST', '/coach/explanations', { body: JSON.stringify(espressoRequest()), headers: { 'content-type': 'text/plain' } })).status).toBe(400);
    expect(w.model.calls).toHaveLength(0);
  });

  it('a request in flight, then within 10 seconds of the last start: busy with retry_after_seconds', async () => {
    const w = world();
    await w.coach.reserve(ALICE, T0, 500_000);
    const before = coachItems(w);
    const inFlight = await w.post();
    expectRefusal(inFlight, 409, 'busy');
    expect(CoachErrorSchema.parse(inFlight.body).retry_after_seconds).toBe(29);
    expect(coachItems(w)).toBe(before);

    const w2 = world();
    expect((await w2.post()).status).toBe(200);
    w2.advance(4);
    const spaced = await w2.post();
    expectRefusal(spaced, 409, 'busy');
    expect(CoachErrorSchema.parse(spaced.body).retry_after_seconds).toBe(6);
    expect(w2.model.calls).toHaveLength(1);
  });

  it('the 3-minute window: short_window_limit with retry_after_seconds', async () => {
    const w = world();
    // Two typical answers of 3 credits each fill the 6 credits.
    w.model.reply = () => Promise.resolve(answered(goodAnswer(), 1500, 300));
    expect((await w.post()).status).toBe(200);
    w.advance(10);
    expect((await w.post()).status).toBe(200);
    w.advance(10);
    const before = coachItems(w);
    const response = await w.post();
    expectRefusal(response, 429, 'short_window_limit');
    expect(CoachErrorSchema.parse(response.body).retry_after_seconds).toBe(160);
    expect(w.model.calls).toHaveLength(2);
    expect(coachItems(w)).toBe(before);
  });

  it('the day limit: day_limit with retry_after_seconds to the next UTC midnight', async () => {
    const w = world();
    w.table.put({ pk: userPk(ALICE), sk: 'COACH#STATE', type: 'COACH_STATE', rev: 1, month: '2026-12', monthUnits: 60_000, day: '2026-12-14', dayUnits: 60_000, window: [], expires_at: 1 });
    const before = coachItems(w);
    const response = await w.post();
    expectRefusal(response, 429, 'day_limit');
    expect(CoachErrorSchema.parse(response.body).retry_after_seconds).toBe(14 * 3600);
    expect(w.model.calls).toHaveLength(0);
    expect(coachItems(w)).toBe(before);
  });

  it('the month allowance: allowance_used_up without a retry time; 150 credits in the trial', async () => {
    const w = world({ access: 'trial' });
    w.table.put({ pk: userPk(ALICE), sk: 'COACH#STATE', type: 'COACH_STATE', rev: 1, month: '2026-12', monthUnits: 147_000, day: '2026-12-13', dayUnits: 0, window: [], expires_at: 1 });
    const before = coachItems(w);
    const response = await w.post();
    expectRefusal(response, 429, 'allowance_used_up');
    expect(response.body).toEqual({ code: 'allowance_used_up' });
    expect(w.model.calls).toHaveLength(0);
    expect(coachItems(w)).toBe(before);
    // The same use leaves a paying account room.
    profile(w.store, ALICE_SUB, 'paid');
    expect((await w.post()).status).toBe(200);
  });

  it('the global cap: not_available, and the same code as the switch (no reason given)', async () => {
    const w = world({ config: testConfig({ global_cap_usd_cents: 1 }) });
    w.table.put({ pk: 'COACH_SPEND#2026-12', sk: 'META', type: 'COACH_SPEND', spendNano: 10_000_000 - 1000, expires_at: 1 });
    const before = coachItems(w);
    const response = await w.post();
    expectRefusal(response, 503, 'not_available');
    expect(response.body).toEqual({ code: 'not_available' });
    expect(w.model.calls).toHaveLength(0);
    expect(coachItems(w)).toBe(before);
  });

  it('a deleted account: 401 and nothing written', async () => {
    const w = world();
    w.table.put({ pk: `DELETED#${ALICE_SUB}`, sk: 'META', deletedAt: T0.toISOString(), expires_at: Math.floor(T0.getTime() / 1000) + 7200 });
    const response = await w.post();
    expect(response.status).toBe(401);
    expect(w.model.calls).toHaveLength(0);
    expect(coachItems(w)).toBe('[]');
  });
});

describe('POST /coach/explanations: the answer and the credits', () => {
  it('returns the fixed form with the credits left, no-store, and the prompt held only ids turned into words', async () => {
    const w = world();
    const response = await w.post();
    expect(response.status).toBe(200);
    expect(response.result.headers?.['cache-control']).toBe('no-store');
    // 1,200 input and 300 output tokens: 2,700 units; 500,000 - 2,700 = 497,300 units, 497 whole credits.
    expect(CoachExplanationSchema.parse(response.body)).toEqual({
      topic: 'preparation',
      change_ids: ['grind_finer', 'water_hotter'],
      text: GOOD_TEXT_EN,
      language: 'en',
      credits_left_this_month: 497,
      credits_allowance_this_month: 500,
    });
    expect(w.model.calls).toHaveLength(1);
    const prompt = `${w.model.calls[0]?.system ?? ''}${w.model.calls[0]?.user ?? ''}`;
    expect(prompt).toContain('grind_finer');
    expect(prompt).not.toContain(ALICE_SUB);
    expect(w.table.get(userPk(ALICE), 'COACH#STATE')).toMatchObject({ monthUnits: 2700, dayUnits: 2700 });
  });

  it('never writes the answer or the prompt to the table', async () => {
    const w = world();
    await w.post();
    const all = JSON.stringify([...w.table.items.values()]);
    expect(all).not.toContain('Your shot');
    expect(all).not.toContain('grind_finer');
    expect(JSON.stringify([...w.store.profiles.values()])).not.toContain('Your shot');
  });

  it('a trial account sees 150', async () => {
    const w = world({ access: 'trial' });
    expect(CoachExplanationSchema.parse((await w.post()).body)).toMatchObject({ credits_left_this_month: 147, credits_allowance_this_month: 150 });
  });

  it('not_coffee returns the topic without text, charged at its real use', async () => {
    const w = world();
    w.model.reply = () => Promise.resolve(answered(answerText({ topic: 'not_coffee', change_ids: [], text: 'A poem about cats.' }), 1000, 20));
    const response = await w.post();
    expect(response.status).toBe(200);
    expect(response.body).toEqual({ topic: 'not_coffee', change_ids: [], language: 'en', credits_left_this_month: 498, credits_allowance_this_month: 500 });
    expect(w.table.get(userPk(ALICE), 'COACH#STATE')).toMatchObject({ monthUnits: 1100 });
  });

  it('an answer in one code fence is returned as a normal answer', async () => {
    const w = world();
    w.model.reply = () => Promise.resolve(answered(`\`\`\`json\n${goodAnswer()}\n\`\`\``));
    const response = await w.post();
    expect(response.status).toBe(200);
    expect(CoachExplanationSchema.safeParse(response.body).success).toBe(true);
    expect(response.body).toMatchObject({ topic: 'preparation', change_ids: ['grind_finer', 'water_hotter'], text: GOOD_TEXT_EN });
  });

  it('an answer dropped twice: 502 unusable_answer, not charged to the month, both calls counted in the windows', async () => {
    const w = world();
    w.model.reply = () => Promise.resolve(answered(`Sure! ${goodAnswer()}`));
    const response = await w.post();
    expectRefusal(response, 502, 'unusable_answer');
    expect(response.body).toEqual({ code: 'unusable_answer' });
    expect(w.model.calls).toHaveLength(2);
    expect(w.table.get(userPk(ALICE), 'COACH#STATE')).toMatchObject({ monthUnits: 0, dayUnits: 5400 });
    expect(w.h.logs.at(-1)).toMatchObject({ outcome: 'unusable_answer', answer_rule: 'not_json', attempts: 2, first_rule: 'not_json', input_tokens: 2400, output_tokens: 600 });
  });

  it.each([
    ['an error', new CoachModelError('error', 'InternalServerException'), 'error'],
    ['a timeout', new CoachModelError('timeout', 'TimeoutError'), 'timeout'],
    ['a throttle', new CoachModelError('throttle', 'ThrottlingException'), 'throttle'],
  ])('a model call that fails with %s: 502 unusable_answer, not charged, counted for the brake', async (_, error, kind) => {
    const w = world();
    w.model.reply = () => Promise.reject(error);
    expectRefusal(await w.post(), 502, 'unusable_answer');
    expect(w.table.get(userPk(ALICE), 'COACH#STATE')).toMatchObject({ monthUnits: 0, dayUnits: 4000 });
    expect(w.table.get('COACH_BRAKE', 'META')?.failures).toHaveLength(1);
    expect(w.h.logs.at(-1)).toMatchObject({ outcome: 'unusable_answer', model_failure: kind });
  });

  it('the model call gets its own deadline below the API timeout', async () => {
    const w = world();
    w.model.reply = (request) =>
      new Promise((_, reject) => {
        request.signal.addEventListener('abort', () => {
          reject(new CoachModelError('timeout', 'AbortError'));
        });
      });
    const config = testConfig({ model_timeout_ms: 1000, api_timeout_ms: 2000 });
    const fast = world({ config });
    fast.model.reply = w.model.reply;
    const started = Date.now();
    expectRefusal(await fast.post(), 502, 'unusable_answer');
    expect(Date.now() - started).toBeLessThan(1900);
  });

  it('five failures within a minute stop model calls for 5 minutes, for every account (the brake is stage-wide)', async () => {
    const w = world();
    w.model.reply = () => Promise.reject(new CoachModelError('error', 'InternalServerException'));
    const subs = Array.from({ length: 6 }, (_, n) => `00000000-0000-4000-8000-${String(n + 1).padStart(12, '0')}`);
    for (const sub of subs) profile(w.store, sub, 'paid');
    for (const sub of subs.slice(0, 5)) expectRefusal(await w.post(espressoRequest(), sub), 502, 'unusable_answer');
    expect(w.model.calls).toHaveLength(5);
    w.model.reply = () => Promise.resolve(answered(goodAnswer()));
    expectRefusal(await w.post(espressoRequest(), subs[5]), 503, 'not_available');
    expect(w.model.calls).toHaveLength(5);
    w.advance(299);
    expectRefusal(await w.post(), 503, 'not_available');
    w.advance(1);
    expect((await w.post()).status).toBe(200);
    expect(w.model.calls).toHaveLength(6);
  });

  it('the switch is re-read within 60 seconds: off takes effect without a deploy, with no model call after it', async () => {
    let value = 'on';
    let clock = T0.getTime();
    const reader = coachSwitch({
      parameterName: '/cupmark/dev/coach-enabled',
      client: { send: () => Promise.resolve({ Parameter: { Value: value } }) },
      now: () => clock,
    });
    const w = world();
    const h = harness({ store: w.store, now: () => new Date(clock), coach: { config: testConfig(), enabled: reader, store: w.coach, model: w.model, review: reviewOff() } });
    expect((await h.call('POST', '/coach/explanations', { json: espressoRequest() })).status).toBe(200);
    value = 'off';
    clock += 60_000;
    expectRefusal(await h.call('POST', '/coach/explanations', { json: espressoRequest() }), 503, 'not_available');
    expect(w.model.calls).toHaveLength(1);
  });

  it('another account is not touched by Alice’s use', async () => {
    const w = world();
    profile(w.store, BOB_SUB, 'paid');
    await w.post();
    expect(CoachStatusSchema.parse((await w.status(BOB_SUB)).body).credits_left_this_month).toBe(500);
    expect(w.table.partition(userPk(verifiedUserId(BOB_SUB)))).toHaveLength(0);
    expect((await w.post(espressoRequest(), BOB_SUB)).status).toBe(200);
  });
});

describe('the model deadline counts from the start of the request (slow work before the call)', () => {
  function slowWorld(preWorkMs: number): { api: ReturnType<typeof createCoachApi>; model: FakeModel; table: FakeTable; deadlines: number[] } {
    const table = new FakeTable();
    const store = new FakeStore();
    profile(store, ALICE_SUB, 'paid');
    const model = new FakeModel();
    const config = testConfig();
    let clock = 0;
    const deadlines: number[] = [];
    // The profile read takes `preWorkMs` (a cold read, a slow table).
    const profiles = {
      getProfileRecord: async (user: Parameters<FakeStore['getProfileRecord']>[0]) => {
        clock += preWorkMs;
        return store.getProfileRecord(user);
      },
    };
    const api = createCoachApi({
      coach: { config, enabled: () => Promise.resolve(true), store: new CoachRepository({ client: table.client, tableName: 'cupmark-test-main', config, sleep: () => Promise.resolve() }), model, review: reviewOff() },
      profiles,
      now: () => T0,
      clock: () => clock,
      deadlineSignal: (ms) => {
        deadlines.push(ms);
        return new AbortController().signal;
      },
      log: () => undefined,
    });
    return { api, model, table, deadlines };
  }

  it('without delay the model gets the configured model timeout', async () => {
    const w = slowWorld(0);
    expect((await w.api(apiEvent('POST', '/coach/explanations', { json: espressoRequest() }))).statusCode).toBe(200);
    expect(w.deadlines).toEqual([20_000]);
  });

  it('after 15 seconds of work the model gets only what is left before the API timeout (29 s - 1 s margin - 15 s)', async () => {
    const w = slowWorld(15_000);
    expect((await w.api(apiEvent('POST', '/coach/explanations', { json: espressoRequest() }))).statusCode).toBe(200);
    expect(w.deadlines).toEqual([13_000]);
  });

  it('with too little time left the model is not called and the reservation is given back everywhere', async () => {
    const w = slowWorld(27_000);
    const result = await w.api(apiEvent('POST', '/coach/explanations', { json: espressoRequest() }));
    expect(result.statusCode).toBe(502);
    expect(JSON.parse(result.body ?? '{}')).toEqual({ code: 'unusable_answer' });
    expect(w.model.calls).toHaveLength(0);
    expect(w.table.get(userPk(ALICE), 'COACH#STATE')).toMatchObject({ monthUnits: 0, dayUnits: 0 });
    expect(w.table.get(userPk(ALICE), 'COACH#STATE')?.lock).toBeUndefined();
    expect(w.table.get('COACH_SPEND#2026-12', 'META')?.spendNano).toBe(0);
    expect(w.table.get('COACH_BRAKE', 'META')).toBeUndefined();
  });

  it('the deadline rule', () => {
    const config = testConfig();
    expect(modelDeadlineMs(config, 0)).toBe(20_000);
    expect(modelDeadlineMs(config, 8_000)).toBe(20_000);
    expect(modelDeadlineMs(config, 9_000)).toBe(19_000);
    expect(modelDeadlineMs(config, 26_000)).toBe(2_000);
    expect(modelDeadlineMs(config, 26_001)).toBeUndefined();
  });
});

describe('the log line', () => {
  it('holds the outcome, token counts and duration, never a user id, a prompt or an answer', async () => {
    const w = world();
    await w.post();
    const entry = w.h.logs.at(-1);
    expect(entry).toMatchObject({ operation: 'postCoachExplanation', status: 200, request_id: 'request-1', outcome: 'answered', input_tokens: 1200, output_tokens: 300 });
    expect(typeof entry?.duration_ms).toBe('number');
    expect(Object.keys(entry ?? {}).sort()).toEqual(['attempts', 'duration_ms', 'input_tokens', 'operation', 'outcome', 'output_tokens', 'request_id', 'status']);
  });

  it('all output of the coach function, on success and every failure, holds no prompt, answer or user id', async () => {
    const table = new FakeTable();
    const store = new FakeStore();
    profile(store, ALICE_SUB, 'paid');
    const model = new FakeModel();
    const config = testConfig();
    const coachStore = new CoachRepository({ client: table.client, tableName: 'cupmark-test-main', config, sleep: () => Promise.resolve() });
    let clock = T0.getTime();
    // The default logger (console.log) is used: everything it writes is captured.
    const api = createCoachApi({ coach: { config, enabled: () => Promise.resolve(true), store: coachStore, model, review: reviewOff() }, profiles: store, now: () => new Date(clock) });
    const event = (): ReturnType<typeof apiEvent> => apiEvent('POST', '/coach/explanations', { json: espressoRequest() });
    let prompt = '';
    model.reply = (request) => {
      prompt = request.user;
      return Promise.resolve(answered(goodAnswer()));
    };
    const output = await captureOutput(async () => {
      await api(event());
      clock += 11_000;
      model.reply = () => Promise.resolve(answered(goodAnswer({ text: `${GOOD_TEXT_EN} See https://example.invalid` })));
      await api(event());
      clock += 200_000;
      model.reply = (request) => Promise.reject(new Error(`echo of ${request.user}`));
      await api(event());
      clock += 11_000;
      model.reply = (request) => Promise.reject(new CoachModelError('error', request.user));
      await api(event());
      clock += 11_000;
      table.failWith = 'InternalServerError';
      await api(event());
      await api(apiEvent('GET', '/coach/status'));
    });
    expect(prompt).not.toBe('');
    expect(output).toContain('"operation":"postCoachExplanation"');
    expect(output).not.toContain(ALICE_SUB);
    expect(output).not.toContain(GOOD_TEXT_EN);
    expect(output).not.toContain('Your shot');
    for (const line of prompt.split('\n').filter((l) => l.length > 8)) expect(output).not.toContain(line);
    expect(output).not.toContain('echo of');
    const lines = output.split('\n').filter((line) => line.startsWith('{')).map((line) => JSON.parse(line) as CoachLogEntry);
    expect(lines.map((line) => [line.status, line.outcome])).toEqual([
      [200, 'answered'],
      [502, 'unusable_answer'],
      [502, 'unusable_answer'],
      [502, 'unusable_answer'],
      [500, undefined],
      [500, undefined],
    ]);
  });
});

describe('GET /coach/status', () => {
  it('reflects the switch, the brake, the global cap, the entitlement and the credits; consent is not needed', async () => {
    const w = world();
    profile(w.store, ALICE_SUB, 'paid', {});
    expect((await w.status()).body).toEqual({ available: true, credits_left_this_month: 500, credits_allowance_this_month: 500 });
    w.setSwitch(false);
    expect(CoachStatusSchema.parse((await w.status()).body).available).toBe(false);
    w.setSwitch(true);
    for (let n = 0; n < 5; n += 1) await w.coach.recordFailure(T0);
    expect(CoachStatusSchema.parse((await w.status()).body).available).toBe(false);
    w.advance(300);
    expect(CoachStatusSchema.parse((await w.status()).body).available).toBe(true);
    w.table.put({ pk: 'COACH_SPEND#2026-12', sk: 'META', type: 'COACH_SPEND', spendNano: 2_000_000_000, expires_at: 1 });
    const capped = await w.status();
    expect(capped.body).toEqual({ available: false, credits_left_this_month: 500, credits_allowance_this_month: 500 });
    expect(capped.result.headers?.['cache-control']).toBe('no-store');
  });

  it('shows the credits left after use, and 150 in the trial', async () => {
    const w = world({ access: 'trial' });
    await w.post();
    expect((await w.status()).body).toEqual({ available: true, credits_left_this_month: 147, credits_allowance_this_month: 150 });
  });

  it('a free or expired account gets 403 not_entitled', async () => {
    for (const access of ['free', 'expired'] as const) {
      const w = world({ access });
      expectRefusal(await w.status(), 403, 'not_entitled');
    }
  });

  it('a query or a body is 400; no token is 401; without a coach configuration 500', async () => {
    const w = world();
    expect((await w.h.call('GET', '/coach/status', { query: 'sub=x' })).status).toBe(400);
    expect((await w.h.call('GET', '/coach/status', { json: {} })).status).toBe(400);
    expect((await w.h.call('GET', '/coach/status', { sub: null })).status).toBe(401);
    expect((await world({ coachAbsent: true }).status()).status).toBe(500);
  });
});

describe('the coach function', () => {
  it('serves only the two coach routes', async () => {
    const w = world();
    const logs: CoachLogEntry[] = [];
    const api = createCoachApi({ coach: { config: testConfig(), enabled: () => Promise.resolve(true), store: w.coach, model: w.model, review: reviewOff() }, profiles: w.store, now: () => T0, log: (entry) => logs.push(entry) });
    expect((await api(apiEvent('GET', '/profile'))).statusCode).toBe(404);
    expect((await api(apiEvent('GET', '/coach/explanations'))).statusCode).toBe(404);
    expect((await api(apiEvent('POST', '/coach/explanations', { sub: null, json: espressoRequest() }))).statusCode).toBe(401);
    expect((await api(apiEvent('GET', '/coach/status'))).statusCode).toBe(200);
    expect((await api(apiEvent('POST', '/coach/explanations', { json: espressoRequest() }))).statusCode).toBe(200);
    expect(logs.map((entry) => [entry.operation, entry.status])).toEqual([
      ['unknown', 404],
      ['unknown', 404],
      ['postCoachExplanation', 401],
      ['getCoachStatus', 200],
      ['postCoachExplanation', 200],
    ]);
  });
});

describe('the profile flags (ADR 0078 point 10, addendum section 7)', () => {
  const PROFILE = { locale: 'en', consent: { contribute_to_aggregates: true } };

  it('PUT /profile without ai_coach or coach_review keeps the stored values', async () => {
    const w = world();
    expect((await w.h.call('PUT', '/profile', { json: { ...PROFILE, consent: { contribute_to_aggregates: true, ai_coach: true, coach_review: true } } })).status).toBe(200);
    const kept = await w.h.call('PUT', '/profile', { json: { locale: 'de', consent: { contribute_to_aggregates: false } } });
    expect(kept.body).toEqual({ locale: 'de', consent: { contribute_to_aggregates: false, ai_coach: true, coach_review: true, contribute_shelf_statistics: false, contribute_roaster_talks: false, offers: false } });
    expect((await w.h.call('GET', '/profile')).body).toMatchObject({ consent: { contribute_to_aggregates: false, ai_coach: true, coach_review: true } });
    expect((await w.post()).status).toBe(200);
  });

  it('withdrawing the coach consent stops the next request', async () => {
    const w = world();
    expect((await w.h.call('PUT', '/profile', { json: { ...PROFILE, consent: { contribute_to_aggregates: true, ai_coach: false } } })).status).toBe(200);
    expectRefusal(await w.post(), 403, 'no_consent');
  });

  it('coach_review set to false deletes the review records; true or absent does not', async () => {
    const review = new FakeReviewRecords();
    const deleted = review.deleted;
    const w = world({ coachReview: review });
    await w.h.call('PUT', '/profile', { json: { ...PROFILE, consent: { contribute_to_aggregates: true, coach_review: true } } });
    await w.h.call('PUT', '/profile', { json: PROFILE });
    expect(deleted).toEqual([]);
    expect((await w.h.call('PUT', '/profile', { json: { ...PROFILE, consent: { contribute_to_aggregates: true, coach_review: false } } })).status).toBe(200);
    expect(deleted).toEqual([ALICE_SUB]);
  });

  it('a failed deletion of the review records is 500 (the app writes again), the flag stays false', async () => {
    const w = world({ coachReview: { record: () => Promise.resolve(false), deleteAllOf: () => Promise.reject(new Error('down')) } });
    const response = await w.h.call('PUT', '/profile', { json: { ...PROFILE, consent: { contribute_to_aggregates: true, coach_review: false } } });
    expect(response.status).toBe(500);
    expect(w.store.profiles.get(userPk(ALICE))?.consent.coach_review).toBe(false);
  });

  it('the export holds both flags (not any record)', async () => {
    const w = world();
    await w.h.call('PUT', '/profile', { json: { ...PROFILE, consent: { contribute_to_aggregates: true, ai_coach: true, coach_review: false } } });
    await w.post();
    const csv = String((await w.h.call('GET', '/export')).body);
    const [header, profileRow] = csv.split('\r\n');
    const columns = (header ?? '').split(',').map((cell) => cell.replace(/"/g, ''));
    const cells = (profileRow ?? '').split(',').map((cell) => cell.replace(/"/g, ''));
    expect(cells[columns.indexOf('ai_coach')]).toBe('true');
    expect(cells[columns.indexOf('coach_review')]).toBe('false');
    expect(csv).not.toContain('Your shot');
  });
});
