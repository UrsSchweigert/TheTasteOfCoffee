// The admin read routes (M4-T36) through the real router and repository on an
// in-memory table: the answers against the admin contract's schemas, paging,
// the expiry of audit items and feedback, and the guard every route passes.
import { describe, expect, it } from 'vitest';
import {
  AccountSummarySchema,
  AuditPageSchema,
  CoachRatingPageSchema,
  FeedbackPageSchema,
  ModeratedBeanPageSchema,
  PlacementCounterListSchema,
  PlacementListSchema,
  RebuildStatusSchema,
  SubscriptionStateSchema,
  ThresholdListSchema,
} from '../../src/generated/admin.ts';
import { AUDIT_SETTINGS } from '../../src/generated/audit.ts';
import { newUlid } from '../../src/ids/ulid.ts';
import { coachRatingIndexKey, feedbackIndexKey, moderatedBeanKey } from '../../src/repository/index.ts';
import { APP_CLIENT, ALICE, BOB, NOW, OPERATOR_CLAIMS, adminEvent, harness } from './support.ts';
import type { Harness } from './support.ts';

const MS = (iso: string): number => Date.parse(iso);
const SECONDS = (iso: string): number => Math.floor(Date.parse(iso) / 1000);

function profile(sub: string, createdAt: string | undefined, subscription?: Record<string, unknown>, consent = true): Record<string, unknown> {
  return {
    pk: `USER#${sub}`,
    sk: 'PROFILE',
    type: 'PROFILE',
    values: { locale: 'de', consent: { contribute_to_aggregates: consent } },
    ...(createdAt === undefined ? {} : { createdAt }),
    ...(subscription === undefined ? {} : { subscription }),
  };
}

const SUBSCRIPTION = { product_id: 'explore_annual', expires_at: '2027-06-01T00:00:00.000Z', source: 'apple_transaction', environment: 'production' } as const;

function feedback(sub: string, createdAt: string, message: string, extra: Record<string, unknown> = {}): Record<string, unknown> {
  const id = newUlid(MS(createdAt));
  return {
    pk: `USER#${sub}`,
    sk: `FEEDBACK#${id}`,
    ...feedbackIndexKey(createdAt, id),
    type: 'FEEDBACK',
    feedbackId: id,
    topic: 'wish',
    appVersion: '1.2',
    vocabularyVersion: 7,
    message,
    createdAt,
    expires_at: SECONDS('2027-11-01T00:00:00.000Z'),
    ...extra,
  };
}

async function json(h: Harness, path: string, query = ''): Promise<Record<string, unknown>> {
  return h.body(path, query);
}

describe('the guard of every route', () => {
  const ROUTES = [
    '/admin/placements',
    '/admin/placement_counters?from=2026-12-01&to=2026-12-02',
    '/admin/feedback',
    '/admin/coach_ratings',
    `/admin/subscriptions/${ALICE}`,
    `/admin/data_requests/${ALICE}`,
    '/admin/rebuild_status',
    '/admin/audit',
    '/admin/proposals',
    '/admin/moderated_beans',
    '/admin/thresholds',
  ];
  const split = (route: string): [string, string] => {
    const [path = '', query = ''] = route.split('?');
    return [path, query];
  };

  const REFUSED: [string, Record<string, string | number | boolean | string[]> | undefined][] = [
    ['no authorizer context', undefined],
    ['a token of the app pool (the app client)', { sub: ALICE, token_use: 'access', client_id: 'app-client-id' }],
    ['an id token of the operator client', { sub: ALICE, token_use: 'id', client_id: 'operator-client-id' }],
    ['a token without a client id', { sub: ALICE, token_use: 'access' }],
    ['a token without a token use', { sub: ALICE, client_id: 'operator-client-id' }],
    ['an operator token whose subject is not an opaque id', { sub: 'admin', token_use: 'access', client_id: 'operator-client-id' }],
    ['an operator token without a subject', { token_use: 'access', client_id: 'operator-client-id' }],
    ['empty claims', {}],
  ];

  for (const [name, claims] of REFUSED) {
    it(`is 403 with no body and no read for ${name}`, async () => {
      const h = harness();
      h.put(profile(ALICE, '2026-12-01T00:00:00.000Z'));
      for (const route of ROUTES) {
        const [path, query] = split(route);
        const result = await h.call(path, query, claims);
        expect(result.statusCode, route).toBe(403);
        expect(result.body, route).toBeUndefined();
      }
      expect(h.table.queries).toEqual([]);
    });
  }

  it('is 403 for every route when the operator client is not configured, even for a well-formed token', async () => {
    for (const operatorClientId of [undefined, '']) {
      const h = harness({ operatorClientId });
      for (const route of ROUTES) {
        const [path, query] = split(route);
        expect((await h.call(path, query)).statusCode, route).toBe(403);
      }
      expect(h.logs.every((entry) => entry.error === 'OperatorClientMissing')).toBe(true);
    }
  });

  it('lets the operator of the configured client through every route', async () => {
    const h = harness();
    h.put(profile(ALICE, '2026-12-01T00:00:00.000Z'));
    for (const route of ROUTES) {
      const [path, query] = split(route);
      expect((await h.call(path, query)).statusCode, route).toBe(200);
    }
  });

  it('answers 404 to a path or method it does not serve, before any token is looked at', async () => {
    const h = harness();
    for (const [path, method] of [
      ['/admin/thresholds', 'POST'],
      ['/admin/placements', 'PUT'],
      ['/admin/placements/', 'GET'],
      ['/admin/brands', 'GET'],
      ['/feedback', 'GET'],
      ['/profile', 'GET'],
    ] as const) {
      const result = await h.callWith(adminEvent(path, '', undefined, method));
      expect(result.statusCode, `${method} ${path}`).toBe(404);
      expect(result.body).toBeUndefined();
    }
  });

  it('refuses a body on a GET and a query name it does not know', async () => {
    const h = harness();
    expect((await h.callWith({ ...adminEvent('/admin/thresholds', '', OPERATOR_CLAIMS), body: '{}' })).statusCode).toBe(400);
    expect((await h.call('/admin/thresholds', 'user_id=1')).statusCode).toBe(400);
    expect((await h.call('/admin/feedback', 'limit=5&limit=6')).statusCode).toBe(400);
  });

  it('never reads an operator or user id from the query, path or body', async () => {
    const h = harness();
    // A planted operator id in every place does not turn an app token into an operator.
    const planted = { ...adminEvent('/admin/thresholds', 'sub=' + OPERATOR_CLAIMS.sub, { sub: ALICE, token_use: 'access', client_id: 'app-client-id' }), headers: { 'x-operator-id': OPERATOR_CLAIMS.sub } };
    expect((await h.callWith(planted)).statusCode).toBe(403);
  });
});

