// "New today" and the Highlight's answer (ADR 0073, ADR 0095, ADR 0095 addendum 2026-12-11).
//
// Order of a request (GET /catalogue_daily, api/catalogue-daily.ts):
// 1. Both switches: `/cupmark/<stage>/coffeedb-daily-enabled` and the lookup
//    switch (and its key). Either off: unavailable (503), no table read and
//    no source call.
// 2. The day's prepared list (ADR 0095): the asked country's when the app sent
//    a `country_id` we have a list for, else the global list (one read each).
//    Both are written by the daily job (highlight.ts), ids only, TTL the end
//    of the UTC day.
// 3. No global list for the day yet (the job has not run, or a good phone
//    report has not built it): the day's lists are built now from the good
//    flags, once, by the job's own rule (buildDayListsIfMissing). No CoffeeDB
//    call. With no good coffee nothing is written and each request reads the
//    flags again. There is no unchecked random pick: a coffee is shown
//    as checked only when a phone's look or the operator marked it good.
// 3b. The shown list is live: a dead coffee is dropped; a short list is filled up to three
//    from the other good flags, the newest flagged first, one per roaster first
//    (ADR 0095 addendum 2026-12-15); a country
//    list with nothing live gives way to the global list.
// 4. The display data of each listed coffee comes from the 24-hour coffee
//    cache or one `GET coffee-lot` by its UUID; its roaster likewise. A coffee
//    CoffeeDB no longer has (404) or no longer offers is dropped for the rest
//    of the day, with no replacement. A cached coffee whose picture record has
//    expired is read again (lookup.ts), so its picture id is live.
// 5. Look candidates: the newest offered lots of every
//    country with a picture and no flag, within CANDIDATES_BUDGET_MS. With fewer than three coffees listed
//    the list is topped up with candidates marked `look_unchecked`; the phone
//    tests their look and reports it.
//
// 4b. Every shown coffee has a picture and a roaster's description (ADR 0095 addendum 2026-12-21). While the descriptions switch is
//    on, a coffee without a description (or, while pictures are on, without a picture) is left out of the list, the fill and the
//    top-up alike, in the same order, so the fill and the top-up take the next ones; the shelf may be shorter or empty (200).
//    The description is read with the coffee (DailySource.coffee), looked at and dropped: it is never kept here, answered or logged.
//    At most DESCRIPTION_CHECKS_MAX coffees are checked by one request (the list's own are always read), and the request's
//    time budget stops the rest. With the descriptions switch off nothing is filtered.
//
// Time: the request has REQUEST_BUDGET_MS from its start. The list (steps 2 to 4) always comes first and its reads are
// never cut; the fill, the candidates and the top-up get what is left (the candidates at most CANDIDATES_BUDGET_MS). The candidates
// are kept per UTC day in the store for CANDIDATES_CACHE_MS, so a request reads them from there (no page, no flag query, no seed)
// unless the cache is old, was cut short and holds fewer than asked, or was made for a smaller look limit. The first request of the
// day reads its coffees, roasters and list pages together.
//
// Every source call is a candidate read's or a display read's own, counted
// against the shared hour and the job's cap (lookup.ts), never a user. The user
// is not read here at all. One log line per request with counts and fixed
// words only.
import type { CoffeeDbStore, DailyLookCache, DailyLookEntry, DailyPickEntry } from '../repository/coffeedb-store.ts';
import { GLOBAL_LIST_SCOPE, buildDayListsIfMissing } from './highlight.ts';
import type { HighlightJobStore } from './highlight.ts';
import type { DailyLot, DailySource, JobResult, LookupCoffee, LookupPage, LookupRoaster } from './lookup.ts';

export { GLOBAL_LIST_SCOPE } from './highlight.ts';
/** How many coffees the list shows at most (ADR 0073 point 1; ADR 0095 point 3). */
export const PICK_SIZE = 3;
/**
 * The look candidates (ADR 0095 addendum): the newest-first pages of every country, read to their end, up to
 * CoffeeDB's list result limit of 1,000 (offsets 0 to 800). The pages are cached a day each, so at most five source calls a day.
 */
