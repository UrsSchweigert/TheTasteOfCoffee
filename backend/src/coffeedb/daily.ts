// "New today" and the Highlight's answer (M7-T100, ADR 0073; M7-T146, ADR 0095; M7-T160, ADR 0095 addendum 2026-12-11).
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
//    flags again. There is no unchecked random pick (M7-T160): a coffee is shown
//    as checked only when a phone's look or the operator marked it good.
// 3b. The shown list is live: a dead coffee is dropped; a short list is filled
//    from the other good flags (the job's order, one per roaster); a country
//    list with nothing live gives way to the global list (M7-T160).
// 4. The display data of each listed coffee comes from the 24-hour coffee
//    cache or one `GET coffee-lot` by its UUID; its roaster likewise. A coffee
//    CoffeeDB no longer has (404) or no longer offers is dropped for the rest
//    of the day, with no replacement. A cached coffee whose picture record has
//    expired is read again (lookup.ts), so its picture id is live.
// 5. Look candidates (M7-T150, M7-T156): the newest offered lots of every
//    country with a picture and no flag, within CANDIDATES_BUDGET_MS (M7-T164). With fewer than three coffees listed
//    the list is topped up with candidates marked `look_unchecked`; the phone
//    tests their look and reports it.
//
// Every source call is a candidate read's or a display read's own, counted
// against the shared hour and the job's cap (lookup.ts), never a user. The user
// is not read here at all. One log line per request with counts and fixed
// words only.
import type { CoffeeDbStore, DailyPickEntry } from '../repository/coffeedb-store.ts';
import { GLOBAL_LIST_SCOPE, buildDayListsIfMissing, highlightOrder } from './highlight.ts';
import type { HighlightJobStore } from './highlight.ts';
import type { DailyLot, DailySource, JobResult, LookupCoffee, LookupPage, LookupRoaster } from './lookup.ts';

export { GLOBAL_LIST_SCOPE } from './highlight.ts';
/** How many coffees the list shows at most (ADR 0073 point 1; ADR 0095 point 3). */
export const PICK_SIZE = 3;
/**
 * The look candidates (ADR 0095 addendum; M7-T150, M7-T153): the newest-first pages of every country, read to their end, up to
 * CoffeeDB's list result limit of 1,000 (offsets 0 to 800). The pages are cached a day each, so at most five source calls a day.
 */
export const CANDIDATE_POOL_OFFSETS = [0, 200, 400, 600, 800] as const;
/**
 * How many look candidates a response carries by default, and at most when the caller asks for more (`look_limit`, the contract's
 * LookLimitQuery). 300 since API 0.32.0 (M7-T162): the same pool of 1,000 lots and the same CoffeeDB calls; a larger limit only
 * reads more of the lots already in the pool, and seeds more of them in the store.
 */
export const LOOK_CANDIDATE_DEFAULT = 30;
export const LOOK_CANDIDATE_MAX = 300;
/**
 * The time budget of one candidates call, in milliseconds, measured from its start (M7-T164). The API function times out at 10 s;
 * a call that has spent this much stops reading further pages and starts no further group of seeds, and answers the candidates it
 * has (fewer than asked, 200, never a 500 for being slow). The seeds already written stay, so the next call goes on from there.
 */
export const CANDIDATES_BUDGET_MS = 7000;
/** How many other good flags are tried, at most, to fill a list whose coffees are dead (M7-T160). Cached dead coffees cost nothing; the job's cap bounds the rest. */
export const FILL_ATTEMPTS = 10;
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
      /** The country (code) the list was prepared for; undefined when the global list served it (M7-T153). */
      readonly countryCode: string | undefined;
      /** True when the default list was served (no country asked, or the asked one has no list; ADR 0095 point 2). */
      readonly isDefaultList: boolean;
      /** Up to the asked look limit (default LOOK_CANDIDATE_DEFAULT, at most LOOK_CANDIDATE_MAX) of the coffees of all countries with a picture and no flag, newest first. */
      readonly lookCandidates: readonly LookCandidate[];
    }
  /** Off, not set up, paused, or CoffeeDB cannot be asked and nothing can be served (503). */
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
  /** off, not_available, prepared (the day's list was there), built (built now), empty (no checked coffee: the top-up only), build_failed (the flags could not be read: no checked coffee from them). */
  readonly outcome: string;
  /** Entries of the list read for the day. */
  readonly picked: number;
  /** Coffees shown. */
  readonly shown: number;
  /** Entries left out: not found, not offered, or not readable now. */
  readonly dropped: number;
  /** The name of the error that stopped the day's build from the flags (outcome build_failed); no list is served from the flags then. */
  readonly error?: string;
}