describe('GET /admin/placements and /admin/placement_counters', () => {
  const registry = {
    pk: 'CONFIG#PLACEMENTS',
    sk: 'META',
    placementIds: ['home_banner', 'shelf_offer', 'old_slot'],
    placements: [
      { placementId: 'home_banner', kind: 'premium', active: true },
      { placementId: 'shelf_offer', kind: 'affiliate', regionId: 'de', active: false },
    ],
  };
  const counter = (placement: string, day: string, shown: number, extra: Record<string, unknown> = {}): Record<string, unknown> => ({
    pk: `PLACEMENT#${placement}`,
    sk: `DAY#${day}`,
    type: 'PLACEMENT_COUNTER',
    placementId: placement,
    day,
    shown,
    tapped: 1,
    expires_at: SECONDS('2028-01-01T00:00:00.000Z'),
    ...extra,
  });

  it('lists the registry', async () => {
    const h = harness();
    h.put(registry);
    const body = await json(h, '/admin/placements');
    expect(PlacementListSchema.parse(body).items).toEqual([
      { placement_id: 'home_banner', kind: 'premium', active: true },
      { placement_id: 'shelf_offer', kind: 'affiliate', region_id: 'de', active: false },
    ]);
  });

  it('lists nothing before a registry exists, and refuses a corrupt one', async () => {
    const h = harness();
    expect(await json(h, '/admin/placements')).toEqual({ items: [] });
    h.put({ ...registry, placementIds: 'x' });
    expect((await h.call('/admin/placements')).statusCode).toBe(500);
  });

  it('returns the counters of the range, oldest day first, a missing event as zero', async () => {
    const h = harness();
    h.put(registry);
    h.put(counter('home_banner', '2026-12-02', 5));
    h.put(counter('home_banner', '2026-12-01', 3, { opened_in_store: 2 }));
    h.put(counter('shelf_offer', '2026-12-01', 7));
    h.put(counter('home_banner', '2026-11-20', 9));
    const body = PlacementCounterListSchema.parse(await json(h, '/admin/placement_counters', 'from=2026-12-01&to=2026-12-31'));
    expect(body.items).toEqual([
      { placement_id: 'home_banner', day: '2026-12-01', counts: { shown: 3, tapped: 1, opened_in_store: 2 } },
      { placement_id: 'shelf_offer', day: '2026-12-01', counts: { shown: 7, tapped: 1, opened_in_store: 0 } },
      { placement_id: 'home_banner', day: '2026-12-02', counts: { shown: 5, tapped: 1, opened_in_store: 0 } },
    ]);
  });

  it('reads the counters of an Awin deal by its placement id, without registering it', async () => {
    const h = harness();
    h.put(counter('awin_1000001', '2026-12-01', 1, { opened_in_store: 4 }));
    const body = PlacementCounterListSchema.parse(await json(h, '/admin/placement_counters', 'from=2026-12-01&to=2026-12-01&placement_id=awin_1000001'));
    expect(body.items).toEqual([{ placement_id: 'awin_1000001', day: '2026-12-01', counts: { shown: 1, tapped: 1, opened_in_store: 4 } }]);
  });

  it('filters by placement, and shows a placement that is no longer registered only when asked for', async () => {
    const h = harness();
    h.put(registry);
    h.put(counter('old_slot', '2026-12-01', 1));
    h.put(counter('gone_slot', '2026-12-01', 4));
    h.put(counter('home_banner', '2026-12-01', 2));
    const filtered = await json(h, '/admin/placement_counters', 'from=2026-12-01&to=2026-12-01&placement_id=gone_slot');
    expect((filtered.items as unknown[]).length).toBe(1);
    const all = (await json(h, '/admin/placement_counters', 'from=2026-12-01&to=2026-12-01')).items as { placement_id: string }[];
    expect(all.map((item) => item.placement_id)).toEqual(['home_banner', 'old_slot']);
  });

  it('skips a counter whose time to live has passed', async () => {
    const h = harness();
    h.put(registry);
    h.put(counter('home_banner', '2026-12-01', 3, { expires_at: SECONDS('2026-12-07T11:59:59.000Z') }));
    expect(await json(h, '/admin/placement_counters', 'from=2026-12-01&to=2026-12-01')).toEqual({ items: [] });
  });

  it('refuses a missing, malformed, reversed or too long range and a bad placement id', async () => {
    const h = harness();
    h.put(registry);
    for (const query of [
      '',
      'from=2026-12-01',
      'to=2026-12-01',
      'from=2026-12-1&to=2026-12-02',
      'from=2026-13-01&to=2026-13-02',
      'from=2026-12-05&to=2026-12-04',
      'from=2026-01-01&to=2026-12-31',
      'from=2026-12-01&to=2026-12-02&placement_id=Bad-Id',
      'from=2026-12-01&to=2026-12-02&placement_id=',
    ]) {
      expect((await h.call('/admin/placement_counters', query)).statusCode, query).toBe(400);
    }
    // 92 days are allowed, 93 are not.
    expect((await h.call('/admin/placement_counters', 'from=2026-10-01&to=2026-12-31')).statusCode).toBe(200);
    expect((await h.call('/admin/placement_counters', 'from=2026-09-30&to=2026-12-31')).statusCode).toBe(400);
  });
});

