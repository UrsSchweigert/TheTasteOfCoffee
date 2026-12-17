// M2-T191 (ADR 0064 point 12, ADR 0104): the nightly rebuild takes each cup's coffee from the shelf entry its brew names. A brew moved to
// another bag therefore counts for the target bag's coffee, for its original day, and no longer for the old coffee; the minimum of
// raters applies to both items. The rebuild is from scratch each night, so "before" and "after" are two runs on two inputs.
import { describe, expect, it } from 'vitest';
import { MIN_RATERS, WEIGHT_DENOMINATOR } from '../../src/aggregation/config.ts';
import { rebuild } from '../../src/aggregation/rebuild/rebuild.ts';
import type { RebuildResult } from '../../src/aggregation/rebuild/types.ts';
import { brew, DAY, entry, input, MIN, rated, T0 } from './rebuild-fixtures.ts';

const L = WEIGHT_DENOMINATOR;
const allOf = (result: RebuildResult, bean: string) => result.aggregates.find((item) => item.bean_id === bean && item.kind === 'all');

/** `users` users who each rated one cup of `bean` on their own bag, on the day of T0. */
function crowd(bean: string, users: readonly string[]) {
  return {
    shelfEntries: users.map((user) => entry({ user, id: `bag-${bean}-${user}`, bean })),
    brews: users.map((user, i) => brew({ user, id: `${user}-${bean}`, entry: `bag-${bean}-${user}`, at: T0 + i * MIN, rating: rated(8) })),
  };
}

describe('a brew moved to another bag (ADR 0064 point 12)', () => {
  it('counts for the target coffee and no longer for the old one; the old item falls below the minimum of raters', () => {
    expect(MIN_RATERS).toBe(3);
    // Before: coffee A has u1, u2, u3 (u3's cup is "moved"), coffee B has u3 (another cup, same day), u4, u5.
    const a = crowd('coffeeA', ['u1', 'u2', 'u3']);
    const b = crowd('coffeeB', ['u3', 'u4', 'u5']);
    const before = rebuild(input({ shelfEntries: [...a.shelfEntries, ...b.shelfEntries], brews: [...a.brews, ...b.brews] }));
    expect(allOf(before, 'coffeeA')?.raters).toBe(3);
    expect(allOf(before, 'coffeeB')?.raters).toBe(3);
    expect(allOf(before, 'coffeeB')?.criteria.overall.weighted_count).toBe(3 * L);

    // After: u3's cup of A names u3's bag of B (`PUT /brews/{id}`); its time is the same, so is its day.
    const moved = a.brews.map((b0) => (b0.userId === 'u3' ? { ...b0, brew: { ...b0.brew, values: { ...b0.brew.values, shelf_entry_id: 'bag-coffeeB-u3' } } } : b0));
    const after = rebuild(input({ shelfEntries: [...a.shelfEntries, ...b.shelfEntries], brews: [...moved, ...b.brews] }));
    // A has two raters left: the item is stored with its rater count and the read side returns nothing below MIN_RATERS; it is in no ranking.
    expect(allOf(after, 'coffeeA')?.raters).toBe(2);
    expect(allOf(after, 'coffeeA')?.raters).toBeLessThan(MIN_RATERS);
    expect(JSON.stringify(after.rankings)).not.toContain('coffeeA');
    // B still has three raters. u3's two cups fall on the same UTC day, so they share one vote: the cup keeps its original day.
    const target = allOf(after, 'coffeeB');
    expect(target?.raters).toBe(3);
    expect(target?.criteria.overall.weighted_count).toBe(3 * L);
    expect(target?.criteria.overall.sum).toBe(3 * L * 16);
  });

  it('a move that lifts the target over the minimum makes its item appear, for the original day', () => {
    const a = crowd('coffeeA', ['u1', 'u2', 'u3']);
    const b = crowd('coffeeB', ['u4', 'u5']);
    const shelf = [...a.shelfEntries, ...b.shelfEntries, entry({ user: 'u3', id: 'bag-coffeeB-u3', bean: 'coffeeB' })];
    const before = rebuild(input({ shelfEntries: shelf, brews: [...a.brews, ...b.brews] }));
    expect(allOf(before, 'coffeeA')?.raters).toBe(3);
    expect(allOf(before, 'coffeeB')?.raters).toBe(2);
    expect(allOf(before, 'coffeeB')?.raters).toBeLessThan(MIN_RATERS);

    // u3 also has a second cup on A, two days later; only the first one moves.
    const later = brew({ user: 'u3', id: 'u3-later', entry: 'bag-coffeeA-u3', at: T0 + 2 * DAY, rating: rated(8) });
    const cups = [...a.brews, ...b.brews, later];
    const withLater = rebuild(input({ shelfEntries: shelf, brews: cups }));
    expect(allOf(withLater, 'coffeeA')?.raters).toBe(3);
    const moved = cups.map((c) => (c.brew.brew_id === 'u3-coffeeA' ? { ...c, brew: { ...c.brew, values: { ...c.brew.values, shelf_entry_id: 'bag-coffeeB-u3' } } } : c));
    const after = rebuild(input({ shelfEntries: shelf, brews: moved }));
    // A: u1, u2 and u3's later cup: still three raters, one vote each. B: u4, u5 and u3's moved cup: three raters, one vote each (L).
    expect(allOf(after, 'coffeeA')?.raters).toBe(3);
    expect(allOf(after, 'coffeeA')?.criteria.overall.weighted_count).toBe(3 * L);
    expect(allOf(after, 'coffeeB')?.raters).toBe(3);
    expect(allOf(after, 'coffeeB')?.criteria.overall.weighted_count).toBe(3 * L);
    // The same input run twice gives the same result: the rebuild is from scratch and idempotent.
    expect(rebuild(input({ shelfEntries: shelf, brews: moved }))).toEqual(after);
  });
});
