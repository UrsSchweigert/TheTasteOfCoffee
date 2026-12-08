// The stored ranking list of one facet (ADR 0035 points 8 and 14; M4-T12). It
// returns bean ids only, never a number: every figure a ranking shows comes from
// `readAggregate` (AggregateRepository.readRanking), so the MIN_RATERS threshold and
// the age limit hold for each listed bean.
//
// The nightly write keys a list by the day of its run and deletes yesterday's, so
// the newest item of the partition is the list. A list older than MAX_AGE_DAYS
// (or stamped in the future) is "stale".
import { QueryCommand } from '@aws-sdk/lib-dynamodb';
import type { DynamoDBDocumentClient } from '@aws-sdk/lib-dynamodb';
import { isServable, utcDay } from '../aggregation/age.ts';
import { decodeStoredRanking } from './aggregate-schemas.ts';
import { CorruptItemError } from './errors.ts';
import { rankingKey } from './keys.ts';
import type { RankingFacet } from './keys.ts';

export type RankingList =
  /** No list for the facet (nothing ranks yet, or the facet is never ranked). */
  | { readonly kind: 'absent' }
  /** The newest list is older than MAX_AGE_DAYS. */
  | { readonly kind: 'stale' }
  | { readonly kind: 'list'; readonly beanIds: readonly string[] };

export async function readRankingList(client: DynamoDBDocumentClient, table: string, now: Date, facet: RankingFacet): Promise<RankingList> {
  // The partition key of any day of the facet; the sort key is not used.
  const { pk } = rankingKey(facet, '2000-01-01');
  const result = await client.send(
    new QueryCommand({
      TableName: table,
      KeyConditionExpression: 'pk = :pk',
      ExpressionAttributeValues: { ':pk': pk },
      ScanIndexForward: false,
      Limit: 1,
    }),
  );
  const found = result.Items?.[0];
  if (found === undefined) return { kind: 'absent' };
  const decoded = decodeStoredRanking(found);
  if (decoded?.pk !== pk || decoded.sk !== decoded.body.run_day) {
    throw new CorruptItemError('a stored ranking does not match its schema or its key');
  }
  if (new Set(decoded.body.bean_ids).size !== decoded.body.bean_ids.length) throw new CorruptItemError('a stored ranking lists a bean twice');
  if (!isServable(decoded.body.run_day, utcDay(now.getTime()))) return { kind: 'stale' };
  return { kind: 'list', beanIds: decoded.body.bean_ids };
}
