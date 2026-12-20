import { beforeEach, describe, expect, it } from 'vitest';
import { setLanguage } from '../src/labels.ts';
import { sortRows } from '../src/views/shelf-stats.ts';
import { parseShelfStatsItem } from '../src/api.ts';
import type { ShelfStatsItem } from '../src/api.ts';
import { signedIn, settle } from './helpers.ts';
import type { Handler } from './helpers.ts';

const ID = (n: number): string => `01HZX3K9Q7M2N4P5R6S8T0V1W${'0123456789'.charAt(n)}`;
const A = ID(1);
const B = ID(2);
const C = ID(3);

const empty = { n: 0 };
const few = { n: 3, p5: 4, p25: 6, p50: 9, p75: 12.5, p95: 20 };
const solid = { n: 7, p5: 5, p25: 10, p50: 14, p75: 25, p95: 40 };

const itemA = { bean_id: A, people: 1, bags: 1, finished_bags: 0, finished_with_date: 0, left_out: 0, days_until_finished: empty };
const itemB = { bean_id: B, people: 3, bags: 4, finished_bags: 3, finished_with_date: 3, left_out: 1, days_until_finished: few };
const itemC = { bean_id: C, people: 9, bags: 12, finished_bags: 7, finished_with_date: 7, left_out: 0, days_until_finished: solid };

beforeEach(() => {
  setLanguage('en');
  window.sessionStorage.clear();
});

const NAV = 5;
function routes(body: (url: URL) => unknown): Handler {
  return (url) => (url.pathname === '/admin/shelf_stats' ? { status: 200, body: body(url) } : { status: 404 });
}
async function open(handler: Handler): ReturnType<typeof signedIn> {
  const harness = await signedIn(handler);
  harness.root.querySelectorAll<HTMLButtonElement>('nav button')[NAV]?.click();
  await settle();
  return harness;
}
const page = { enabled: true, computed_at: '2026-12-09T03:14:00Z', items: [itemA, itemB, itemC] };

