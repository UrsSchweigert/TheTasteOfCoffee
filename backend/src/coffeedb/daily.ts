// "New today" (M7-T100; ADR 0073): three offered coffees of German roasters
// a UTC day, the same for everyone, picked once and kept as ids only.
//
// Order of a request (GET /catalogue_daily, api/catalogue-daily.ts):
// 1. Both switches: `/cupmark/<stage>/coffeedb-daily-enabled` and the lookup
//    switch (and its key). Either off: unavailable (503), no table read of a
//    pick and no source call.
// 2. The stored pick of today's UTC date (`CDB#DAILY#de#<date>`, ids only, TTL
//    the end of the day). When there is none, one is built: the newest offered
//    lots are read (up to 3 pages of 200, stopping at 40 German lots), the
//    three are chosen (pickDaily), the 24-hour cache is seeded with them, and
//    the pick is stored by a conditional put: the first writer wins and every
//    other request uses its item. A build that fails writes no pick (so the
//    next request tries again); a build that finds nothing stores an empty
//    pick for an hour.
// 3. The display data of each picked coffee comes from the 24-hour coffee
//    cache or one `GET coffee-lot` by its UUID; its roaster likewise. A coffee
//    CoffeeDB no longer has (404) or no longer offers is dropped for the rest
//    of the day, with no replacement.
//
// Every source call is the job's own: counted against the shared hour and the
// job's cap of DAILY_JOB_CALL_CAP a day (lookup.ts), never a user. The user is
// not read here at all. One log line with counts only.
import type { PictureService } from '../pictures/service.ts';
import type { CoffeeDbStore, DailyPickEntry } from '../repository/coffeedb-store.ts';
import type { DailyLot, DailySource, JobResult, LookupCoffee, LookupPage, LookupRoaster } from './lookup.ts';

/** Germany for now; the key and the seed carry the country (ADR 0073 point 1.8). The pick of the day is German (unchanged). */
export const DAILY_COUNTRY = 'de';
/**
 * The scope of the global Highlight list (M7-T153, ADR 0095 addendum): one list from the good coffees of all countries,
 * served when no country_id is asked (and as the fallback of a country with no list). Server-internal: never in a response.
 * Its hash seed is `cupmark-highlight|global|<UTC date>|<coffee id>`.
 */
export const GLOBAL_LIST_SCOPE = 'global';
/** The pool: source pages of 200 at these offsets, newest first, stopping at GERMAN_LOT_TARGET German lots (ADR 0073 point 1.2). */
export const POOL_OFFSETS = [0, 200, 400] as const;
export const GERMAN_LOT_TARGET = 40;
/**
 * The look candidates (ADR 0095 addendum; M7-T150, M7-T153): the same newest-first pages, read to their end (no German target,
 * and no country filter: all countries since M7-T153), up to CoffeeDB's list result limit of 1,000 (offsets 0 to 800). The pages
 * are cached a day each, so at most five source calls a day in all.
 */
export const CANDIDATE_POOL_OFFSETS = [0, 200, 400, 600, 800] as const;
/** How many look candidates a response carries by default, and at most when the caller asks for more (`look_limit`, the contract's LookLimitQuery). */
export const LOOK_CANDIDATE_DEFAULT = 30;
export const LOOK_CANDIDATE_MAX = 100;
/** How many coffees a day, and how recent "fresh" is (ADR 0073 point 1.3). */
export const PICK_SIZE = 3;
/** The first request makes picture copies only while this little time has passed since it began (the function has 10 s); the next request can make the rest. */
export const WARM_BUDGET_MS = 4_000;
export const FRESH_DAYS = 30;
const DAY_MS = 24 * 60 * 60 * 1000;
/** A release time this far after the start of the day is not a release time we trust (not fresh). */
const FUTURE_SLACK_MS = 2 * DAY_MS;

/**
 * How a lot is known to be German. `lot_roaster`: the country of the roaster
 * object the lot carries (ADR 0073 point 1.2, the decision). `roaster_list`:
 * the cached German roaster list as a set of slugs (the fallback, for when a
 * live read shows that lots do not carry their roaster's country). The lead
 * switches it here after the one live check; nothing else changes.
 */
export type GermanSource = 'lot_roaster' | 'roaster_list';
export const GERMAN_LOT_SOURCE: GermanSource = 'lot_roaster';

