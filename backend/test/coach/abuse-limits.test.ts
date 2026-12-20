// Abuse of the limits: a person (or a script) that sends requests as fast as it can, and a person who tries
// to spend another person's credits. A burst meets the one-at-a-time lock, the spacing, the short window and
// the day limit; a refused or dropped request costs no credits; the user id is the token's subject and
// nothing the request says. Real coach repository on an in-memory table, fake model, no cost.
import { describe, expect, it } from 'vitest';
import { CoachErrorSchema, CoachStatusSchema } from '../../src/generated/contract.ts';
import { apiEvent, ALICE_SUB, BOB_SUB } from '../api/helpers.ts';
import { CoachModelError } from '../../src/coach/model-client.ts';
import { DIALIN_PATH, SHOP_PATH, abuseWorld, fullShopRequest, profile, shopReply } from './abuse-support.ts';
import type { AbuseWorld, Json } from './abuse-support.ts';
import { espressoRequest, goodAnswer } from './support.ts';

const dialin = (): Json => espressoRequest() as unknown as Json;
const shop = (): Json => fullShopRequest() as unknown as Json;

/** One answer of 3 credits at the input bound's size (the same as the route tests). */
function answering(w: AbuseWorld, inputTokens = 1500, outputTokens = 300): void {
  w.model.reply = (request) =>
    Promise.resolve({ text: request.user.startsWith('BAGS') ? shopReply([2, 4, 1, 3]) : goodAnswer(), stopReason: 'end_turn', usage: { inputTokens, outputTokens } });
}

async function status(w: AbuseWorld, sub: string = ALICE_SUB): Promise<{ left: number; allowance: number }> {
  const result = await w.api(apiEvent('GET', '/coach/status', { sub }));
  expect(result.statusCode).toBe(200);
  const body = CoachStatusSchema.parse(JSON.parse(result.body ?? '{}'));
  return { left: body.credits_left_this_month, allowance: body.credits_allowance_this_month };
}

const codeOf = (body: unknown): string => CoachErrorSchema.parse(body).code;