describe('the shelf statistics view', () => {
  it('shows one card per coffee with the counts, the five numbers and n as text', async () => {
    const { root } = await open(routes(() => page));
    expect(root.querySelector('nav button[aria-current="page"]')?.textContent).toBe('Shelf stats');
    const rows = root.querySelectorAll('ul.cards > li');
    expect(rows).toHaveLength(3);
    expect(rows[2]?.textContent).toContain('People9');
    expect(rows[2]?.textContent).toContain('Finished7');
    expect(rows[2]?.querySelector('.boxplot-text')?.textContent).toBe('Days on the shelf: p5 5, p25 10, p50 14, p75 25, p95 40; n 7');
    expect(rows[1]?.querySelector('.boxplot-text')?.textContent).toContain('p75 12.5');
    expect(root.textContent).toContain('Last computed 2026-12-09 03:14 UTC');
    expect(root.textContent).not.toMatch(/mean|average/i);
  });

  it('draws nothing at n = 0, a dashed box with "few bags" below 5, a solid box otherwise', async () => {
    const { root } = await open(routes(() => page));
    const rows = root.querySelectorAll('ul.cards > li');
    expect(rows[0]?.querySelector('svg')).toBeNull();
    expect(rows[0]?.textContent).toContain('No finished bags with a date yet');
    expect(rows[0]?.textContent).not.toContain('Few bags');
    const dashed = rows[1]?.querySelector('svg rect.box');
    expect(dashed?.getAttribute('stroke-dasharray')).toBe('4 3');
    expect(rows[1]?.textContent).toContain('Few bags');
    expect(rows[1]?.querySelector('svg')?.getAttribute('data-few')).toBe('true');
    const solid7 = rows[2]?.querySelector('svg rect.box');
    expect(solid7?.getAttribute('stroke-dasharray')).toBeNull();
    expect(rows[2]?.textContent).not.toContain('Few bags');
  });

  it('gives each boxplot a text equivalent and a hover title', async () => {
    const { root } = await open(routes(() => page));
    const svg = root.querySelector('li[data-bean="' + C + '"] svg');
    expect(svg?.getAttribute('role')).toBe('img');
    expect(svg?.getAttribute('aria-label')).toContain('p50 14');
    expect(svg?.querySelector('title')?.textContent).toContain('n 7');
    expect(svg?.namespaceURI).toBe('http://www.w3.org/2000/svg');
    expect(svg?.querySelectorAll('line.whisker, line.median, rect.box')).toHaveLength(3);
  });

  it('says that below 3 people the numbers describe real people', async () => {
    const { root } = await open(routes(() => page));
    expect(root.querySelector('.privacy')?.textContent).toContain('Below 3 people the numbers describe real people');
    expect(root.querySelector('li[data-bean="' + A + '"] article')?.getAttribute('data-few-people')).toBe('true');
    expect(root.querySelector('li[data-bean="' + C + '"] article')?.getAttribute('data-few-people')).toBe('false');
  });

  it('sorts the loaded rows with buttons and flips the direction on a second tap', async () => {
    const { root, calls } = await open(routes(() => page));
    const order = (): string[] => [...root.querySelectorAll('ul.cards > li')].map((li) => li.getAttribute('data-bean') ?? '');
    const button = (name: string): HTMLButtonElement => {
      const found = [...root.querySelectorAll<HTMLButtonElement>('[aria-label="Sort by"] button')].find((b) => b.textContent.startsWith(name));
      if (found === undefined) throw new Error(name);
      return found;
    };
    expect(order()).toEqual([A, B, C]);
    button('People').click();
    expect(order()).toEqual([A, B, C]);
    button('People').click();
    expect(order()).toEqual([C, B, A]);
    expect(button('People').getAttribute('aria-pressed')).toBe('true');
    button('Median days').click();
    expect(order()).toEqual([B, C, A]);
    button('Median days').click();
    expect(order()).toEqual([C, B, A]);
    const before = calls.length;
    button('Bags').click();
    expect(calls.length).toBe(before);
    expect(root.querySelectorAll('input, textarea')).toHaveLength(0);
  });

  it('is hidden while enabled is false: no menu entry and nothing to read', async () => {
    const { root } = await signedIn(routes(() => ({ enabled: false, items: [] })));
    const names = [...root.querySelectorAll('nav button')].map((b) => b.textContent);
    expect(names).not.toContain('Shelf stats');
    expect(names.at(-1)).toBe('Sign out');
  });

  it('shows the menu entry when enabled', async () => {
    const { root } = await signedIn(routes(() => page));
    const names = [...root.querySelectorAll('nav button')].map((b) => b.textContent);
    expect(names.slice(-2)).toEqual(['Shelf stats', 'Sign out']);
  });

  it('keeps the entry hidden when the answer fails', async () => {
    const { root } = await signedIn(() => ({ status: 403 }));
    expect([...root.querySelectorAll('nav button')].map((b) => b.textContent)).not.toContain('Shelf stats');
  });

  it('renders a name with markup as text', async () => {
    // Whatever text arrives is set as text, never parsed: the name and the id alike.
    const { root } = await open(routes(() => page));
    expect(root.querySelector('ul.cards')?.querySelector('script, img, b')).toBeNull();
    const { renderStatsRow } = await import('../src/views/shelf-stats.ts');
    const row = renderStatsRow({ ...itemC, name: '<img src=x onerror=alert(1)><b>Blend</b>', bean_id: '<i>id</i>' }, 40);
    expect(row.querySelector('img, b, i, script')).toBeNull();
    expect(row.querySelector('h3')?.textContent).toBe('<img src=x onerror=alert(1)><b>Blend</b>');
    expect(row.querySelector('.bean-id')?.textContent).toBe('<i>id</i>');
    const plain = renderStatsRow({ ...itemC, bean_id: '<img src=x onerror=alert(1)>' }, 40);
    expect(plain.querySelector('img')).toBeNull();
    expect(plain.querySelector('h3')?.textContent).toBe('<img src=x onerror=alert(1)>');
  });

  it('shows the name with the id under it, and the id alone for a coffee without a name', async () => {
    const named = { ...page, items: [{ ...itemA, name: 'Kuchen Blend' }, itemB] };
    const { root } = await open(routes(() => named));
    const first = root.querySelector('li[data-bean="' + A + '"]');
    expect(first?.querySelector('h3')?.textContent).toBe('Kuchen Blend');
    expect(first?.querySelector('.bean-id')?.textContent).toBe(A);
    const second = root.querySelector('li[data-bean="' + B + '"]');
    expect(second?.querySelector('h3')?.textContent).toBe(B);
    expect(second?.querySelector('.bean-id')).toBeNull();
  });

  it('sorts by name with the Coffee button: nameless coffees last, then by id, in both directions', async () => {
    const named = { ...page, items: [itemA, { ...itemB, name: 'zebra' }, { ...itemC, name: 'Apple' }] };
    const { root } = await open(routes(() => named));
    const order = (): string[] => [...root.querySelectorAll('ul.cards > li')].map((li) => li.getAttribute('data-bean') ?? '');
    expect(order()).toEqual([C, B, A]);
    const coffee = [...root.querySelectorAll<HTMLButtonElement>('[aria-label="Sort by"] button')].find((b) => b.textContent.startsWith('Coffee'));
    coffee?.click();
    expect(order()).toEqual([B, C, A]);
  });

  it('pages with the cursor and adds the rows to the table', async () => {
    const seen: (string | null)[] = [];
    const { root } = await open(
      routes((url) => {
        const cursor = url.searchParams.get('cursor');
        seen.push(cursor);
        return cursor === null ? { enabled: true, computed_at: page.computed_at, items: [itemC], next_cursor: 'abc_1' } : { enabled: true, computed_at: page.computed_at, items: [itemB] };
      }),
    );
    expect(root.querySelectorAll('ul.cards > li')).toHaveLength(1);
    const more = root.querySelector<HTMLButtonElement>('button.button:not([aria-pressed])');
    expect(more?.hidden).toBe(false);
    more?.click();
    await settle();
    expect(seen.at(-1)).toBe('abc_1');
    expect([...root.querySelectorAll('ul.cards > li')].map((li) => li.getAttribute('data-bean'))).toEqual([B, C]);
    expect(more?.hidden).toBe(true);
  });

  it('refuses an answer that breaks the contract', async () => {
    const bad = { ...page, items: [{ ...itemB, days_until_finished: { n: 3, p5: 1 } }] };
    const { root } = await open(routes(() => bad));
    expect(root.querySelector('[role="alert"]')?.textContent).toContain('could not be read');
    expect(root.querySelectorAll('ul.cards > li')).toHaveLength(0);
  });
});