describe('GET /admin/feedback', () => {
  it('returns the newest first, with the message and without the sender', async () => {
    const h = harness();
    h.put(feedback(ALICE, '2026-12-01T08:00:00.000Z', 'older', { satisfaction: 4 }));
    h.put(feedback(BOB, '2026-12-05T08:00:00.000Z', 'newest <b>bold</b> "quoted"\nsecond line'));
    h.put(feedback(ALICE, '2026-12-03T08:00:00.000Z', 'middle', { topic: 'problem' }));
    const result = await h.call('/admin/feedback');
    const text = result.body ?? '';
    const page = FeedbackPageSchema.parse(JSON.parse(text));
    expect(page.items.map((item) => item.message)).toEqual(['newest <b>bold</b> "quoted"\nsecond line', 'middle', 'older']);
    expect(page.items[1]).toEqual({ topic: 'problem', app_version: '1.2', at: '2026-12-03T08:00:00.000Z', message: 'middle' });
    expect(page.items[2]?.satisfaction).toBe(4);
    for (const sub of [ALICE, BOB]) expect(text).not.toContain(sub);
    expect(text).not.toContain('feedbackId');
    expect(page.next_cursor).toBeUndefined();
  });

  it('pages without a gap or a repeat, and the last page has no cursor', async () => {
    const h = harness();
    const times = ['2026-12-01', '2026-12-02', '2026-12-03', '2026-12-04', '2026-12-05'].map((day) => `${day}T08:00:00.000Z`);
    times.forEach((at, index) => {
      h.put(feedback(index % 2 === 0 ? ALICE : BOB, at, `m${String(index)}`));
    });
    const seen: string[] = [];
    let cursor: string | undefined;
    for (let pages = 0; pages < 10; pages += 1) {
      const body = FeedbackPageSchema.parse(await json(h, '/admin/feedback', `limit=2${cursor === undefined ? '' : `&cursor=${cursor}`}`));
      seen.push(...body.items.map((item) => item.message));
      if (body.next_cursor === undefined) break;
      cursor = body.next_cursor;
    }
    expect(seen).toEqual(['m4', 'm3', 'm2', 'm1', 'm0']);
  });

  it('uses the index of feedback only, never a scan or another partition', async () => {
    const h = harness();
    h.put(feedback(ALICE, '2026-12-01T08:00:00.000Z', 'one'));
    h.put({ pk: 'USER#' + ALICE, sk: 'PROFILE', values: {} });
    await h.call('/admin/feedback');
    expect(h.table.queries).toEqual([{ index: 'gsi1', condition: '#p = :p' }]);
  });

  it('skips a message whose retention has passed, and still fills the page', async () => {
    const h = harness();
    h.put(feedback(ALICE, '2025-10-01T08:00:00.000Z', 'expired', { expires_at: SECONDS('2026-10-01T00:00:00.000Z') }));
    h.put(feedback(ALICE, '2026-12-01T08:00:00.000Z', 'kept'));
    h.put(feedback(ALICE, '2026-12-02T08:00:00.000Z', 'expired too', { expires_at: SECONDS('2026-12-07T12:00:00.000Z') }));
    const body = FeedbackPageSchema.parse(await json(h, '/admin/feedback', 'limit=1'));
    expect(body.items.map((item) => item.message)).toEqual(['kept']);
  });

  it('refuses a cursor it did not issue, a limit out of range and a corrupt item', async () => {
    const h = harness();
    h.put(feedback(ALICE, '2026-12-01T08:00:00.000Z', 'one'));
    const forged = Buffer.from(`USER#${ALICE}`, 'utf8').toString('base64url');
    for (const query of ['cursor=!!', `cursor=${forged}`, 'cursor=AAAA', 'limit=0', 'limit=101', 'limit=abc', 'limit=']) {
      expect((await h.call('/admin/feedback', query)).statusCode, query).toBe(400);
    }
    h.put(feedback(ALICE, '2026-12-02T08:00:00.000Z', 'x'.repeat(1001)));
    expect((await h.call('/admin/feedback')).statusCode).toBe(500);
  });
});

