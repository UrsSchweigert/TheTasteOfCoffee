import { beforeEach, describe, expect, it } from 'vitest';
import { parseDealList } from '../src/api.ts';
import { DROP_REASON_LABELS } from '../src/deals/strings.ts';
import { contractIdsOf, setLanguage } from '../src/labels.ts';
import { openView, signedIn, settle } from './helpers.ts';
import type { Handler } from './helpers.ts';

const CONF = '01HZX3K9Q7M2N4P5R6S8T0V1WX';
const AUDIT = '01HZX3K9Q7M2N4P5R6S8T0V1WY';
const MARKUP = '<img src=x onerror="window.injected=1"><script>window.injected=1</script>';
const LINK = 'https://www.awin1.com/cread.php?awinmid=1&awinaffid=2&ued=https%3A%2F%2Fshop.example.org%2Foffer';
const DEAL = {
  placement_id: 'awin_1000001',
  offer_kind: 'coupon_code',
  code: 'SYNTHCODE1',
  shop_name: '<b>Shop</b>',
  title: MARKUP,
  short_text: `${MARKUP} https://shop.example.org/in-the-text`,
  link: LINK,
  starts_at: '2026-12-01T00:00:00.000Z',
  ends_at: '2026-12-31T22:59:59.000Z',
  valid_until: '2026-12-31',
  removed: false,
  counts_30_days: { shown: 12, tapped: 3, opened_in_store: 1 },
};
const GONE = { ...DEAL, placement_id: 'awin_1000002', removed: true };
// The page's clock in these tests is 2026-12-09T12:00Z.
const RUN = { at: '2026-12-09T03:00:00.000Z', published: 2, repaired: 1, dropped: [{ drop_reason: 'bad_code', count: 2 }] };

beforeEach(() => {
  setLanguage('en');
  window.sessionStorage.clear();
});

function server(options: { list?: unknown; apply?: number; status?: number } = {}) {
  const posts: { path: string; body: unknown }[] = [];
  const handler: Handler = (url, init) => {
    if (init?.method === 'POST') {
      posts.push({ path: url.pathname, body: JSON.parse(String(init.body)) });
      if (url.pathname.endsWith('/dry_run')) return { status: 200, body: { confirmation_id: CONF, expires_at: '2026-12-09T12:10:00Z', effect: { items_affected: 1 } } };
      return { status: options.apply ?? 200, body: { audit_id: AUDIT } };
    }
    if (url.pathname === '/admin/deals') return { status: options.status ?? 200, body: options.list ?? { deals: [DEAL, GONE], last_run: RUN } };
    return { status: 404 };
  };
  return { handler, posts };
}

async function open(handler: Handler): ReturnType<typeof signedIn> {
  const harness = await signedIn(handler);
  await openView(harness.root, 'Deals');
  await settle();
  return harness;
}

const click = async (root: ParentNode, selector: string, text: string): Promise<void> => {
  [...root.querySelectorAll<HTMLButtonElement>(selector)].find((b) => b.textContent === text)?.click();
  await settle();
};

describe('the deals view', () => {
  it('shows one card per deal with its texts, link, dates and counts, and the last run', async () => {
    const { root } = await open(server().handler);
    const cards = root.querySelectorAll('ul.cards > li');
    expect(cards).toHaveLength(2);
    const text = cards[0]?.textContent ?? '';
    for (const part of [MARKUP, '<b>Shop</b>', 'SYNTHCODE1', LINK, '2026-12-31', 'Shown (30 days)12', 'Tapped (30 days)3', 'Shop opened (30 days)1']) expect(text).toContain(part);
    expect(cards[1]?.textContent).toContain('Removed');
    expect(cards[1]?.querySelector('button')).toBeNull();
    const all = root.textContent ?? '';
    for (const part of ['2026-12-09 03:00 UTC', 'Published2', 'Addresses repaired1', 'Unusable coupon code: 2']) expect(all).toContain(part);
    expect(root.querySelector('p[role="alert"]')).toBeNull();
  });

  it('shows the merchant text as text only: no element, link or script comes from it', async () => {
    const { root } = await open(server().handler);
    await click(root, 'li[data-deal="awin_1000001"] button', 'Remove');
    expect(root.querySelector('[role="dialog"]')?.textContent).toContain(MARKUP);
    expect(root.querySelectorAll('img, script, iframe, a, b')).toHaveLength(0);
    expect((window as unknown as { injected?: number }).injected).toBeUndefined();
  });

  it('has nothing to type in', async () => {
    const { root } = await open(server().handler);
    expect(root.querySelectorAll('input, textarea, [contenteditable]')).toHaveLength(0);
  });

  it('removes a deal through the dry run, the dialog and the confirmation id', async () => {
    const s = server();
    const { root } = await open(s.handler);
    await click(root, 'li[data-deal="awin_1000001"] button', 'Remove');
    expect(s.posts).toEqual([{ path: '/admin/deals/awin_1000001/removal/dry_run', body: {} }]);
    expect(root.querySelector('[role="dialog"]')?.textContent).toContain('Items affected: 1');
    await click(root, '.dialog button', 'Confirm');
    expect(s.posts[1]).toEqual({ path: '/admin/deals/awin_1000001/removal', body: { confirmation_id: CONF } });
  });

  it('sends no write after Cancel', async () => {
    const s = server();
    const { root } = await open(s.handler);
    await click(root, 'li[data-deal="awin_1000001"] button', 'Remove');
    await click(root, '.dialog button', 'Cancel');
    expect(s.posts).toHaveLength(1);
  });

  it('warns when the last scan is older than 36 hours, and not at 36 hours', async () => {
    const at = async (time: string): Promise<string | undefined> => {
      window.sessionStorage.clear();
      const { root } = await open(server({ list: { deals: [], last_run: { ...RUN, at: time, dropped: [] } } }).handler);
      return root.querySelector('p[role="alert"]')?.textContent ?? undefined;
    };
    expect(await at('2026-12-08T00:00:00.000Z')).toBeUndefined();
    expect(await at('2026-12-07T23:59:00.000Z')).toContain('older than 36 hours');
  });

  it('says so when no scan has succeeded, in German too', async () => {
    setLanguage('de');
    const { root } = await open(server({ list: { deals: [] } }).handler);
    expect(root.querySelector('p[role="alert"]')?.textContent).toBe('Noch kein Abruf war erfolgreich.');
    expect(root.textContent).toContain('Keine Deals.');
  });

  it('shows nothing from an answer that breaks the contract or fails', async () => {
    for (const s of [server({ list: { deals: [{ ...DEAL, link: 'javascript:alert(1)' }] } }), server({ status: 500 })]) {
      window.sessionStorage.clear();
      const { root } = await open(s.handler);
      expect(root.querySelectorAll('ul.cards > li')).toHaveLength(0);
      expect(root.querySelector('p[role="alert"]')).not.toBeNull();
    }
  });
});

describe('the drop reasons', () => {
  it('each have an English and a German label', () => {
    expect(Object.keys(DROP_REASON_LABELS)).toEqual(contractIdsOf('deal_drop_reason'));
    for (const texts of Object.values(DROP_REASON_LABELS)) expect(texts.en !== '' && texts.de !== '').toBe(true);
  });

  it('are the only ones accepted from the server', () => {
    expect(parseDealList({ deals: [], last_run: { ...RUN, dropped: [{ drop_reason: 'other_reason', count: 1 }] } })).toBeUndefined();
  });
});
