// GET /rankings (task M4-T12; docs/04 F4, rankings; ADR 0046 points 3 and 6;
// ADR 0035 points 10 and 14; CLAUDE.md invariant 4). The answer is the
// contract's `RankingPage`.
//
// Order, first answer wins:
// 1. The query: at most one filter (the nightly rebuild stores one list per
//    single facet), each a vocabulary id of its own enum, a limit in range and a
//    cursor this server signed for this caller and this facet. Anything else is
//    400 with no body, before the entitlement is looked at.
// 2. The entitlement (the shared check of paid.ts, from the profile item): only
//    trial or subscribed; there is no give-to-get here. Anyone else gets 403
//    with no body, before any ranking or aggregate is read.
// 3. The list and the numbers, only through `AggregateRepository.readRanking`,
//    which reads the stored list and then every listed bean through
//    `readAggregate`: a bean below MIN_RATERS raters or older than MAX_AGE_DAYS is not
//    listed. A stale list is `not_available`; no list (nothing ranks yet, or a
//    facet value that is never ranked) is an `ok` page with no items.
//
// Origin ranks by country: a region id is looked up in the vocabulary's own map
// (ORIGIN_COUNTRY), and an id that names no place (blend, other, unknown) has no
// list. No key and no table client is used here.
import type { UserId } from '../auth/user-id.ts';
import { CursorSchema, MethodSchema, OriginSchema, PriceBandSchema, ProcessSchema, RankingPageSchema, RoastLevelSchema } from '../generated/contract.ts';
import type { Origin, RankingItem } from '../generated/contract.ts';
import { ORIGIN_COUNTRY } from '../generated/vocabulary-facts.ts';
import { publishedVocabularies } from '../generated/vocabulary.ts';
import { CorruptItemError, InvalidCursorError } from '../repository/index.ts';
import type { RankingFacet, RankingPageRead } from '../repository/index.ts';
import type { CursorSigner } from './cursor.ts';
import { empty, json, parseLimit } from './http.ts';
import { requirePaid } from './paid.ts';
import type { ApiStore } from './resources.ts';
import type { CommunityOutcome } from './community.ts';

/** The one read path of ranking pages (AggregateRepository.readRanking). */
export interface RankingReader {
  readRanking(facet: RankingFacet, options: { readonly limit: number; readonly after?: string }): Promise<RankingPageRead>;
}

/** What the route needs from the store: the profile (entitlement). */
export type RankingStore = Pick<ApiStore, 'getProfileRecord'>;

/** The query names this route accepts. */
export const RANKING_QUERY = ['origin', 'process', 'roast_level', 'method', 'price_band', 'cursor', 'limit'] as const;

const LATEST_VOCABULARY = Math.max(...Object.keys(publishedVocabularies).map(Number));
const BAD: CommunityOutcome = { result: empty(400) };

/** The stored-list facet of the query; `none` = the list that has no filter; `unranked` = a value that never has a list; undefined = 400. */
function facetOf(query: ReadonlyMap<string, string>): RankingFacet | 'unranked' | undefined {
  const filters = (['origin', 'process', 'roast_level', 'method', 'price_band'] as const).filter((name) => query.has(name));
  if (filters.length > 1) return undefined;
  const name = filters[0];
  if (name === undefined) return { kind: 'all' };
  const raw = query.get(name);
  switch (name) {
    case 'origin': {
      const parsed = OriginSchema.safeParse(raw);
      if (!parsed.success) return undefined;
      const country = ORIGIN_COUNTRY[LATEST_VOCABULARY]?.[parsed.data];
      const value = country === undefined ? undefined : OriginSchema.safeParse(country);
      return value?.success === true ? { kind: 'origin', value: value.data satisfies Origin } : 'unranked';
    }
    case 'process': {
      const parsed = ProcessSchema.safeParse(raw);
      if (!parsed.success) return undefined;
      return parsed.data === 'other' || parsed.data === 'unknown' ? 'unranked' : { kind: 'process', value: parsed.data };
    }
    case 'roast_level': {
      const parsed = RoastLevelSchema.safeParse(raw);
      if (!parsed.success) return undefined;
      return { kind: 'roast_level', value: parsed.data };
    }
    case 'method': {
      const parsed = MethodSchema.safeParse(raw);
      return parsed.success ? { kind: 'method', value: parsed.data } : undefined;
    }
    case 'price_band': {
      const parsed = PriceBandSchema.safeParse(raw);
      return parsed.success ? { kind: 'price_band', value: parsed.data } : undefined;
    }
  }
}

function listName(facet: RankingFacet): `rankings#${string}` {
  return `rankings#${facet.kind === 'all' ? 'all' : `${facet.kind}:${facet.value}`}`;
}

function answer(body: unknown): CommunityOutcome {
  const checked = RankingPageSchema.safeParse(body);
  if (!checked.success) throw new CorruptItemError('a served ranking does not fit the contract');
  return { result: json(200, checked.data) };
}

/**
 * GET /rankings for `user` (the token's subject) at `now`. `query` has only
 * names of RANKING_QUERY (http.ts parseQuery). Store and reader errors propagate
 * (the router answers 500; InvalidCursorError is 400).
 */
export async function listRankings(
  store: RankingStore,
  reader: RankingReader,
  signer: CursorSigner,
  user: UserId,
  query: ReadonlyMap<string, string>,
  now: Date,
): Promise<CommunityOutcome> {
  const facet = facetOf(query);
  const limit = parseLimit(query.get('limit'));
  if (facet === undefined || limit === undefined) return BAD;
  const given = query.get('cursor');
  if (given !== undefined && !CursorSchema.safeParse(given).success) return BAD;

  const denied = await requirePaid(store, user, now);
  if (denied !== undefined) return denied;

  // A value that is never ranked has no list: an empty page (a cursor for it was never issued).
  if (facet === 'unranked') return given === undefined ? answer({ status: 'ok', items: [] }) : { result: empty(400), error: InvalidCursorError.name };

  const after = given === undefined ? undefined : signer.verify(listName(facet), user, given);
  if (given !== undefined && after === undefined) return { result: empty(400), error: InvalidCursorError.name };
  // The inner cursor is the id of the last bean of the previous page.
  const lastBean = after === undefined ? undefined : Buffer.from(after, 'base64url').toString('utf8');

  const page = await reader.readRanking(facet, lastBean === undefined ? { limit } : { limit, after: lastBean });
  if (page.kind === 'not_available') return answer({ status: 'not_available', items: [] });
  const items: RankingItem[] = page.items.map((item) => ({ bean_id: item.bean_id, overall: item.overall_tenths / 10 }));
  const next = page.next_after === undefined ? {} : { next_cursor: signer.sign(listName(facet), user, Buffer.from(page.next_after, 'utf8').toString('base64url')) };
  return answer({ status: 'ok', items, ...next });
}
