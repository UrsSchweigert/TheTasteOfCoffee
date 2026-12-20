import { beforeEach, describe, expect, it } from 'vitest';
import { setLanguage } from '../src/labels.ts';
import { dayBefore, totalsOf } from '../src/views/placements.ts';
import { openView, signedIn, settle } from './helpers.ts';
import type { Handler } from './helpers.ts';

const CONF = '01HZX3K9Q7M2N4P5R6S8T0V1WX';
const AUDIT = '01HZX3K9Q7M2N4P5R6S8T0V1WY';
const P1 = { placement_id: 'roaster_spotlight', kind: 'premium', region_id: 'de_south', active: true };
const P2 = { placement_id: 'popular_roasts', kind: 'affiliate', active: false };
const P3 = { placement_id: 'cafe_corner', kind: 'premium', region_id: 'at_west', active: true };
const counters = [
  { placement_id: 'roaster_spotlight', day: '2026-12-08', counts: { shown: 10, tapped: 3, opened_in_store: 1 } },
  { placement_id: 'roaster_spotlight', day: '2026-12-09', counts: { shown: 5, tapped: 2, opened_in_store: 0 } },
];

beforeEach(() => {
  setLanguage('en');
  window.sessionStorage.clear();
});

interface Server {
  handler: Handler;
  posts: { path: string; body: unknown }[];
  reads: string[];
}
function server(options: { dry?: { status: number; body?: unknown }; apply?: { status: number; body?: unknown }; list?: unknown } = {}): Server {
  const out: Server = { posts: [], reads: [], handler: () => ({ status: 404 }) };
  out.handler = (url, init) => {
    if (init?.method === 'POST') {
      out.posts.push({ path: url.pathname, body: JSON.parse(String(init.body)) });
      if (url.pathname === '/admin/placements/dry_run') return options.dry ?? { status: 200, body: { confirmation_id: CONF, expires_at: '2026-12-09T12:10:00Z', effect: { items_affected: 1 } } };
      if (url.pathname === '/admin/placements') return options.apply ?? { status: 200, body: { audit_id: AUDIT } };
      return { status: 404 };
    }
    out.reads.push(url.pathname + url.search);
    if (url.pathname === '/admin/placements') return { status: 200, body: options.list ?? { items: [P1, P2, P3] } };
    if (url.pathname === '/admin/placement_counters') return { status: 200, body: { items: counters } };
    return { status: 404 };
  };
  return out;
}
async function open(s: Server): ReturnType<typeof signedIn> {
  const harness = await signedIn(s.handler);
  await openView(harness.root, 'Placements');
  await settle();
  return harness;
}
const click = async (root: ParentNode, selector: string, text?: string): Promise<void> => {
  const nodes = [...root.querySelectorAll<HTMLButtonElement>(selector)];
  (text === undefined ? nodes[0] : nodes.find((b) => b.textContent === text))?.click();
  await settle();
};