/** German by the roaster the lot carries. */
export function isGermanByLotRoaster(lot: Pick<DailyLot, 'roasterCountryCode'>): boolean {
  return lot.roasterCountryCode === DAILY_COUNTRY;
}

/** German by the roaster's slug being in the cached German roaster list (the fallback). */
export function isGermanBySlugSet(lot: Pick<DailyLot, 'roasterSlug'>, germanSlugs: ReadonlySet<string>): boolean {
  return germanSlugs.has(lot.roasterSlug);
}

// ---- the seeded generator ----

/** FNV-1a, 32 bits, over the UTF-8 bytes of `text`. */
export function fnv1a(text: string): number {
  let hash = 0x811c9dc5;
  for (const byte of Buffer.from(text, 'utf8')) {
    hash ^= byte;
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash >>> 0;
}

/** mulberry32: a small seeded generator giving numbers in [0, 1). */
export function mulberry32(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** The seed text of a day: the same date and country always give the same generator. */
export function seedText(country: string, date: string): string {
  return `cupmark-daily|${country}|${date}`;
}

/** Days since 1970-01-01 of a UTC date `YYYY-MM-DD`. */
export function dayNumber(date: string): number {
  return Math.floor(Date.parse(`${date}T00:00:00.000Z`) / DAY_MS);
}

/** The weekly slot of a coffee: `hash(id) mod 7`. A coffee whose slot is the day's `dayNumber mod 7` is preferred (ADR 0073 point 1.4). */
export function weeklySlot(catalogueCoffeeId: string): number {
  return fnv1a(catalogueCoffeeId) % 7;
}

/** Newest release first; a lot with no release time after every dated one (never NaN from two undated). */
function releasedDesc(a: DailyLot, b: DailyLot): number {
  if (a.releasedAtMs === undefined || b.releasedAtMs === undefined) return Number(a.releasedAtMs === undefined) - Number(b.releasedAtMs === undefined);
  return b.releasedAtMs - a.releasedAtMs;
}

const byCodeUnits = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

/**
 * The pick of `date` from the candidates (ADR 0073 points 1.3 to 1.5): pure,
 * with no clock and no randomness but the seed. The candidates must be
 * offered lots of German roasters (the caller filters); a repeated coffee is
 * used once. Fresh lots (released within FRESH_DAYS before the start of the
 * day) come first, in the order picture, weekly slot, seeded random; at most
 * one per roaster. When fewer than PICK_SIZE roasters are left, the rest is
 * filled from the other lots, picture first, then newest release first. The
 * result is in the order to show.
 */
export function pickDaily(candidates: readonly DailyLot[], country: string, date: string): DailyLot[] {
  const unique = new Map<string, DailyLot>();
  for (const lot of candidates) if (!unique.has(lot.catalogueCoffeeId)) unique.set(lot.catalogueCoffeeId, lot);
  // Shuffled from a fixed order, so the pool's own order (the source's) does not matter.
  const shuffled = [...unique.values()].sort((a, b) => byCodeUnits(a.catalogueCoffeeId, b.catalogueCoffeeId));
  const random = mulberry32(fnv1a(seedText(country, date)));
  for (let i = shuffled.length - 1; i > 0; i -= 1) {
    const j = Math.floor(random() * (i + 1));
    const held = shuffled[i];
    const other = shuffled[j];
    if (held === undefined || other === undefined) continue;
    shuffled[i] = other;
    shuffled[j] = held;
  }
  const rank = new Map(shuffled.map((lot, index) => [lot.catalogueCoffeeId, index]));
  const rankOf = (lot: DailyLot): number => rank.get(lot.catalogueCoffeeId) ?? 0;

  const startOfDay = Date.parse(`${date}T00:00:00.000Z`);
  const slot = dayNumber(date) % 7;
  const isFresh = (lot: DailyLot): boolean =>
    lot.releasedAtMs !== undefined && lot.releasedAtMs >= startOfDay - FRESH_DAYS * DAY_MS && lot.releasedAtMs <= startOfDay + FUTURE_SLACK_MS;
  const picture = (lot: DailyLot): number => (lot.imageId === undefined ? 1 : 0);

  const fresh = shuffled
    .filter(isFresh)
    .sort((a, b) => picture(a) - picture(b) || Number(weeklySlot(b.catalogueCoffeeId) === slot) - Number(weeklySlot(a.catalogueCoffeeId) === slot) || rankOf(a) - rankOf(b));
  const others = shuffled
    .filter((lot) => !isFresh(lot))
    .sort((a, b) => picture(a) - picture(b) || releasedDesc(a, b) || byCodeUnits(a.catalogueCoffeeId, b.catalogueCoffeeId));

  const chosen: DailyLot[] = [];
  const roasters = new Set<string>();
  for (const lot of [...fresh, ...others]) {
    if (chosen.length >= PICK_SIZE) break;
    if (roasters.has(lot.roasterSlug)) continue;
    roasters.add(lot.roasterSlug);
    chosen.push(lot);
  }
  return chosen;
}

// ---- the service ----

/** A picked coffee as it is shown. */
export interface DailyItem {
  readonly coffee: LookupCoffee;
  readonly roaster: LookupRoaster;
  /** True for a coffee added to top the list up to three: nobody has flagged it (ADR 0095 addendum). */
  readonly lookUnchecked?: boolean;
}

/** A coffee of today's new ones for the phone to test: our id and its picture's id. */
export interface LookCandidate {
  readonly catalogueCoffeeId: string;
  readonly imageId: string;
}

export type DailyOutcome =
  | {
      readonly kind: 'ok';
      readonly date: string;
      readonly nextChangeAt: Date;
      readonly items: readonly DailyItem[];
      /** The country (code) the list was prepared for; undefined when the global list (M7-T153) or the first-request build of ADR 0073 served it. */
      readonly countryCode: string | undefined;
      /** True when the default list was served (no country asked, or the asked one has no prepared list; ADR 0095 point 2). The default is the global list (M7-T153). */
      readonly isDefaultList: boolean;
      /** Up to the asked look limit (default LOOK_CANDIDATE_DEFAULT, at most LOOK_CANDIDATE_MAX) of the coffees of all countries with a picture and no flag, newest first. */
      readonly lookCandidates: readonly LookCandidate[];
    }
  /** Off, not set up, paused, or CoffeeDB cannot be asked and no pick exists (503). */
  | { readonly kind: 'unavailable' };

/** What the caller asked for: the country code of the `country_id` the app sent, when it sent one our list knows (ADR 0095). Nothing asked: the global list (M7-T153). */
export interface DailyRequest {
  readonly countryCode?: string | undefined;
  /** How many look candidates to carry: 1 to LOOK_CANDIDATE_MAX, default LOOK_CANDIDATE_DEFAULT (the handler checks the query). */
  readonly lookLimit?: number | undefined;
}

/** The asked look limit, kept to 1 to LOOK_CANDIDATE_MAX; anything else (never asked by the handler) is the default. */
export function lookLimitOf(asked: number | undefined): number {
  if (asked === undefined || !Number.isInteger(asked) || asked < 1 || asked > LOOK_CANDIDATE_MAX) return LOOK_CANDIDATE_DEFAULT;
  return asked;
}

export interface DailyService {
  get(now: Date, request?: DailyRequest): Promise<DailyOutcome>;
}

/** The one log line: fixed keys, fixed words and counts only. */
export interface DailyLogLine {
  readonly operation: 'coffeedb-daily';
  /** off, not_available, not_reachable, built, lost_race, stored. */
  readonly outcome: string;
  readonly scanned: number;
  readonly german: number;
  readonly picked: number;
  readonly shown: number;
  readonly dropped: number;
}

/**
 * How the look candidates were read (M7-T156): `ok` (every page up to the list's end or the limit was read), `partial` (a later
 * page could not be read: the lots of the earlier pages are used), `not_reachable` (no page could be read: the job's cap or budget,
 * a pause, or CoffeeDB), `unavailable` (lookups are off), `error` (an unexpected error; its name is logged).
 */
export type CandidateOutcome = 'ok' | 'partial' | 'not_reachable' | 'unavailable' | 'error';

/** The one line per request that asks for the look candidates (M7-T156): counts, outcome and an error NAME only; no id, no text. */
export interface CandidatesLogLine {
  readonly operation: 'coffeedb-candidates';
  readonly outcome: CandidateOutcome;
  /** Pages of CANDIDATE_POOL_OFFSETS read, from the cache or the source. */
  readonly pages_read: number;
  /** Distinct offered lots of those pages, every country. */
  readonly lots: number;
  /** Lots with a picture and no flag (before the limit). */
  readonly unflagged: number;
  /** Candidates returned: seeded and within the limit. */
  readonly returned: number;
  /** The name of the first error met (a class name such as `AccessDeniedException`), when there was one. */
  readonly error?: string;
}

export type DailyPickStore = Pick<CoffeeDbStore, 'readDailyPick' | 'writeDailyPick' | 'readPreparedList' | 'listHighlightFlags'>;

export interface DailyServiceOptions {
  readonly source: DailySource;
  readonly store: DailyPickStore;
  /** The `coffeedb-daily-enabled` switch (switch.ts, dailySwitch). */
  readonly dailyOn: () => Promise<boolean>;
  /** Makes the picture copies at build time; absent: none are made (the cards then fetch on first view). */
  readonly pictures?: Pick<PictureService, 'warm'>;
  readonly germanSource?: GermanSource;
  readonly country?: string;
  /** A monotonic clock in milliseconds, for the time budget of the picture copies; default `performance.now`. */
  readonly monotonicMs?: () => number;
  readonly log?: (line: DailyLogLine) => void;
  /** The candidates' line (CandidatesLogLine); its own callback so the pick's line stays the last one. Default: the console. */
  readonly logCandidates?: (line: CandidatesLogLine) => void;
}

interface Pool {
  readonly candidates: readonly DailyLot[];
  readonly scanned: number;
}

function defaultLog(line: DailyLogLine): void {
  console.log(JSON.stringify(line));
}

function defaultLogCandidates(line: CandidatesLogLine): void {
  console.log(JSON.stringify(line));
}

/** The name of an error, never its message (a message can carry ids or addresses). */
function nameOf(error: unknown): string {
  return error instanceof Error && error.name !== '' ? error.name : 'unknown';
}

const dayEnd = (date: string): Date => new Date(Date.parse(`${date}T00:00:00.000Z`) + DAY_MS);

export function createDailyService(options: DailyServiceOptions): DailyService {
  const { source, store } = options;
  const country = options.country ?? DAILY_COUNTRY;
  const germanSource = options.germanSource ?? GERMAN_LOT_SOURCE;
  const log = options.log ?? defaultLog;
  const logCandidates = options.logCandidates ?? defaultLogCandidates;
  const unavailable: DailyOutcome = { kind: 'unavailable' };
  const monotonic = options.monotonicMs ?? (() => performance.now());

  /**
   * The offered lots of the newest pages for the pick (German, up to GERMAN_LOT_TARGET of POOL_OFFSETS); undefined when a page
   * cannot be read (nothing is then stored: the pick is built again by the next request).
   */
  async function readPool(date: string): Promise<Pool | undefined> {
    let slugs: ReadonlySet<string> | undefined;
    if (germanSource === 'roaster_list' && country === DAILY_COUNTRY) {
      const listed = await source.germanRoasterSlugs();
      if (listed.kind !== 'ok') return undefined;
      slugs = listed.value;
    }
    const isGerman = (lot: DailyLot): boolean => (slugs === undefined ? lot.roasterCountryCode === country : isGermanBySlugSet(lot, slugs));
    const candidates = new Map<string, DailyLot>();
    let scanned = 0;
    for (const offset of POOL_OFFSETS) {
      const page = await source.newestOfferedLots(date, offset);
      if (page.kind === 'not_found') break;
      if (page.kind !== 'ok') return undefined;
      scanned += page.value.items.length;
      for (const lot of page.value.items) if (lot.offered && isGerman(lot)) candidates.set(lot.catalogueCoffeeId, lot);
      if (candidates.size >= GERMAN_LOT_TARGET || !page.value.hasMore || page.value.items.length === 0) break;
    }
    return { candidates: [...candidates.values()], scanned };
  }

  /**
   * The offered lots of every country of the newest pages (CANDIDATE_POOL_OFFSETS), for the look candidates (ADR 0095 addendum;
   * M7-T150, M7-T153, M7-T156). A page that cannot be read ends the read, and the lots of the pages read before it are kept: a
   * refused page 800 (the job's cap of calls spent) must not empty a list of 600 lots. Never throws.
   */
  async function readCandidatePages(date: string): Promise<{ readonly lots: readonly DailyLot[]; readonly pagesRead: number; readonly outcome: CandidateOutcome; readonly error?: string }> {
    const lots = new Map<string, DailyLot>();
    let pagesRead = 0;
    let outcome: CandidateOutcome = 'ok';
    let error: string | undefined;
    for (const offset of CANDIDATE_POOL_OFFSETS) {
      let page: JobResult<LookupPage<DailyLot>>;
      try {
        page = await source.newestOfferedLots(date, offset);
      } catch (caught) {
        error = nameOf(caught);
        outcome = pagesRead === 0 ? 'error' : 'partial';
        break;
      }
      if (page.kind === 'not_found') break;
      if (page.kind !== 'ok') {
        outcome = pagesRead > 0 ? 'partial' : page.kind === 'not_available' ? 'unavailable' : 'not_reachable';
        break;
      }
      pagesRead += 1;
      for (const lot of page.value.items) if (lot.offered) lots.set(lot.catalogueCoffeeId, lot);
      if (!page.value.hasMore || page.value.items.length === 0) break;
    }
    return { lots: [...lots.values()], pagesRead, outcome, ...(error === undefined ? {} : { error }) };
  }

  /**
   * The look candidates of the day (M7-T150, M7-T153, M7-T156): coffees of all countries with a picture and no flag, newest release
   * first, ties by our id, at most `limit`. Each one is seeded on its own (a lot that cannot be seeded is left out, and the others
   * stay), so the phone can fetch its picture and a report can find the coffee. A failed flag read gives none (the error name is
   * logged). Never throws. The one log line of the candidates is returned, counts and names only.
   */
  async function candidatesFor(date: string, limit: number): Promise<{ readonly lots: readonly DailyLot[]; readonly line: CandidatesLogLine }> {
    const read = await readCandidatePages(date);
    const base = { operation: 'coffeedb-candidates' as const, pages_read: read.pagesRead, lots: read.lots.length };
    let flagged: ReadonlySet<string>;
    try {
      flagged = new Set((await store.listHighlightFlags()).map((flag) => flag.catalogueCoffeeId));
    } catch (caught) {
      return { lots: [], line: { ...base, outcome: 'error', unflagged: 0, returned: 0, error: nameOf(caught) } };
    }
    const unflagged = read.lots
      .filter((lot) => lot.imageId !== undefined && !flagged.has(lot.catalogueCoffeeId))
      .sort((a, b) => releasedDesc(a, b) || byCodeUnits(a.catalogueCoffeeId, b.catalogueCoffeeId));
    const chosen: DailyLot[] = [];
    let error = read.error;
    for (const lot of unflagged) {
      if (chosen.length >= limit) break;
      try {
        // Only a lot the source wrote is a candidate: a lot the cache could not take (its page has run out) is left out.
        if ((await source.seed([lot])).length === 1) chosen.push(lot);
      } catch (caught) {
        error ??= nameOf(caught);
      }
    }
    const line: CandidatesLogLine = {
      ...base,
      outcome: read.outcome,
      unflagged: unflagged.length,
      returned: chosen.length,
      ...(error === undefined ? {} : { error }),
    };
    return { lots: chosen, line };
  }

  const entryOf = (lot: DailyLot): DailyPickEntry => ({ catalogueCoffeeId: lot.catalogueCoffeeId, coffeeId: lot.coffeeId, roasterSlug: lot.roasterSlug });

  return {
    async get(now, request) {
      const began = monotonic();
      const date = now.toISOString().slice(0, 10);
      const counts = { scanned: 0, german: 0, picked: 0, shown: 0, dropped: 0 };
      const line = (outcome: string): void => {
        log({ operation: 'coffeedb-daily', outcome, ...counts });
      };

      if (!(await options.dailyOn())) {
        line('off');
        return unavailable;
      }
      if (!(await source.available())) {
        line('not_available');
        return unavailable;
      }

      let outcome = 'stored';
      // The list prepared by the daily job (ADR 0095; M7-T153): the asked country's, else the global list; one read each.
      let entries: readonly DailyPickEntry[] | undefined;
      let servedCode: string | undefined;
      let isDefaultList = true;
      const asked = request?.countryCode;
      if (asked !== undefined) {
        entries = await store.readPreparedList(asked, date);
        if (entries !== undefined) {
          servedCode = asked;
          isDefaultList = false;
        }
      }
      entries ??= await store.readPreparedList(GLOBAL_LIST_SCOPE, date);
      if (entries !== undefined) outcome = 'prepared';
      // Nothing prepared (the pool is empty, or the job has not run): today's first-request build of the German pick (ADR 0073).
      entries ??= await store.readDailyPick(country, date);
      if (entries === undefined) {
        const pool = await readPool(date);
        if (pool === undefined) {
          line('not_reachable');
          return unavailable;
        }
        counts.scanned = pool.scanned;
        counts.german = pool.candidates.length;
        const picked = pickDaily(pool.candidates, country, date);
        // Written before the pick, so a pick is never stored whose display data cannot be had without a call.
        await source.seed(picked);
        const mine = picked.map(entryOf);
        if ((await store.writeDailyPick(country, date, mine, now)) === 'written') {
          entries = mine;
          outcome = 'built';
          const warm = options.pictures;
          if (warm !== undefined) {
            // One after the other, within the time budget, and no more than the job's cap allows: what is left is made by a later request's view.
            for (const lot of picked) {
              if (lot.imageId === undefined) continue;
              if (monotonic() - began > WARM_BUDGET_MS) break;
              if ((await warm.warm(lot.imageId)) === 'cap') break;
            }
          }
        } else {
          // Another request stored its pick first: its pick is the day's.
          entries = await store.readDailyPick(country, date);
          outcome = 'lost_race';
          if (entries === undefined) {
            line('not_reachable');
            return unavailable;
          }
        }
      }
      counts.picked = entries.length;

      const items: DailyItem[] = [];
      // A coffee or roaster that cannot be read now (the job's cap spent, or CoffeeDB unreachable) is dropped from the list, and the
      // list is served shorter (M7-T156). Only when nothing at all can be served (no item and no candidate) the answer is 503.
      let unreachable = false;
      for (const entry of entries) {
        const coffee = await source.coffee(entry);
        if (coffee.kind === 'not_available' || coffee.kind === 'not_reachable') {
          counts.dropped += 1;
          unreachable = true;
          continue;
        }
        if (coffee.kind === 'not_found' || !coffee.value.available || coffee.value.archived) {
          counts.dropped += 1;
          continue;
        }
        const roaster = await source.roaster(entry.roasterSlug);
        if (roaster.kind === 'not_available' || roaster.kind === 'not_reachable') {
          counts.dropped += 1;
          unreachable = true;
          continue;
        }
        if (roaster.kind === 'not_found') {
          counts.dropped += 1;
          continue;
        }
        items.push({ coffee: coffee.value, roaster: roaster.value });
      }
      // Candidates for the phones' look test (all countries); with fewer than three good coffees the list is topped up with unflagged ones.
      const found = await candidatesFor(date, lookLimitOf(request?.lookLimit));
      logCandidates(found.line);
      const candidates = found.lots;
      for (const lot of candidates) {
        if (items.length >= PICK_SIZE) break;
        if (items.some((item) => item.coffee.catalogueCoffeeId === lot.catalogueCoffeeId)) continue;
        const coffee = await source.coffee(entryOf(lot));
        if (coffee.kind !== 'ok' || !coffee.value.available || coffee.value.archived) continue;
        const roaster = await source.roaster(lot.roasterSlug);
        if (roaster.kind !== 'ok') continue;
        items.push({ coffee: coffee.value, roaster: roaster.value, lookUnchecked: true });
      }
      counts.shown = items.length;
      const lookCandidates = candidates.flatMap((lot) => (lot.imageId === undefined ? [] : [{ catalogueCoffeeId: lot.catalogueCoffeeId, imageId: lot.imageId }]));
      if (items.length === 0 && lookCandidates.length === 0 && unreachable) {
        line('not_reachable');
        return unavailable;
      }
      line(outcome);
      return { kind: 'ok', date, nextChangeAt: dayEnd(date), items, countryCode: servedCode, isDefaultList, lookCandidates };
    },
  };
}
