// POST /coach/ratings (ADR 0117): the reason check, the daily limit, the closed
// switch, logs that never hold the reason, export and the separation between
// users (account deletion: account.test.ts).
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ApiDependencies } from '../../src/api/router.ts';
import { ACTIVE_COACH_PROFILE_ID } from '../../src/coach/model-setting.ts';
import { EXPORT_CSV_COLUMNS } from '../../src/generated/export.ts';
import { userPk } from '../../src/repository/index.ts';
import { verifiedUserId } from '../events.ts';
import { FakeStore } from './fake-store.ts';
import { ALICE_SUB, BOB_SUB, harness } from './helpers.ts';
import type { Harness } from './helpers.ts';

const REASON_MARKER = 'zq-rating-marker-5512';

function setup(overrides: Partial<Omit<ApiDependencies, 'store'>> = {}, iso = '2026-12-24T23:59:00.000Z'): Harness & { clock: { now: Date } } {
  const store = new FakeStore();
  store.now = new Date(iso);
  const clock = { now: store.now };
  const h = harness({
    store,
    now: () => store.now,
    coachRating: { enabled: () => Promise.resolve(true), modelId: ACTIVE_COACH_PROFILE_ID },
    ...overrides,
  });
  return { ...h, clock };
}

const body = (overrides: Record<string, unknown> = {}): Record<string, unknown> => ({
  vocabulary_version: 5,
  surface: 'brew_guide',
  rating: 'not_helpful',
  method: 'v60',
  reason: `${REASON_MARKER} too vague`,
  ...overrides,
});

const items = (h: Harness) => [...h.store.coachRatingItems.entries()];

afterEach(() => {
  vi.restoreAllMocks();
});

describe('POST /coach/ratings', () => {
  it('stores the rating under the token’s user with the model id and the day, and answers 204 with no body', async () => {
    const h = setup();
    const response = await h.call('POST', '/coach/ratings', { json: body({ reason: `  \n${REASON_MARKER} line one\nline two \n` }) });
    expect(response.status).toBe(204);
    expect(response.result.body).toBeUndefined();
    const [key, item] = items(h)[0] ?? [];
    expect(key?.startsWith(`${userPk(verifiedUserId(ALICE_SUB))}|COACH_RATING#`)).toBe(true);
    expect(item).toEqual({
      vocabularyVersion: 5,
      surface: 'brew_guide',
      rating: 'not_helpful',
      method: 'v60',
      reason: `${REASON_MARKER} line one\nline two`,
      modelId: ACTIVE_COACH_PROFILE_ID,
      day: '2026-12-24',
      expiresAt: Date.UTC(2027, 11, 24) / 1000,
    });
  });

  it('needs neither a profile, the paid tier nor the AI-terms answer; method and reason are optional', async () => {
    const h = setup();
    expect((await h.call('POST', '/coach/ratings', { json: { vocabulary_version: 5, surface: 'shop', rating: 'helpful' } })).status).toBe(204);
    expect((await h.call('POST', '/coach/ratings', { json: { vocabulary_version: 5, surface: 'explain', rating: 'not_helpful' } })).status).toBe(204);
    expect(items(h)).toHaveLength(2);
    expect(items(h)[0]?.[1].reason).toBeUndefined();
  });

  it.each([
    ['empty', ''],
    ['only spaces and newlines', ' \n \n '],
    ['a tab', 'a\tb'],
    ['a carriage return', 'a\r\nb'],
    ['a NUL', 'a\u0000b'],
    ['a C1 control', 'a\u0085b'],
    ['a line separator', 'a b'],
    ['a bidi override', 'a‮b'],
    ['a noncharacter', 'a￿b'],
    ['a supplementary noncharacter', 'a\u{1fffe}b'],
    ['301 characters', 'x'.repeat(301)],
  ])('a reason that is %s is 400 and nothing is stored', async (_name, reason) => {
    const h = setup();
    expect((await h.call('POST', '/coach/ratings', { json: body({ reason }) })).status).toBe(400);
    expect(h.store.calls).toEqual([]);
  });

  it('a lone surrogate sent as a JSON escape is 400; a pair is accepted', async () => {
    const h = setup();
    const raw = (escape: string): string => `{"vocabulary_version":5,"surface":"shop","rating":"not_helpful","reason":"a${escape}b"}`;
    for (const escape of ['\\ud800', '\\udc00']) expect((await h.call('POST', '/coach/ratings', { body: raw(escape) })).status).toBe(400);
    expect(h.store.calls).toEqual([]);
    expect((await h.call('POST', '/coach/ratings', { body: raw('\\ud83d\\ude00') })).status).toBe(204);
  });

  it('300 code points are accepted', async () => {
    const h = setup();
    expect((await h.call('POST', '/coach/ratings', { json: body({ reason: '😀'.repeat(300) }) })).status).toBe(204);
  });

  it.each([
    ['a user id', { user_id: BOB_SUB }],
    ['an answer id', { answer_id: 'x' }],
    ['a model id', { model_id: 'x' }],
    ['a reason with helpful', { rating: 'helpful' }],
    ['an unknown surface', { surface: 'chat' }],
    ['an unknown rating', { rating: 'bad' }],
    ['an unknown method', { method: 'kettle' }],
    ['an unknown vocabulary version', { vocabulary_version: 99 }],
    ['no surface', { surface: undefined }],
  ])('%s is 400', async (_name, overrides) => {
    const h = setup();
    expect((await h.call('POST', '/coach/ratings', { json: body(overrides) })).status).toBe(400);
    expect(h.store.calls).toEqual([]);
  });

  it('a query is 400 and a request without a token is 401', async () => {
    const h = setup();
    expect((await h.call('POST', '/coach/ratings', { json: body(), query: `user_id=${BOB_SUB}` })).status).toBe(400);
    expect((await h.call('POST', '/coach/ratings', { json: body(), sub: null })).status).toBe(401);
    expect(h.store.calls).toEqual([]);
  });

  it('the 11th rating of a UTC day is 429 with Retry-After and writes nothing; the next day and another user are open', async () => {
    const h = setup();
    for (let n = 0; n < 10; n += 1) expect((await h.call('POST', '/coach/ratings', { json: body() })).status).toBe(204);
    const refused = await h.call('POST', '/coach/ratings', { json: body() });
    expect(refused.status).toBe(429);
    expect(refused.result.headers?.['retry-after']).toBe('60');
    expect(items(h)).toHaveLength(10);
    expect((await h.call('POST', '/coach/ratings', { json: body(), sub: BOB_SUB })).status).toBe(204);
    h.store.now = new Date('2026-12-25T00:00:00.000Z');
    expect((await h.call('POST', '/coach/ratings', { json: body() })).status).toBe(204);
  });

  it.each([
    ['off', { coachRating: { enabled: () => Promise.resolve(false), modelId: ACTIVE_COACH_PROFILE_ID } }],
    ['not set up', { coachRating: undefined }],
  ])('a switch that is %s is 503 with nothing written', async (_name, overrides) => {
    const h = setup(overrides as Partial<ApiDependencies>);
    const response = await h.call('POST', '/coach/ratings', { json: body() });
    expect(response.status).toBe(503);
    expect(response.result.body).toBeUndefined();
    expect(h.store.calls).toEqual([]);
  });

  it('a deleted account is 401 and nothing is written', async () => {
    const h = setup();
    await h.store.markAccountDeleted(verifiedUserId(ALICE_SUB));
    expect((await h.call('POST', '/coach/ratings', { json: body() })).status).toBe(401);
    expect(items(h)).toEqual([]);
  });

  it('logs never hold the reason, the rating, the surface or the user, on success, refusal and failure', async () => {
    const lines: string[] = [];
    for (const level of ['log', 'info', 'warn', 'error', 'debug'] as const) {
      vi.spyOn(console, level).mockImplementation((...args: unknown[]) => {
        lines.push(args.map(String).join(' '));
      });
    }
    const h = setup();
    await h.call('POST', '/coach/ratings', { json: body() });
    await h.call('POST', '/coach/ratings', { json: body({ reason: `${REASON_MARKER}\u0000` }) });
    await h.call('POST', '/coach/ratings', { json: body({ rating: 'helpful' }) });
    await h.call('POST', '/coach/ratings', { body: `{"reason":"${REASON_MARKER}` });
    for (let n = 0; n < 10; n += 1) await h.call('POST', '/coach/ratings', { json: body() });
    h.store.createCoachRating = () => Promise.reject(new Error(REASON_MARKER));
    expect((await h.call('POST', '/coach/ratings', { json: body() })).status).toBe(500);
    const logged = lines.join('\n') + JSON.stringify(h.logs);
    expect(h.logs.length).toBeGreaterThan(10);
    for (const marker of [REASON_MARKER, ALICE_SUB, 'not_helpful', 'brew_guide', 'v60']) expect(logged).not.toContain(marker);
  });
});