describe('sortRows by coffee', () => {
  it('orders by name ignoring case, then rows without a name by id', () => {
    const rows = [itemC, { ...itemB, name: 'banana' }, itemA, { ...itemC, bean_id: ID(4), name: 'Apple' }] as unknown as ShelfStatsItem[];
    expect(sortRows(rows, 'bean', false).map((r) => r.bean_id)).toEqual([ID(4), B, A, C]);
    expect(sortRows(rows, 'bean', true).map((r) => r.bean_id)).toEqual([B, ID(4), A, C]);
  });
});

describe('parseShelfStatsItem name', () => {
  it('accepts an optional string of 1 to 150 characters and keeps it', () => {
    expect(parseShelfStatsItem({ ...itemA, name: 'x' })?.name).toBe('x');
    expect(parseShelfStatsItem({ ...itemA, name: 'é'.repeat(150) })?.name).toHaveLength(150);
    expect(parseShelfStatsItem(itemA)).toBeDefined();
    expect('name' in (parseShelfStatsItem(itemA) ?? {})).toBe(false);
  });

  it('rejects an empty name, one over 150 characters and any other type', () => {
    for (const name of ['', 'x'.repeat(151), 1, null, true, ['a'], { a: 1 }]) expect(parseShelfStatsItem({ ...itemA, name }), JSON.stringify(name)).toBeUndefined();
  });
});

describe('sortRows', () => {
  it('puts rows without a median last in both directions', () => {
    const rows = [itemA, itemB, itemC] as unknown as ShelfStatsItem[];
    expect(sortRows(rows, 'median', false).map((r) => r.bean_id)).toEqual([B, C, A]);
    expect(sortRows(rows, 'median', true).map((r) => r.bean_id)).toEqual([C, B, A]);
  });
});
