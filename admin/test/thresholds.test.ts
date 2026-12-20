import { beforeEach, describe, expect, it } from 'vitest';
import { setLanguage } from '../src/labels.ts';
import { openView, signedIn, settle } from './helpers.ts';
import type { Handler } from './helpers.ts';

const CONF = '01HZX3K9Q7M2N4P5R6S8T0V1WX';
const AUDIT = '01HZX3K9Q7M2N4P5R6S8T0V1WY';
const LIST = [
  { setting_id: 'daily_cap', value: 5, minimum: 1, maximum: 10 },
  { setting_id: 'future_skew_ms', value: 60000, minimum: 0, maximum: 3600000 },
  { setting_id: 'burst_count', value: 100, minimum: 2, maximum: 100 },
];

beforeEach(() => {
  setLanguage('en');
  window.sessionStorage.clear();
});

function server(options: { dry?: { status: number; body?: unknown }; apply?: { status: number; body?: unknown } } = {}): { handler: Handler; posts: { path: string; body: unknown }[] } {
  const posts: { path: string; body: unknown }[] = [];
  const handler: Handler = (url, init) => {
    if (init?.method === 'POST') {
      posts.push({ path: url.pathname, body: JSON.parse(String(init.body)) });
      if (url.pathname === '/admin/thresholds/dry_run')
        return options.dry ?? { status: 200, body: { confirmation_id: CONF, expires_at: '2026-12-09T12:10:00Z', effect: { items_affected: 0, from_value: 5, to_value: 6 } } };
      if (url.pathname === '/admin/thresholds') return options.apply ?? { status: 200, body: { audit_id: AUDIT } };
    }
    if (url.pathname === '/admin/thresholds') return { status: 200, body: { items: LIST } };
    return { status: 404 };
  };
  return { handler, posts };
}
async function open(s: { handler: Handler }): ReturnType<typeof signedIn> {
  const harness = await signedIn(s.handler);
  await openView(harness.root, 'Thresholds');
  await settle();
  return harness;
}
const click = async (root: ParentNode, selector: string, text?: string): Promise<void> => {
  const nodes = [...root.querySelectorAll<HTMLButtonElement>(selector)];
  (text === undefined ? nodes[0] : nodes.find((b) => b.textContent === text))?.click();
  await settle();
};
const card = (root: ParentNode, id: string): Element | null => root.querySelector(`li[data-setting="${id}"]`);

