// Which routes write which audit record (M4-T35): export, account deletion,
// consent withdrawal and the two subscription routes. In every case the answer is
// the same as without the audit, and a failing audit write changes nothing.
import { describe, expect, it } from 'vitest';
import { payloadDecision } from '../../src/audit/subscription.ts';
import { createAudit } from '../../src/audit/writer.ts';
import { APP_BUNDLE_ID } from '../../src/apple/signed-data.ts';
import type { ApiDependencies } from '../../src/api/router.ts';
import { empty } from '../../src/api/http.ts';
import { AuditRepository, Repository, SubscriptionRepository, userPk } from '../../src/repository/index.ts';
import { NOW, b64u, jws, makeChain } from '../apple/chain.ts';
import { ALICE_SUB, BOB_SUB, harness } from '../api/helpers.ts';
import type { Harness } from '../api/helpers.ts';
import { verifiedUserId } from '../events.ts';
import { ConditionTable } from '../repository/condition-table.ts';
import { AuditTable } from './audit-table.ts';
import { expectIdsOnly } from './ids-only.ts';

const USERNAME = 'SignInWithApple_001234.0123456789abcdef0123456789abcdef.0123';
const YES = { locale: 'en', consent: { contribute_to_aggregates: true } };
const NO = { locale: 'en', consent: { contribute_to_aggregates: false } };

interface World extends Harness {
  readonly audits: AuditTable;
  readonly auditLines: string[];
  /** `<process>/<decision>/<reason>/<subject kind>` of every record, in order. */
  seen(): string[];
}

function world(overrides: Partial<Omit<ApiDependencies, 'store'>> = {}): World {
  const audits = new AuditTable();
  const auditLines: string[] = [];
  let tick = 0;
  const h = harness({
    audit: createAudit({ store: new AuditRepository({ client: audits.client, tableName: 'cupmark-test-main' }), log: (line) => auditLines.push(line) }),
    auditLog: (line) => auditLines.push(line),
    retryDelayMs: () => 0,
    // A millisecond per clock read keeps the record ids in the order of the calls.
    now: () => new Date(NOW.getTime() + tick++),
    ...overrides,
  });
  return Object.assign(h, {
    audits,
    auditLines,
    seen: () => audits.records().map((r) => `${String(r.process_id)}/${String(r.decision_id)}/${String(r.reason_id)}/${String(r.subject_kind)}`),
  });
}

describe('export', () => {
  it('records the request for the caller, from the token', async () => {
    const w = world();
    expect((await w.call('GET', '/export')).status).toBe(200);
    expect(w.audits.records()).toMatchObject([{ actor: 'user_request', process_id: 'export', subject_id: ALICE_SUB, decision_id: 'request_completed' }]);
    expectIdsOnly(w.audits.items.values());
  });

  it('records a failed export', async () => {
    const w = world();
    w.store.exportItems = () => Promise.reject(new Error('down'));
    expect((await w.call('GET', '/export')).status).toBe(500);
    expect(w.seen()).toEqual(['export/request_failed/run_error/user']);
  });

  it('answers the same when the audit write fails, and reports it', async () => {
    const plain = harness();
    const w = world();
    w.audits.broken = true;
    const response = await w.call('GET', '/export');
    const expected = await plain.call('GET', '/export');
    expect(response.status).toBe(200);
    expect(response.body).toEqual(expected.body);
    expect(w.auditLines).toEqual(['{"operation":"audit","status":"FAILED","process_id":"export","error":"InternalServerError"}']);
  });

  it('records nothing for a request that is refused (no token, a query)', async () => {
    const w = world();
    expect((await w.call('GET', '/export', { sub: null })).status).toBe(401);
    expect((await w.call('GET', '/export', { query: `sub=${BOB_SUB}` })).status).toBe(400);
    expect(w.audits.items.size).toBe(0);
  });
});

