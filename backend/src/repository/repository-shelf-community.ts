// What GET /shelf_community needs of the caller's own partition (ADR 0098): the distinct beans of the current shelf entries
// in shelf order, and, for a caller without paid access, which of the caller's beans have a rated brew (give-to-get). Reads only the
// partition of the UserId of the token. The aggregates are not read here.
import { z } from 'zod';
import type { UserId } from '../auth/user-id.ts';
import { IdSchema } from '../generated/contract.ts';
import { PREFIX, parseShelfSortKey, userPk } from './keys.ts';
import { isTwinOfV2 } from './repository-brew-state.ts';
import { queryPages, storedItem } from './repository-core.ts';
import type { RepoContext } from './repository-core.ts';
import { ShelfReference } from './repository-schemas.ts';
import { CorruptItemError } from './errors.ts';

/** The most beans the answer holds (the contract's maxItems). */
export const SHELF_COMMUNITY_LIMIT = 50;

export interface ShelfCommunityScope {
  /** The distinct bean ids of the current (not finished) shelf entries, in shelf order, at most SHELF_COMMUNITY_LIMIT. */
  readonly beanIds: readonly string[];
  /** Only when asked for: the caller's beans (of any entry, finished too) that have a rated brew, by the rule of hasRatedBrewOfBean. */
  readonly ratedBeanIds?: ReadonlySet<string>;
}

/** The part of a shelf entry the order and the finished flag need. `position` is a plain integer here: the contract's range is checked on write. */
const ShelfOrder = z.object({
  pk: z.string(),
  sk: z.string(),
  shelfEntryId: IdSchema,
  beanId: IdSchema,
  createdAt: z.string().optional(),
  values: z.object({ finished: z.boolean().optional(), position: z.number().int().optional() }).loose(),
});

/** Shelf order (ADR 0041): by position, an entry without one after those with one, then creation time, then id. */
function byShelfOrder(a: z.infer<typeof ShelfOrder>, b: z.infer<typeof ShelfOrder>): number {
  const pa = a.values.position ?? Number.POSITIVE_INFINITY;
  const pb = b.values.position ?? Number.POSITIVE_INFINITY;
  if (pa !== pb) return pa < pb ? -1 : 1;
  const ta = a.createdAt ?? '';
  const tb = b.createdAt ?? '';
  if (ta !== tb) return ta < tb ? -1 : 1;
  return a.shelfEntryId < b.shelfEntryId ? -1 : a.shelfEntryId > b.shelfEntryId ? 1 : 0;
}

/**
 * One Query of the caller's shelf entries and, with `withRated`, one Query of the caller's rated brews (a v1 brew with a v2 twin
 * is skipped, ADR 0103). A brew's bean is the bean of its shelf entry (ADR 0064 point 3), so the brew item's own `beanId` is not
 * read. A removed brew is deleted and so counts nowhere; an unrated brew does not count. Both Queries are strongly consistent.
 */
export async function shelfCommunityScope(ctx: RepoContext, user: UserId, options: { readonly withRated: boolean }): Promise<ShelfCommunityScope> {
  const pk = userPk(user);
  const entries: z.infer<typeof ShelfOrder>[] = [];
  for await (const page of queryPages(ctx, {
    KeyConditionExpression: 'pk = :pk AND begins_with(sk, :prefix)',
    ProjectionExpression: 'pk, sk, shelfEntryId, beanId, createdAt, #values.#finished, #values.#position',
    ExpressionAttributeNames: { '#values': 'values', '#finished': 'finished', '#position': 'position' },
    ExpressionAttributeValues: { ':pk': pk, ':prefix': PREFIX.shelf },
  })) {
    for (const item of page) {
      const entry = storedItem(ShelfOrder, item, pk, 'shelf entry');
      if (parseShelfSortKey(entry.sk) !== entry.shelfEntryId) throw new CorruptItemError('stored shelf entry does not match its key');
      entries.push(entry);
    }
  }

  const beanIds: string[] = [];
  for (const entry of entries.filter((candidate) => candidate.values.finished !== true).sort(byShelfOrder)) {
    if (!beanIds.includes(entry.beanId)) beanIds.push(entry.beanId);
    if (beanIds.length === SHELF_COMMUNITY_LIMIT) break;
  }
  if (!options.withRated) return { beanIds };

  const beanOfEntry = new Map(entries.map((entry) => [entry.shelfEntryId, entry.beanId] as const));
  const rated = new Set<string>();
  for await (const page of queryPages(ctx, {
    KeyConditionExpression: 'pk = :pk AND begins_with(sk, :prefix)',
    FilterExpression: 'attribute_exists(#values.#rating)',
    ProjectionExpression: 'pk, sk, shelfEntryId, migratedAt',
    ExpressionAttributeNames: { '#values': 'values', '#rating': 'rating' },
    ExpressionAttributeValues: { ':pk': pk, ':prefix': PREFIX.brew },
  })) {
    for (const item of page) {
      if (isTwinOfV2(item)) continue;
      const brew = storedItem(ShelfReference, item, pk, 'brew');
      const bean = beanOfEntry.get(brew.shelfEntryId);
      if (bean !== undefined) rated.add(bean);
    }
  }
  return { beanIds, ratedBeanIds: rated };
}