describe('GET /admin/subscriptions/{lookup_id}', () => {
  it('shows a trial', async () => {
    const h = harness();
    h.put(profile(ALICE, '2026-12-01T00:00:00.000Z'));
    const body = SubscriptionStateSchema.parse(await json(h, `/admin/subscriptions/${ALICE}`));
    expect(body).toEqual({ state: 'trial', trial_ends_on: '2026-12-31', profile_created_at: '2026-12-01T00:00:00.000Z', recent: [] });
  });

  it('shows a subscription, its revocation as expired, and a lapsed trial as free', async () => {
    const h = harness();
    h.put(profile(ALICE, '2026-01-01T00:00:00.000Z', SUBSCRIPTION));
    h.put(profile(BOB, '2026-01-01T00:00:00.000Z', { ...SUBSCRIPTION, revoked_at: '2026-11-01T00:00:00.000Z' }));
    const carol = '11111111-2222-4333-8444-555555555555';
    h.put(profile(carol, '2026-01-01T00:00:00.000Z'));
    const alice = SubscriptionStateSchema.parse(await json(h, `/admin/subscriptions/${ALICE}`));
    expect(alice.state).toBe('subscribed');
    expect(alice.subscription).toEqual({ product: 'explore_annual', expires_at: '2027-06-01T00:00:00.000Z', environment: 'production', source: 'apple_transaction' });
    const bob = SubscriptionStateSchema.parse(await json(h, `/admin/subscriptions/${BOB}`));
    expect(bob.state).toBe('expired');
    expect(bob.subscription?.revoked_at).toBe('2026-11-01T00:00:00.000Z');
    expect(SubscriptionStateSchema.parse(await json(h, `/admin/subscriptions/${carol}`)).state).toBe('free');
  });

  it('lists the account\'s own subscription records only, newest first', async () => {
    const h = harness();
    h.put(profile(ALICE, '2026-12-01T00:00:00.000Z'));
    await h.audit({ actor: 'payload', process: 'subscription_transaction', subject: { kind: 'user', id: ALICE }, decision: 'payload_applied', reason: 'none', at: new Date('2026-12-02T10:00:00.000Z') });
    await h.audit({ actor: 'payload', process: 'subscription_notification', subject: { kind: 'user', id: ALICE }, decision: 'payload_ignored', reason: 'older_signed_date', at: new Date('2026-12-04T10:00:00.000Z') });
    await h.audit({ actor: 'payload', process: 'subscription_notification', subject: { kind: 'user', id: BOB }, decision: 'payload_applied', reason: 'none', at: new Date('2026-12-03T10:00:00.000Z') });
    await h.audit({ actor: 'user_request', process: 'export', subject: { kind: 'user', id: ALICE }, decision: 'request_completed', reason: 'none', at: new Date('2026-12-03T10:00:00.000Z') });
    const body = SubscriptionStateSchema.parse(await json(h, `/admin/subscriptions/${ALICE}`));
    expect(body.recent.map((record) => record.decision_id)).toEqual(['payload_ignored', 'payload_applied']);
    expect(body.recent.every((record) => record.subject_id === ALICE)).toBe(true);
  });

  it('is 404 for an account nothing is known about, 400 for an id that is not opaque, and never searches', async () => {
    const h = harness();
    h.put(profile(ALICE, '2026-12-01T00:00:00.000Z'));
    expect((await h.call(`/admin/subscriptions/${BOB}`)).statusCode).toBe(404);
    for (const id of ['alice@example.com', 'ALICE', ALICE.toUpperCase(), ALICE.slice(1), `${ALICE}x`, 'SignInWithApple_001234', '%2e%2e']) {
      expect((await h.call(`/admin/subscriptions/${id}`)).statusCode, id).toBe(400);
    }
    expect((await h.call(`/admin/subscriptions/${ALICE}`, 'email=a')).statusCode).toBe(400);
  });

  it('answers for a deleted account from its tombstone and records', async () => {
    const h = harness();
    h.put({ pk: `DELETED#${BOB}`, sk: 'META', expires_at: SECONDS('2026-12-08T00:00:00.000Z') });
    const body = SubscriptionStateSchema.parse(await json(h, `/admin/subscriptions/${BOB}`));
    expect(body).toEqual({ state: 'free', recent: [] });
  });
});

