// POST /feedback (M4-T14, ADR 0043): validation of the one free-text field,
// the per-user daily limit across the UTC day boundary, write-only behaviour,
// logs that never hold the message, and isolation between users.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createApi } from '../../src/api/router.ts';
import { cleanMessage, feedbackLimitFromEnv, retryAfterSeconds } from '../../src/api/feedback.ts';
import { userPk } from '../../src/repository/index.ts';
import { verifiedUserId } from '../events.ts';
import { FakeStore } from './fake-store.ts';
import { ALICE_SUB, BOB_SUB, apiEvent, harness } from './helpers.ts';
import type { RequestOptions } from './helpers.ts';
import { FakeReviewRecords } from '../coach/fake-review.ts';
import { contributorDeps } from './contributor-support.ts';

/** A marker that would show if the message reached a log. */
const SECRET = 'zq-feedback-marker-7731';

function body(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return { vocabulary_version: 5, topic: 'wish', satisfaction: 4, app_version: '1.2.3', message: `${SECRET} please add more`, ...overrides };
}

function at(iso: string): { store: FakeStore; now: () => Date } {
  const store = new FakeStore();
  store.now = new Date(iso);
  return { store, now: () => store.now };
}

describe('POST /feedback', () => {
  it('stores one item for the caller with the trimmed message and answers 204 with no body', async () => {
    const h = harness();
    const response = await h.call('POST', '/feedback', { json: body({ message: `  \n ${SECRET} line one\nline two \n ` }) });
    expect(response.status).toBe(204);
    expect(response.result.body).toBeUndefined();
    const entries = [...h.store.feedbackItems];
    expect(entries).toHaveLength(1);
    const id = entries[0]?.[0] ?? '';
    const item = entries[0]?.[1];
    expect(id.startsWith(`${userPk(verifiedUserId(ALICE_SUB))}|FEEDBACK#`)).toBe(true);
    expect(item).toMatchObject({ topic: 'wish', satisfaction: 4, appVersion: '1.2.3', message: `${SECRET} line one\nline two`, createdAt: '2026-11-25T12:00:00.000Z' });
    // 12 months from the timestamp.
    expect(item?.expiresAt).toBe(Date.UTC(2027, 10, 25, 12) / 1000);
  });

  it('satisfaction is optional', async () => {
    const h = harness();
    const rest = body({ satisfaction: undefined });
    expect((await h.call('POST', '/feedback', { json: rest })).status).toBe(204);
    expect([...h.store.feedbackItems.values()][0]).not.toHaveProperty('satisfaction');
  });

  it('the item holds no device id and nothing but the listed attributes', async () => {
    const h = harness();
    await h.call('POST', '/feedback', { json: body(), headers: { 'x-device-id': 'device-1', 'user-agent': 'x' } });
    expect(Object.keys([...h.store.feedbackItems.values()][0] ?? {}).sort()).toEqual(['appVersion', 'createdAt', 'expiresAt', 'message', 'satisfaction', 'topic']);
  });

  it.each([
    ['empty', ''],
    ['only spaces and newlines', ' \n \n '],
    ['a tab', 'a\tb'],
    ['a carriage return', 'a\r\nb'],
    ['a NUL', 'a\u0000b'],
    ['an escape', 'a\u001bb'],
    ['a DEL', 'a\u007fb'],
    ['a C1 control', 'a\u0085b'],
    ['a line separator', 'a\u2028b'],
    ['a noncharacter', 'a\uffffb'],
    ['a bidi override', 'a\u202eb'],
    ['1,001 characters', 'x'.repeat(1001)],
    ['1,001 characters after surrounding spaces are not counted away', `${'x'.repeat(1001)}  `],
  ])('a message that is %s is 400 and nothing is stored', async (_name, message) => {
    const h = harness();
    expect((await h.call('POST', '/feedback', { json: body({ message }) })).status).toBe(400);
    expect(h.store.feedbackItems.size).toBe(0);
    expect(h.store.feedbackCounters.size).toBe(0);
    expect(h.store.calls).toEqual([]);
  });

  it('1 and 1,000 characters (counted as code points, spaces included) are accepted; the message is trimmed after the length check of the schema', async () => {
    const h = harness();
    expect((await h.call('POST', '/feedback', { json: body({ message: 'x' }) })).status).toBe(204);
    expect((await h.call('POST', '/feedback', { json: body({ message: '😀'.repeat(1000) }) })).status).toBe(204);
    expect((await h.call('POST', '/feedback', { json: body({ message: `  ${'y'.repeat(996)}  ` }) })).status).toBe(204);
    expect([...h.store.feedbackItems.values()].at(-1)?.message).toBe('y'.repeat(996));
    // The generated schema counts the raw message: 1,002 characters are refused even if 1,000 remain after trimming.
    expect((await h.call('POST', '/feedback', { json: body({ message: `  ${'y'.repeat(1000)}  ` }) })).status).toBe(400);
    expect((await h.call('POST', '/feedback', { json: body({ message: '😀'.repeat(1001) }) })).status).toBe(400);
  });

  it('newlines and ordinary text (umlauts, emoji with joiners) are accepted', async () => {
    const h = harness();
    expect((await h.call('POST', '/feedback', { json: body({ message: 'Schöne Röstung\n👩‍🌾 danke' }) })).status).toBe(204);
  });

  it.each([
    ['an unknown property', { extra: 1 }],
    ['a user id in the body', { user_id: BOB_SUB }],
    ['a device id in the body', { device_id: 'd' }],
    ['a topic that is not in the vocabulary', { topic: 'rant' }],
    ['a satisfaction of 0', { satisfaction: 0 }],
    ['a satisfaction of 6', { satisfaction: 6 }],
    ['a fractional satisfaction', { satisfaction: 2.5 }],
    ['a bad app version', { app_version: '1.2.3.4' }],
    ['a missing app version', { app_version: undefined }],
    ['a missing topic', { topic: undefined }],
    ['a non-string message', { message: 5 }],
    ['an old vocabulary version without the topic', { vocabulary_version: 4 }],
    ['an unknown vocabulary version', { vocabulary_version: 99 }],
  ])('%s is 400', async (_name, overrides) => {
    const h = harness();
    expect((await h.call('POST', '/feedback', { json: body(overrides) })).status).toBe(400);
    expect(h.store.calls).toEqual([]);
  });

  it('a lone surrogate sent as a JSON escape is 400 and nothing is stored', async () => {
    const h = harness();
    for (const escape of ['\\ud800', '\\udc00', '\\ud800\\ud800']) {
      const raw = `{"vocabulary_version":5,"topic":"wish","app_version":"1.0","message":"a${escape}b"}`;
      expect((await h.call('POST', '/feedback', { body: raw })).status).toBe(400);
    }
    expect((await h.call('POST', '/feedback', { body: '{"vocabulary_version":5,"topic":"wish","app_version":"1.0","message":"a\\ud83d\\ude00b"}' })).status).toBe(204);
    expect(h.store.feedbackItems.size).toBe(1);
  });

  it('a query string, no body, a non-JSON content type and an oversized body are 400', async () => {
    const h = harness();
    expect((await h.call('POST', '/feedback', { json: body(), query: 'a=1' })).status).toBe(400);
    expect((await h.call('POST', '/feedback', {})).status).toBe(400);
    expect((await h.call('POST', '/feedback', { body: JSON.stringify(body()), headers: { 'content-type': 'text/plain' } })).status).toBe(400);
    expect((await h.call('POST', '/feedback', { json: body({ message: 'x'.repeat(20_000) }) })).status).toBe(400);
    expect(h.store.calls).toEqual([]);
  });

  it('no token is 401 and writes nothing; the user comes from the token, never from the body', async () => {
    const h = harness();
    expect((await h.call('POST', '/feedback', { sub: null, json: body() })).status).toBe(401);
    expect(h.store.calls).toEqual([]);
    await h.call('POST', '/feedback', { sub: BOB_SUB, json: body(), headers: { 'x-user-id': ALICE_SUB } });
    expect([...h.store.feedbackItems.keys()].every((key) => key.startsWith(`${userPk(verifiedUserId(BOB_SUB))}|`))).toBe(true);
  });

  it('a deleted account (tombstone in force) is 401 and writes nothing', async () => {
    const h = harness();
    const now = Math.floor(h.store.now.getTime() / 1000);
    h.store.tombstones.set(userPk(verifiedUserId(ALICE_SUB)), { deletedAt: 'x', expiresAt: now + 60, photoIds: new Set(), logged: true });
    expect((await h.call('POST', '/feedback', { json: body() })).status).toBe(401);
    expect(h.store.feedbackItems.size).toBe(0);
  });

  it('the other methods on the path are 404, and no route returns a message', async () => {
    const h = harness();
    await h.call('POST', '/feedback', { json: body() });
    for (const method of ['GET', 'PUT', 'DELETE', 'PATCH']) expect((await h.call(method, '/feedback')).status).toBe(404);
    // No JSON route returns it, to the author or to anyone else; the author's own CSV export does (M4-T15), nobody else's.
    for (const path of ['/profile', '/shelf', '/brews', '/recipes']) {
      const response = await h.call('GET', path);
      expect(JSON.stringify(response.result)).not.toContain(SECRET);
    }
    expect(JSON.stringify((await h.call('GET', '/export')).result)).toContain(SECRET);
    expect(JSON.stringify((await h.call('GET', '/export', { sub: BOB_SUB })).result)).not.toContain(SECRET);
  });
});

