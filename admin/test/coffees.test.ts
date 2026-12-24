import { describe, expect, it } from 'vitest';
import { parseCoffeePage } from '../src/api.ts';
import { cellOf, choose, coffee, coffeeServer, entry, FakeObserver, id, openCoffees, press, rowsOf } from './coffees-helpers.ts';
import { openView, settle, signedIn } from './helpers.ts';
import type { Handler } from './helpers.ts';

const counted = coffee('B1', { counts: { testers: 7, brews: 31, day: '2026-12-23' }, curated: entry('B1', { image_id: id('P1') }), maker_name: 'Kaffeehaus' });
const scanned = coffee('B2', { state: 'hidden', open_food_facts: { name: '<img src=x onerror=alert(1)>', brand: '<b>Brand</b>' }, open_food_facts_image_id: id('P2') });
const dbCoffee = coffee('B3', { verified: true, coffeedb: { name: 'Sidamo' } });

const list =
  (...items: unknown[]): Handler =>
  (url) =>
    url.pathname === '/admin/coffees' ? { status: 200, body: { items } } : url.pathname.startsWith('/admin/photos/') ? { status: 200, body: 'jpeg' } : { status: 404 };

describe('the Coffees table', () => {
  it('is in the menu', async () => {
    const { root } = await signedIn(list(counted));
    await openView(root, 'Coffees');
    expect(rowsOf(root)).toHaveLength(1);
    expect([...root.querySelectorAll('th')].map((n) => n.textContent)).toEqual(['Picture', 'Name', 'Maker', 'Shown', 'Review', 'Brews', 'Testers', 'Actions']);
  });

  it('loads every page on opening, past an empty one', async () => {
    const { root, calls } = await openCoffees((url) => {
      if (url.pathname !== '/admin/coffees') return { status: 404 };
      const cursor = url.searchParams.get('cursor');
      if (cursor === null) return { status: 200, body: { items: [counted], next_cursor: 'a' } };
      if (cursor === 'a') return { status: 200, body: { items: [], next_cursor: 'b' } };
      return { status: 200, body: { items: [scanned] } };
    });
    expect(rowsOf(root)).toHaveLength(2);
    expect(calls).toHaveLength(3);
  });

  it('says "fewer than 5" without counts and shows the run day with them', async () => {
    const { root } = await openCoffees(list(counted, scanned));
    const [a, b] = rowsOf(root) as [HTMLElement, HTMLElement];
    expect(cellOf(a, 'Brews').textContent).toBe('31 (run of 2026-12-23)');
    expect(cellOf(a, 'Testers').textContent).toBe('7 (run of 2026-12-23)');
    expect(cellOf(b, 'Brews').textContent).toBe('fewer than 5');
    expect(cellOf(b, 'Testers').textContent).toBe('fewer than 5');
  });

  it('refuses a count below 5 and unknown properties', () => {
    expect(parseCoffeePage({ items: [counted] })?.items).toHaveLength(1);
    expect(parseCoffeePage({ items: [coffee('B1', { counts: { testers: 4, brews: 9, day: '2026-12-23' } })] })).toBeUndefined();
    expect(parseCoffeePage({ items: [coffee('B1', { extra: 1 })] })).toBeUndefined();
    expect(parseCoffeePage({ items: [coffee('B1', { maker_name: 'x' })] })).toBeUndefined();
  });

  it('works out the review column', async () => {
    const { root } = await openCoffees(
      list(
        coffee('B1'),
        coffee('B2', { verified: true }),
        coffee('B3', { curated: entry('B3'), maker_name: 'M' }),
        coffee('B4', { verified: true, curated: entry('B4', { published_revision: 2 }), maker_name: 'M' }),
        coffee('B5', { verified: true, curated: entry('B5', { published_revision: 1 }), maker_name: 'M' }),
      ),
    );
    expect(rowsOf(root).map((r) => cellOf(r, 'Review').textContent)).toEqual(['Unverified', 'Verified', 'Draft, not published', 'Published', 'Published, unpublished changes']);
  });

  it('filters and sorts with selects only, and has no input or textarea', async () => {
    const { root } = await openCoffees(list(counted, scanned, dbCoffee));
    expect(root.querySelector('input, textarea, [contenteditable]')).toBeNull();
    const names = (): (string | null | undefined)[] => rowsOf(root).map((r) => r.getAttribute('data-bean'));
    choose(root, 'shown', 'hidden');
    expect(names()).toEqual([id('B2')]);
    choose(root, 'shown', '');
    choose(root, 'review', 'verified');
    expect(names()).toEqual([id('B3')]);
    choose(root, 'review', '');
    choose(root, 'maker', 'Kaffeehaus');
    expect(names()).toEqual([id('B1')]);
    choose(root, 'maker', '');
    choose(root, 'testers', 'five');
    expect(names()).toEqual([id('B1')]);
    choose(root, 'testers', '');
    choose(root, 'picture', 'no');
    expect(names()).toEqual([id('B3')]);
    choose(root, 'picture', '');
    choose(root, 'sort', 'name');
    expect(names()).toEqual([id('B2'), id('B1'), id('B3')]);
    choose(root, 'sort', 'testers');
    expect(names()[0]).toBe(id('B1'));
    choose(root, 'sort', 'newest');
    expect(names()).toEqual([id('B1'), id('B2'), id('B3')]);
  });

  it('sets texts as text and labels Open Food Facts and CoffeeDB text with their source', async () => {
    const { root } = await openCoffees(list(scanned, dbCoffee));
    const [off, db] = rowsOf(root) as [HTMLElement, HTMLElement];
    expect(root.querySelector('img[onerror], b')).toBeNull();
    expect(cellOf(off, 'Name').textContent).toBe('<img src=x onerror=alert(1)>Source: Open Food Facts');
    expect(cellOf(off, 'Maker').textContent).toBe('<b>Brand</b>Source: Open Food Facts');
    expect(cellOf(off, 'Picture').textContent).toContain('Source: Open Food Facts');
    expect(cellOf(db, 'Name').textContent).toBe('SidamoData by coffeeDB');
    expect(cellOf(db, 'Maker').textContent).toBe('No maker');
  });

  it('shows a placeholder without a picture and picks the pictures in order', async () => {
    const { root, calls } = await openCoffees(
      list(
        coffee('B1'),
        coffee('B2', { curated: entry('B2', { image_id: id('P1'), capture_image_id: id('P3') }), maker_name: 'M', open_food_facts_image_id: id('P2') }),
        coffee('B3', { curated: entry('B3', { capture_image_id: id('P3') }), maker_name: 'M', open_food_facts_image_id: id('P2') }),
        coffee('B4', { curated: entry('B4', { capture_image_id: id('P4') }), maker_name: 'M' }),
      ),
    );
    expect(cellOf(rowsOf(root)[0] as HTMLElement, 'Picture').textContent).toBe('No picture');
    FakeObserver.last?.scroll(FakeObserver.last.boxes);
    await settle();
    expect(calls.map((c) => new URL(c.url).pathname).filter((p) => p.startsWith('/admin/photos/'))).toEqual([id('P1'), id('P2'), id('P4')].map((p) => `/admin/photos/${p}`));
  });

  it('loads thumbnails only for rows on screen, at most four at a time', async () => {
    let release: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const items = Array.from({ length: 8 }, (_, i) => coffee(`B${String(i)}`, { open_food_facts_image_id: id(`P${String(i)}`) }));
    const { root, calls, view, revoked } = await openCoffees((url) => (url.pathname === '/admin/coffees' ? { status: 200, body: { items } } : { status: 200, body: 'jpeg', wait: gate }));
    const photos = (): number => calls.filter((c) => c.url.includes('/admin/photos/')).length;
    expect(photos()).toBe(0);
    const boxes = [...(FakeObserver.last?.boxes ?? [])];
    FakeObserver.last?.scroll(boxes.slice(0, 6));
    expect(photos()).toBe(4);
    // The sixth row leaves the screen before its turn.
    FakeObserver.last?.scroll(boxes.slice(5, 6), false);
    release();
    await settle();
    expect(photos()).toBe(5);
    expect(root.querySelectorAll('img')).toHaveLength(5);
    view.dispose();
    expect(revoked).toHaveLength(5);
  });

  it('ends the session on 401 and says other problems in words', async () => {
    expect((await openCoffees(() => ({ status: 401 }))).unauthorized()).toBe(1);
    const { root } = await openCoffees(() => ({ status: 500 }));
    expect(root.querySelector('[role="alert"]')?.textContent).not.toBe('');
  });
});

