// The per-coffee shelf statistics maths (ADR 0086 points 1, 3 and 5): percentiles by linear interpolation against
// values worked out by hand, the counts, the left-out bags and the people count.
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { AdminShelfStatsItemSchema } from '../../src/generated/admin.ts';
import { SHELF_STATS_MIN_PEOPLE } from '../../src/shelf-stats/minimum.ts';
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

/** An accumulator of one person per argument, each with these bags. */
function accumulate(...people: ShelfBag[][]): ShelfStatsAccumulator {
  const acc = new ShelfStatsAccumulator();
  for (const bags of people) acc.addUser({ consent: true, bags });
  return acc;
}

const unfinished = bag(undefined, { finished: false });

describe('ShelfStatsAccumulator and the minimum of people (ADR 0125)', () => {
  it('is 3, the same number the contract states', () => {
    expect(SHELF_STATS_MIN_PEOPLE).toBe(3);
    const contract = readFileSync(new URL('../../../contracts/admin.openapi.yaml', import.meta.url), 'utf8');
    expect(contract).toMatch(new RegExp(`never below 3 \\(ADR 0125\\)\\.\\s+type: integer\\s+minimum: ${String(SHELF_STATS_MIN_PEOPLE)}\\b`));
  });

  it('gives no item for one or two people, however many bags they have', () => {
    expect(accumulate([bag(14)]).items()).toEqual([]);
    expect(accumulate([bag(1), bag(2), bag(3)], [bag(4), bag(5)]).items()).toEqual([]);
  });

  it('gives the item at three people, with only the people and the days', () => {
    expect(accumulate([bag(10)], [bag(20)], [bag(40)]).items()).toEqual([{ bean_id: BEAN, people: 3, days_until_finished: { p5: 11, p25: 15, p50: 20, p75: 30, p95: 38, n: 3 } }]);
  });

  it('a person without the opt-in does not count to the three', () => {
    const acc = accumulate([bag(1)], [bag(2)]);
    acc.addUser({ consent: false, bags: [bag(3)] });
    expect(acc.items()).toEqual([]);
  });

  it('gives no days when the dated finished bags come from fewer than three people, whatever the number of bags', () => {
    expect(accumulate([bag(1), bag(2), bag(3)], [bag(4)], [unfinished]).items()).toEqual([{ bean_id: BEAN, people: 3, days_until_finished: { n: 0 } }]);
  });

  it('the same answer for no dated bag and for too few people with one', () => {
    expect(accumulate([unfinished], [unfinished], [unfinished]).items()).toEqual(accumulate([bag(9)], [unfinished], [unfinished]).items());
  });

  it('counts a person once towards the days, and all their dated bags into n once three people are there', () => {
    const [item] = accumulate([bag(10), bag(20)], [bag(30)], [bag(40)]).items();
    expect(item).toMatchObject({ people: 3, days_until_finished: { n: 4 } });
  });

  it('a bag without a date, with a date before the start or without a creation time counts towards neither n nor the three', () => {
    for (const useless of [bag(undefined), bag(-3), bag(5, { createdAt: undefined }), bag(5, { finished: false })]) {
      expect(accumulate([bag(1)], [bag(2)], [useless]).items()[0]?.days_until_finished).toEqual({ n: 0 });
    }
  });

  it('counts each coffee on its own, in bean id order, in the contract shape, with no mean and no id of a person', () => {
    const other = (days: number): ShelfBag => bag(days, { beanId: OTHER });
    const items = accumulate([other(1), bag(2)], [other(1), bag(4)], [other(1), bag(6)], [bag(8, { beanId: ulid(3) })]).items();
    expect(items.map((item) => item.bean_id)).toEqual([BEAN, OTHER]);
    for (const item of items) {
      expect(AdminShelfStatsItemSchema.safeParse(item).success).toBe(true);
      expect(Object.keys(item).sort()).toEqual(['bean_id', 'days_until_finished', 'people']);
    }
  });
});