export const CANDIDATE_POOL_OFFSETS = [0, 200, 400, 600, 800] as const;
/**
 * How many look candidates a response carries by default, and at most when the caller asks for more (`look_limit`, the contract's
 * LookLimitQuery). 300: the same pool of 1,000 lots and the same CoffeeDB calls; a larger limit only
 * reads more of the lots already in the pool, and seeds more of them in the store.
 */
export const LOOK_CANDIDATE_DEFAULT = 30;
export const LOOK_CANDIDATE_MAX = 300;
/**
 * The time budget of one candidates call, in milliseconds, measured from its start. The API function times out at 10 s;
 * a call that has spent this much stops reading further pages and starts no further group of seeds, and answers the candidates it
 * has (fewer than asked, 200, never a 500 for being slow). The seeds already written stay, so the next call goes on from there.
 */
export const CANDIDATES_BUDGET_MS = 7000;
/**
 * The time budget of one request, in milliseconds, from its start. The list is always read in full; the optional parts
 * (fill, candidates, top-up) are skipped or cut once it is spent. The API function times out at 10 s.
 */
export const REQUEST_BUDGET_MS = 6500;
/** How long a computed set of look candidates is used before it is computed again. */
export const CANDIDATES_CACHE_MS = 15 * 60 * 1000;
/** How many other good flags are tried, at most, to fill a list whose coffees are dead. Cached dead coffees cost nothing; the job's cap bounds the rest. */
export const FILL_ATTEMPTS = 10;
/** How many coffees one request checks for a description at most (a list of three, then the fill's ten attempts); the list's own reads are never cut. */
export const DESCRIPTION_CHECKS_MAX = 13;
const DAY_MS = 24 * 60 * 60 * 1000;

const byCodeUnits = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

/** Newest release first; a lot with no release time after every dated one (never NaN from two undated). */
function releasedDesc(a: DailyLot, b: DailyLot): number {
  if (a.releasedAtMs === undefined || b.releasedAtMs === undefined) return Number(a.releasedAtMs === undefined) - Number(b.releasedAtMs === undefined);
  return b.releasedAtMs - a.releasedAtMs;
}

// ---- the service ----

/** A listed coffee as it is shown. */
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
      /** The country (code) the list was prepared for; undefined when the global list served it. */
      readonly countryCode: string | undefined;
      /** True when the default list was served (no country asked, or the asked one has no list; ADR 0095 point 2). */
      readonly isDefaultList: boolean;
      /** Up to the asked look limit (default LOOK_CANDIDATE_DEFAULT, at most LOOK_CANDIDATE_MAX) of the coffees of all countries with a picture and no flag, newest first. */
      readonly lookCandidates: readonly LookCandidate[];
    }
  /** Off, not set up, paused, or CoffeeDB cannot be asked and nothing can be served (503). */
  | { readonly kind: 'unavailable' };

/** What the caller asked for: the country code of the `country_id` the app sent, when it sent one our list knows (ADR 0095). Nothing asked: the global list. */
export interface DailyRequest {
  readonly countryCode?: string | undefined;
  /** How many look candidates to carry: 1 to LOOK_CANDIDATE_MAX, default LOOK_CANDIDATE_DEFAULT (the handler checks the query). */
  readonly lookLimit?: number | undefined;
  /** Whether pictures are on (the handler reads the switch). Only then a coffee with no picture is left out of the shelf. Absent: the picture rule is not applied. */
  readonly picturesOn?: boolean | undefined;
}

/** The asked look limit, kept to 1 to LOOK_CANDIDATE_MAX; anything else (never asked by the handler) is the default. */
export function lookLimitOf(asked: number | undefined): number {
  if (asked === undefined || !Number.isInteger(asked) || asked < 1 || asked > LOOK_CANDIDATE_MAX) return LOOK_CANDIDATE_DEFAULT;
  return asked;
}

export interface DailyService {
  get(now: Date, request?: DailyRequest): Promise<DailyOutcome>;
  /**
   * Whether the day's own switch is on. Read by the router before the entitlement (ADR 0093 point 2), so an
   * off stage answers 503 to everyone. Absent: treated as on.
   */
  enabled?(): Promise<boolean>;
}