describe('the daily limit', () => {
  it('the 6th message of a UTC day is 429 with retry-after in seconds to midnight, nothing is stored for it; the next UTC day is open again', async () => {
    const { store, now } = at('2026-11-25T23:59:58.000Z');
    const h = harness({ store, now });
    for (let n = 0; n < 5; n += 1) expect((await h.call('POST', '/feedback', { json: body({ message: `m${String(n)}` }) })).status).toBe(204);
    const sixth = await h.call('POST', '/feedback', { json: body({ message: 'sixth' }) });
    expect(sixth.status).toBe(429);
    expect(sixth.result.body).toBeUndefined();
    expect(sixth.result.headers?.['retry-after']).toBe('2');
    expect(store.feedbackItems.size).toBe(5);
    expect(h.logs.at(-1)).toEqual({ operation: 'postFeedback', status: 429, request_id: 'request-1', error: 'FeedbackLimitReached' });

    store.now = new Date('2026-11-26T00:00:01.000Z');
    expect((await h.call('POST', '/feedback', { json: body({ message: 'next day' }) })).status).toBe(204);
    expect(store.feedbackItems.size).toBe(6);
  });

  it('the limit is per user', async () => {
    const h = harness();
    for (let n = 0; n < 5; n += 1) await h.call('POST', '/feedback', { json: body() });
    expect((await h.call('POST', '/feedback', { json: body() })).status).toBe(429);
    expect((await h.call('POST', '/feedback', { sub: BOB_SUB, json: body() })).status).toBe(204);
  });

  it('a configured limit is used; 0 closes the route', async () => {
    const two = harness({ feedback: { dailyLimit: 2 } });
    expect((await two.call('POST', '/feedback', { json: body() })).status).toBe(204);
    expect((await two.call('POST', '/feedback', { json: body() })).status).toBe(204);
    expect((await two.call('POST', '/feedback', { json: body() })).status).toBe(429);
    const zero = harness({ feedback: { dailyLimit: 0 } });
    expect((await zero.call('POST', '/feedback', { json: body() })).status).toBe(429);
    expect(zero.store.feedbackItems.size).toBe(0);
  });

  it('an invalid limit setting fails closed: 503 and nothing written', async () => {
    const h = harness({ feedback: { dailyLimit: undefined } });
    const response = await h.call('POST', '/feedback', { json: body() });
    expect(response.status).toBe(503);
    expect(h.store.calls).toEqual([]);
  });

  it('two parallel requests at the limit: exactly one passes', async () => {
    const h = harness({ feedback: { dailyLimit: 1 } });
    const results = await Promise.all([h.call('POST', '/feedback', { json: body() }), h.call('POST', '/feedback', { json: body() })]);
    expect(results.map((r) => r.status).sort()).toEqual([204, 429]);
    expect(h.store.feedbackItems.size).toBe(1);
  });

  it('feedbackLimitFromEnv: absent is 5; 0 to 1000 are plain integers; anything else is undefined', () => {
    expect(feedbackLimitFromEnv(undefined)).toBe(5);
    expect(feedbackLimitFromEnv('  ')).toBe(5);
    expect(feedbackLimitFromEnv('0')).toBe(0);
    expect(feedbackLimitFromEnv('12')).toBe(12);
    expect(feedbackLimitFromEnv('1000')).toBe(1000);
    for (const bad of ['1001', '-1', '1.5', '05', 'five', '1e2', '0x5']) expect(feedbackLimitFromEnv(bad), bad).toBeUndefined();
  });

  it('retryAfterSeconds is whole seconds to the next UTC midnight, at least 1', () => {
    expect(retryAfterSeconds(new Date('2026-11-25T23:59:58.000Z'))).toBe(2);
    expect(retryAfterSeconds(new Date('2026-11-25T23:59:59.999Z'))).toBe(1);
    expect(retryAfterSeconds(new Date('2026-11-26T00:00:00.000Z'))).toBe(86400);
    expect(retryAfterSeconds(new Date('2026-11-25T12:00:00.000Z'))).toBe(43200);
  });
});