describe('the placements view', () => {
  it('is in the menu and shows one card per placement with kind, region, state and the counter totals', async () => {
    const s = server();
    const { root } = await open(s);
    expect(root.querySelector('[aria-current="page"]')?.textContent).toBe('Placements');
    const cards = root.querySelectorAll('ul.cards > li');
    expect(cards).toHaveLength(3);
    const first = cards[0];
    expect(first?.querySelector('h3')?.textContent).toBe('roaster_spotlight');
    expect(first?.textContent).toContain('KindPremium');
    expect(first?.textContent).toContain('Regionde_south');
    expect(first?.textContent).toContain('StateOn');
    expect(first?.textContent).toContain('Shown15');
    expect(first?.textContent).toContain('Tapped5');
    expect(first?.textContent).toContain('Opened in store1');
    expect(first?.textContent).toContain('2026-12-08: shown 10, tapped 3, opened in store 1');
    expect(cards[1]?.textContent).toContain('StateOff');
    expect(cards[1]?.textContent).toContain('RegionNone');
    expect(cards[1]?.textContent).toContain('No counts in this range.');
    expect(root.querySelector('p[role="status"]')?.textContent).toBe('3 placements');
  });

  it('asks for the last 7 days, and for 30 after the button; sends only the contract query', async () => {
    const s = server();
    const { root } = await open(s);
    const first = s.reads.find((r) => r.startsWith('/admin/placement_counters'));
    expect(first).toBe('/admin/placement_counters?from=2026-12-03&to=2026-12-09');
    await click(root, '.kinds button', 'Last 30 days');
    expect(s.reads.filter((r) => r.startsWith('/admin/placement_counters')).at(-1)).toBe('/admin/placement_counters?from=2025-11-10&to=2026-12-09'.replace('2025-11-10', '2026-11-10'));
  });

  it('has no typed control', async () => {
    const { root } = await open(server());
    expect(root.querySelectorAll('input, textarea')).toHaveLength(0);
  });

  it('switches a placement off through dry run, dialog and confirmation id', async () => {
    const s = server();
    const { root } = await open(s);
    await click(root, 'li[data-placement="roaster_spotlight"] button', 'Switch off');
    expect(s.posts).toEqual([{ path: '/admin/placements/dry_run', body: { placement: { placement_id: 'roaster_spotlight', kind: 'premium', active: false, region_id: 'de_south' } } }]);
    expect(root.querySelector('[role="dialog"]')?.textContent).toContain('Items affected: 1');
    await click(root, '.dialog button', 'Confirm');
    expect(s.posts[1]).toEqual({
      path: '/admin/placements',
      body: { placement: { placement_id: 'roaster_spotlight', kind: 'premium', active: false, region_id: 'de_south' }, confirmation_id: CONF },
    });
    const readsBefore = s.reads.length;
    await click(root, '.dialog button', 'Close');
    expect(s.reads.length).toBeGreaterThan(readsBefore);
    expect(root.querySelector('[role="dialog"]')).toBeNull();
  });

  it('changes the kind and the region (from regions the registry has), and none when nothing changes', async () => {
    const s = server();
    const { root } = await open(s);
    await click(root, 'li[data-placement="popular_roasts"] .kinds button', 'Affiliate');
    expect(s.posts).toHaveLength(0);
    await click(root, 'li[data-placement="popular_roasts"] .kinds button', 'Premium');
    expect(s.posts[0]?.body).toEqual({ placement: { placement_id: 'popular_roasts', kind: 'premium', active: false } });
    await click(root, '.dialog button', 'Cancel');
    const select = root.querySelector<HTMLSelectElement>('li[data-placement="popular_roasts"] select');
    expect([...(select?.options ?? [])].map((o) => o.value)).toEqual(['', 'at_west', 'de_south']);
    if (select !== null) {
      select.value = 'at_west';
      select.dispatchEvent(new Event('change'));
    }
    await settle();
    expect(s.posts[1]?.body).toEqual({ placement: { placement_id: 'popular_roasts', kind: 'affiliate', active: false, region_id: 'at_west' } });
  });

  it('Cancel sends no write', async () => {
    const s = server();
    const { root } = await open(s);
    await click(root, 'li[data-placement="popular_roasts"] button', 'Switch on');
    await click(root, '.dialog button', 'Cancel');
    expect(s.posts.map((p) => p.path)).toEqual(['/admin/placements/dry_run']);
  });

  it('shows 409 (stale or replay) in plain words', async () => {
    const s = server({ apply: { status: 409 } });
    const { root } = await open(s);
    await click(root, 'li[data-placement="popular_roasts"] button', 'Switch on');
    await click(root, '.dialog button', 'Confirm');
    expect(root.querySelector('.dialog [role="alert"]')?.textContent).toContain('already used');
  });

  it('shows 400 from the dry run in plain words and offers no Confirm', async () => {
    const s = server({ dry: { status: 400 } });
    const { root } = await open(s);
    await click(root, 'li[data-placement="popular_roasts"] button', 'Switch on');
    expect(root.querySelector('.dialog [role="alert"]')?.textContent).toContain('would change nothing');
    expect([...root.querySelectorAll('.dialog button')].map((b) => b.textContent)).toEqual(['Close']);
    expect(s.posts).toHaveLength(1);
  });

  it('shows an alert when the registry cannot be read', async () => {
    const { root } = await open({ handler: () => ({ status: 500 }), posts: [], reads: [] });
    expect(root.querySelector('p[role="alert"]')?.textContent).toContain('could not be read');
  });

  it('rejects an answer that breaks the contract (an unknown kind)', async () => {
    const { root } = await open(server({ list: { items: [{ ...P1, kind: 'free_text' }] } }));
    expect(root.querySelectorAll('ul.cards > li')).toHaveLength(0);
    expect(root.querySelector('p[role="alert"]')).not.toBeNull();
  });
});

describe('placement helpers', () => {
  it('adds the counters in exact integers and counts back from the UTC day', () => {
    expect(totalsOf(counters)).toEqual({ shown: 15, tapped: 5, opened_in_store: 1 });
    expect(totalsOf([])).toEqual({ shown: 0, tapped: 0, opened_in_store: 0 });
    expect(dayBefore(new Date(Date.UTC(2026, 0, 2, 23, 59)), 2)).toBe('2025-12-31');
  });
});