/** The one log line: fixed keys, fixed words and counts only. */
export interface DailyLogLine {
  readonly operation: 'coffeedb-daily';
  /** off, not_available, prepared (the day's list was there), built (built now), empty (no checked coffee: the top-up only), build_failed (the flags could not be read: no checked coffee from them). */
  readonly outcome: string;
  /** Entries of the list read for the day. */
  readonly picked: number;
  /** Coffees shown. */
  readonly shown: number;
  /** Entries left out: not found, not offered, not readable now, or (descriptions on) without a description or a picture. */
  readonly dropped: number;
  /** Of `dropped`, the coffees left out for having no description or no picture; 0 while the descriptions switch is off. */
  readonly filtered: number;
  /** The name of the error that stopped the day's build from the flags (outcome build_failed); no list is served from the flags then. */
  readonly error?: string;
  /** Wall time of the whole request in milliseconds: a number only. */
  readonly duration_ms: number;
  /** The first stage that found the request's time budget spent: none, list, fill, candidates or top_up. */
  readonly budget_stage: BudgetStage;
  /** True when the look candidates were read from the day's cache, not computed by this request. */
  readonly candidates_from_cache: boolean;
}

/** The stages of a request that the time budget can stop; `none` when nothing was cut. */
export type BudgetStage = 'none' | 'list' | 'fill' | 'candidates' | 'top_up';

/** One look candidate as the service keeps it: our ids and a picture's id only. */
export type LookEntry = DailyLookEntry;

/**
 * How the look candidates were read: `ok` (every page up to the list's end or the limit was read), `partial` (a later
 * page could not be read: the lots of the earlier pages are used), `not_reachable` (no page could be read: the job's cap or budget,
 * a pause, or CoffeeDB), `unavailable` (lookups are off), `error` (an unexpected error; its name is logged). `partial` is also the
 * answer of a read the time budget stopped after some pages.
 */
export type CandidateOutcome = 'ok' | 'partial' | 'not_reachable' | 'unavailable' | 'error';

/** The one line per request that asks for the look candidates: counts, outcome and an error NAME only; no id, no text. */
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
  /** Wall time of the candidates' work in milliseconds: a number only. */
  readonly duration_ms: number;
  /** True when the candidates' time budget (CANDIDATES_BUDGET_MS) stopped the page reads or the seeds: fewer than asked. */
  readonly budget_spent: boolean;
}

/** The store of the service: the flags and the job's lists (which the request builds for a day that has none yet), and the lists' read. */
export type DailyPickStore = HighlightJobStore & Pick<CoffeeDbStore, 'readPreparedList' | 'readDailyLook' | 'writeDailyLook'>;

export interface DailyServiceOptions {
  readonly source: DailySource;
  readonly store: DailyPickStore;
  /** The `coffeedb-daily-enabled` switch (switch.ts, dailySwitch). */
  readonly dailyOn: () => Promise<boolean>;
  readonly log?: (line: DailyLogLine) => void;
  /** The candidates' line (CandidatesLogLine); its own callback so the request's line stays the last one. Default: the console. */
  readonly logCandidates?: (line: CandidatesLogLine) => void;
  /** A monotonic clock in milliseconds, for the candidates' budget and wall time; tests pass a fake. Default: performance.now. */
  readonly clockMs?: () => number;
}

function defaultLog(line: DailyLogLine): void {
  console.log(JSON.stringify(line));
}

/** How many candidate lots are seeded at once: 300 lots take about 20 rounds of writes, not 300 in a row. */
export const SEED_GROUP_SIZE = 16;

/**
 * Seeds the lots in their order, in groups of `groupSize` written together, until `limit` lots are written.
 * A lot whose seed throws or writes nothing is left out; the others still count, and the order of the written lots is the
 * order of `lots`. Returns the first error's name (never its message) when one was met. `shouldStop` is asked before each group:
 * when it says yes while lots and the limit still ask for more, no further group starts and `stopped` is true.
 */