describe('hide and block from the table', () => {
  const offered = (row: Element): (string | null)[] => [...row.querySelectorAll('button[data-state]')].map((b) => b.getAttribute('data-state'));

  it('offers the other shown states on each row, and no delete', async () => {
    const { root } = await openCoffees(list(coffee('B1'), scanned));
    const [visible, hidden] = rowsOf(root) as [HTMLElement, HTMLElement];
    expect(offered(visible)).toEqual(['hidden', 'blocked']);
    expect(offered(hidden)).toEqual(['visible', 'blocked']);
    expect([...root.querySelectorAll('button')].some((b) => /delete|remove/i.test(b.textContent ?? ''))).toBe(false);
  });

  it('hides a coffee after the dry run and the confirmation, then shows the new state', async () => {
    const server = coffeeServer([coffee('B1')]);
    server.onApply = () => {
      server.coffees = [coffee('B1', { state: 'hidden' })];
    };
    const { root } = await openCoffees(server.handler);
    const row = rowsOf(root)[0] as HTMLElement;
    await press(row, 'Hide bean');
    expect(server.posts).toEqual([{ path: '/admin/bean_states/dry_run', body: { bean_id: id('B1'), state: 'hidden', reason_id: 'owner_decision' } }]);
    await press(root, 'Confirm');
    expect(server.posts[1]).toEqual({ path: '/admin/bean_states', body: { bean_id: id('B1'), state: 'hidden', reason_id: 'owner_decision', confirmation_id: id('C1') } });
    await press(root, 'Close');
    expect(cellOf(rowsOf(root)[0] as HTMLElement, 'Shown').textContent).toBe('Hidden');
  });
});
