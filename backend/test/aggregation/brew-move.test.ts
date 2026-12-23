// (ADR 0064 point 12, ADR 0104): the nightly rebuild takes each cup's coffee from the shelf entry its brew names. A brew moved to
// another bag therefore counts for the target bag's coffee, for its original day, and no longer for the old coffee; the minimum of
// raters applies to both items. The rebuild is from scratch each night, so "before" and "after" are two runs on two inputs.
import { describe, expect, it } from 'vitest';
import { MIN_RATERS, WEIGHT_DENOMINATOR } from '../../src/aggregation/config.ts';
import { rebuild } from '../../src/aggregation/rebuild/rebuild.ts';
import type { RebuildResult } from '../../src/aggregation/rebuild/types.ts';
import { brew, DAY, entry, input, MIN, rated, T0 } from './rebuild-fixtures.ts';

const L = WEIGHT_DENOMINATOR;
const allOf = (result: RebuildResult, bean: string) => result.aggregates.find((item) => item.bean_id === bean && item.kind === 'all');

/** The ids of `n` users with a common prefix. */
const people = (prefix: string, n: number): string[] => Array.from({ length: n }, (_, i) => `${prefix}${String(i + 1)}`);

/** `users` users who each rated one cup of `bean` on their own bag, on the day of T0. */
function crowd(bean: string, users: readonly string[]) {
  return {
    shelfEntries: users.map((user) => entry({ user, id: `bag-${bean}-${user}`, bean })),
    brews: users.map((user, i) => brew({ user, id: `${user}-${bean}`, entry: `bag-${bean}-${user}`, at: T0 + i * MIN, rating: rated(8) })),
  };
}

describe('a brew moved to another bag (ADR 0064 point 12)', () => {
  it('counts for the target coffee and no longer for the old one; the old item falls below the minimum of raters', () => {
    // Before: coffee A has the others and the mover (whose cup is "moved"), coffee B has the mover (another cup, same day) and as many others.
    const a = crowd('coffeeA', [...people('a', MIN_RATERS - 1), 'mover']);
    const b = crowd('coffeeB', ['mover', ...people('b', MIN_RATERS - 1)]);
    const before = rebuild(input({ shelfEntries: [...a.shelfEntries, ...b.shelfEntries], brews: [...a.brews, ...b.brews] }));
    expect(allOf(before, 'coffeeA')?.raters).toBe(MIN_RATERS);
    expect(allOf(before, 'coffeeB')?.raters).toBe(MIN_RATERS);
    expect(allOf(before, 'coffeeB')?.criteria.overall.weighted_count).toBe(MIN_RATERS * L);

    // After: the mover's cup of A names the mover's bag of B (`PUT /brews/{id}`); its time is the same, so is its day.
    const moved = a.brews.map((b0) => (b0.userId === 'mover' ? { ...b0, brew: { ...b0.brew, values: { ...b0.brew.values, shelf_entry_id: 'bag-coffeeB-mover' } } } : b0));
    const after = rebuild(input({ shelfEntries: [...a.shelfEntries, ...b.shelfEntries], brews: [...moved, ...b.brews] }));
    // A has one rater too few: the item is stored with its rater count and the read side returns nothing below MIN_RATERS; it is in no ranking.
    expect(allOf(after, 'coffeeA')?.raters).toBe(MIN_RATERS - 1);
    expect(allOf(after, 'coffeeA')?.raters).toBeLessThan(MIN_RATERS);
    expect(JSON.stringify(after.rankings)).not.toContain('coffeeA');
    // B still has the minimum. The mover's two cups fall on the same UTC day, so they share one vote: the cup keeps its original day.
    const target = allOf(after, 'coffeeB');
    expect(target?.raters).toBe(MIN_RATERS);
    expect(target?.criteria.overall.weighted_count).toBe(MIN_RATERS * L);
    expect(target?.criteria.overall.sum).toBe(MIN_RATERS * L * 16);
  });

  it('a move that lifts the target to the minimum makes its item appear, for the original day', () => {
    const a = crowd('coffeeA', [...people('a', MIN_RATERS - 1), 'mover']);
    const b = crowd('coffeeB', people('b', MIN_RATERS - 1));
    const shelf = [...a.shelfEntries, ...b.shelfEntries, entry({ user: 'mover', id: 'bag-coffeeB-mover', bean: 'coffeeB' })];
    const before = rebuild(input({ shelfEntries: shelf, brews: [...a.brews, ...b.brews] }));
    expect(allOf(before, 'coffeeA')?.raters).toBe(MIN_RATERS);
    expect(allOf(before, 'coffeeB')?.raters).toBe(MIN_RATERS - 1);
    expect(allOf(before, 'coffeeB')?.raters).toBeLessThan(MIN_RATERS);

    // The mover also has a second cup on A, two days later; only the first one moves.
    const later = brew({ user: 'mover', id: 'mover-later', entry: 'bag-coffeeA-mover', at: T0 + 2 * DAY, rating: rated(8) });
    const cups = [...a.brews, ...b.brews, later];
    const withLater = rebuild(input({ shelfEntries: shelf, brews: cups }));
    expect(allOf(withLater, 'coffeeA')?.raters).toBe(MIN_RATERS);
    const moved = cups.map((c) => (c.brew.brew_id === 'mover-coffeeA' ? { ...c, brew: { ...c.brew, values: { ...c.brew.values, shelf_entry_id: 'bag-coffeeB-mover' } } } : c));
    const after = rebuild(input({ shelfEntries: shelf, brews: moved }));
    // A: the others and the mover's later cup: the minimum, one vote each. B: the others and the mover's moved cup: the minimum, one vote each (L).
    expect(allOf(after, 'coffeeA')?.raters).toBe(MIN_RATERS);
    expect(allOf(after, 'coffeeA')?.criteria.overall.weighted_count).toBe(MIN_RATERS * L);
    expect(allOf(after, 'coffeeB')?.raters).toBe(MIN_RATERS);
    expect(allOf(after, 'coffeeB')?.criteria.overall.weighted_count).toBe(MIN_RATERS * L);
    // The same input run twice gives the same result: the rebuild is from scratch and idempotent.
    expect(rebuild(input({ shelfEntries: shelf, brews: moved }))).toEqual(after);
  });
});