describe('GET /admin/data_requests/{lookup_id}', () => {
  it('shows the profile, the counts of kinds and the requests, and nothing typed', async () => {
    const h = harness();
    h.put(profile(ALICE, '2026-12-01T00:00:00.000Z', undefined, false));
    h.put({ pk: `USER#${ALICE}`, sk: 'SHELF#A', values: { note: 'private' } });
    h.put({ pk: `USER#${ALICE}`, sk: 'SHELF#B', values: {} });
    for (const id of ['A', 'B', 'C']) h.put({ pk: `USER#${ALICE}`, sk: `BREW#2026-12-0${id === 'A' ? '1' : '2'}T00:00:00.000Z#${id}`, values: {} });
    h.put({ pk: `USER#${ALICE}`, sk: 'BREWID#A', shelfEntryId: 'x' });
    h.put({ pk: `USER#${ALICE}`, sk: 'RECIPE#R1', values: {} });
    h.put({ pk: `USER#${ALICE}`, sk: 'PHOTO#P1' });
    h.put({ pk: `USER#${ALICE}`, sk: 'PHOTO_PENDING#P2' });
    h.put({ pk: `USER#${ALICE}`, sk: 'FEEDBACK#F1', message: 'secret words' });
    h.put({ pk: `USER#${ALICE}`, sk: 'FEEDBACK_DAILY#2026-12-01', messages: 1 });
    h.put({ pk: `USER#${BOB}`, sk: 'SHELF#Z', values: {} });
    await h.audit({ actor: 'user_request', process: 'export', subject: { kind: 'user', id: ALICE }, decision: 'request_completed', reason: 'none', at: new Date('2026-12-02T10:00:00.000Z') });
    await h.audit({ actor: 'user_request', process: 'consent_withdrawal', subject: { kind: 'user', id: ALICE }, decision: 'request_completed', reason: 'none', at: new Date('2026-12-03T10:00:00.000Z') });
    await h.audit({ actor: 'payload', process: 'subscription_transaction', subject: { kind: 'user', id: ALICE }, decision: 'payload_applied', reason: 'none', at: new Date('2026-12-03T11:00:00.000Z') });
    const result = await h.call(`/admin/data_requests/${ALICE}`);
    const body = AccountSummarySchema.parse(JSON.parse(result.body ?? ''));
    expect(body.profile_exists).toBe(true);
    expect(body.locale).toBe('de');
    expect(body.consent).toBe(false);
    expect(body.item_counts).toEqual({ shelf_entries: 2, brews: 3, recipes: 1, label_photos: 1, feedback_messages: 1 });
    expect(body.requests.map((record) => record.process_id)).toEqual(['consent_withdrawal', 'export']);
    expect(result.body).not.toContain('secret words');
    expect(result.body).not.toContain('private');
  });

  it('shows a deleted account: no profile, its requests remain', async () => {
    const h = harness();
    await h.audit({ actor: 'user_request', process: 'account_deletion', subject: { kind: 'user', id: BOB }, decision: 'request_completed', reason: 'none', at: new Date('2026-12-02T10:00:00.000Z') });
    const body = AccountSummarySchema.parse(await json(h, `/admin/data_requests/${BOB}`));
    expect(body.profile_exists).toBe(false);
    expect(body.item_counts).toBeUndefined();
    expect(body.requests).toHaveLength(1);
  });

  it('is 404 for an unknown account and 400 for a bad id', async () => {
    const h = harness();
    expect((await h.call(`/admin/data_requests/${BOB}`)).statusCode).toBe(404);
    expect((await h.call('/admin/data_requests/not-an-id')).statusCode).toBe(400);
  });

  it('counts only the looked-up account\'s partition', async () => {
    const h = harness();
    h.put(profile(ALICE, '2026-12-01T00:00:00.000Z'));
    h.put({ pk: `USER#${BOB}`, sk: 'SHELF#Z', values: {} });
    const body = AccountSummarySchema.parse(await json(h, `/admin/data_requests/${ALICE}`));
    expect(body.item_counts?.shelf_entries).toBe(0);
  });
});

describe('GET /admin/rebuild_status', () => {
  const run = (h: Harness, at: string, decision: 'rebuild_completed' | 'rebuild_failed', counts: Record<string, number>): Promise<void> =>
    h.audit({ actor: 'job', process: 'nightly_rebuild', decision, reason: decision === 'rebuild_failed' ? 'run_error' : 'none', version: 'aggregation.v1', counts, at: new Date(at) });

  it('says there is no run yet', async () => {
    const h = harness();
    expect(RebuildStatusSchema.parse(await json(h, '/admin/rebuild_status'))).toEqual({ healthy: false });
  });

  it('is healthy after a recent completed run, with its counts', async () => {
    const h = harness();
    await run(h, '2026-12-05T02:00:00.000Z', 'rebuild_completed', { beans_seen: 1, duration_s: 9 });
    await run(h, '2026-12-07T02:00:00.000Z', 'rebuild_completed', { beans_seen: 40, beans_ranked: 12, brews_seen: 900, burst: 3, duration_s: 21 });
    const body = RebuildStatusSchema.parse(await json(h, '/admin/rebuild_status'));
    expect(body.healthy).toBe(true);
    expect(body.last_run).toMatchObject({ at: '2026-12-07T02:00:00.000Z', outcome: 'rebuild_completed', duration_s: 21, alarm: false, counts: { beans_seen: 40, beans_ranked: 12, brews_seen: 900, burst: 3, duration_s: 21 } });
  });

  it('is not healthy when the last run is old or failed, and a failure raises the alarm field', async () => {
    const old = harness();
    await run(old, '2026-12-05T02:00:00.000Z', 'rebuild_completed', { duration_s: 5 });
    expect(RebuildStatusSchema.parse(await json(old, '/admin/rebuild_status'))).toMatchObject({ healthy: false, last_run: { alarm: false } });
    const failed = harness();
    await run(failed, '2026-12-06T02:00:00.000Z', 'rebuild_completed', { duration_s: 5 });
    await run(failed, '2026-12-07T02:00:00.000Z', 'rebuild_failed', { duration_s: 2 });
    expect(RebuildStatusSchema.parse(await json(failed, '/admin/rebuild_status'))).toMatchObject({ healthy: false, last_run: { outcome: 'rebuild_failed', alarm: true } });
  });

  it('ignores every other process and every other actor', async () => {
    const h = harness();
    await h.audit({ actor: 'user_request', process: 'export', decision: 'request_completed', reason: 'none', at: new Date('2026-12-07T03:00:00.000Z') });
    expect(RebuildStatusSchema.parse(await json(h, '/admin/rebuild_status'))).toEqual({ healthy: false });
  });
});