/**
 * How the look candidates were read (M7-T156): `ok` (every page up to the list's end or the limit was read), `partial` (a later
 * page could not be read: the lots of the earlier pages are used), `not_reachable` (no page could be read: the job's cap or budget,
 * a pause, or CoffeeDB), `unavailable` (lookups are off), `error` (an unexpected error; its name is logged). `partial` is also the
 * answer of a read the time budget stopped after some pages (M7-T164).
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
  /** Wall time of the candidates' work in milliseconds (M7-T162 review): a number only. */
  readonly duration_ms: number;
  /** True when the candidates' time budget (CANDIDATES_BUDGET_MS, M7-T164) stopped the page reads or the seeds: fewer than asked. */
  readonly budget_spent: boolean;
}

/** The store of the service: the flags and the job's lists (which the request builds for a day that has none yet), and the lists' read. */
export type DailyPickStore = HighlightJobStore & Pick<CoffeeDbStore, 'readPreparedList'>;

export interface DailyServiceOptions {
  readonly source: DailySource;
  readonly store: DailyPickStore;
  /** The `coffeedb-daily-enabled` switch (switch.ts, dailySwitch). */
  readonly dailyOn: () => Promise<boolean>;
  readonly log?: (line: DailyLogLine) => void;
  /** The candidates' line (CandidatesLogLine); its own callback so the request's line stays the last one. Default: the console. */
  readonly logCandidates?: (line: CandidatesLogLine) => void;
  /** A monotonic clock in milliseconds, for the candidates' budget and wall time (M7-T164); tests pass a fake. Default: performance.now. */
  readonly clockMs?: () => number;
}

function defaultLog(line: DailyLogLine): void {
  console.log(JSON.stringify(line));
}

/** How many candidate lots are seeded at once (M7-T162 review): 300 lots take about 20 rounds of writes, not 300 in a row. */
export const SEED_GROUP_SIZE = 16;

