// The per-coffee shelf statistics maths (ADR 0086 points 1, 3 and 5): percentiles by linear interpolation against
// values worked out by hand, the counts, the left-out bags and the people count.
import { describe, expect, it } from 'vitest';
import { AdminShelfStatsItemSchema } from '../../src/generated/admin.ts';
import { ShelfStatsAccumulator, boxplotOf, daysOnShelf, percentile } from '../../src/shelf-stats/compute.ts';
import type { ShelfBag } from '../../src/shelf-stats/compute.ts';
import { ulid } from '../repository/aggregate-fixtures.ts';

const BEAN = ulid(1);
const OTHER = ulid(2);

/** A finished bag added on 2026-11-01 (UTC) and finished `days` later. */
function bag(days: number | undefined, over: Partial<ShelfBag> = {}): ShelfBag {
  const finishedDate = days === undefined ? undefined : new Date(Date.UTC(2026, 10, 1 + days)).toISOString().slice(0, 10);
  return { beanId: BEAN, finished: true, finishedDate, createdAt: '2026-11-01T23:59:59.000Z', ...over };
}

describe('percentile: linear interpolation, rank = 1 + p / 100 x (n - 1)', () => {
  it('n = 1: all five equal the one value', () => {
    expect(boxplotOf([7])).toEqual({ p5: 7, p25: 7, p50: 7, p75: 7, p95: 7, n: 1 });
  });

  it('n = 2: the five lie between the two values', () => {
    expect(boxplotOf([10, 2])).toEqual({ p5: 2.4, p25: 4, p50: 6, p75: 8, p95: 9.6, n: 2 });
  });

  it('n = 3 (odd): the median is the middle value', () => {
    expect(boxplotOf([40, 0, 10])).toEqual({ p5: 1, p25: 5, p50: 10, p75: 25, p95: 37, n: 3 });
  });

  it('n = 4 (even): the median is the mean of the two middle values', () => {
    expect(boxplotOf([1, 3, 5, 11])).toEqual({ p5: 1.3, p25: 2.5, p50: 4, p75: 6.5, p95: 10.1, n: 4 });
  });

  it('n = 5: the quartiles are whole ranks, the whiskers are interpolated', () => {
    expect(boxplotOf([100, 1, 2, 3, 4])).toEqual({ p5: 1.2, p25: 2, p50: 3, p75: 4, p95: 80.8, n: 5 });
  });

  it('n = 0: no percentile at all, only n, and never a mean', () => {
    const box = boxplotOf([]);
    expect(box).toEqual({ n: 0 });
    expect(Object.keys(boxplotOf([1, 2, 3])).sort()).toEqual(['n', 'p25', 'p5', 'p50', 'p75', 'p95']);
  });

  it('does not change the input array and rejects what is not a percentile', () => {
    const days = [3, 1, 2];
    boxplotOf(days);
    expect(days).toEqual([3, 1, 2]);
    expect(() => percentile([], 50)).toThrow(RangeError);
    expect(() => percentile([1], 101)).toThrow(RangeError);
    expect(() => percentile([1], 12.5)).toThrow(RangeError);
  });
});

describe('daysOnShelf: the UTC day of the creation to the finished date', () => {
  it('counts calendar days, not hours: late evening and early morning of one UTC day are the same start', () => {
    expect(daysOnShelf('2026-11-01T00:00:00.000Z', '2026-11-11')).toBe(10);
    expect(daysOnShelf('2026-11-01T23:59:59.999Z', '2026-11-11')).toBe(10);
    expect(daysOnShelf('2026-11-01T23:59:59.000+02:00', '2026-11-01')).toBe(0);
  });

  it('is negative for a finished date before the start, and undefined without a usable start or date', () => {
    expect(daysOnShelf('2026-11-05T10:00:00.000Z', '2026-11-04')).toBe(-1);
    expect(daysOnShelf(undefined, '2026-11-04')).toBeUndefined();
    expect(daysOnShelf('not a time', '2026-11-04')).toBeUndefined();
    expect(daysOnShelf('2026-11-05T10:00:00.000Z', 'soon')).toBeUndefined();
  });

  it('spans a year change and a leap day exactly', () => {
    expect(daysOnShelf('2023-12-31T12:00:00.000Z', '2024-03-01')).toBe(61);
  });
});