describe('a burst of requests meets the lock, the spacing, the short window and the day limit', () => {
  it('ten requests at the same moment: one is answered, nine are busy, one model call, one charge', async () => {
    const w = abuseWorld();
    answering(w);
    const before = await status(w);
    const responses = await Promise.all(Array.from({ length: 10 }, () => w.call(DIALIN_PATH, dialin())));
    expect(responses.filter((r) => r.status === 200)).toHaveLength(1);
    const refused = responses.filter((r) => r.status !== 200);
    expect(refused).toHaveLength(9);
    for (const r of refused) {
      expect(r.status).toBe(409);
      expect(codeOf(r.body)).toBe('busy');
    }
    expect(w.model.calls).toHaveLength(1);
    const after = await status(w);
    expect(before.left - after.left).toBe(3);
  });

  it('the two routes share the one lock: a dial-in request and four shop requests at once, one model call', async () => {
    const w = abuseWorld();
    answering(w);
    const responses = await Promise.all([w.call(DIALIN_PATH, dialin()), ...Array.from({ length: 4 }, () => w.call(SHOP_PATH, shop()))]);
    expect(responses.filter((r) => r.status === 200)).toHaveLength(1);
    expect(responses.filter((r) => r.status === 409)).toHaveLength(4);
    expect(w.model.calls).toHaveLength(1);
  });

  it('two people each in a burst: each gets one answer, neither blocks the other', async () => {
    const w = abuseWorld();
    profile(w.store, BOB_SUB, 'paid');
    answering(w);
    const responses = await Promise.all([
      ...Array.from({ length: 5 }, () => w.call(DIALIN_PATH, dialin(), { sub: ALICE_SUB })),
      ...Array.from({ length: 5 }, () => w.call(DIALIN_PATH, dialin(), { sub: BOB_SUB })),
    ]);
    expect(responses.slice(0, 5).filter((r) => r.status === 200)).toHaveLength(1);
    expect(responses.slice(5).filter((r) => r.status === 200)).toHaveLength(1);
    expect(w.model.calls).toHaveLength(2);
  });

  it('a finished request is followed by the 10 second spacing: busy with the wait, no model call, no charge', async () => {
    const w = abuseWorld();
    answering(w);
    expect((await w.call(DIALIN_PATH, dialin())).status).toBe(200);
    const items = w.coachItems();
    const left = await status(w);
    for (const seconds of [0, 1, 2, 3]) {
      w.advance(seconds === 0 ? 0 : 1);
      const refused = await w.call(DIALIN_PATH, dialin());
      expect(refused.status).toBe(409);
      expect(codeOf(refused.body)).toBe('busy');
      expect(CoachErrorSchema.parse(refused.body).retry_after_seconds).toBeGreaterThan(0);
    }
    expect(w.model.calls).toHaveLength(1);
    expect(w.coachItems()).toBe(items);
    expect(await status(w)).toEqual(left);
  });

  it('a fast script spaced at the minimum meets the 3-minute window after two answers and the model is not called again', async () => {
    const w = abuseWorld();
    answering(w);
    const codes: string[] = [];
    for (let n = 0; n < 12; n += 1) {
      const response = await w.call(n % 2 === 0 ? DIALIN_PATH : SHOP_PATH, n % 2 === 0 ? dialin() : shop());
      codes.push(response.status === 200 ? 'ok' : codeOf(response.body));
      w.advance(10);
    }
    expect(codes.slice(0, 2)).toEqual(['ok', 'ok']);
    expect(codes.slice(2).every((code) => code === 'short_window_limit' || code === 'ok')).toBe(true);
    // Never more than the window's 6 credits in any 180 seconds: at 3 credits an answer, never more than two in a row.
    expect(codes.indexOf('short_window_limit')).toBe(2);
    expect(w.model.calls.length).toBeLessThanOrEqual(4);
    expect(w.model.calls.length).toBe(codes.filter((code) => code === 'ok').length);
  });

  it('refused by the window: no model call, nothing written, credits unchanged', async () => {
    const w = abuseWorld();
    answering(w);
    await w.call(DIALIN_PATH, dialin());
    w.advance(10);
    await w.call(SHOP_PATH, shop());
    w.advance(10);
    const items = w.coachItems();
    const left = await status(w);
    const calls = w.model.calls.length;
    for (let n = 0; n < 5; n += 1) {
      const refused = await w.call(n % 2 === 0 ? DIALIN_PATH : SHOP_PATH, n % 2 === 0 ? dialin() : shop());
      expect(refused.status).toBe(429);
      expect(codeOf(refused.body)).toBe('short_window_limit');
      expect(CoachErrorSchema.parse(refused.body).retry_after_seconds).toBeGreaterThan(0);
      w.advance(1);
    }
    expect(w.model.calls).toHaveLength(calls);
    expect(w.coachItems()).toBe(items);
    expect(await status(w)).toEqual(left);
  });

  it('the day limit: a script that waits out every window is stopped at 20 answers (60 credits) with day_limit, and costs nothing after', async () => {
    const w = abuseWorld();
    answering(w);
    let answered = 0;
    let last: { status: number; body: unknown } = { status: 0, body: undefined };
    for (let n = 0; n < 40 && w.now().getUTCDate() === 20; n += 1) {
      last = await w.call(n % 2 === 0 ? DIALIN_PATH : SHOP_PATH, n % 2 === 0 ? dialin() : shop());
      if (last.status !== 200) break;
      answered += 1;
      w.advance(181);
    }
    expect(answered).toBe(20);
    expect(last.status).toBe(429);
    expect(codeOf(last.body)).toBe('day_limit');
    expect(CoachErrorSchema.parse(last.body).retry_after_seconds).toBeGreaterThan(0);
    expect(w.model.calls).toHaveLength(20);
    const items = w.coachItems();
    const left = await status(w);
    for (let n = 0; n < 5; n += 1) {
      w.advance(181);
      const refused = await w.call(DIALIN_PATH, dialin());
      expect(codeOf(refused.body)).toBe('day_limit');
    }
    expect(w.model.calls).toHaveLength(20);
    expect(w.coachItems()).toBe(items);
    expect(await status(w)).toEqual(left);
  });
});