export async function seedInGroups<T>(
  lots: readonly T[],
  limit: number,
  seedOne: (lot: T) => Promise<boolean>,
  groupSize: number = SEED_GROUP_SIZE,
  shouldStop: () => boolean = () => false,
): Promise<{ readonly written: readonly T[]; readonly stopped: boolean; readonly error?: string }> {
  const written: T[] = [];
  let error: string | undefined;
  let stopped = false;
  let next = 0;
  while (written.length < limit && next < lots.length) {
    if (shouldStop()) {
      stopped = true;
      break;
    }
    const group = lots.slice(next, next + Math.max(1, Math.min(groupSize, limit - written.length)));
    next += group.length;
    const outcomes = await Promise.all(
      group.map(async (lot) => {
        try {
          return { lot, wrote: await seedOne(lot), error: undefined };
        } catch (caught) {
          return { lot, wrote: false, error: nameOf(caught) };
        }
      }),
    );
    for (const outcome of outcomes) {
      if (outcome.error !== undefined) error ??= outcome.error;
      else if (outcome.wrote) written.push(outcome.lot);
    }
  }
  return error === undefined ? { written, stopped } : { written, stopped, error };
}

function defaultLogCandidates(line: CandidatesLogLine): void {
  console.log(JSON.stringify(line));
}

/** The name of an error, never its message (a message can carry ids or addresses). */
function nameOf(error: unknown): string {
  return error instanceof Error && error.name !== '' ? error.name : 'unknown';
}

const dayEnd = (date: string): Date => new Date(Date.parse(`${date}T00:00:00.000Z`) + DAY_MS);

/**
 * The coffee without its description, and whether it has one: the description is only looked at here, so that no copy of it travels
 * on to a response or a log.
 */
function withoutDescription(coffee: LookupCoffee): { readonly coffee: LookupCoffee; readonly hasDescription: boolean } {
  const { description, ...rest } = coffee;
  return { coffee: description === undefined ? coffee : rest, hasDescription: description !== undefined };
}

const entryOfFlag = (flag: { readonly catalogueCoffeeId: string; readonly coffeeId: string; readonly roasterSlug: string }): DailyPickEntry => ({
  catalogueCoffeeId: flag.catalogueCoffeeId,
  coffeeId: flag.coffeeId,
  roasterSlug: flag.roasterSlug,
});