describe('ShelfStatsAccumulator', () => {
  it('one person with one bag is exact and not suppressed', () => {
    const acc = new ShelfStatsAccumulator();
    acc.addUser({ consent: true, bags: [bag(14)] });
    expect(acc.items()).toEqual([
      { bean_id: BEAN, people: 1, bags: 1, finished_bags: 1, finished_with_date: 1, left_out: 0, days_until_finished: { p5: 14, p25: 14, p50: 14, p75: 14, p95: 14, n: 1 } },
    ]);
  });

  it('a person without the opt-in adds nothing, not even a bag', () => {
    const acc = new ShelfStatsAccumulator();
    acc.addUser({ consent: false, bags: [bag(14), bag(3)] });
    expect(acc.items()).toEqual([]);
  });

  it('one person with two bags of a coffee is one person and two bags', () => {
    const acc = new ShelfStatsAccumulator();
    acc.addUser({ consent: true, bags: [bag(10), bag(20, { finished: false, finishedDate: undefined }), bag(30, { beanId: OTHER })] });
    const [first, second] = acc.items();
    expect(first).toMatchObject({ bean_id: BEAN, people: 1, bags: 2, finished_bags: 1, finished_with_date: 1 });
    expect(second).toMatchObject({ bean_id: OTHER, people: 1, bags: 1 });
  });

  it('counts people over persons, and the days over all of their finished bags', () => {
    const acc = new ShelfStatsAccumulator();
    acc.addUser({ consent: true, bags: [bag(10), bag(20)] });
    acc.addUser({ consent: true, bags: [bag(40)] });
    acc.addUser({ consent: true, bags: [bag(undefined, { finished: false })] });
    const [item] = acc.items();
    expect(item).toMatchObject({ people: 3, bags: 4, finished_bags: 3, finished_with_date: 3, left_out: 0 });
    expect(item?.days_until_finished).toEqual({ p5: 11, p25: 15, p50: 20, p75: 30, p95: 38, n: 3 });
  });

  it('a finished bag without a date is a bag and finished but has no duration; an unfinished bag is neither', () => {
    const acc = new ShelfStatsAccumulator();
    acc.addUser({ consent: true, bags: [bag(undefined), bag(5, { finished: false })] });
    const [item] = acc.items();
    expect(item).toMatchObject({ people: 1, bags: 2, finished_bags: 1, finished_with_date: 0, left_out: 0, days_until_finished: { n: 0 } });
    expect(Object.keys(item?.days_until_finished ?? {})).toEqual(['n']);
  });

  it('a finished date before the day the bag was added is left out of the days and counted', () => {
    const acc = new ShelfStatsAccumulator();
    acc.addUser({ consent: true, bags: [bag(-3), bag(6)] });
    const [item] = acc.items();
    expect(item).toMatchObject({ finished_bags: 2, finished_with_date: 2, left_out: 1, days_until_finished: { p50: 6, n: 1 } });
  });

  it('a finished bag with no creation time has no start: finished with a date, but neither a duration nor left out', () => {
    const acc = new ShelfStatsAccumulator();
    acc.addUser({ consent: true, bags: [bag(5, { createdAt: undefined })] });
    const [item] = acc.items();
    expect(item).toMatchObject({ finished_with_date: 1, left_out: 0, days_until_finished: { n: 0 } });
  });

  it('gives items in bean id order that fit the contract schema, with no mean and no id of a person', () => {
    const acc = new ShelfStatsAccumulator();
    acc.addUser({ consent: true, bags: [bag(1, { beanId: OTHER }), bag(2), bag(4)] });
    const items = acc.items();
    expect(items.map((item) => item.bean_id)).toEqual([BEAN, OTHER]);
    for (const item of items) {
      expect(AdminShelfStatsItemSchema.safeParse(item).success).toBe(true);
      expect(JSON.stringify(item)).not.toMatch(/mean|average|user|shelf_entry/i);
    }
  });
});
