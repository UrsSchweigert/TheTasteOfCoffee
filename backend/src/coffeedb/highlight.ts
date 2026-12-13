// The Highlight of the day, prepared on the server (M7-T146; ADR 0095).
//
// The pure rule (pickHighlights) and the daily job (runHighlightJob). The job
// runs once a day shortly after 00:00 UTC (handlers/highlight-daily.ts, the
// schedule is infra's) and writes, per country with at least one coffee the
// operator flagged `good`, the list of the day: the country's good coffees,
// one per roaster, ordered by FNV-1a of
// `cupmark-highlight|<country_id>|<UTC date>|<catalogue coffee id>` (ties by
// coffee id), the first three. Never the clock at request time, never a caller.
//
// Safe to run twice: a list is stored by a conditional put, the first writer
// wins, a second run writes nothing. Fail closed: the flags are read and every
// list is worked out before the first write, so a failed read writes nothing.
// Since M7-T153 (ADR 0095 addendum) the job also writes one GLOBAL list per day,
// from all good coffees of every country (one per roaster, the same rule, seed
// `cupmark-highlight|global|<UTC date>|<catalogue coffee id>`). It is the default
// list: served when no country_id is asked, and as the fallback of a country with
// no list of its own. A good coffee with no country known still counts there.
// A country with no good coffee gets no country list. One log line, counts only; no id, no name.
// `replace` (M7-T151, dev only, decided by the handler) overwrites the day's
// lists instead of keeping them: the manual run of the owner after a pool change.
import type { DailyPickEntry, HighlightFlag, HighlightSource, HighlightStore } from '../repository/coffeedb-store.ts';
import { countryId, roasterId } from './ids.ts';

/** Coffees in a list (ADR 0095 point 3, as the app shows today). */
export const HIGHLIGHT_SIZE = 3;

/**
 * The scope of the global list (M7-T153): one list from the good coffees of all countries, the default of GET /catalogue_daily.
 * Server-internal: never in a response. Its seed is `cupmark-highlight|global|<UTC date>|<coffee id>`.
 */
export const GLOBAL_LIST_SCOPE = 'global';

