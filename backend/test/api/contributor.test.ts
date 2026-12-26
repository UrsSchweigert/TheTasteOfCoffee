// GET /contributor and PUT /contributor/consent (ADR 0069 point 4): the real router and ContributorStore on an in-memory
// table. The user id comes from the token only, and no app route can change the role.
import { describe, expect, it } from 'vitest';
import { PUBLIC_ROUTES, ROUTES } from '../../src/api/router.ts';
import { ContributorStore, newContributorCode } from '../../src/repository/contributor-store.ts';
import { verifiedUserId } from '../events.ts';
import { ALICE_SUB, BOB_SUB, harness } from './helpers.ts';
import type { Harness } from './helpers.ts';

const CODE = /^[0-9A-HJKMNP-TV-Z]{10}$/;
const ALICE = verifiedUserId(ALICE_SUB);

interface Status {
  contributor_code: string;
  contributor: boolean;
  publication_consent: boolean;
}

const status = async (h: Harness, sub = ALICE_SUB): Promise<Status> => (await h.call('GET', '/contributor', { sub })).body as Status;

/** Sets the role as an admin's confirmed write would (the admin route is tested in test/admin). */
function grant(h: Harness, sub = ALICE_SUB, role = true): void {
  const item = h.contributorTable.get(`USER#${sub}`, 'CONTRIBUTOR') as Record<string, unknown>;
  h.contributorTable.put({ ...item, contributor: role });
}

describe('GET /contributor', () => {
  it('makes a code on the first read and answers the same one afterwards, with no role and no consent', async () => {
    const h = harness();
    const first = await h.call('GET', '/contributor');
    expect(first.status).toBe(200);
    const body = first.body as Status;
    expect(body.contributor_code).toMatch(CODE);
    expect(body).toEqual({ contributor_code: body.contributor_code, contributor: false, publication_consent: false });
    expect(body.contributor_code).not.toContain(ALICE_SUB.slice(0, 8));
    expect(await status(h)).toEqual(body);
    expect(h.contributorTable.keys('CONTRIBUTOR#')).toEqual([`CONTRIBUTOR#${body.contributor_code} | META`]);
  });

  it('gives every account its own code and answers only the caller\'s', async () => {
    const h = harness();
    const alice = await status(h);
    const bob = await status(h, BOB_SUB);
    expect(bob.contributor_code).not.toBe(alice.contributor_code);
  });

  it('reads the user id from the token only: ids in the query or a body are refused, and no path takes one', async () => {
    const h = harness();
    expect((await h.call('GET', '/contributor', { query: `user_id=${BOB_SUB}` })).status).toBe(400);
    expect((await h.call('GET', '/contributor', { json: { user_id: BOB_SUB } })).status).toBe(400);
    expect((await h.call('GET', `/contributor/${BOB_SUB}`)).status).toBe(404);
    expect((await h.call('GET', '/contributor', { sub: null })).status).toBe(401);
    expect(h.contributorTable.items.size).toBe(0);
  });

  it('takes another code when the drawn one is taken, and fails when none is free', async () => {
    const h = harness();
    const codes = ['AAAAAAAAAA', 'AAAAAAAAAA', 'BBBBBBBBBB'];
    const store = new ContributorStore({ client: h.contributorTable.client, tableName: 'cupmark-test-main', newCode: () => codes.shift() ?? 'AAAAAAAAAA' });
    expect((await store.ensure(ALICE)).contributorCode).toBe('AAAAAAAAAA');
    expect((await store.ensure(verifiedUserId(BOB_SUB))).contributorCode).toBe('BBBBBBBBBB');
    const stuck = new ContributorStore({ client: h.contributorTable.client, tableName: 'cupmark-test-main', newCode: () => 'AAAAAAAAAA' });
    await expect(stuck.ensure(verifiedUserId('11111111-2222-4333-8444-555555555555'))).rejects.toThrow('no free contributor code');
  });

  it('draws ten characters of Crockford base32', () => {
    for (let i = 0; i < 50; i += 1) expect(newContributorCode()).toMatch(CODE);
  });

  it('is 401 for a deleted account without a code, and makes none', async () => {
    const h = harness();
    h.contributorTable.put({ pk: `DELETED#${ALICE_SUB}`, sk: 'META', expires_at: 4_000_000_000 });
    expect((await h.call('GET', '/contributor')).status).toBe(401);
    expect(h.contributorTable.keys('CONTRIBUTOR')).toEqual([]);
  });
});

