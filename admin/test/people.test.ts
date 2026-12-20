import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { beforeEach, describe, expect, it } from 'vitest';
import {
  ENTITLEMENT_STATES, ITEM_COUNT_KEYS, LOCALES, OPAQUE_ID, SUBSCRIPTION_ENVIRONMENTS, SUBSCRIPTION_PRODUCTS, SUBSCRIPTION_SOURCES,
  parseAccountSummary, parseSubscriptionState,
} from '../src/api.ts';
import { label, setLanguage } from '../src/labels.ts';
import { auditRecord, openView, settle, signedIn } from './helpers.ts';
import type { Handler } from './helpers.ts';

const USER = '9b2f6c1e-4d3a-4f5b-8c7d-1e2f3a4b5c6d';
const USER2 = '0a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d';
const BEAN = '01HZX3K9Q7M2N4P5R6S8T0V1WX';
const A1 = '01HZX3K9Q7M2N4P5R6S8T0V1A1';
const A2 = '01HZX3K9Q7M2N4P5R6S8T0V1A2';
const A3 = '01HZX3K9Q7M2N4P5R6S8T0V1A3';

const userRecord = (id: string, audit: string, extra: Record<string, unknown> = {}): Record<string, unknown> =>
  auditRecord({ audit_id: audit, actor: 'payload', process_id: 'subscription_transaction', subject_kind: 'user', subject_id: id, decision_id: 'rebuild_completed', counts: undefined, ...extra });

const SUB = {
  state: 'subscribed',
  trial_ends_on: '2026-11-20',
  profile_created_at: '2026-11-06T09:00:00Z',
  subscription: { product: 'explore_annual', expires_at: '2027-11-06T09:00:00Z', environment: 'production', source: 'apple_transaction' },
  recent: [userRecord(USER, A1)],
};
const COUNTS = { shelf_entries: 4, brews: 12, recipes: 1, label_photos: 0, feedback_messages: 2 };
const ACCOUNT = {
  profile_exists: true,
  locale: 'de',
  consent: true,
  item_counts: COUNTS,
  requests: [userRecord(USER, A2, { process_id: 'export', actor: 'user_request' })],
};

beforeEach(() => {
  setLanguage('en');
  window.sessionStorage.clear();
});

interface Answer { status: number; body?: unknown }
interface Options { audit?: Answer; sub?: Answer; req?: Answer }
function server(options: Options = {}): { handler: Handler; reads: string[]; methods: (string | undefined)[] } {
  const out = { reads: [] as string[], methods: [] as (string | undefined)[], handler: (() => ({ status: 404 })) as Handler };
  out.handler = (url, init) => {
    out.reads.push(url.pathname + url.search);
    out.methods.push(init?.method);
    if (url.pathname === '/admin/audit') return options.audit ?? { status: 200, body: { items: [userRecord(USER, A1), userRecord(USER, A3), userRecord(USER2, A2)] } };
    if (url.pathname === `/admin/subscriptions/${USER}`) return options.sub ?? { status: 200, body: SUB };
    if (url.pathname === `/admin/data_requests/${USER}`) return options.req ?? { status: 200, body: ACCOUNT };
    return { status: 404 };
  };
  return out;
}
async function open(s: ReturnType<typeof server>): ReturnType<typeof signedIn> {
  const harness = await signedIn(s.handler);
  await openView(harness.root, 'People');
  return harness;
}
const pick = async (root: ParentNode, id = USER): Promise<void> => {
  root.querySelector<HTMLButtonElement>(`li[data-account="${id}"] button`)?.click();
  await settle();
};

describe('the contract lists', () => {
  it('match contracts/admin.openapi.yaml', () => {
    const spec = readFileSync(join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'contracts', 'admin.openapi.yaml'), 'utf8');
    const ids = (name: string): string[] => {
      const block = spec.split(`x-api-enum: ${name}\n`)[1]?.split('enum:\n')[1] ?? '';
      const out: string[] = [];
      for (const line of block.split('\n')) {
        const m = /^\s+- ([a-z_]+)$/.exec(line);
        if (m === null) break;
        out.push(m[1] ?? '');
      }
      return out;
    };
    expect([...ENTITLEMENT_STATES]).toEqual(ids('entitlement_state'));
    expect([...SUBSCRIPTION_PRODUCTS]).toEqual(ids('subscription_product'));
    expect([...SUBSCRIPTION_ENVIRONMENTS]).toEqual(ids('subscription_environment'));
    expect([...SUBSCRIPTION_SOURCES]).toEqual(ids('subscription_source'));
    expect(spec).toContain('required: [shelf_entries, brews, recipes, label_photos, feedback_messages]');
    expect([...ITEM_COUNT_KEYS]).toEqual(['shelf_entries', 'brews', 'recipes', 'label_photos', 'feedback_messages']);
    const locale = /Locale:\n(?:.*\n){3}\s+enum:\n\s+- (\w+)\n\s+- (\w+)/.exec(spec);
    expect([...LOCALES]).toEqual([locale?.[1], locale?.[2]]);
    expect(spec).toContain(`pattern: '${OPAQUE_ID.source}'`);
  });

  it('has a label for each of the five item count keys', () => {
    expect(ITEM_COUNT_KEYS.map(label)).toEqual(['Shelf entries', 'Brews', 'Recipes', 'Label photos', 'Feedback messages']);
  });
});