/**
 * Seeds the lots in their order, in groups of `groupSize` written together, until `limit` lots are written (M7-T162 review).
 * A lot whose seed throws or writes nothing is left out; the others still count, and the order of the written lots is the
 * order of `lots`. Returns the first error's name (never its message) when one was met. `shouldStop` is asked before each group
 * (M7-T164): when it says yes while lots and the limit still ask for more, no further group starts and `stopped` is true.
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
  /** Whole milliseconds since `startedAt` on the service's clock (M7-T162 review, M7-T164). */
  const elapsedMs = (startedAt: number): number => Math.round(clock() - startedAt);
  const unavailable: DailyOutcome = { kind: 'unavailable' };

  /**
   * The offered lots of every country of the newest pages (CANDIDATE_POOL_OFFSETS), for the look candidates (ADR 0095 addendum;
   * M7-T150, M7-T153, M7-T156). A page that cannot be read ends the read, and the lots of the pages read before it are kept: a
   * refused page 800 (the job's cap of calls spent) must not empty a list of 600 lots. Never throws.
   */
  async function readCandidatePages(
    date: string,
    spent: () => boolean,
  ): Promise<{ readonly lots: readonly DailyLot[]; readonly pagesRead: number; readonly outcome: CandidateOutcome; readonly budgetSpent: boolean; readonly error?: string }> {
    const lots = new Map<string, DailyLot>();
    let pagesRead = 0;
    let outcome: CandidateOutcome = 'ok';
    let budgetSpent = false;
    let error: string | undefined;
    for (const offset of CANDIDATE_POOL_OFFSETS) {
      // The time budget (M7-T164) is asked before each page: a spent budget keeps the pages read so far (partial).
      if (spent()) {
        budgetSpent = true;
        outcome = pagesRead > 0 ? 'partial' : 'not_reachable';
        break;
      }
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
    return { lots: [...lots.values()], pagesRead, outcome, budgetSpent, ...(error === undefined ? {} : { error }) };
  }

  /**
   * The look candidates of the day (M7-T150, M7-T153, M7-T156): coffees of all countries with a picture and no flag, newest release
   * first, ties by our id, at most `limit`. Each one is seeded on its own (a lot that cannot be seeded is left out, and the others
   * stay), so the phone can fetch its picture and a report can find the coffee. A failed flag read gives none (the error name is
   * logged). Never throws. The one log line of the candidates is returned, counts and names only.
   */
  async function candidatesFor(date: string, limit: number): Promise<{ readonly lots: readonly DailyLot[]; readonly line: CandidatesLogLine }> {
    const startedAt = clock();
    // One budget for the whole call (M7-T164): the pages and the seeds stop starting once it is spent.
    const spent = (): boolean => clock() - startedAt >= CANDIDATES_BUDGET_MS;
    const read = await readCandidatePages(date, spent);
    const base = { operation: 'coffeedb-candidates' as const, pages_read: read.pagesRead, lots: read.lots.length };
    let flagged: ReadonlySet<string>;
    try {
      flagged = new Set((await store.listHighlightFlags()).map((flag) => flag.catalogueCoffeeId));
    } catch (caught) {
      return { lots: [], line: { ...base, outcome: 'error', unflagged: 0, returned: 0, error: nameOf(caught), duration_ms: elapsedMs(startedAt), budget_spent: read.budgetSpent } };
    }
    const unflagged = read.lots
      .filter((lot) => lot.imageId !== undefined && !flagged.has(lot.catalogueCoffeeId))
      .sort((a, b) => releasedDesc(a, b) || byCodeUnits(a.catalogueCoffeeId, b.catalogueCoffeeId));
    // Only a lot the source wrote is a candidate: a lot the cache could not take (its page has run out) is left out.
    // The lots are seeded in groups (M7-T162 review), each lot on its own: one failure does not drop the others. No group starts
    // once the budget is spent (M7-T164); the lots written so far are the answer.
    const seeded = await seedInGroups(unflagged, limit, async (lot) => (await source.seed([lot])).length === 1, SEED_GROUP_SIZE, spent);
    const chosen = seeded.written;
    const error = read.error ?? seeded.error;
    const line: CandidatesLogLine = {
      ...base,
      outcome: read.outcome,
      unflagged: unflagged.length,
      returned: chosen.length,
      ...(error === undefined ? {} : { error }),
      duration_ms: elapsedMs(startedAt),
      budget_spent: read.budgetSpent || seeded.stopped,
    };
    return { lots: chosen, line };
  }

  const entryOf = (lot: DailyLot): DailyPickEntry => ({ catalogueCoffeeId: lot.catalogueCoffeeId, coffeeId: lot.coffeeId, roasterSlug: lot.roasterSlug });

  /** The day's prepared lists: the asked country's (when it has one) and the global one. Both are read every time: one read each. */
  async function readLists(asked: string | undefined, date: string): Promise<{ readonly own: readonly DailyPickEntry[] | undefined; readonly global: readonly DailyPickEntry[] | undefined }> {
    const own = asked === undefined ? undefined : await store.readPreparedList(asked, date);
    const global = await store.readPreparedList(GLOBAL_LIST_SCOPE, date);
    return { own, global };
  }

  return {
    async get(now, request) {
      const date = now.toISOString().slice(0, 10);
      const counts = { picked: 0, shown: 0, dropped: 0 };
      const line = (outcome: string, error?: string): void => {
        log({ operation: 'coffeedb-daily', outcome, ...counts, ...(error === undefined ? {} : { error }) });
      };

      if (!(await options.dailyOn())) {
        line('off');
        return unavailable;
      }
      if (!(await source.available())) {
        line('not_available');
        return unavailable;
      }

      const asked = request?.countryCode;
      let lists = await readLists(asked, date);
      let built = false;
      let buildError: string | undefined;
      // The day has no global list: the job's rule builds the day's lists now, write-once (M7-T160). A build that cannot read the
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

      // The shown coffees: the list's live ones, in order. A dead coffee (not offered, archived, not found) is dropped; a coffee that
      // cannot be read now makes the answer unreachable for the rest (M7-T156).
      const shown = { items: [] as DailyItem[], ids: new Set<string>(), slugs: new Set<string>() };
      // Every coffee read this request, shown or not: a dead one is not read (and counted) twice.
      const read = new Set<string>();
      // A read that could not be made (CoffeeDB or the job's cap): the answer is served shorter, or 503 when nothing is shown.
      const reach = { unreachable: false };
      const readEntry = async (entry: DailyPickEntry): Promise<'shown' | 'dropped' | 'unreachable'> => {
        read.add(entry.catalogueCoffeeId);
        const coffee = await source.coffee(entry);
        if (coffee.kind === 'not_available' || coffee.kind === 'not_reachable') {
          counts.dropped += 1;
          return 'unreachable';
        }
        if (coffee.kind === 'not_found' || !coffee.value.available || coffee.value.archived) {
          counts.dropped += 1;
          return 'dropped';
        }
        const roaster = await source.roaster(entry.roasterSlug);
        if (roaster.kind === 'not_available' || roaster.kind === 'not_reachable') {
          counts.dropped += 1;
          return 'unreachable';
        }
        if (roaster.kind === 'not_found') {
          counts.dropped += 1;
          return 'dropped';
        }
        shown.items.push({ coffee: coffee.value, roaster: roaster.value });
        shown.ids.add(entry.catalogueCoffeeId);
        shown.slugs.add(entry.roasterSlug);
        return 'shown';
      };
      const readList = async (entries: readonly DailyPickEntry[]): Promise<void> => {
        for (const entry of entries) if ((await readEntry(entry)) === 'unreachable') reach.unreachable = true;
      };

      const ownServed = lists.own !== undefined;
      const entries = lists.own ?? lists.global ?? [];
      counts.picked = entries.length;
      await readList(entries);
      // A country list that shows nothing once its dead coffees are dropped gives way to the global list (M7-T160).
      const countryFellBack = ownServed && shown.items.length === 0 && lists.global !== undefined;
      if (countryFellBack) await readList(lists.global ?? []);

      // Still short: the other good flags fill the list, in the job's order, one per roaster (flags are persistent and all count).
      if (shown.items.length < PICK_SIZE && !reach.unreachable) {
        try {
          const good = (await store.listHighlightFlags()).filter((flag) => flag.quality === 'good' && !read.has(flag.catalogueCoffeeId) && !shown.slugs.has(flag.roasterSlug));
          let attempts = 0;
          for (const flag of highlightOrder(good, GLOBAL_LIST_SCOPE, date)) {
            if (shown.items.length >= PICK_SIZE || attempts >= FILL_ATTEMPTS || reach.unreachable) break;
            if (shown.slugs.has(flag.roasterSlug) || read.has(flag.catalogueCoffeeId)) continue;
            attempts += 1;
            const outcome = await readEntry(entryOfFlag(flag));
            if (outcome === 'unreachable') reach.unreachable = true;
          }
        } catch (caught) {
          // A flag read that fails fills nothing: no checked coffee beyond the list (fail closed), and the top-up below still runs.
          buildError ??= nameOf(caught);
        }
      }

      // Candidates for the phones' look test (all countries); with fewer than three coffees the list is topped up with unflagged ones.
      const found = await candidatesFor(date, lookLimitOf(request?.lookLimit));
      logCandidates(found.line);
      const candidates = found.lots;
      for (const lot of candidates) {
        if (shown.items.length >= PICK_SIZE) break;
        if (shown.ids.has(lot.catalogueCoffeeId)) continue;
        const coffee = await source.coffee(entryOf(lot));
        if (coffee.kind !== 'ok' || !coffee.value.available || coffee.value.archived) continue;
        const roaster = await source.roaster(lot.roasterSlug);
        if (roaster.kind !== 'ok') continue;
        shown.items.push({ coffee: coffee.value, roaster: roaster.value, lookUnchecked: true });
        shown.ids.add(lot.catalogueCoffeeId);
      }
      const items = shown.items;
      counts.shown = items.length;
      const checked = items.filter((item) => item.lookUnchecked !== true).length;
      const lookCandidates = candidates.flatMap((lot) => (lot.imageId === undefined ? [] : [{ catalogueCoffeeId: lot.catalogueCoffeeId, imageId: lot.imageId }]));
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
