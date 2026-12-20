// The stored shapes of the statistics items (docs/05, "Operator shelf statistics"): one item per coffee and one meta item.
// Both the nightly write and the operator's read decode through these, so the two cannot drift apart.
import { z } from 'zod';
import { AdminShelfStatsItemSchema, TimestampSchema } from '../generated/admin.ts';
import type { AdminShelfStatsItem } from '../generated/admin.ts';
import { SHELF_STATS_META_SORT_KEY, SHELF_STATS_PARTITION, parseShelfStatsBeanSortKey } from './layout.ts';

/** A coffee's item: the contract's item and its key. No other attribute (no user id, no shelf entry id) and no name: the name is joined at read time from the bean, never stored here. */
export const StoredBeanItem = AdminShelfStatsItemSchema.omit({ name: true }).extend({ pk: z.literal(SHELF_STATS_PARTITION), sk: z.string() }).refine((item) => parseShelfStatsBeanSortKey(item.sk) === item.bean_id);
/** The run's meta item: the time of the last successful run. */
export const StoredMetaItem = z.object({ pk: z.literal(SHELF_STATS_PARTITION), sk: z.literal(SHELF_STATS_META_SORT_KEY), computed_at: TimestampSchema });

/** The contract's item of a stored one: the numbers, without the key. */
export function itemOf(stored: z.infer<typeof StoredBeanItem>): AdminShelfStatsItem {
  return {
    bean_id: stored.bean_id,
    people: stored.people,
    bags: stored.bags,
    finished_bags: stored.finished_bags,
    finished_with_date: stored.finished_with_date,
    left_out: stored.left_out,
    days_until_finished: stored.days_until_finished,
  };
}