describe('parsers', () => {
  it('accept the contract shapes', () => {
    expect(parseSubscriptionState(SUB)?.state).toBe('subscribed');
    expect(parseSubscriptionState({ state: 'free', recent: [] })).toEqual({ state: 'free', recent: [] });
    expect(parseSubscriptionState({ ...SUB, recent: Array.from({ length: 50 }, () => userRecord(USER, A1)) })?.recent).toHaveLength(50);
    expect(parseAccountSummary(ACCOUNT)?.item_counts?.brews).toBe(12);
    expect(parseAccountSummary({ profile_exists: false, requests: [] })).toEqual({ profile_exists: false, requests: [] });
    expect(parseAccountSummary({ ...ACCOUNT, requests: Array.from({ length: 100 }, () => userRecord(USER, A1)) })?.requests).toHaveLength(100);
  });

  it('refuse unknown properties, bad enums, bad days and too many items (subscription)', () => {
    expect(parseSubscriptionState({ ...SUB, extra: 1 })).toBeUndefined();
    expect(parseSubscriptionState({ state: 'free' })).toBeUndefined();
    for (const state of ['gold', '', 1]) expect(parseSubscriptionState({ ...SUB, state })).toBeUndefined();
    expect(parseSubscriptionState({ ...SUB, trial_ends_on: '2026-02-30' })).toBeUndefined();
    expect(parseSubscriptionState({ ...SUB, trial_ends_on: 'x' })).toBeUndefined();
    expect(parseSubscriptionState({ ...SUB, profile_created_at: 'nope' })).toBeUndefined();
    const sub = SUB.subscription;
    expect(parseSubscriptionState({ ...SUB, subscription: { ...sub, product: 'x' } })).toBeUndefined();
    expect(parseSubscriptionState({ ...SUB, subscription: { ...sub, environment: 'x' } })).toBeUndefined();
    expect(parseSubscriptionState({ ...SUB, subscription: { ...sub, source: 'x' } })).toBeUndefined();
    expect(parseSubscriptionState({ ...SUB, subscription: { ...sub, expires_at: 'x' } })).toBeUndefined();
    expect(parseSubscriptionState({ ...SUB, subscription: { ...sub, revoked_at: 'x' } })).toBeUndefined();
    expect(parseSubscriptionState({ ...SUB, subscription: { ...sub, extra: 1 } })).toBeUndefined();
    expect(parseSubscriptionState({ ...SUB, recent: [{ ...userRecord(USER, A1), extra: 1 }] })).toBeUndefined();
    expect(parseSubscriptionState({ ...SUB, recent: Array.from({ length: 51 }, () => userRecord(USER, A1)) })).toBeUndefined();
  });

  it('refuse unknown properties, bad enums, bad counters and too many items (account)', () => {
    expect(parseAccountSummary({ ...ACCOUNT, extra: 1 })).toBeUndefined();
    expect(parseAccountSummary({ requests: [] })).toBeUndefined();
    expect(parseAccountSummary({ ...ACCOUNT, profile_exists: 'yes' })).toBeUndefined();
    expect(parseAccountSummary({ ...ACCOUNT, locale: 'fr' })).toBeUndefined();
    expect(parseAccountSummary({ ...ACCOUNT, consent: 'yes' })).toBeUndefined();
    expect(parseAccountSummary({ ...ACCOUNT, item_counts: { ...COUNTS, note: 1 } })).toBeUndefined();
    expect(parseAccountSummary({ ...ACCOUNT, item_counts: { brews: 1 } })).toBeUndefined();
    expect(parseAccountSummary({ ...ACCOUNT, item_counts: { ...COUNTS, brews: -1 } })).toBeUndefined();
    expect(parseAccountSummary({ ...ACCOUNT, item_counts: { ...COUNTS, brews: 1.5 } })).toBeUndefined();
    expect(parseAccountSummary({ ...ACCOUNT, item_counts: { ...COUNTS, brews: 1_000_000_001 } })).toBeUndefined();
    expect(parseAccountSummary({ ...ACCOUNT, item_counts: { ...COUNTS, brews: 1_000_000_000 } })).toBeDefined();
    expect(parseAccountSummary({ ...ACCOUNT, requests: [{ ...userRecord(USER, A1), extra: 1 }] })).toBeUndefined();
    expect(parseAccountSummary({ ...ACCOUNT, requests: Array.from({ length: 101 }, () => userRecord(USER, A1)) })).toBeUndefined();
  });
});