describe('consent withdrawal', () => {
  it('records the change from yes to no, once', async () => {
    const w = world();
    expect((await w.call('PUT', '/profile', { json: YES })).status).toBe(200);
    expect(w.audits.items.size).toBe(0);
    expect((await w.call('PUT', '/profile', { json: NO })).status).toBe(200);
    expect((await w.call('PUT', '/profile', { json: NO })).status).toBe(200);
    expect(w.seen()).toEqual(['consent_withdrawal/request_completed/none/user']);
    expect(w.audits.records()[0]).toMatchObject({ subject_id: ALICE_SUB });
    expectIdsOnly(w.audits.items.values());
  });

  it('records nothing for a first profile without consent, or a locale change', async () => {
    const w = world();
    await w.call('PUT', '/profile', { json: NO });
    await w.call('PUT', '/profile', { json: { ...NO, locale: 'de' } });
    await w.call('PUT', '/profile', { json: YES });
    await w.call('PUT', '/profile', { json: { ...YES, locale: 'de' } });
    expect(w.audits.items.size).toBe(0);
  });

  it('saves the profile when the audit write fails', async () => {
    const w = world();
    await w.call('PUT', '/profile', { json: YES });
    w.audits.broken = true;
    expect((await w.call('PUT', '/profile', { json: NO })).status).toBe(200);
    expect((await w.store.getProfileRecord(verifiedUserId(ALICE_SUB)))?.values.consent.contribute_to_aggregates).toBe(false);
    expect(w.auditLines).toHaveLength(1);
  });

  it('saves the profile when the earlier consent cannot be read, makes no record up and reports it', async () => {
    const w = world();
    await w.call('PUT', '/profile', { json: YES });
    w.store.getProfileRecord = () => Promise.reject(new Error('down'));
    expect((await w.call('PUT', '/profile', { json: NO })).status).toBe(200);
    expect(w.audits.items.size).toBe(0);
    expect(w.auditLines).toEqual(['{"operation":"audit","status":"FAILED","process_id":"consent_withdrawal","error":"Error"}']);
  });
});