describe('the thresholds view', () => {
  it('shows one card per setting with its value, bounds and step, and no typed control', async () => {
    const { root } = await open(server());
    expect(root.querySelector('[aria-current="page"]')?.textContent).toBe('Thresholds');
    expect(root.querySelectorAll('ul.cards > li')).toHaveLength(3);
    const daily = card(root, 'daily_cap');
    expect(daily?.querySelector('h3')?.textContent).toBe('Daily cap');
    expect(daily?.textContent).toContain('Now5');
    expect(daily?.textContent).toContain('Lowest1');
    expect(daily?.textContent).toContain('Highest10');
    expect(daily?.textContent).toContain('Step1');
    expect(card(root, 'future_skew_ms')?.textContent).toContain('Step1000');
    expect(root.querySelectorAll('input, textarea')).toHaveLength(0);
  });

  it('keeps Review off until the value moved, and stops at the bounds', async () => {
    const { root } = await open(server());
    const daily = card(root, 'daily_cap');
    const review = [...(daily?.querySelectorAll('button') ?? [])].find((b) => b.textContent === 'Review change');
    expect(review?.disabled).toBe(true);
    const plus = daily?.querySelector<HTMLButtonElement>('button[aria-label="Raise Daily cap"]');
    const minus = daily?.querySelector<HTMLButtonElement>('button[aria-label="Lower Daily cap"]');
    for (let i = 0; i < 8; i++) plus?.click();
    expect(daily?.querySelector('output')?.textContent).toBe('10');
    expect(plus?.disabled).toBe(true);
    for (let i = 0; i < 12; i++) minus?.click();
    expect(daily?.querySelector('output')?.textContent).toBe('1');
    expect(minus?.disabled).toBe(true);
    plus?.click();
    plus?.click();
    plus?.click();
    plus?.click();
    expect(daily?.querySelector('output')?.textContent).toBe('5');
    expect(review?.disabled).toBe(true);
  });

  it('runs the dry run, shows from and to, and sends the change with the confirmation id after Confirm', async () => {
    const s = server();
    const { root } = await open(s);
    const daily = card(root, 'daily_cap');
    daily?.querySelector<HTMLButtonElement>('button[aria-label="Raise Daily cap"]')?.click();
    await click(daily as Element, 'button', 'Review change');
    expect(s.posts).toEqual([{ path: '/admin/thresholds/dry_run', body: { setting_id: 'daily_cap', value: 6, reason_id: 'owner_decision' } }]);
    const text = root.querySelector('[role="dialog"]')?.textContent ?? '';
    expect(text).toContain('Change Daily cap to 6');
    expect(text).toContain('Daily cap: 5 to 6');
    expect(text).toContain('The new value is stored and audited. The nightly run does not use stored values yet, so it does not change what the run excludes until that is built (M4-T51).');
    expect(text).not.toContain('takes effect');
    await click(root, '.dialog button', 'Confirm');
    expect(s.posts[1]).toEqual({ path: '/admin/thresholds', body: { setting_id: 'daily_cap', value: 6, reason_id: 'owner_decision', confirmation_id: CONF } });
    expect(root.querySelector('.dialog')?.textContent).toContain('Done');
  });

  it('sends the reason chosen from the closed list', async () => {
    const s = server();
    const { root } = await open(s);
    const skew = card(root, 'future_skew_ms');
    skew?.querySelector<HTMLButtonElement>('button[aria-label="Lower Future skew ms"]')?.click();
    const select = skew?.querySelector('select');
    expect([...(select?.options ?? [])].map((o) => o.value)).toEqual(['owner_decision', 'data_error', 'false_positive']);
    if (select !== null && select !== undefined) select.value = 'data_error';
    await click(skew as Element, 'button', 'Review change');
    expect(s.posts[0]?.body).toEqual({ setting_id: 'future_skew_ms', value: 59000, reason_id: 'data_error' });
  });

  it('Cancel sends no write', async () => {
    const s = server();
    const { root } = await open(s);
    const daily = card(root, 'daily_cap');
    daily?.querySelector<HTMLButtonElement>('button[aria-label="Raise Daily cap"]')?.click();
    await click(daily as Element, 'button', 'Review change');
    await click(root, '.dialog button', 'Cancel');
    expect(s.posts.map((p) => p.path)).toEqual(['/admin/thresholds/dry_run']);
    expect(root.querySelector('[role="dialog"]')).toBeNull();
  });

  it('shows a replayed or stale confirmation (409) in plain words', async () => {
    const s = server({ apply: { status: 409 } });
    const { root } = await open(s);
    const daily = card(root, 'daily_cap');
    daily?.querySelector<HTMLButtonElement>('button[aria-label="Raise Daily cap"]')?.click();
    await click(daily as Element, 'button', 'Review change');
    await click(root, '.dialog button', 'Confirm');
    expect(root.querySelector('.dialog [role="alert"]')?.textContent).toContain('already used, has run out');
  });

  it('shows 400 in plain words', async () => {
    const s = server({ dry: { status: 400 } });
    const { root } = await open(s);
    const daily = card(root, 'daily_cap');
    daily?.querySelector<HTMLButtonElement>('button[aria-label="Raise Daily cap"]')?.click();
    await click(daily as Element, 'button', 'Review change');
    expect(root.querySelector('.dialog [role="alert"]')?.textContent).toContain('outside its range');
    expect(s.posts).toHaveLength(1);
  });

  it('rejects an answer with an unknown setting id', async () => {
    const handler: Handler = (url) => (url.pathname === '/admin/thresholds' ? { status: 200, body: { items: [{ setting_id: 'anything', value: 1, minimum: 0, maximum: 2 }] } } : { status: 404 });
    const { root } = await open({ handler });
    expect(root.querySelectorAll('ul.cards > li')).toHaveLength(0);
    expect(root.querySelector('p[role="alert"]')).not.toBeNull();
  });
});