describe('the People view', () => {
  it('is behind More and has no typed control, no link and no write', async () => {
    const s = server();
    const { root } = await open(s);
    expect(root.querySelector('#view h2')?.textContent).toBe('People');
    expect(root.querySelectorAll('#view input, #view textarea, #view select, #view [contenteditable], #view a')).toHaveLength(0);
    expect(s.reads).toContain('/admin/audit?subject_kind=user');
    expect(s.methods.every((m) => m === 'GET')).toBe(true);
  });

  it('lists each account once, from the audit records of subject kind user', async () => {
    const { root } = await open(server());
    expect([...root.querySelectorAll('li[data-account]')].map((li) => li.getAttribute('data-account'))).toEqual([USER, USER2]);
  });

  it('shows the subscription and the data requests of the picked account, read only', async () => {
    const s = server();
    const { root } = await open(s);
    await pick(root);
    const text = root.querySelector('#view')?.textContent ?? '';
    for (const part of ['Subscribed', '2026-11-20', 'Explore annual', 'Production', 'Apple transaction', '2027-11-06 09:00 UTC', 'DE', 'Consent given', 'Brews12', 'Shelf entries4', 'Export']) {
      expect(text, part).toContain(part);
    }
    expect(s.reads).toContain(`/admin/subscriptions/${USER}`);
    expect(s.reads).toContain(`/admin/data_requests/${USER}`);
    expect(s.methods.every((m) => m === 'GET')).toBe(true);
    const buttons = [...root.querySelectorAll<HTMLButtonElement>('#view button')].filter((b) => !b.hidden && !b.closest('[hidden]'));
    expect(buttons.map((b) => b.textContent)).toEqual(['Back to the list']);
    expect(root.querySelectorAll('#view input, #view textarea, #view a')).toHaveLength(0);
  });

  it('goes back to the list', async () => {
    const { root } = await open(server());
    await pick(root);
    expect(root.querySelector<HTMLElement>('.picker')?.hidden).toBe(true);
    [...root.querySelectorAll<HTMLButtonElement>('#view button')].find((b) => b.textContent === 'Back to the list')?.click();
    expect(root.querySelector<HTMLElement>('.picker')?.hidden).toBe(false);
    expect(root.querySelector<HTMLElement>('.detail')?.hidden).toBe(true);
  });

  it('says plainly when an account is not found (404)', async () => {
    const { root } = await open(server({ sub: { status: 404 }, req: { status: 404 } }));
    await pick(root);
    expect((root.querySelector('#view')?.textContent ?? '').match(/No account with this id\./g)).toHaveLength(2);
  });

  it('shows 403 and a bad answer without rendering it', async () => {
    const { root } = await open(server({ sub: { status: 403 }, req: { status: 200, body: { profile_exists: true, requests: [], extra: '<img src=x>' } } }));
    await pick(root);
    const text = root.querySelector('#view')?.textContent ?? '';
    expect(text).toContain('This account may not read this.');
    expect(text).toContain('The answer could not be read.');
    expect(root.querySelector('#view img')).toBeNull();
  });

  it('a 401 on the list ends the session', async () => {
    const { root } = await open(server({ audit: { status: 401 } }));
    expect(root.textContent).toContain('Your session ended.');
  });

  it('a 401 on an account ends the session', async () => {
    const { root } = await open(server({ sub: { status: 401 } }));
    await pick(root);
    expect(root.textContent).toContain('Your session ended.');
  });

  it('handles an empty list and a list error', async () => {
    const empty = await open(server({ audit: { status: 200, body: { items: [] } } }));
    expect(empty.root.querySelector('#view .note[role="status"]')?.textContent).toBe('No accounts in the audit log yet.');
    const failed = await open(server({ audit: { status: 403 } }));
    expect(failed.root.querySelector('#view [role="alert"]')?.textContent).toBe('This account may not read this.');
  });

  it('hides the open button of a record whose subject is not an account id, and makes no request for it', async () => {
    const odd = userRecord(USER, A1, { subject_id: BEAN });
    const s = server({ audit: { status: 200, body: { items: [odd, userRecord(USER, A2)] } } });
    const { root } = await open(s);
    expect(root.querySelector<HTMLButtonElement>(`li[data-account="${BEAN}"] button`)?.hidden).toBe(true);
    expect(root.querySelector<HTMLButtonElement>(`li[data-account="${USER}"] button`)?.hidden).toBe(false);
    root.querySelector<HTMLButtonElement>(`li[data-account="${BEAN}"] button`)?.click();
    await settle();
    expect(s.reads.some((r) => r.startsWith('/admin/subscriptions/') || r.startsWith('/admin/data_requests/'))).toBe(false);
  });

  it('shows markup in an id as text, or refuses it', async () => {
    const markup = '<img src=x onerror=alert(1)>';
    const s = server({ audit: { status: 200, body: { items: [userRecord(markup, A1)] } } });
    const { root } = await open(s);
    expect(root.querySelector('#view img')).toBeNull();
    expect(root.querySelector('#view [role="alert"]')?.textContent).toContain('could not be read');
    expect(root.querySelectorAll('li[data-account]')).toHaveLength(0);
  });
});