describe('PUT /contributor/consent', () => {
  const put = (h: Harness, body: unknown) => h.call('PUT', '/contributor/consent', { json: body });

  it('refuses the consent without the role (403) and stores nothing of it', async () => {
    const h = harness();
    expect((await put(h, { publication_consent: true })).status).toBe(403);
    expect((await status(h)).publication_consent).toBe(false);
  });

  it('stores the consent with its time, keeps the first time on a repeat, and withdraws it', async () => {
    const h = harness();
    await status(h);
    grant(h);
    const given = await put(h, { publication_consent: true });
    expect(given.status).toBe(200);
    expect(given.body).toMatchObject({ contributor: true, publication_consent: true });
    const at = h.contributorTable.get(`USER#${ALICE_SUB}`, 'CONTRIBUTOR')?.consentGivenAt;
    expect(at).toBe(h.store.now.toISOString());
    h.store.now = new Date(h.store.now.getTime() + 60_000);
    await put(h, { publication_consent: true });
    expect(h.contributorTable.get(`USER#${ALICE_SUB}`, 'CONTRIBUTOR')?.consentGivenAt).toBe(at);
    expect((await put(h, { publication_consent: false })).body).toMatchObject({ contributor: true, publication_consent: false });
    expect(h.contributorTable.get(`USER#${ALICE_SUB}`, 'CONTRIBUTOR')).not.toHaveProperty('consentGivenAt');
  });

  it('allows a withdrawal without the role', async () => {
    const h = harness();
    expect((await put(h, { publication_consent: false })).body).toMatchObject({ contributor: false, publication_consent: false });
  });

  it('takes the one boolean only: no role, no code and no user id can be sent', async () => {
    const h = harness();
    for (const body of [{}, { publication_consent: 'true' }, { publication_consent: true, contributor: true }, { publication_consent: false, user_id: BOB_SUB }, { contributor: true }]) {
      expect((await put(h, body)).status, JSON.stringify(body)).toBe(400);
    }
    expect(h.contributorTable.items.size).toBe(0);
  });

  it('taking back the role stops what a submission needs, at once; the consent stays stored', async () => {
    const h = harness();
    await status(h);
    grant(h);
    await put(h, { publication_consent: true });
    const store = new ContributorStore({ client: h.contributorTable.client, tableName: 'cupmark-test-main' });
    expect(await store.maySubmit(ALICE)).toBe(true);
    grant(h, ALICE_SUB, false);
    expect(await store.maySubmit(ALICE)).toBe(false);
    expect((await status(h)).publication_consent).toBe(true);
    expect((await put(h, { publication_consent: true })).status).toBe(403);
  });
});

describe('the role', () => {
  it('is changed by no app route: every route of the app, asked to, leaves it off', async () => {
    const h = harness();
    await status(h);
    const body = { contributor: true, role: 'contributor', roleGrantedAt: '2026-01-01T00:00:00.000Z', contributor_code: 'AAAAAAAAAA' };
    for (const route of [...ROUTES, ...PUBLIC_ROUTES]) {
      const path = route.path.replace(/\{[a-z_]+\}/g, '01JDQ8Z6V3W4X5Y6Z7A8B9C0DF');
      await h.call(route.method, path, route.method === 'GET' ? {} : { json: body });
    }
    expect((await status(h)).contributor).toBe(false);
  });
});
