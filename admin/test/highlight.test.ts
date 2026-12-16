import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { beforeEach, describe, expect, it } from 'vitest';
import { setLanguage } from '../src/labels.ts';
import { signedIn, settle } from './helpers.ts';
import type { Handler } from './helpers.ts';

const COFFEE_A = '01HZX3K9Q7M2N4P5R6S8T0V1WY';
const COFFEE_B = '01HZX3K9Q7M2N4P5R6S8T0V1WZ';
const COUNTRY_DE = '01HZX3K9Q7M2N4P5R6S8T0V1W0';
const COUNTRY_IT = '01HZX3K9Q7M2N4P5R6S8T0V1W1';

const itemA = {
  catalogue_coffee_id: COFFEE_A,
  quality: 'good',
  source: 'phones',
  set_at: '2026-12-09T03:14:00Z',
  country_id: COUNTRY_DE,
  country_code: 'de',
  name: 'Ethiopia Yirgacheffe',
};
const itemB = { catalogue_coffee_id: COFFEE_B, quality: 'poor', source: 'operator', set_at: '2026-12-08T10:00:00Z', country_id: COUNTRY_IT, country_code: 'it' };

beforeEach(() => {
  setLanguage('en');
  window.sessionStorage.clear();
});

function openPool(handler: Handler): ReturnType<typeof signedIn> {
  return signedIn(handler).then(async (harness) => {
    harness.root.querySelectorAll<HTMLButtonElement>('nav button')[2]?.click();
    await settle();
    return harness;
  });
}

