// The per-coffee shelf statistics (ADR 0086 points 1, 3 and 5): pure, no I/O, no clock.
//
// Per coffee: the distinct people, and the days from the UTC day of the shelf entry's `createdAt` to the finished
// date (a finished date before that day is not used) as five percentiles plus n, by linear interpolation between
// the closest ranks (rank = 1 + p / 100 x (n - 1) on the sorted days; PERCENTILE.INC). No mean anywhere.
//
// ADR 0125: a coffee with fewer than SHELF_STATS_MIN_PEOPLE people gives no item; the days are given only when the
// bags they come from belong to at least that many people, otherwise `{ n: 0 }`. No bag counts are given, because
// their differences could describe one person.
//
// People are counted by the user id the job already holds for the partition it is reading: a user is added once
// (the Scan guarantees one partition once), so a person counts once per coffee without any set of ids. Nothing
// here keeps a user id or a shelf entry id.
import type { AdminShelfStatsItem, ShelfDaysBoxplot } from '../generated/admin.ts';
import { SHELF_STATS_MIN_PEOPLE } from './minimum.ts';

/** The five percentiles of the boxplot, in order. */
export const PERCENTILES = [5, 25, 50, 75, 95] as const;

const DAY_MS = 86_400_000;

/** One bag of one person, as the job reads it. */
export interface ShelfBag {
  readonly beanId: string;
  readonly finished: boolean;
  /** The device's local calendar date the person marked the bag finished (`YYYY-MM-DD`). */
  readonly finishedDate?: string | undefined;
  /** The server time the shelf entry was created (ISO date-time). */
  readonly createdAt?: string | undefined;
}

/** What one person's partition gives the statistics: whether they opted in, and their bags. */
export interface ShelfStatsUser {
  readonly consent: boolean;
  readonly bags: readonly ShelfBag[];
}

/**
 * The p-th percentile of days sorted ascending, by linear interpolation: position (n - 1) x p / 100. The
 * position is split into a whole part and a hundredth part in integers, so the result is one exact division.
 */
export function percentile(sorted: readonly number[], p: number): number {
  const n = sorted.length;
  if (n === 0 || !Number.isInteger(p) || p < 0 || p > 100) throw new RangeError('no percentile of this');
  const scaled = (n - 1) * p;
  const index = Math.floor(scaled / 100);
  const hundredths = scaled - index * 100;
  const low = sorted[index] ?? 0;
  if (hundredths === 0) return low;
  const high = sorted[index + 1] ?? low;
  return (low * 100 + (high - low) * hundredths) / 100;
}

/** The boxplot of the days: the five percentiles together, or none for n = 0. */
export function boxplotOf(days: readonly number[]): ShelfDaysBoxplot {
  if (days.length === 0) return { n: 0 };
  const sorted = [...days].sort((a, b) => a - b);
  const [p5, p25, p50, p75, p95] = PERCENTILES.map((p) => percentile(sorted, p));
  if (p5 === undefined || p25 === undefined || p50 === undefined || p75 === undefined || p95 === undefined) throw new RangeError('five percentiles expected');
  return { p5, p25, p50, p75, p95, n: sorted.length };
}

/** The UTC calendar day (`YYYY-MM-DD`) of a date-time text, or undefined when it is not one. */
function utcDayOf(timestamp: string | undefined): string | undefined {
  if (timestamp === undefined) return undefined;
  const ms = Date.parse(timestamp);
  return Number.isFinite(ms) ? new Date(ms).toISOString().slice(0, 10) : undefined;
}

/**
 * Whole days from the UTC day of `createdAt` to the calendar date `finishedDate`. Undefined when either does not
 * read as a day (the bag then has no start and no duration). Negative when the finished date is earlier.
 */
export function daysOnShelf(createdAt: string | undefined, finishedDate: string): number | undefined {
  const start = utcDayOf(createdAt);
  const end = /^\d{4}-\d{2}-\d{2}$/.test(finishedDate) ? Date.parse(`${finishedDate}T00:00:00.000Z`) : Number.NaN;
  if (start === undefined || !Number.isFinite(end)) return undefined;
  return Math.round((end - Date.parse(`${start}T00:00:00.000Z`)) / DAY_MS);
}

interface Tally {
  people: number;
  /** Distinct people with at least one bag among `days`. */
  daysPeople: number;
  days: number[];
}

function compareText(a: string, b: string): number {
  if (a < b) return -1;
  return a > b ? 1 : 0;
}

/** Sums the people that opted in, one `addUser` per person, then gives one item per coffee. */
export class ShelfStatsAccumulator {
  readonly #beans = new Map<string, Tally>();

  /** Adds one person. Someone who has not opted in adds nothing. A person must be added once. */
  public addUser(user: ShelfStatsUser): void {
    if (!user.consent) return;
    // Both sets live for this one person only: each person counts once per coffee.
    const seen = new Set<string>();
    const seenWithDays = new Set<string>();
    for (const bag of user.bags) {
      let tally = this.#beans.get(bag.beanId);
      if (tally === undefined) {
        tally = { people: 0, daysPeople: 0, days: [] };
        this.#beans.set(bag.beanId, tally);
      }
      if (!seen.has(bag.beanId)) {
        seen.add(bag.beanId);
        tally.people += 1;
      }
      if (!bag.finished || bag.finishedDate === undefined) continue;
      const days = daysOnShelf(bag.createdAt, bag.finishedDate);
      if (days === undefined || days < 0) continue;
      tally.days.push(days);
      if (!seenWithDays.has(bag.beanId)) {
        seenWithDays.add(bag.beanId);
        tally.daysPeople += 1;
      }
    }
  }

  /** The items of the coffees enough people have, in bean id order. */
  public items(): AdminShelfStatsItem[] {
    return [...this.#beans.entries()]
      .filter(([, tally]) => tally.people >= SHELF_STATS_MIN_PEOPLE)
      .sort(([a], [b]) => compareText(a, b))
      .map(([beanId, tally]) => ({
        bean_id: beanId,
        people: tally.people,
        days_until_finished: tally.daysPeople >= SHELF_STATS_MIN_PEOPLE ? boxplotOf(tally.days) : { n: 0 },
      }));
  }
}