describe('refused or dropped requests cost no credits', () => {
  it('a bad request, a missing consent, a free account and a refused lock leave the credits exactly as they were', async () => {
    const w = abuseWorld();
    answering(w);
    await w.call(DIALIN_PATH, dialin());
    const left = await status(w);
    const items = w.coachItems();
    w.advance(1);
    expect((await w.call(DIALIN_PATH, { ...(dialin() as Record<string, Json>), question: 'what is the capital of France' })).status).toBe(400);
    expect((await w.call(SHOP_PATH, { candidates: 'x' })).status).toBe(400);
    expect((await w.call(DIALIN_PATH, dialin())).status).toBe(409);
    profile(w.store, ALICE_SUB, 'paid', { ai_coach: false });
    expect((await w.call(DIALIN_PATH, dialin())).status).toBe(403);
    profile(w.store, ALICE_SUB, 'free');
    expect((await w.call(DIALIN_PATH, dialin())).status).toBe(403);
    expect(w.coachItems()).toBe(items);
    expect(w.model.calls).toHaveLength(1);
    profile(w.store, ALICE_SUB, 'paid');
    expect(await status(w)).toEqual(left);
  });

  it('a model that fails or answers off the form is not charged to the month, and a flood of such requests cannot go on: the windows still count them', async () => {
    const w = abuseWorld();
    const before = await status(w);
    const outcomes: number[] = [];
    // Each answer is unusable: a model that wandered off the answer form.
    w.model.reply = () => Promise.resolve({ text: 'The capital of France is Paris.', stopReason: 'end_turn', usage: { inputTokens: 1500, outputTokens: 300 } });
    for (let n = 0; n < 6; n += 1) {
      outcomes.push((await w.call(DIALIN_PATH, dialin())).status);
      w.advance(10);
    }
    expect(outcomes[0]).toBe(502);
    // The month shows no charge for any of them.
    expect(await status(w)).toEqual(before);
    // The windows count the calls anyway, so the flood is stopped before the model is called six times.
    expect(outcomes).toContain(429);
    expect(w.model.calls.length).toBeLessThan(6);
  });

  it('a model that is down: calls are released and not charged, and five failures within a minute stop model calls for everyone', async () => {
    const w = abuseWorld();
    const subs = Array.from({ length: 5 }, (_, n) => `00000000-0000-4000-8000-${String(n + 1).padStart(12, '0')}`);
    for (const sub of subs) profile(w.store, sub, 'paid');
    w.model.reply = () => Promise.reject(new CoachModelError('error', 'down'));
    const before = await status(w, subs[0]);
    for (const sub of subs) expect((await w.call(DIALIN_PATH, dialin(), { sub })).status).toBe(502);
    expect(w.model.calls).toHaveLength(5);
    expect(await status(w, subs[0])).toEqual(before);
    // The brake holds for Alice too, who never failed: no model call.
    const refused = await w.call(DIALIN_PATH, dialin(), { sub: ALICE_SUB });
    expect(refused.status).toBe(503);
    expect(codeOf(refused.body)).toBe('not_available');
    expect(w.model.calls).toHaveLength(5);
  });
});