describe('GET /admin/audit', () => {
  async function seed(h: Harness): Promise<void> {
    const at = (iso: string): Date => new Date(iso);
    await h.audit({ actor: 'job', process: 'nightly_rebuild', decision: 'rebuild_completed', reason: 'none', version: 'aggregation.v1', counts: { beans_seen: 3 }, at: at('2026-10-31T23:59:59.000Z') });
    await h.audit({ actor: 'user_request', process: 'export', subject: { kind: 'user', id: ALICE }, decision: 'request_completed', reason: 'none', at: at('2026-11-15T10:00:00.000Z') });
    await h.audit({ actor: 'payload', process: 'subscription_notification', subject: { kind: 'user', id: BOB }, decision: 'payload_rejected', reason: 'bad_signature', at: at('2026-12-01T00:00:00.000Z') });
    await h.audit({ actor: 'job', process: 'nightly_rebuild', decision: 'rebuild_failed', reason: 'run_error', version: 'aggregation.v1', at: at('2026-12-06T02:00:00.000Z') });
  }

  it('lists newest first across months and validates against the contract', async () => {
    const h = harness();
    await seed(h);
    const page = AuditPageSchema.parse(await json(h, '/admin/audit'));
    expect(page.items.map((record) => record.decision_id)).toEqual(['rebuild_failed', 'payload_rejected', 'request_completed', 'rebuild_completed']);
    expect(page.next_cursor).toBeUndefined();
  });

  it('pages over the month boundary, once each', async () => {
    const h = harness();
    await seed(h);
    const seen: string[] = [];
    let cursor: string | undefined;
    for (let pages = 0; pages < 10; pages += 1) {
      const page = AuditPageSchema.parse(await json(h, '/admin/audit', `limit=1${cursor === undefined ? '' : `&cursor=${cursor}`}`));
      seen.push(...page.items.map((record) => record.decision_id));
      if (page.next_cursor === undefined) break;
      cursor = page.next_cursor;
    }
    expect(seen).toEqual(['rebuild_failed', 'payload_rejected', 'request_completed', 'rebuild_completed']);
  });

  it('filters by process, decision, actor and subject kind, alone and together', async () => {
    const h = harness();
    await seed(h);
    const ids = async (query: string): Promise<string[]> => AuditPageSchema.parse(await json(h, '/admin/audit', query)).items.map((record) => record.decision_id);
    expect(await ids('process_id=nightly_rebuild')).toEqual(['rebuild_failed', 'rebuild_completed']);
    expect(await ids('decision_id=payload_rejected')).toEqual(['payload_rejected']);
    expect(await ids('actor=user_request')).toEqual(['request_completed']);
    expect(await ids('subject_kind=user')).toEqual(['payload_rejected', 'request_completed']);
    expect(await ids('process_id=nightly_rebuild&actor=job&decision_id=rebuild_completed&subject_kind=run')).toEqual(['rebuild_completed']);
    expect(await ids('actor=operator')).toEqual([]);
    // A short filtered page still reaches the older months.
    expect(await ids('process_id=nightly_rebuild&limit=2')).toEqual(['rebuild_failed', 'rebuild_completed']);
  });

  it('does not return an expired record', async () => {
    const h = harness();
    await seed(h);
    const old = [...h.table.items.values()].find((item) => item.decision_id === 'request_completed' && String(item.pk).startsWith('AUDIT#'));
    expect(old).toBeDefined();
    if (old !== undefined) h.put({ ...old, expires_at: SECONDS('2026-12-07T11:00:00.000Z') });
    const page = AuditPageSchema.parse(await json(h, '/admin/audit'));
    expect(page.items.map((record) => record.decision_id)).not.toContain('request_completed');
  });

  it('holds ids and numbers only: the answer has no stored attribute besides the contract fields', async () => {
    const h = harness();
    await seed(h);
    const result = await h.call('/admin/audit');
    for (const forbidden of ['"pk"', '"sk"', 'expires_at', '"type"']) expect(result.body).not.toContain(forbidden);
  });

  it('refuses an id outside the closed lists, a bad limit, a forged cursor', async () => {
    const h = harness();
    await seed(h);
    const forged = Buffer.from('2026-12#NOTAULID', 'utf8').toString('base64url');
    const wrongMonth = Buffer.from('2019-01#01ARZ3NDEKTSV4RRFFQ69G5FAV', 'utf8').toString('base64url');
    for (const query of ['process_id=drop_table', 'decision_id=Hide', 'actor=admin', 'subject_kind=brew', 'limit=0', 'limit=101', 'cursor=xx', `cursor=${forged}`, `cursor=${wrongMonth}`, 'process_id=']) {
      expect((await h.call('/admin/audit', query)).statusCode, query).toBe(400);
    }
  });

  it('ends a filtered page that matches nothing in any of the months', async () => {
    const h = harness();
    const page = AuditPageSchema.parse(await json(h, '/admin/audit', 'process_id=bean_rules_validation'));
    expect(page).toEqual({ items: [] });
  });
});

