import { describe, expect, it } from 'vitest';
import { cellOf, coffee, coffeeServer, entry, id, openCoffees, press, rowsOf } from './coffees-helpers.ts';

const curated = (published?: number): Record<string, unknown> =>
  coffee('B1', { verified: published !== undefined, curated: entry('B1', published === undefined ? {} : { published_revision: published }), maker_name: 'Kaffeehaus' });
const offered = (row: Element): (string | null)[] => [...row.querySelectorAll('button')].map((b) => b.textContent).filter((t) => t === 'Publish' || t === 'Unpublish');
const dialog = (root: ParentNode): HTMLElement => root.querySelector('[role="dialog"]') as HTMLElement;

describe('publish and unpublish', () => {
  it.each([
    ['a draft', curated(), ['Publish']],
    ['a changed entry', curated(1), ['Publish', 'Unpublish']],
    ['a published entry', curated(2), ['Unpublish']],
    ['a coffee without an entry', coffee('B2'), []],
  ])('offers for %s the right actions', async (_, row, actions) => {
    const { root } = await openCoffees(coffeeServer([row]).handler);
    expect(offered(rowsOf(root)[0] as HTMLElement)).toEqual(actions);
  });

  it.each([
    { from: undefined, to: 2, button: 'Publish', publish: true, review: 'Published' },
    { from: 2, to: undefined, button: 'Unpublish', publish: false, review: 'Draft, not published' },
  ])('$button: dry run, confirmation, then the review column changes', async ({ from, to, button, publish, review }) => {
    const server = coffeeServer([curated(from)]);
    server.onApply = () => {
      server.coffees = [curated(to)];
    };
    const { root } = await openCoffees(server.handler);
    await press(rowsOf(root)[0] as HTMLElement, button);
    const body = { bean_id: id('B1'), publish, expected_revision: 2, reason_id: 'owner_decision' };
    expect(server.posts).toEqual([{ path: '/admin/curated_publications/dry_run', body }]);
    if (!publish) expect(dialog(root).textContent).toContain('keeps the properties of the coffee. Hiding it is a separate action.');
    await press(dialog(root), 'Confirm');
    expect(server.posts[1]).toEqual({ path: '/admin/curated_publications', body: { ...body, confirmation_id: id('C1') } });
    await press(dialog(root), 'Close');
    expect(cellOf(rowsOf(root)[0] as HTMLElement, 'Review').textContent).toBe(review);
  });

  it('sends no write on Cancel, and reloads after a stale revision', async () => {
    const server = coffeeServer([curated()]);
    const { root, calls } = await openCoffees(server.handler);
    await press(rowsOf(root)[0] as HTMLElement, 'Publish');
    await press(dialog(root), 'Cancel');
    expect(server.posts).toHaveLength(1);
    server.dryStatus = 409;
    const before = calls.filter((c) => c.url.endsWith('/admin/coffees')).length;
    await press(rowsOf(root)[0] as HTMLElement, 'Publish');
    expect(dialog(root).textContent).toContain('changed elsewhere');
    await press(dialog(root), 'Close');
    expect(calls.filter((c) => c.url.endsWith('/admin/coffees')).length).toBe(before + 1);
  });
});