describe('consent withdrawal under the sharing switch (ADR 0112)', () => {
  const SUBSCRIPTION = { product_id: 'explore_annual', expires_at: '2099-01-01T00:00:00.000Z', source: 'apple_transaction', environment: 'production' } as const;
  const OPT_OUT = { locale: 'en', consent: { contribute_to_aggregates: true, sharing_opt_out: true } };
  const ALL = { locale: 'en', consent: { contribute_to_aggregates: true, contribute_shelf_statistics: true, contribute_roaster_talks: true, offers: true, ai_coach: true, agreements_version: 1, ai_terms_version: 1 } };
  const on = (): World => world({ sharingOn: () => Promise.resolve(true) });

  it('records a change to an opt-out once, with ids only', async () => {
    const w = on();
    await w.call('PUT', '/profile', { json: YES });
    w.store.profileMeta.set(userPk(verifiedUserId(ALICE_SUB)), { ...w.store.profileMeta.get(userPk(verifiedUserId(ALICE_SUB))), subscription: SUBSCRIPTION });
    expect((await w.call('PUT', '/profile', { json: OPT_OUT })).status).toBe(200);
    expect((await w.call('PUT', '/profile', { json: OPT_OUT })).status).toBe(200);
    expect(w.seen()).toEqual(['consent_withdrawal/request_completed/none/user']);
    expect(w.audits.records()[0]).toMatchObject({ subject_id: ALICE_SUB });
    expectIdsOnly(w.audits.items.values());
  });

  it.each([
    ['contribute_to_aggregates', { contribute_to_aggregates: false }],
    ['contribute_shelf_statistics', { contribute_shelf_statistics: false }],
    ['contribute_roaster_talks', { contribute_roaster_talks: false }],
    ['offers', { offers: false }],
    ['ai_coach', { ai_coach: false }],
  ])('records the turn of %s from yes to no, once, with ids only', async (_flag, change) => {
    const w = on();
    await w.call('PUT', '/profile', { json: ALL });
    expect(w.audits.items.size).toBe(0);
    const withdrawn = { ...ALL, consent: { ...ALL.consent, ...change } };
    expect((await w.call('PUT', '/profile', { json: withdrawn })).status).toBe(200);
    expect((await w.call('PUT', '/profile', { json: withdrawn })).status).toBe(200);
    expect(w.seen()).toEqual(['consent_withdrawal/request_completed/none/user']);
    expect(w.audits.records()[0]).toMatchObject({ subject_id: ALICE_SUB });
    expectIdsOnly(w.audits.items.values());
    expect(JSON.stringify([...w.audits.items.values()])).not.toMatch(/contribute_|offers|ai_coach|_version/);
  });

  it('an answer a full replace leaves out is false, so leaving it out is a withdrawal; ai_coach left out keeps its value and is not', async () => {
    const w = on();
    await w.call('PUT', '/profile', { json: ALL });
    const rest = Object.fromEntries(Object.entries(ALL.consent).filter(([name]) => name !== 'contribute_roaster_talks'));
    await w.call('PUT', '/profile', { json: { ...ALL, consent: rest } });
    expect(w.seen()).toEqual(['consent_withdrawal/request_completed/none/user']);
    const again = on();
    await again.call('PUT', '/profile', { json: ALL });
    const noCoach = Object.fromEntries(Object.entries(ALL.consent).filter(([name]) => name !== 'ai_coach'));
    await again.call('PUT', '/profile', { json: { ...ALL, consent: noCoach } });
    expect(again.audits.items.size).toBe(0);
  });

  it('records nothing for a refused opt-out (403), a turn from no to yes, a first answer of no, or a version change', async () => {
    const w = on();
    await w.call('PUT', '/profile', { json: YES });
    expect((await w.call('PUT', '/profile', { json: OPT_OUT })).status).toBe(403);
    expect((await w.call('PUT', '/profile', { json: ALL })).status).toBe(200);
    expect((await w.call('PUT', '/profile', { json: { ...ALL, consent: { ...ALL.consent, agreements_version: 2, ai_terms_version: 2 } } })).status).toBe(200);
    expect(w.audits.items.size).toBe(0);
    const first = on();
    expect((await first.call('PUT', '/profile', { json: { locale: 'en', consent: { contribute_to_aggregates: false, agreements_version: 1 } } })).status).toBe(200);
    expect(first.audits.items.size).toBe(0);
  });

  it('saves the profile when the earlier answers cannot be read, makes no record up and reports it', async () => {
    const w = on();
    await w.call('PUT', '/profile', { json: ALL });
    const real = w.store.getProfileRecord.bind(w.store);
    let reads = 0;
    w.store.getProfileRecord = (user) => (reads++ === 0 ? Promise.reject(new Error('down')) : real(user));
    expect((await w.call('PUT', '/profile', { json: { ...ALL, consent: { ...ALL.consent, offers: false } } })).status).toBe(200);
    expect(w.audits.items.size).toBe(0);
    expect(w.auditLines).toEqual(['{"operation":"audit","status":"FAILED","process_id":"consent_withdrawal","error":"Error"}']);
  });
});

describe('account deletion', () => {
  function deletionWorld(deleteUser: () => Promise<void> = () => Promise.resolve()): World {
    return world({
      accountDeletion: {
        photos: { deleteLabel: () => Promise.resolve(0), deleteUpload: () => Promise.resolve(0), deleteContribution: () => Promise.resolve(0) },
        deletionLog: { append: () => Promise.resolve() },
        users: { deleteUser },
      },
    });
  }

  it('records the completed deletion outside the user partition', async () => {
    const w = deletionWorld();
    expect((await w.call('DELETE', '/account', { username: USERNAME })).status).toBe(204);
    expect(w.seen()).toEqual(['account_deletion/request_completed/none/user']);
    expect([...w.audits.items.values()].every((item) => !String(item.pk).startsWith('USER#'))).toBe(true);
    // No username or other claim in the record.
    expect(JSON.stringify([...w.audits.items.values()])).not.toContain('SignInWithApple');
    expectIdsOnly(w.audits.items.values());
  });

  it('records a failed deletion', async () => {
    const w = deletionWorld(() => Promise.reject(new Error('pool down')));
    expect((await w.call('DELETE', '/account', { username: USERNAME })).status).toBe(500);
    expect(w.seen()).toEqual(['account_deletion/request_failed/run_error/user']);
  });

  it('is still 204 when the audit write fails', async () => {
    const w = deletionWorld();
    w.audits.broken = true;
    expect((await w.call('DELETE', '/account', { username: USERNAME })).status).toBe(204);
    expect(w.auditLines).toHaveLength(1);
    expect(w.auditLines[0]).not.toContain(ALICE_SUB);
  });
});