export function createDailyService(options: DailyServiceOptions): DailyService {
  const { source, store } = options;
  const log = options.log ?? defaultLog;
  const logCandidates = options.logCandidates ?? defaultLogCandidates;
  const clock = options.clockMs ?? (() => performance.now());
  /** Whole milliseconds since `startedAt` on the service's clock. */
  const elapsedMs = (startedAt: number): number => Math.round(clock() - startedAt);
  const unavailable: DailyOutcome = { kind: 'unavailable' };

  /** One page's read: the source's answer, or the name of the error it threw. */
  type PageRead = { readonly page: JobResult<LookupPage<DailyLot>> } | { readonly failed: string };

  /**
   * The offered lots of every country of the newest pages (CANDIDATE_POOL_OFFSETS), for the look candidates (ADR 0095 addendum). A page that cannot be read ends the read, and the lots of the pages read before it are kept: a
   * refused page 800 (the job's cap of calls spent) must not empty a list of 600 lots. Never throws.
   *
   * Two waves: page 0 alone, then the other pages together, and only when page 0 says the pool goes on. A short pool
   * therefore costs one call, while a cold day's pages come in one round instead of five. The time budget is
   * asked before the second wave; a wave that runs past it keeps its pages (and seeds nothing, see candidatesFor).
   */
  async function readCandidatePages(
    date: string,
    spent: () => boolean,
  ): Promise<{ readonly lots: readonly DailyLot[]; readonly pagesRead: number; readonly outcome: CandidateOutcome; readonly budgetSpent: boolean; readonly error?: string }> {
    if (spent()) return { lots: [], pagesRead: 0, outcome: 'not_reachable', budgetSpent: true };
    const readPage = async (offset: number): Promise<PageRead> => {
      try {
        return { page: await source.newestOfferedLots(date, offset) };
      } catch (caught) {
        return { failed: nameOf(caught) };
      }
    };
    const laterOffsets = CANDIDATE_POOL_OFFSETS.slice(1);
    const reads: PageRead[] = [await readPage(CANDIDATE_POOL_OFFSETS[0])];
    const first = reads[0];
    const poolGoesOn = first !== undefined && 'page' in first && first.page.kind === 'ok' && first.page.value.hasMore && first.page.value.items.length > 0;
    let cutByBudget = false;
    if (poolGoesOn) {
      if (spent()) cutByBudget = true;
      else reads.push(...(await Promise.all(laterOffsets.map(readPage))));
    }
    const lots = new Map<string, DailyLot>();
    let pagesRead = 0;
    let outcome: CandidateOutcome = 'ok';
    let error: string | undefined;
    for (const read of reads) {
      if ('failed' in read) {
        error = read.failed;
        outcome = pagesRead === 0 ? 'error' : 'partial';
        break;
      }
      const page = read.page;
      if (page.kind === 'not_found') break;
      if (page.kind !== 'ok') {
        outcome = pagesRead > 0 ? 'partial' : page.kind === 'not_available' ? 'unavailable' : 'not_reachable';
        break;
      }
      pagesRead += 1;
      for (const lot of page.value.items) if (lot.offered) lots.set(lot.catalogueCoffeeId, lot);
      if (!page.value.hasMore || page.value.items.length === 0) break;
    }
    if (cutByBudget && outcome === 'ok') outcome = 'partial';
    return { lots: [...lots.values()], pagesRead, outcome, budgetSpent: cutByBudget || spent(), ...(error === undefined ? {} : { error }) };
  }

  /**
   * The day's look candidates kept by an earlier request: usable while it is younger than CANDIDATES_CACHE_MS, was made for
   * at least `limit` (a larger limit is computed again), and is complete or holds `limit` lots (a list cut short by the budget is
   * read on by the next request, so a budget stop never freezes a short list). Undefined on a miss or a failed read.
   */
  async function cachedLook(date: string, limit: number, now: Date): Promise<readonly LookEntry[] | undefined> {
    let stored: DailyLookCache | undefined;
    try {
      stored = await store.readDailyLook(date);
    } catch {
      return undefined;
    }
    if (stored === undefined) return undefined;
    const age = now.getTime() - stored.computedAt.getTime();
    if (age < 0 || age >= CANDIDATES_CACHE_MS || limit > stored.limit) return undefined;
    if (!stored.complete && stored.entries.length < limit) return undefined;
    return stored.entries;
  }

  /** Keeps the computed candidates for the rest of the day. A failed write changes nothing for this answer; the next request computes again. */
  async function keepLook(date: string, value: DailyLookCache): Promise<void> {
    try {
      await store.writeDailyLook(date, value);
    } catch {
      // Nothing is logged: the write has no id or name to report, and the answer does not depend on it.
    }
  }

  /**
   * The look candidates of the day: coffees of all countries with a picture and no flag, newest release
   * first, ties by our id, at most `limit`. Each one is seeded on its own (a lot that cannot be seeded is left out, and the others
   * stay), so the phone can fetch its picture and a report can find the coffee. A failed flag read gives none (the error name is
   * logged). Never throws. A cached set of the day is used when cachedLook allows it; the computed one is kept otherwise.
   * `budgetMs` is the time this call may take (at most CANDIDATES_BUDGET_MS, less what the list took).
   */
  async function candidatesFor(
    date: string,
    limit: number,
    now: Date,
    budgetMs: number,
  ): Promise<{ readonly entries: readonly LookEntry[]; readonly line: CandidatesLogLine; readonly fromCache: boolean }> {
    const startedAt = clock();
    const cached = await cachedLook(date, limit, now);
    // A coffee flagged since the day's candidates were kept is no candidate any more: the flags are read again (one query).
    const flaggedNow = cached === undefined ? undefined : await flaggedIds().catch(() => undefined);
    if (cached !== undefined && flaggedNow !== undefined) {
      const entries = cached.filter((entry) => !flaggedNow.has(entry.catalogueCoffeeId)).slice(0, limit);
      return {
        entries,
        fromCache: true,
        line: { operation: 'coffeedb-candidates', outcome: 'ok', pages_read: 0, lots: 0, unflagged: 0, returned: entries.length, duration_ms: elapsedMs(startedAt), budget_spent: false },
      };
    }
    // One budget for the whole call: the pages and the seeds stop starting once it is spent.
    const spent = (): boolean => clock() - startedAt >= budgetMs;
    const read = await readCandidatePages(date, spent);
    const base = { operation: 'coffeedb-candidates' as const, pages_read: read.pagesRead, lots: read.lots.length };
    let flagged: ReadonlySet<string>;
    try {
      flagged = await flaggedIds();
    } catch (caught) {
      return {
        entries: [],
        fromCache: false,
        line: { ...base, outcome: 'error', unflagged: 0, returned: 0, error: nameOf(caught), duration_ms: elapsedMs(startedAt), budget_spent: read.budgetSpent },
      };
    }
    const unflagged = read.lots
      .flatMap((lot) => (lot.imageId === undefined || flagged.has(lot.catalogueCoffeeId) ? [] : [{ lot, imageId: lot.imageId }]))
      .sort((a, b) => releasedDesc(a.lot, b.lot) || byCodeUnits(a.lot.catalogueCoffeeId, b.lot.catalogueCoffeeId));
    // Only a lot the source wrote is a candidate: a lot the cache could not take (its page has run out) is left out.
    // The lots are seeded in groups, each lot on its own: one failure does not drop the others. No group starts
    // once the budget is spent; the lots written so far are the answer.
    const seeded = await seedInGroups(unflagged, limit, async (item) => (await source.seed([item.lot])).length === 1, SEED_GROUP_SIZE, spent);
    const entries: LookEntry[] = seeded.written.map(({ lot, imageId }) => ({
      catalogueCoffeeId: lot.catalogueCoffeeId,
      coffeeId: lot.coffeeId,
      roasterSlug: lot.roasterSlug,
      imageId,
    }));
    const error = read.error ?? seeded.error;
    const budgetSpent = read.budgetSpent || seeded.stopped;
    // Kept for the rest of the day when the reads worked (a failed read is not kept: the next request tries again).
    if (read.outcome === 'ok' || read.outcome === 'partial') {
      await keepLook(date, { entries, limit, complete: read.outcome === 'ok' && !budgetSpent && seeded.error === undefined, computedAt: now });
    }
    const line: CandidatesLogLine = {
      ...base,
      outcome: read.outcome,
      unflagged: unflagged.length,
      returned: entries.length,
      ...(error === undefined ? {} : { error }),
      duration_ms: elapsedMs(startedAt),
      budget_spent: budgetSpent,
    };
    return { entries, fromCache: false, line };
  }

  /** The ids of every flagged coffee now (one query on the flag partition). Throws when the read fails. */
  async function flaggedIds(): Promise<ReadonlySet<string>> {
    return new Set((await store.listHighlightFlags()).map((flag) => flag.catalogueCoffeeId));
  }

  /** The day's prepared lists: the asked country's (when it has one) and the global one. Both are read every time: one read each, together. */
  async function readLists(asked: string | undefined, date: string): Promise<{ readonly own: readonly DailyPickEntry[] | undefined; readonly global: readonly DailyPickEntry[] | undefined }> {
    const [own, global] = await Promise.all([asked === undefined ? undefined : store.readPreparedList(asked, date), store.readPreparedList(GLOBAL_LIST_SCOPE, date)]);
    return { own, global };
  }

  return {
    enabled: () => options.dailyOn(),
    async get(now, request) {
      // The request's own clock: every stage below is measured from here.
      const started = clock();
      const date = now.toISOString().slice(0, 10);
      const counts = { picked: 0, shown: 0, dropped: 0, filtered: 0 };
      let budgetStage: BudgetStage = 'none';
      let candidatesFromCache = false;
      /** True when the request's budget is spent; records the stage as the one that found it so (the first one only). */
      const cut = (stage: BudgetStage): boolean => {
        if (clock() - started < REQUEST_BUDGET_MS) return false;
        if (budgetStage === 'none') budgetStage = stage;
        return true;
      };
      const line = (outcome: string, error?: string): void => {
        log({
          operation: 'coffeedb-daily',
          outcome,
          ...counts,
          budget_stage: budgetStage,
          duration_ms: elapsedMs(started),
          candidates_from_cache: candidatesFromCache,
          ...(error === undefined ? {} : { error }),
        });
      };

      if (!(await options.dailyOn())) {
        line('off');
        return unavailable;
      }
      if (!(await source.available())) {
        line('not_available');
        return unavailable;
      }

      // The descriptions switch decides whether the shelf is filtered; unreadable is off (the source never throws for it).
      const filtering = await source.descriptionsOn();
      const picturesRequired = filtering && request?.picturesOn === true;
      let checks = 0;
      const checksLeft = (): boolean => !filtering || checks < DESCRIPTION_CHECKS_MAX;

      const asked = request?.countryCode;
      let lists = await readLists(asked, date);
      let built = false;
      let buildError: string | undefined;
      // The day has no global list: the job's rule builds the day's lists now, write-once. A build that cannot read the
      // flags serves no checked coffee: the top-up only, and the next request tries again.
      if (lists.global === undefined) {
        try {
          built = await buildDayListsIfMissing(store, now);
          if (built) lists = await readLists(asked, date);
        } catch (caught) {
          buildError = nameOf(caught);
          lists = { own: undefined, global: undefined };
        }
      }

      // The shown coffees, in order. A dead coffee (not offered, archived, not found) is dropped; a coffee that cannot be read now
      // makes the answer unreachable for the rest. The reads of one list go together; they are never cut.
      const shown: DailyItem[] = [];
      const shownIds = new Set<string>();
      const shownSlugs = new Set<string>();
      // Every coffee read this request, shown or not: a dead one is not read (and counted) twice.
      const read = new Set<string>();
      // A read that could not be made (CoffeeDB or the job's cap): the answer is served shorter, or 503 when nothing is shown.
      const reach = { unreachable: false };
      interface StepRead {
        readonly outcome: 'shown' | 'dropped' | 'unreachable';
        readonly item?: DailyItem;
      }
      // Read through functions: the flags are set inside the helpers below, which the control flow does not follow.
      const isUnreachable = (): boolean => reach.unreachable;
      const stageSoFar = (): BudgetStage => budgetStage;
      /** While filtering: a description is there, and (pictures on) a picture id. */
      const qualifies = (checkedCoffee: { readonly coffee: LookupCoffee; readonly hasDescription: boolean }): boolean =>
        !filtering || (checkedCoffee.hasDescription && (!picturesRequired || checkedCoffee.coffee.imageId !== undefined));
      const readEntry = async (entry: DailyPickEntry): Promise<StepRead> => {
        read.add(entry.catalogueCoffeeId);
        checks += 1;
        const coffee = await source.coffee(entry, { description: filtering });
        if (coffee.kind === 'not_available' || coffee.kind === 'not_reachable') {
          counts.dropped += 1;
          return { outcome: 'unreachable' };
        }
        if (coffee.kind === 'not_found' || !coffee.value.available || coffee.value.archived) {
          counts.dropped += 1;
          return { outcome: 'dropped' };
        }
        const checkedCoffee = withoutDescription(coffee.value);
        if (!qualifies(checkedCoffee)) {
          counts.dropped += 1;
          counts.filtered += 1;
          return { outcome: 'dropped' };
        }
        const roaster = await source.roaster(entry.roasterSlug);
        if (roaster.kind === 'not_available' || roaster.kind === 'not_reachable') {
          counts.dropped += 1;
          return { outcome: 'unreachable' };
        }
        if (roaster.kind === 'not_found') {
          counts.dropped += 1;
          return { outcome: 'dropped' };
        }
        return { outcome: 'shown', item: { coffee: checkedCoffee.coffee, roaster: roaster.value } };
      };
      const accept = (entry: DailyPickEntry, result: StepRead): void => {
        if (result.outcome === 'unreachable') reach.unreachable = true;
        if (result.item === undefined) return;
        shown.push(result.item);
        shownIds.add(entry.catalogueCoffeeId);
        shownSlugs.add(entry.roasterSlug);
      };
      const readList = async (entries: readonly DailyPickEntry[]): Promise<void> => {
        const results = await Promise.all(entries.map(async (entry) => ({ entry, result: await readEntry(entry) })));
        for (const { entry, result } of results) accept(entry, result);
      };

      const ownServed = lists.own !== undefined;
      const entries = lists.own ?? lists.global ?? [];
      counts.picked = entries.length;
      await readList(entries);
      // A country list that shows nothing once its dead coffees are dropped gives way to the global list.
      const countryFellBack = ownServed && shown.length === 0 && lists.global !== undefined;
      if (countryFellBack) await readList(lists.global ?? []);
      cut('list');

      // Still short: the other good flags fill the list, the newest flagged first (earlier days' lists are gone, their TTL is the
      // end of their day). One per roaster first; only when still short a second coffee of a roaster already shown. Dead coffees
      // are skipped and every coffee is read once (flags are persistent and all count).
      if (shown.length < PICK_SIZE && !isUnreachable()) {
        try {
          const good = (await store.listHighlightFlags()).filter((flag) => flag.quality === 'good');
          const pool = [...good].sort((a, b) => byCodeUnits(b.setAt, a.setAt) || byCodeUnits(a.catalogueCoffeeId, b.catalogueCoffeeId)).map(entryOfFlag);
          let attempts = 0;
          for (const onePerRoaster of [true, false]) {
            for (const entry of pool) {
              if (shown.length >= PICK_SIZE || attempts >= FILL_ATTEMPTS || isUnreachable() || !checksLeft()) break;
              if (read.has(entry.catalogueCoffeeId) || (onePerRoaster && shownSlugs.has(entry.roasterSlug))) continue;
              if (cut('fill')) break;
              attempts += 1;
              accept(entry, await readEntry(entry));
            }
          }
        } catch (caught) {
          // A flag read that fails fills nothing: no checked coffee beyond the list (fail closed), and the top-up below still runs.
          buildError ??= nameOf(caught);
        }
      }

      // Candidates for the phones' look test (all countries) within what the request has left; with fewer than three
      // coffees the list is topped up from them with unflagged ones.
      const candidateBudget = Math.min(CANDIDATES_BUDGET_MS, Math.max(0, REQUEST_BUDGET_MS - (clock() - started)));
      const found = await candidatesFor(date, lookLimitOf(request?.lookLimit), now, candidateBudget);
      candidatesFromCache = found.fromCache;
      logCandidates(found.line);
      if (found.line.budget_spent && stageSoFar() === 'none') budgetStage = 'candidates';
      for (const entry of found.entries) {
        if (shown.length >= PICK_SIZE) break;
        if (shownIds.has(entry.catalogueCoffeeId)) continue;
        if (!checksLeft() || cut('top_up')) break;
        checks += 1;
        const coffee = await source.coffee(entry, { description: filtering });
        if (coffee.kind !== 'ok' || !coffee.value.available || coffee.value.archived) continue;
        const checkedCoffee = withoutDescription(coffee.value);
        if (!qualifies(checkedCoffee)) {
          counts.dropped += 1;
          counts.filtered += 1;
          continue;
        }
        const roaster = await source.roaster(entry.roasterSlug);
        if (roaster.kind !== 'ok') continue;
        shown.push({ coffee: checkedCoffee.coffee, roaster: roaster.value, lookUnchecked: true });
        shownIds.add(entry.catalogueCoffeeId);
      }
      const items = shown;
      counts.shown = items.length;
      const checked = items.filter((item) => item.lookUnchecked !== true).length;
      const lookCandidates = found.entries.map((entry) => ({ catalogueCoffeeId: entry.catalogueCoffeeId, imageId: entry.imageId }));
      if (items.length === 0 && lookCandidates.length === 0 && (reach.unreachable || found.line.outcome === 'not_reachable')) {
        line('not_reachable', buildError);
        return unavailable;
      }
      const outcome = buildError !== undefined ? 'build_failed' : checked === 0 ? 'empty' : built ? 'built' : 'prepared';
      line(outcome, buildError);
      const servedOwn = ownServed && !countryFellBack;
      return {
        kind: 'ok',
        date,
        nextChangeAt: dayEnd(date),
        items,
        countryCode: servedOwn ? asked : undefined,
        isDefaultList: !servedOwn,
        lookCandidates,
      };
    },
  };
}