/** FNV-1a, 32 bits, over the UTF-8 bytes of `text`. */
export function fnv1a(text: string): number {
  let hash = 0x811c9dc5;
  for (const byte of Buffer.from(text, 'utf8')) {
    hash ^= byte;
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash >>> 0;
}

/** The seed text of one coffee: the same scope (a country id, or `global` for all countries), date and coffee always give the same number. */
export function highlightSeedText(country: string, date: string, catalogueCoffeeId: string): string {
  return `cupmark-highlight|${country}|${date}|${catalogueCoffeeId}`;
}

const byCodeUnits = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

/**
 * The list of one country and day from its good coffees (pure; `country` is the
 * country id of the contract). One coffee per roaster: the first of each by the
 * order above; then the first HIGHLIGHT_SIZE of those.
 */
export function highlightOrder<T extends Pick<HighlightFlag, 'catalogueCoffeeId'>>(good: readonly T[], country: string, date: string): T[] {
  return good
    .map((flag) => ({ flag, hash: fnv1a(highlightSeedText(country, date, flag.catalogueCoffeeId)) }))
    .sort((a, b) => a.hash - b.hash || byCodeUnits(a.flag.catalogueCoffeeId, b.flag.catalogueCoffeeId))
    .map(({ flag }) => flag);
}

export function pickHighlights<T extends Pick<HighlightFlag, 'catalogueCoffeeId' | 'roasterSlug'>>(good: readonly T[], country: string, date: string): T[] {
  const roasters = new Set<string>();
  const chosen: T[] = [];
  for (const flag of highlightOrder(good, country, date)) {
    if (chosen.length >= HIGHLIGHT_SIZE) break;
    if (roasters.has(flag.roasterSlug)) continue;
    roasters.add(flag.roasterSlug);
    chosen.push(flag);
  }
  return chosen;
}

/** The one log line of the job: fixed keys and counts only. */
export interface HighlightJobLogLine {
  readonly operation: 'highlight-daily';
  readonly outcome: 'done';
  readonly flags: number;
  readonly good: number;
  /** The country lists of the day (the global list is counted apart). */
  readonly countries: number;
  /** 1 when the global list of all countries was worked out (M7-T153), else 0. */
  readonly global: number;
  /** Lists written, the global one included. */
  readonly written: number;
  readonly existing: number;
  readonly replaced: number;
  /** Lists of the day deleted by a replace because their scope has no good coffee left (M7-T153, dev only). */
  readonly cleared: number;
}

/** The part of the store the job uses (and the request path that builds a missing day, M7-T160). */
export type HighlightJobStore = Pick<
  HighlightStore,
  | 'listHighlightFlags'
  | 'readRoaster'
  | 'setHighlightCountry'
  | 'writePreparedList'
  | 'replacePreparedList'
  | 'readPreparedScopes'
  | 'setPreparedScopes'
  | 'deletePreparedList'
>;

export interface HighlightJobOptions {
  readonly store: HighlightJobStore;
  readonly now: Date;
  /** Overwrite the day's lists (M7-T151). Only `true` replaces; the scheduled run leaves it out. */
  readonly replace?: boolean;
  readonly log?: (line: HighlightJobLogLine) => void;
}

const entryOf = (flag: HighlightFlag): DailyPickEntry => ({ catalogueCoffeeId: flag.catalogueCoffeeId, coffeeId: flag.coffeeId, roasterSlug: flag.roasterSlug });

/** Runs the job for the UTC day of `now`. A failed read throws before anything is written. */
export async function runHighlightJob(options: HighlightJobOptions): Promise<HighlightJobLogLine> {
  const { store, now } = options;
  const date = now.toISOString().slice(0, 10);
  const flags = await store.listHighlightFlags();
  const good = flags.filter((flag) => flag.quality === 'good');
  // The scopes that had a list of the day before this run (M7-T153), read before anything is written.
  const indexed = (await store.readPreparedScopes(date)) ?? [];

  // Each good coffee's country: its own, else the roaster's from the 24-hour cache (no source call).
  const byCountry = new Map<string, HighlightFlag[]>();
  const fills: { catalogueCoffeeId: string; countryCode: string }[] = [];
  for (const flag of good) {
    let code = flag.countryCode;
    if (code === undefined) {
      const roaster = await store.readRoaster(roasterId(flag.roasterSlug));
      code = roaster.cache?.kind === 'ok' ? roaster.cache.value.countryCode : undefined;
      if (code !== undefined) fills.push({ catalogueCoffeeId: flag.catalogueCoffeeId, countryCode: code });
    }
    if (code === undefined) continue;
    byCountry.set(code, [...(byCountry.get(code) ?? []), flag]);
  }

  const countryLists = [...byCountry.keys()]
    .sort(byCodeUnits)
    .map((code) => ({ code, picks: pickHighlights(byCountry.get(code) ?? [], countryId(code), date) }))
    .filter((list) => list.picks.length > 0);
  // The global list: all good coffees, whatever their country (M7-T153). Its scope is the seed text's `global`.
  const globalPicks = pickHighlights(good, GLOBAL_LIST_SCOPE, date);
  const lists = globalPicks.length > 0 ? [...countryLists, { code: GLOBAL_LIST_SCOPE, picks: globalPicks }] : countryLists;

  // A replace clears the lists of the day whose scope has no pick any more (M7-T153): the scopes the index names, the global one,
  // and every country a flag has (a list written before the index existed is found through its flags). Only a replace deletes.
  const current = new Set(lists.map((list) => list.code));
  const known = new Set([...indexed, GLOBAL_LIST_SCOPE, ...flags.flatMap((flag) => (flag.countryCode === undefined ? [] : [flag.countryCode]))]);
  const stale = options.replace === true ? [...known].filter((scope) => !current.has(scope)).sort(byCodeUnits) : [];

  // Everything above only read; the writes start here.
  for (const fill of fills) await store.setHighlightCountry(fill.catalogueCoffeeId, fill.countryCode);
  for (const scope of stale) await store.deletePreparedList(scope, date);
  let written = 0;
  let existing = 0;
  let replaced = 0;
  for (const list of lists) {
    if (options.replace === true) {
      await store.replacePreparedList(list.code, date, list.picks.map(entryOf), now);
      replaced += 1;
      continue;
    }
    const result = await store.writePreparedList(list.code, date, list.picks.map(entryOf), now);
    if (result === 'written') written += 1;
    else existing += 1;
  }
  // The index last: after a failed write the next run reads the old index and clears again.
  // The index is written only when the day has a list or had one: a day with no good coffee stays unindexed (M7-T160), so a good
  // flag set later that day is picked up by the next request or the phone's report.
  const scopes = options.replace === true ? [...current] : [...indexed, ...current];
  if (scopes.length > 0 || indexed.length > 0) await store.setPreparedScopes(date, scopes);
  const line: HighlightJobLogLine = {
    operation: 'highlight-daily',
    outcome: 'done',
    flags: flags.length,
    good: good.length,
    countries: countryLists.length,
    global: globalPicks.length > 0 ? 1 : 0,
    written,
    existing,
    replaced,
    cleared: stale.length,
  };
  (options.log ?? ((entry) => { console.log(JSON.stringify(entry)); }))(line);
  return line;
}

/**
 * Builds the day's lists from the good flags when the day has no global list yet (M7-T160; ADR 0095 addendum): the job's rule,
 * write-once per scope, no CoffeeDB call. A day that has its global list is left alone. With no good coffee nothing is written and
 * the next call reads the flags again. True when the job ran now.
 */
export async function buildDayListsIfMissing(store: HighlightJobStore & Pick<HighlightStore, 'readPreparedList'>, now: Date): Promise<boolean> {
  const date = now.toISOString().slice(0, 10);
  if ((await store.readPreparedList(GLOBAL_LIST_SCOPE, date)) !== undefined) return false;
  await runHighlightJob({ store, now, log: () => undefined });
  return true;
}

/** The ids a first flag needs, from the cache and the way back only (no source call); undefined when the server does not know the coffee. */
export async function highlightSourceOf(store: Pick<HighlightStore, 'readCoffee' | 'readRoaster'>, catalogueCoffeeId: string): Promise<HighlightSource | undefined> {
  const stored = await store.readCoffee(catalogueCoffeeId);
  if (stored.cache?.kind === 'not_found') return undefined;
  const cached = stored.cache?.kind === 'ok' ? stored.cache.value : undefined;
  const coffeeId = stored.source?.coffeeId ?? cached?.id;
  const roasterSlug = stored.source?.roasterSlug ?? cached?.roasterSlug;
  if (coffeeId === undefined || roasterSlug === undefined) return undefined;
  // The country the lot carried when it was seeded, else the roaster's from the 24-hour cache (no source call).
  const roaster = stored.source?.roasterCountryCode === undefined ? await store.readRoaster(roasterId(roasterSlug)) : undefined;
  const countryCode = stored.source?.roasterCountryCode ?? (roaster?.cache?.kind === 'ok' ? roaster.cache.value.countryCode : undefined);
  return { coffeeId, roasterSlug, countryCode };
}