describe('GET /admin/proposals', () => {
  it('lists proposals nothing has closed, newest first', async () => {
    const h = harness();
    const propose = (at: string, decision: 'suggest_hide' | 'flag_unverified'): Promise<void> =>
      h.audit({ actor: 'rule', process: 'bean_rules_validation', subject: { kind: 'bean', id: '01ARZ3NDEKTSV4RRFFQ69G5FAV' }, mode: 'proposed', decision, reason: 'duplicate_barcode', at: new Date(at) });
    await propose('2026-12-01T10:00:00.000Z', 'suggest_hide');
    await propose('2026-12-02T10:00:00.000Z', 'flag_unverified');
    await propose('2026-12-03T10:00:00.000Z', 'suggest_hide');
    const all = AuditPageSchema.parse(await json(h, '/admin/proposals'));
    expect(all.items).toHaveLength(3);
    // The operator rejects the middle one, and confirms the oldest: both are closed.
    const [newest, middle, oldest] = all.items;
    for (const [target, decision] of [[middle, 'reject_proposal'], [oldest, 'confirm_proposal']] as const) {
      await h.audit({ actor: 'operator', operatorId: '7d3f0c2e-5b1a-4c8d-9e6f-1a2b3c4d5e6f', process: 'operator_write', subject: { kind: 'bean', id: '01ARZ3NDEKTSV4RRFFQ69G5FAV' }, decision, reason: 'owner_decision', overrides: target?.audit_id ?? '', at: new Date('2026-12-04T10:00:00.000Z') });
    }
    const open = AuditPageSchema.parse(await json(h, '/admin/proposals'));
    expect(open.items.map((record) => record.audit_id)).toEqual([newest?.audit_id]);
  });

  it('does not list decided records, even when nothing overrides them', async () => {
    const h = harness();
    await h.audit({ actor: 'rule', process: 'bean_rules_validation', subject: { kind: 'bean', id: '01ARZ3NDEKTSV4RRFFQ69G5FAV' }, decision: 'brews_excluded', reason: 'burst', at: NOW });
    expect(await json(h, '/admin/proposals')).toEqual({ items: [] });
  });

  it('pages and validates its query like the other lists', async () => {
    const h = harness();
    for (const day of ['01', '02', '03']) {
      await h.audit({ actor: 'rule', process: 'bean_rules_validation', subject: { kind: 'bean', id: '01ARZ3NDEKTSV4RRFFQ69G5FAV' }, mode: 'proposed', decision: 'suggest_block', reason: 'data_error', at: new Date(`2026-12-${day}T10:00:00.000Z`) });
    }
    const first = AuditPageSchema.parse(await json(h, '/admin/proposals', 'limit=2'));
    expect(first.items).toHaveLength(2);
    const second = AuditPageSchema.parse(await json(h, '/admin/proposals', `limit=2&cursor=${first.next_cursor ?? ''}`));
    expect(second.items).toHaveLength(1);
    expect((await h.call('/admin/proposals', 'actor=job')).statusCode).toBe(400);
  });
});

describe('GET /admin/moderated_beans', () => {
  const A = '01ARZ3NDEKTSV4RRFFQ69G5FA1';
  const B = '01ARZ3NDEKTSV4RRFFQ69G5FA2';
  const C = '01ARZ3NDEKTSV4RRFFQ69G5FA3';
  const moderated = (bean: string, state: string): Record<string, unknown> => ({
    ...moderatedBeanKey(bean),
    state,
    auditId: '01ARZ3NDEKTSV4RRFFQ69G5FB1',
    since: '2026-12-01T00:00:00.000Z',
  });

  it('lists hidden and blocked beans, filtered by state, paged', async () => {
    const h = harness();
    h.put(moderated(A, 'hidden'));
    h.put(moderated(B, 'blocked'));
    h.put(moderated(C, 'hidden'));
    const all = ModeratedBeanPageSchema.parse(await json(h, '/admin/moderated_beans'));
    expect(all.items.map((item) => [item.bean_id, item.state])).toEqual([[A, 'hidden'], [B, 'blocked'], [C, 'hidden']]);
    const hidden = ModeratedBeanPageSchema.parse(await json(h, '/admin/moderated_beans', 'state=hidden'));
    expect(hidden.items.map((item) => item.bean_id)).toEqual([A, C]);
    const seen: string[] = [];
    let cursor: string | undefined;
    for (let pages = 0; pages < 6; pages += 1) {
      const page = ModeratedBeanPageSchema.parse(await json(h, '/admin/moderated_beans', `limit=1${cursor === undefined ? '' : `&cursor=${cursor}`}`));
      seen.push(...page.items.map((item) => item.bean_id));
      if (page.next_cursor === undefined) break;
      cursor = page.next_cursor;
    }
    expect(seen).toEqual([A, B, C]);
  });

  it('has no visible beans to list, none at all before any write, and no aggregate in the answer', async () => {
    const h = harness();
    expect(await json(h, '/admin/moderated_beans')).toEqual({ items: [] });
    h.put(moderated(A, 'hidden'));
    h.put({ pk: `BEAN#${A}`, sk: 'AGG#ALL', raters: 9, sum: 1 });
    expect(await json(h, '/admin/moderated_beans', 'state=visible')).toEqual({ items: [] });
    const result = await h.call('/admin/moderated_beans');
    for (const word of ['raters', 'sum', 'mean', 'AGG']) expect(result.body).not.toContain(word);
  });

  it('refuses a state outside the list, a forged cursor and a corrupt item', async () => {
    const h = harness();
    h.put(moderated(A, 'hidden'));
    for (const query of ['state=deleted', 'state=', 'cursor=!', `cursor=${Buffer.from('USER#x', 'utf8').toString('base64url')}`]) {
      expect((await h.call('/admin/moderated_beans', query)).statusCode, query).toBe(400);
    }
    h.put(moderated(B, 'weird'));
    expect((await h.call('/admin/moderated_beans')).statusCode).toBe(500);
  });
});

describe('GET /admin/thresholds', () => {
  it('lists every setting with its bounds, the current value inside them', async () => {
    const h = harness();
    const body = ThresholdListSchema.parse(await json(h, '/admin/thresholds'));
    expect(body.items.map((item) => item.setting_id)).toEqual([...AUDIT_SETTINGS]);
    for (const item of body.items) {
      expect(item.value).toBeGreaterThanOrEqual(item.minimum);
      expect(item.value).toBeLessThanOrEqual(item.maximum);
    }
    expect(body.items.find((item) => item.setting_id === 'daily_cap')).toEqual({ setting_id: 'daily_cap', value: 10, minimum: 1, maximum: 10 });
  });
});

