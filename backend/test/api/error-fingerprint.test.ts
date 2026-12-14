// Every 500 writes one log line with an error fingerprint and the route id, and nothing from the request (M19-T25).
import { describe, expect, it } from 'vitest';
import { ALICE_SUB, harness } from './helpers.ts';
import { FakeStore } from './fake-store.ts';
import type { Harness } from './helpers.ts';

const SHAPE = /^[0-9a-f]{8}$/;
const ANY_FINGERPRINT = expect.stringMatching(SHAPE) as unknown as string;
const SECRET_QUERY = 'limit=5';

/** Two different places that throw. */
function failInShelfStore(): never {
  throw new RangeError(`secret ${ALICE_SUB} shelf`);
}
function failInBrewStore(): never {
  throw new RangeError(`secret ${ALICE_SUB} brew`);
}

function throwing(): { h: Harness; store: FakeStore } {
  const store = new FakeStore();
  store.listShelfEntries = () => failInShelfStore();
  store.listBrews = () => failInBrewStore();
  return { h: harness({ store }), store };
}

describe('the 500 log line', () => {
  it('has the route id, the status, the request id and a fingerprint, and one line is written', async () => {
    const { h } = throwing();
    const response = await h.call('GET', '/shelf', { query: SECRET_QUERY });
    expect(response.status).toBe(500);
    expect(h.logs).toHaveLength(1);
    expect(h.logs[0]).toEqual({ operation: 'listShelfEntries', status: 500, request_id: 'request-1', error: 'RangeError', fingerprint: ANY_FINGERPRINT });
  });

  it('is the same fingerprint for two throws from the same place, even with other messages and other callers\' data', async () => {
    const { h } = throwing();
    await h.call('GET', '/shelf');
    await h.call('GET', '/shelf', { query: SECRET_QUERY, sub: '0a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d' });
    expect(h.logs).toHaveLength(2);
    expect(h.logs[0]?.fingerprint).toMatch(SHAPE);
    expect(h.logs[1]?.fingerprint).toBe(h.logs[0]?.fingerprint);
  });

  it('is another fingerprint for a throw from another place', async () => {
    const { h } = throwing();
    await h.call('GET', '/shelf');
    await h.call('GET', '/brews');
    expect(h.logs.map((l) => l.operation)).toEqual(['listShelfEntries', 'listBrews']);
    expect(h.logs[1]?.fingerprint).toMatch(SHAPE);
    expect(h.logs[1]?.fingerprint).not.toBe(h.logs[0]?.fingerprint);
  });

  it('carries no body, user id, token or message text', async () => {
    const { h } = throwing();
    await h.call('GET', '/shelf', { query: SECRET_QUERY, headers: { authorization: 'Bearer secret-token-value' } });
    const line = JSON.stringify(h.logs[0]);
    expect(line).not.toContain(ALICE_SUB);
    expect(line).not.toContain('secret');
    expect(line).not.toContain(SECRET_QUERY);
    expect(Object.keys(h.logs[0] ?? {}).sort()).toEqual(['error', 'fingerprint', 'operation', 'request_id', 'status']);
  });

  it('a non-500 answer has no fingerprint', async () => {
    const h = harness();
    expect((await h.call('GET', '/shelf/01JDQ8Z6V3W4X5Y6Z7A8B9C0DF')).status).toBe(404);
    expect(h.logs.at(-1)).not.toHaveProperty('fingerprint');
  });

  it('a 500 that was returned and not thrown still gets one, from its fixed code', async () => {
    const h = harness({ cursorSigner: () => Promise.resolve(undefined) });
    const response = await h.call('GET', '/shelf');
    expect(response.status).toBe(500);
    expect(h.logs.at(-1)).toMatchObject({ status: 500, fingerprint: ANY_FINGERPRINT });
  });
});
