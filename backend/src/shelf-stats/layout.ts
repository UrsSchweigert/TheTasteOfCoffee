// The key layout of the operator shelf statistics (ADR 0086 point 5; docs/05, "Operator shelf statistics: infrastructure").
// One fixed admin-only partition, one item per coffee under `BEAN#<bean_id>`, and one `META` item that holds the
// time of the last successful run. No user id and no shelf entry id is in any key or attribute.
//
// This layout is kept out of repository/keys.ts on purpose: nothing that serves the app imports this module (a
// structural test of the statistics reads the sources), and the admin read role reaches the partition by its own
// narrow statement, not by the whole-table list of key prefixes.

/** The partition key of every statistics item (infra/src/shelf-stats.ts SHELF_STATS_PARTITION; a test compares them). */
export const SHELF_STATS_PARTITION = 'ADMIN#SHELFSTATS';
/** The sort key prefix of a coffee's item. */
export const SHELF_STATS_BEAN_PREFIX = 'BEAN#';
/** The sort key of the run's meta item. */
export const SHELF_STATS_META_SORT_KEY = 'META';

/** A table key of a statistics item. */
export interface ShelfStatsKey {
  readonly pk: string;
  readonly sk: string;
}

const BEAN_ID = /^[0-9A-HJKMNP-TV-Z]{26}$/;

/** `ADMIN#SHELFSTATS` / `BEAN#<bean_id>`. */
export function shelfStatsBeanKey(beanId: string): ShelfStatsKey {
  if (!BEAN_ID.test(beanId)) throw new RangeError('not a bean id');
  return { pk: SHELF_STATS_PARTITION, sk: `${SHELF_STATS_BEAN_PREFIX}${beanId}` };
}

/** `ADMIN#SHELFSTATS` / `META`. */
export function shelfStatsMetaKey(): ShelfStatsKey {
  return { pk: SHELF_STATS_PARTITION, sk: SHELF_STATS_META_SORT_KEY };
}

/** The bean id of a `BEAN#<bean_id>` sort key; undefined for any other text. */
export function parseShelfStatsBeanSortKey(sk: string): string | undefined {
  if (!sk.startsWith(SHELF_STATS_BEAN_PREFIX)) return undefined;
  const beanId = sk.slice(SHELF_STATS_BEAN_PREFIX.length);
  return BEAN_ID.test(beanId) ? beanId : undefined;
}