describe('the Highlight pool tab', () => {
  it('lists the flags as cards: name when present, country, quality, source and time', async () => {
    const { root } = await openPool((url) =>
      url.pathname === '/admin/highlight_pool' ? { status: 200, body: { items: [itemA, { ...itemB, quality: 'good' }] } } : { status: 404 },
    );
    expect(root.querySelector('nav button[aria-current="page"]')?.textContent).toBe('Highlight pool');
    const cards = root.querySelectorAll('ul.cards > li');
    expect(cards).toHaveLength(2);
    const first = cards[0];
    expect(first?.querySelector('h3')?.textContent).toBe('Ethiopia Yirgacheffe');
    expect(first?.textContent).toContain('Germany');
    expect(first?.textContent).not.toContain(COUNTRY_DE);
    expect(first?.textContent).toContain('Phones');
    expect(first?.textContent).toContain('2026-12-09 03:14 UTC');
    expect(cards[1]?.querySelector('h3')?.textContent).toBe(COFFEE_B);
    expect(cards[1]?.textContent).toContain('Operator');
  });

  it('filters by quality with buttons and by country with a select filled from the answers', async () => {
    const seen: string[] = [];
    const { root } = await openPool((url) => {
      if (url.pathname !== '/admin/highlight_pool') return { status: 404 };
      seen.push(url.search);
      return { status: 200, body: { items: url.searchParams.get('quality') === 'good' ? [itemA] : [itemA, itemB] } };
    });
    const filters = root.querySelectorAll<HTMLButtonElement>('[role="group"] button');
    expect([...filters].map((b) => b.textContent)).toEqual(['All', 'Good', 'Poor']);
    const select = root.querySelector<HTMLSelectElement>('select[name="country_id"]');
    expect([...(select?.options ?? [])].map((o) => o.value)).toEqual(['', COUNTRY_DE, COUNTRY_IT]);
    expect([...(select?.options ?? [])].map((o) => o.textContent)).toEqual(['Country: any', 'Germany', 'Italy']);

    filters[1]?.click();
    await settle();
    expect(seen.at(-1)).toBe('?quality=good');
    expect(filters[1]?.getAttribute('aria-pressed')).toBe('true');
    expect(root.querySelectorAll('ul.cards > li')).toHaveLength(1);

    if (select === null) throw new Error('no country select');
    select.value = COUNTRY_IT;
    select.dispatchEvent(new Event('change'));
    await settle();
    expect(seen.at(-1)).toBe(`?quality=good&country_id=${COUNTRY_IT}`);

    // Every control is a button or a select: nothing accepts typed text.
    expect(root.querySelectorAll('input, textarea, [contenteditable]')).toHaveLength(0);
  });

  it('names the countries in the page language, sorted by name, with the id as value', async () => {
    setLanguage('de');
    const { root } = await openPool(() => ({ status: 200, body: { items: [itemB, itemA, { ...itemA, catalogue_coffee_id: '01HZX3K9Q7M2N4P5R6S8T0V1WX', country_id: '01HZX3K9Q7M2N4P5R6S8T0V1W2', country_code: 'at' }] } }));
    const options = [...(root.querySelector<HTMLSelectElement>('select[name="country_id"]')?.options ?? [])];
    expect(options.map((o) => o.textContent)).toEqual(['Country: any', 'Deutschland', 'Italien', 'Österreich']);
    expect(options.map((o) => o.value)).toEqual(['', COUNTRY_DE, COUNTRY_IT, '01HZX3K9Q7M2N4P5R6S8T0V1W2']);
  });

  it('falls back to the id when a country has no code', async () => {
    const { root } = await openPool(() => ({ status: 200, body: { items: [{ ...itemA, country_code: undefined }] } }));
    const options = [...(root.querySelector<HTMLSelectElement>('select[name="country_id"]')?.options ?? [])];
    expect(options.map((o) => o.textContent)).toEqual(['Country: any', COUNTRY_DE]);
  });

  it('lets the labels of a card keep their width so they do not wrap letter by letter', () => {
    const css = readFileSync(resolve(process.cwd(), 'src/app.css'), 'utf8');
    expect(css).toMatch(/\.fact dt \{[^}]*flex: none/);
    expect(css).toMatch(/\.fact dd \{[^}]*overflow-wrap: anywhere/);
  });

  it('loads the next page with the server cursor', async () => {
    const seen: string[] = [];
    const { root } = await openPool((url) => {
      if (url.pathname !== '/admin/highlight_pool') return { status: 404 };
      seen.push(url.search);
      return url.searchParams.has('cursor')
        ? { status: 200, body: { items: [itemB] } }
        : { status: 200, body: { items: [itemA], next_cursor: 'abc_123-XYZ' } };
    });
    const loadMore = [...root.querySelectorAll<HTMLButtonElement>('button')].find((b) => b.textContent === 'Load more');
    expect(loadMore?.hidden).toBe(false);
    loadMore?.click();
    await settle();
    expect(seen[1]).toBe('?cursor=abc_123-XYZ');
    expect(root.querySelectorAll('ul.cards > li')).toHaveLength(2);
    expect(loadMore?.hidden).toBe(true);
  });

  it('sets the operator override with a PUT and shows the row as operator afterwards', async () => {
    const puts: { path: string; body: unknown; method: string | undefined }[] = [];
    const { root } = await openPool((url, init) => {
      if (url.pathname === '/admin/highlight_pool') return { status: 200, body: { items: [itemA] } };
      if (url.pathname === `/admin/highlight_pool/${COFFEE_A}` && init?.method === 'PUT') {
        puts.push({ path: url.pathname, body: JSON.parse(String(init.body)), method: init.method });
        return { status: 200, body: { ...itemA, quality: 'poor', source: 'operator' } };
      }
      return { status: 404 };
    });
    const poor = [...root.querySelectorAll<HTMLButtonElement>('ul.cards button')].find((b) => b.textContent === 'Poor');
    poor?.click();
    await settle();
    expect(puts).toEqual([{ path: `/admin/highlight_pool/${COFFEE_A}`, body: { quality: 'poor' }, method: 'PUT' }]);
    const card = root.querySelector('ul.cards > li article');
    expect(card?.getAttribute('data-quality')).toBe('poor');
    expect(card?.textContent).toContain('Operator');
    expect(root.querySelector('[role="status"]')?.textContent).toBe('Saved');
  });

  it('shows a plain message and keeps the row when the override fails', async () => {
    const { root } = await openPool((url, init) => {
      if (url.pathname === '/admin/highlight_pool' && init?.method !== 'PUT') return { status: 200, body: { items: [itemA] } };
      return { status: 500 };
    });
    [...root.querySelectorAll<HTMLButtonElement>('ul.cards button')].find((b) => b.textContent === 'Good')?.click();
    await settle();
    expect(root.querySelector('[role="alert"]')?.textContent).toBe('The flag could not be saved. Try again.');
    expect(root.querySelector('ul.cards > li article')?.getAttribute('data-quality')).toBe('good');
  });

  it('marks All as chosen at the start, and the chosen filter looks different from the others', async () => {
    const { root } = await openPool(() => ({ status: 200, body: { items: [itemA, itemB] } }));
    const filters = [...root.querySelectorAll<HTMLButtonElement>('[role="group"] button')];
    expect(filters.map((b) => b.getAttribute('aria-pressed'))).toEqual(['true', 'false', 'false']);
    const css = readFileSync(resolve(process.cwd(), 'src/app.css'), 'utf8');
    expect(css).toMatch(/\.kinds \.button\[aria-pressed="true"\]\s*\{/);
  });

  it('shows how many coffees the filter matches and whether more are waiting', async () => {
    const { root } = await openPool((url) => {
      if (url.pathname !== '/admin/highlight_pool') return { status: 404 };
      return url.searchParams.get('quality') === 'poor'
        ? { status: 200, body: { items: [itemB] } }
        : { status: 200, body: { items: [itemA, itemB], next_cursor: 'abc_123-XYZ' } };
    });
    const status = root.querySelector('p.note[role="status"]');
    expect(status?.textContent).toBe('2 coffees shown, more to load');
    [...root.querySelectorAll<HTMLButtonElement>('[role="group"] button')][2]?.click();
    await settle();
    expect(status?.textContent).toBe('1 coffee shown');
  });

  it('restarts the list on a filter change: no cursor, and Load more continues the new filter', async () => {
    const seen: string[] = [];
    const { root } = await openPool((url) => {
      if (url.pathname !== '/admin/highlight_pool') return { status: 404 };
      seen.push(url.search);
      if (url.searchParams.get('quality') === 'good') {
        return url.searchParams.has('cursor') ? { status: 200, body: { items: [itemB] } } : { status: 200, body: { items: [itemA], next_cursor: 'good_next-1' } };
      }
      return { status: 200, body: { items: [itemA, itemB], next_cursor: 'all_next-1' } };
    });
    const more = [...root.querySelectorAll<HTMLButtonElement>('button')].find((b) => b.textContent === 'Load more');
    more?.click();
    await settle();
    [...root.querySelectorAll<HTMLButtonElement>('[role="group"] button')][1]?.click();
    await settle();
    expect(root.querySelectorAll('ul.cards > li')).toHaveLength(1);
    more?.click();
    await settle();
    expect(seen).toEqual(['', '?cursor=all_next-1', '?quality=good', '?quality=good&cursor=good_next-1']);
  });

  it('empties the list when the new filter cannot be loaded, so old cards never sit under the new choice', async () => {
    const { root } = await openPool((url) =>
      url.searchParams.get('quality') === 'poor' ? { status: 500 } : { status: 200, body: { items: [itemA, itemB] } },
    );
    [...root.querySelectorAll<HTMLButtonElement>('[role="group"] button')][2]?.click();
    await settle();
    expect(root.querySelectorAll('ul.cards > li')).toHaveLength(0);
    expect(root.querySelector('[role="alert"]')).not.toBeNull();
  });

  it.each(['save first', 'load first'])('a card save and a filter load in flight together both finish (%s)', async (order) => {
    let releaseSave: () => void = () => undefined;
    let releaseLoad: () => void = () => undefined;
    const saveWait = new Promise<void>((r) => {
      releaseSave = r;
    });
    const loadWait = new Promise<void>((r) => {
      releaseLoad = r;
    });
    const { root } = await openPool((url, init) => {
      if (init?.method === 'PUT') return { status: 200, body: { ...itemA, quality: 'poor', source: 'operator' }, wait: saveWait };
      if (url.searchParams.get('quality') === 'poor') return { status: 200, body: { items: [itemB] }, wait: loadWait };
      return { status: 200, body: { items: [itemA, itemB] } };
    });
    const status = root.querySelector('p.note[role="status"]');
    [...root.querySelectorAll<HTMLButtonElement>('ul.cards button')].find((b) => b.textContent === 'Poor')?.click();
    [...root.querySelectorAll<HTMLButtonElement>('[role="group"] button')][2]?.click();
    await settle();
    if (order === 'save first') {
      releaseSave();
      releaseLoad();
    } else {
      releaseLoad();
      releaseSave();
    }
    await settle();
    expect(status?.textContent).not.toBe('Loading');
    expect(status?.textContent).not.toBe('Saving');
    expect(root.querySelectorAll('ul.cards > li')).toHaveLength(1);
    expect([...root.querySelectorAll<HTMLButtonElement>('ul.cards button')].every((b) => !b.disabled)).toBe(true);
  });

  it('with the Poor filter on, making a card Good removes it, updates the count and keeps Load more', async () => {
    const seen: string[] = [];
    const { root } = await openPool((url, init) => {
      if (init?.method === 'PUT') return { status: 200, body: { ...itemB, quality: 'good', source: 'operator' } };
      seen.push(url.search);
      if (url.searchParams.has('cursor')) return { status: 200, body: { items: [{ ...itemB, catalogue_coffee_id: COFFEE_A }] } };
      return url.searchParams.get('quality') === 'poor'
        ? { status: 200, body: { items: [itemB, { ...itemB, catalogue_coffee_id: '01HZX3K9Q7M2N4P5R6S8T0V1WX' }], next_cursor: 'poor_next-1' } }
        : { status: 200, body: { items: [] } };
    });
    [...root.querySelectorAll<HTMLButtonElement>('[role="group"] button')][2]?.click();
    await settle();
    expect(root.querySelectorAll('ul.cards > li')).toHaveLength(2);
    [...root.querySelectorAll<HTMLButtonElement>('ul.cards li[data-coffee="' + COFFEE_B + '"] button')].find((b) => b.textContent === 'Good')?.click();
    await settle();
    expect(root.querySelectorAll('ul.cards > li')).toHaveLength(1);
    expect(root.querySelector(`li[data-coffee="${COFFEE_B}"]`)).toBeNull();
    expect(root.querySelector('p.note[role="status"]')?.textContent).toBe('1 coffee shown, more to load');
    const more = [...root.querySelectorAll<HTMLButtonElement>('button')].find((b) => b.textContent === 'Load more');
    expect(more?.hidden).toBe(false);
    more?.click();
    await settle();
    expect(seen.at(-1)).toBe('?quality=poor&cursor=poor_next-1');
    expect(root.querySelectorAll('ul.cards > li')).toHaveLength(2);
  });
});