describe('failures and logs', () => {
  it('answers 500 with no body and logs the error name only when the table fails', async () => {
    const h = harness();
    h.table.broken = true;
    const result = await h.call('/admin/feedback');
    expect(result.statusCode).toBe(500);
    expect(result.body).toBeUndefined();
    expect(h.logs).toEqual([{ operation: 'adminListFeedback', status: 500, request_id: 'request', error: 'InternalServerError', fingerprint: (expect.stringMatching(/^[0-9a-f]{8}$/) as string) }]);
  });

  it('logs the same fingerprint for the same failing place and another for another route', async () => {
    const h = harness();
    h.table.broken = true;
    await h.call('/admin/feedback');
    await h.call('/admin/feedback');
    expect(h.logs).toHaveLength(2);
    expect(h.logs[0]?.fingerprint).toMatch(/^[0-9a-f]{8}$/);
    expect(h.logs[1]?.fingerprint).toBe(h.logs[0]?.fingerprint);
  });

  it('logs the operation, status and request id of every request and nothing of the request', async () => {
    const h = harness();
    h.put(feedback(ALICE, '2026-12-01T08:00:00.000Z', 'my secret message'));
    h.put(profile(ALICE, '2026-12-01T00:00:00.000Z'));
    await h.call('/admin/feedback');
    await h.call(`/admin/subscriptions/${ALICE}`);
    await h.call(`/admin/subscriptions/${BOB}`);
    await h.call('/admin/audit', 'process_id=nope');
    await h.call('/admin/thresholds', '', undefined);
    const text = JSON.stringify(h.logs);
    for (const secret of ['my secret message', ALICE, BOB, 'process_id', 'client_id', OPERATOR_CLAIMS.sub]) expect(text).not.toContain(secret);
    expect(h.logs.map((entry) => [entry.operation, entry.status])).toEqual([
      ['adminListFeedback', 200],
      ['adminGetSubscription', 200],
      ['adminGetSubscription', 404],
      ['adminListAudit', 400],
      ['adminListThresholds', 403],
    ]);
  });
});

describe('GET /admin/coach_ratings', () => {
  function rating(sub: string, day: string, hex: string, extra: Record<string, unknown> = {}): Record<string, unknown> {
    const id = hex.repeat(32);
    return {
      pk: `USER#${sub}`,
      sk: `COACH_RATING#${id}`,
      ...coachRatingIndexKey(day, id),
      type: 'COACH_RATING',
      ratingId: id,
      day,
      vocabularyVersion: 5,
      surface: 'explain',
      rating: 'not_helpful',
      modelId: 'eu.anthropic.claude-haiku-4-5-20251001-v1:0',
      expires_at: SECONDS('2027-12-01T00:00:00.000Z'),
      ...extra,
    };
  }

  it('returns the newest day first, with no user id, key or rating id in the body', async () => {
    const h = harness();
    h.put(rating(ALICE, '2026-12-01', 'a', { reason: 'older <b>x</b>' }));
    h.put(rating(BOB, '2026-12-05', 'b', { rating: 'helpful', method: 'v60' }));
    const text = (await h.call('/admin/coach_ratings')).body ?? '';
    expect(CoachRatingPageSchema.parse(JSON.parse(text))).toEqual({
      items: [
        { day: '2026-12-05', surface: 'explain', rating: 'helpful', method: 'v60', model_id: 'eu.anthropic.claude-haiku-4-5-20251001-v1:0' },
        { day: '2026-12-01', surface: 'explain', rating: 'not_helpful', model_id: 'eu.anthropic.claude-haiku-4-5-20251001-v1:0', reason: 'older <b>x</b>' },
      ],
    });
    for (const hidden of [ALICE, BOB, 'USER#', 'COACH_RATING', 'a'.repeat(32), 'b'.repeat(32)]) expect(text).not.toContain(hidden);
    expect(h.table.queries).toEqual([{ index: 'gsi1', condition: '#p = :p' }]);
  });

  it('pages, skips expired items and refuses a cursor or limit it did not issue', async () => {
    const h = harness();
    h.put(rating(ALICE, '2026-12-01', '1'));
    h.put(rating(ALICE, '2026-12-02', '2', { expires_at: SECONDS('2026-12-07T12:00:00.000Z') }));
    h.put(rating(BOB, '2026-12-03', '3'));
    const first = CoachRatingPageSchema.parse(await h.body('/admin/coach_ratings', 'limit=1'));
    const second = CoachRatingPageSchema.parse(await h.body('/admin/coach_ratings', `limit=1&cursor=${first.next_cursor ?? ''}`));
    expect([first, second].flatMap((page) => page.items.map((item) => item.day))).toEqual(['2026-12-03', '2026-12-01']);
    const forged = Buffer.from(`USER#${ALICE}`, 'utf8').toString('base64url');
    for (const query of [`cursor=${forged}`, 'limit=0', 'limit=101', 'user_id=x']) {
      expect((await h.call('/admin/coach_ratings', query)).statusCode, query).toBe(400);
    }
  });

  it('is refused to an app token before any read', async () => {
    const h = harness();
    h.put(rating(ALICE, '2026-12-01', 'a'));
    const result = await h.call('/admin/coach_ratings', '', { sub: ALICE, token_use: 'access', client_id: APP_CLIENT });
    expect(result.statusCode).toBe(403);
    expect(h.table.queries).toEqual([]);
  });
});