describe('cleanMessage', () => {
  it('trims, keeps inner newlines and refuses controls', () => {
    expect(cleanMessage('  a\nb  ')).toBe('a\nb');
    expect(cleanMessage('   ')).toBeUndefined();
    expect(cleanMessage('a\u0007')).toBeUndefined();
    expect(cleanMessage('a ')).toBe('a');
  });
});

describe('the message is never logged', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('nothing the router, the handler or the console receives holds the message, on success, 400, 429, 401 and 500', async () => {
    const lines: string[] = [];
    for (const method of ['log', 'info', 'warn', 'error', 'debug'] as const) {
      vi.spyOn(console, method).mockImplementation((...args: unknown[]) => {
        lines.push(args.map((arg) => (typeof arg === 'string' ? arg : JSON.stringify(arg))).join(' '));
      });
    }
    // The default logger (console) and a captured one, side by side.
    const captured = harness({ feedback: { dailyLimit: 1 } });
    const store = new FakeStore();
    const api = createApi({ store, cursorSigner: () => Promise.resolve(undefined), feedback: { dailyLimit: 1 }, coachReview: new FakeReviewRecords(), contributors: contributorDeps() });
    for (const h of [captured, { store, call: (method: string, path: string, options?: RequestOptions) => api(apiEvent(method, path, options)).then((result) => ({ status: result.statusCode ?? 0 })) }]) {
      expect((await h.call('POST', '/feedback', { json: body() })).status).toBe(204);
      expect((await h.call('POST', '/feedback', { json: body() })).status).toBe(429);
      expect((await h.call('POST', '/feedback', { json: body({ message: `${SECRET}\u0000` }) })).status).toBe(400);
      expect((await h.call('POST', '/feedback', { sub: null, json: body() })).status).toBe(401);
      h.store.createFeedback = () => Promise.reject(new Error(`boom ${SECRET}`));
      expect((await h.call('POST', '/feedback', { json: body() })).status).toBe(500);
    }
    expect(captured.logs.length).toBe(5);
    expect(JSON.stringify(captured.logs)).not.toContain(SECRET);
    expect(captured.logs.map((entry) => entry.status)).toEqual([204, 429, 400, 401, 500]);
    expect(lines.length).toBeGreaterThanOrEqual(5);
    expect(lines.join('\n')).not.toContain(SECRET);
  });
});