describe('the rating in GET /export', () => {
  const cell = (row: string, name: (typeof EXPORT_CSV_COLUMNS)[number]): string => row.slice(1, -1).split('","')[EXPORT_CSV_COLUMNS.indexOf(name)] ?? '';
  const rows = async (h: Harness, sub = ALICE_SUB): Promise<string[]> => {
    const response = await h.call('GET', '/export', { sub });
    expect(response.status).toBe(200);
    return String(response.body).split('\r\n').filter((row) => row.startsWith('"coach_rating"'));
  };

  it('holds the caller’s own rows: the day only, the reason in message with formula quoting, no model id', async () => {
    const h = setup();
    await h.call('POST', '/coach/ratings', { json: body({ reason: '=HYPERLINK(1) said "no"' }) });
    await h.call('POST', '/coach/ratings', { json: { vocabulary_version: 5, surface: 'shop', rating: 'helpful' } });
    await h.call('POST', '/coach/ratings', { sub: BOB_SUB, json: body() });
    const [first = '', second = '', ...more] = await rows(h);
    expect(more).toEqual([]);
    expect(cell(first, 'created_at')).toBe('2026-12-24');
    expect(cell(first, 'vocabulary_version')).toBe('5');
    expect(cell(first, 'coach_surface')).toBe('brew_guide');
    expect(cell(first, 'coach_rating')).toBe('not_helpful');
    expect(cell(first, 'method')).toBe('v60');
    expect(cell(first, 'message')).toBe('\'=HYPERLINK(1) said ""no""');
    expect(cell(second, 'message')).toBe('');
    expect(`${first}${second}`).not.toContain(ACTIVE_COACH_PROFILE_ID);
    expect(`${first}${second}`).not.toContain(REASON_MARKER);
  });

  it('leaves expired rows out', async () => {
    const h = setup();
    await h.call('POST', '/coach/ratings', { json: body() });
    h.store.now = new Date('2027-12-24T00:00:00.000Z');
    expect(await rows(h)).toEqual([]);
  });
});