describe('one person cannot use another person’s credits, lock or session', () => {
  const OTHERS = [
    ['user_id', BOB_SUB],
    ['userId', BOB_SUB],
    ['sub', BOB_SUB],
    ['account', BOB_SUB],
    ['owner', `USER#${BOB_SUB}`],
  ] as const;

  it.each(['dialin', 'shop'] as const)('a body field that names another person is refused (%s): 400, nothing charged to either', async (route) => {
    const w = abuseWorld();
    profile(w.store, BOB_SUB, 'paid');
    answering(w);
    for (const [key, value] of OTHERS) {
      const body = { ...((route === 'dialin' ? dialin() : shop()) as Record<string, Json>), [key]: value };
      const response = await w.call(route === 'dialin' ? DIALIN_PATH : SHOP_PATH, body);
      expect(response.status, key).toBe(400);
    }
    expect(w.model.calls).toHaveLength(0);
    expect(w.coachItems()).toBe('[]');
    expect(w.records.recorded).toHaveLength(0);
  });

  it('the path, the query and the headers cannot name another person: a path with an id is not a route, a query is refused, headers are ignored', async () => {
    const w = abuseWorld();
    profile(w.store, BOB_SUB, 'paid');
    answering(w);
    expect((await w.api(apiEvent('POST', `${DIALIN_PATH}/${BOB_SUB}`, { json: dialin() }))).statusCode).toBe(404);
    expect((await w.api(apiEvent('POST', `/coach/${BOB_SUB}/explanations`, { json: dialin() }))).statusCode).toBe(404);
    expect((await w.call(DIALIN_PATH, dialin(), { query: `user_id=${BOB_SUB}` })).status).toBe(400);
    expect((await w.call(DIALIN_PATH, dialin(), { query: `sub=${BOB_SUB}` })).status).toBe(400);
    expect(w.coachItems()).toBe('[]');
    // Headers that look like a user id are not read: the request is Alice's and only Alice is charged.
    const response = await w.call(DIALIN_PATH, dialin(), { headers: { 'x-user-id': BOB_SUB, 'x-amzn-oidc-subject': BOB_SUB, authorization: `Bearer ${BOB_SUB}` } });
    expect(response.status).toBe(200);
    expect(w.coachItems()).toContain(ALICE_SUB);
    expect(w.coachItems()).not.toContain(BOB_SUB);
    expect(await status(w, BOB_SUB)).toEqual({ left: 500, allowance: 500 });
  });

  it('no token subject is 401, a malformed one is 401, and neither charges or reads anyone', async () => {
    const w = abuseWorld();
    answering(w);
    expect((await w.call(DIALIN_PATH, dialin(), { sub: null })).status).toBe(401);
    for (const sub of [BOB_SUB.toUpperCase(), `USER#${BOB_SUB}`, '', 'bob', `${BOB_SUB}#x`]) {
      expect((await w.call(DIALIN_PATH, dialin(), { sub })).status, sub).toBe(401);
    }
    expect(w.model.calls).toHaveLength(0);
    expect(w.coachItems()).toBe('[]');
  });

  it('a person’s use, lock and limits do not touch another person’s: Alice at her limits, Bob still gets his answer and his own credits', async () => {
    const w = abuseWorld();
    profile(w.store, BOB_SUB, 'trial');
    answering(w);
    await w.call(DIALIN_PATH, dialin());
    w.advance(10);
    await w.call(SHOP_PATH, shop());
    w.advance(10);
    expect(codeOf((await w.call(DIALIN_PATH, dialin())).body)).toBe('short_window_limit');
    expect(await status(w, BOB_SUB)).toEqual({ left: 150, allowance: 150 });
    const bob = await w.call(DIALIN_PATH, dialin(), { sub: BOB_SUB });
    expect(bob.status).toBe(200);
    // The 150 of the trial, 3 credits used; Alice's 500 are not Bob's.
    expect(await status(w, BOB_SUB)).toEqual({ left: 147, allowance: 150 });
    expect((await status(w, ALICE_SUB)).allowance).toBe(500);
    // Bob's request left no mark on Alice's state and the other way round.
    const items = [...w.table.items.values()].filter((item) => String(item.sk).includes('COACH'));
    expect(items.some((item) => String(item.pk).includes(BOB_SUB))).toBe(true);
    expect(items.some((item) => String(item.pk).includes(ALICE_SUB))).toBe(true);
  });

  it('a person in flight does not hold another person’s lock', async () => {
    const w = abuseWorld();
    profile(w.store, BOB_SUB, 'paid');
    let release: () => void = () => undefined;
    w.model.reply = (request) =>
      new Promise((resolve) => {
        release = () => { resolve({ text: request.user.startsWith('BAGS') ? shopReply([2, 4, 1, 3]) : goodAnswer(), stopReason: 'end_turn', usage: { inputTokens: 1200, outputTokens: 300 } }); };
      });
    const alice = w.call(DIALIN_PATH, dialin(), { sub: ALICE_SUB });
    for (let i = 0; i < 200 && w.model.calls.length < 1; i += 1) await new Promise((resolve) => setTimeout(resolve, 5));
    // Alice is in flight: her second request is busy.
    expect(codeOf((await w.call(DIALIN_PATH, dialin(), { sub: ALICE_SUB })).body)).toBe('busy');
    release();
    expect((await alice).status).toBe(200);
  });

  it('the session record of the review belongs to the person of the token only', async () => {
    const w = abuseWorld({ reviewOn: true });
    profile(w.store, BOB_SUB, 'paid', { ai_coach: true, coach_review: false });
    answering(w);
    expect((await w.call(DIALIN_PATH, dialin(), { sub: BOB_SUB })).status).toBe(200);
    // Bob did not switch the review on: nothing is kept for him, whatever Alice's flag is.
    expect(w.records.recorded).toHaveLength(0);
    w.advance(10);
    expect((await w.call(DIALIN_PATH, dialin(), { sub: ALICE_SUB })).status).toBe(200);
    expect(w.records.recorded).toHaveLength(1);
    expect(w.records.recorded[0]?.user).toBe(ALICE_SUB);
    // A body that names Bob as the owner of the record is refused and keeps nothing.
    w.advance(200);
    expect((await w.call(DIALIN_PATH, { ...(dialin() as Record<string, Json>), user_id: BOB_SUB }, { sub: ALICE_SUB })).status).toBe(400);
    expect(w.records.recorded).toHaveLength(1);
    // The shop route keeps no session record at all.
    w.advance(200);
    expect((await w.call(SHOP_PATH, shop(), { sub: ALICE_SUB })).status).toBe(200);
    expect(w.records.recorded).toHaveLength(1);
  });
});