const HOUR = 3_600_000;
const T0 = NOW.getTime();
const ORIGINAL = '2000000123456789';
const UUID_1 = '11111111-2222-4333-8444-555555555551';
const UUID_2 = '11111111-2222-4333-8444-555555555552';

function subscriptionWorld(): World & { tx(overrides?: Record<string, unknown>): string; notify(uuid: string, signedDate: number, transaction?: Record<string, unknown>): string } {
  const table = new ConditionTable();
  const chain = makeChain();
  const repo = new Repository({ client: table.client, tableName: 'cupmark-test-main', now: () => NOW });
  const subs = new SubscriptionRepository({ client: table.client, tableName: 'cupmark-test-main', now: () => NOW });
  table.put({ pk: `USER#${ALICE_SUB}`, sk: 'PROFILE', type: 'PROFILE', values: YES, createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z' });
  const w = world({
    subscriptions: {
      claimSubscription: (user, write) => subs.claimSubscription(user, write),
      applyNotification: (write, uuid, onAccount) => subs.applyNotification(write, uuid, onAccount),
      getProfileRecord: (user) => repo.getProfileRecord(user),
    },
    subscriptionConfig: { environments: ['Sandbox'], products: new Map([['test.monthly', 'explore_monthly' as const]]), verify: { root: chain.root } },
  });
  const transaction = (overrides: Record<string, unknown> = {}): Record<string, unknown> => ({
    originalTransactionId: ORIGINAL,
    transactionId: '2000000123456790',
    productId: 'test.monthly',
    bundleId: APP_BUNDLE_ID,
    environment: 'Sandbox',
    type: 'Auto-Renewable Subscription',
    expiresDate: T0 + 720 * HOUR,
    signedDate: T0 - HOUR,
    ...overrides,
  });
  return Object.assign(w, {
    tx: (overrides?: Record<string, unknown>) => jws(chain, transaction(overrides)),
    notify: (uuid: string, signedDate: number, inner?: Record<string, unknown>) =>
      jws(chain, {
        notificationType: 'DID_RENEW',
        notificationUUID: uuid,
        signedDate,
        data: { bundleId: APP_BUNDLE_ID, environment: 'Sandbox', signedTransactionInfo: jws(chain, transaction(inner)) },
      }),
  });
}

/** The payload part replaced, so the signature no longer matches. */
function tampered(token: string): string {
  const [header = '', payload = '', signature = ''] = token.split('.');
  const body = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')) as Record<string, unknown>;
  return `${header}.${b64u({ ...body, signedDate: 1 })}.${signature}`;
}

describe('the subscription routes', () => {
  const post = (w: Harness, signed: string): ReturnType<Harness['call']> => w.call('POST', '/subscription/transactions', { json: { signed_transaction: signed } });
  const send = (w: Harness, signedPayload: string): ReturnType<Harness['call']> => w.call('POST', '/apple/notifications', { json: { signedPayload }, sub: null });

  it('records an applied transaction, and an older one at most once a day', async () => {
    const w = subscriptionWorld();
    const signed = w.tx();
    for (let i = 0; i < 3; i += 1) expect((await post(w, signed)).status).toBe(200);
    expect(w.seen()).toEqual(['subscription_transaction/payload_applied/none/user', 'subscription_transaction/payload_ignored/older_signed_date/user']);
    expect(w.audits.records()[0]).toMatchObject({ actor: 'payload', subject_id: ALICE_SUB, version: 'none' });
    expectIdsOnly(w.audits.items.values());
    // No payload, product or transaction id anywhere.
    const stored = JSON.stringify([...w.audits.items.values()]);
    for (const secret of [ORIGINAL, 'test.monthly', 'eyJ']) expect(stored).not.toContain(secret);
  });

  it('records a bad signature from the caller as rejected', async () => {
    const w = subscriptionWorld();
    expect((await post(w, tampered(w.tx()))).status).toBe(400);
    expect(w.seen()).toEqual(['subscription_transaction/payload_rejected/bad_signature/user']);
  });

  it('records nothing for a body that does not parse', async () => {
    const w = subscriptionWorld();
    expect((await w.call('POST', '/subscription/transactions', { json: {} })).status).toBe(400);
    expect((await w.call('POST', '/apple/notifications', { json: {}, sub: null })).status).toBe(400);
    expect(w.audits.items.size).toBe(0);
  });

  it('records an applied notification for the owning account', async () => {
    const w = subscriptionWorld();
    await post(w, w.tx());
    expect((await send(w, w.notify(UUID_1, T0 - 1000))).status).toBe(200);
    expect(w.audits.records()[1]).toMatchObject({ process_id: 'subscription_notification', decision_id: 'payload_applied', subject_kind: 'user', subject_id: ALICE_SUB });
    expectIdsOnly(w.audits.items.values());
  });

  it('records a notification for an unknown account without naming one, once a day', async () => {
    const w = subscriptionWorld();
    expect((await send(w, w.notify(UUID_1, T0 - 1000))).status).toBe(200);
    expect((await send(w, w.notify(UUID_2, T0 - 500))).status).toBe(200);
    expect(w.seen()).toEqual(['subscription_notification/payload_ignored/unknown_user/run']);
  });

  it('writes one record a day however many unsigned notifications arrive without a token', async () => {
    const w = subscriptionWorld();
    const bad = tampered(w.notify(UUID_1, T0 - 1000));
    for (let i = 0; i < 5; i += 1) expect((await send(w, bad)).status).toBe(400);
    expect(w.seen()).toEqual(['subscription_notification/payload_rejected/bad_signature/run']);
    expect(w.audits.records()).toHaveLength(1);
  });

  it('answers the same when the audit write fails', async () => {
    const w = subscriptionWorld();
    w.audits.broken = true;
    expect((await post(w, w.tx())).status).toBe(200);
    expect((await send(w, w.notify(UUID_1, T0 - 1000))).status).toBe(200);
    expect(w.auditLines).toHaveLength(2);
  });
});

describe('payloadDecision', () => {
  const outcome = (status: number, error?: string, reason?: string): Parameters<typeof payloadDecision>[0] => ({
    result: empty(status),
    ...(error === undefined ? {} : { error }),
    ...(reason === undefined ? {} : { reason }),
  });

  it('maps the outcomes of both routes to audit ids', () => {
    expect(payloadDecision(outcome(200, undefined, 'applied'))).toEqual({ decision: 'payload_applied', reason: 'none' });
    expect(payloadDecision(outcome(200, undefined, 'stale'))).toEqual({ decision: 'payload_ignored', reason: 'older_signed_date' });
    expect(payloadDecision(outcome(200, undefined, 'replay'))).toEqual({ decision: 'payload_ignored', reason: 'none' });
    expect(payloadDecision(outcome(200, undefined, 'wrong_environment'))).toEqual({ decision: 'payload_ignored', reason: 'wrong_environment' });
    expect(payloadDecision(outcome(409, 'SubscriptionOwnedByOther'))).toEqual({ decision: 'payload_rejected', reason: 'none' });
    expect(payloadDecision(outcome(400, 'SubscriptionRejected', 'no_profile'))).toEqual({ decision: 'payload_rejected', reason: 'unknown_user' });
    expect(payloadDecision(outcome(400, 'AppleSignedDataError', 'bad_chain'))).toEqual({ decision: 'payload_rejected', reason: 'bad_signature' });
  });

  it('is undefined where no payload was decided on', () => {
    expect(payloadDecision(outcome(400))).toBeUndefined();
    expect(payloadDecision(outcome(400, 'InvalidValuesError'))).toBeUndefined();
    expect(payloadDecision(outcome(503, 'SubscriptionConfigUnavailable'))).toBeUndefined();
    expect(payloadDecision(outcome(500, 'Error'))).toBeUndefined();
  });
});
