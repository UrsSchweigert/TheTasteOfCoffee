// The stored shapes of the statistics items (docs/05, "Operator shelf statistics"): one item per coffee and one meta item.
// Both the nightly write and the operator's read decode through these, so the two cannot drift apart.
import { z } from 'zod';
import { AdminShelfStatsItemSchema, TimestampSchema } from '../generated/admin.ts';
import type { AdminShelfStatsItem } from '../generated/admin.ts';
import { SHELF_STATS_MIN_PEOPLE } from './minimum.ts';
import { SHELF_STATS_META_SORT_KEY, SHELF_STATS_PARTITION, parseShelfStatsBeanSortKey } from './layout.ts';

/**
 * A coffee's item: the contract's item, its key and `min_people`, the minimum it was computed under (ADR 0125). No
 * other attribute (no user id, no shelf entry id) and no name: the name is joined at read time from the bean, never
 * stored here. An item without the current `min_people` (written before ADR 0125) does not decode: it is not served
 * and the next run replaces or deletes it.
 */
export const StoredBeanItem = AdminShelfStatsItemSchema.omit({ name: true })
  .extend({ pk: z.literal(SHELF_STATS_PARTITION), sk: z.string(), min_people: z.literal(SHELF_STATS_MIN_PEOPLE) })
  .refine((item) => parseShelfStatsBeanSortKey(item.sk) === item.bean_id)
  .refine((item) => item.days_until_finished.n === 0 || item.days_until_finished.n >= SHELF_STATS_MIN_PEOPLE);
/** The run's meta item: the time of the last successful run. */
export const StoredMetaItem = z.object({ pk: z.literal(SHELF_STATS_PARTITION), sk: z.literal(SHELF_STATS_META_SORT_KEY), computed_at: TimestampSchema });

/** The contract's item of a stored one: the numbers, without the key. */
export function itemOf(stored: z.infer<typeof StoredBeanItem>): AdminShelfStatsItem {
  return { bean_id: stored.bean_id, people: stored.people, days_until_finished: stored.days_until_finished };
}
