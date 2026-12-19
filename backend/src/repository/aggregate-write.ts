// The write of the nightly rebuild (ADR 0035 point 8, M3-T7): new or changed
// items first, then the deletes of what the new set no longer contains.
//
// Not one transaction (a table-wide set is far over the 100-item limit). A
// failure part way throws and the next night repairs it. What a reader may see
// in between: each item is one whole, self-consistent item (one put or one
// delete), the old and the new set side by side, and `readAggregate` applies
// the threshold to each item by itself. Withdrawn contributions are gone at the
// next successful run, or by the age limit if runs keep failing.
import type { DynamoDBDocumentClient } from '@aws-sdk/lib-dynamodb';
import type { AggregateItem, RankingItem, TopItem } from '../aggregation/rebuild/types.ts';
import { sendAll } from './batch-write.ts';
import type { ExistingAggregates, WritePlan } from './existing-aggregates.ts';

export { AGGREGATE_BATCH_ATTEMPTS, AGGREGATE_BATCH_CONCURRENCY, AGGREGATE_BATCH_SIZE } from './batch-write.ts';

export interface WriteReport {
  readonly written: number;
  readonly deleted: number;
  readonly unchangedAggregates: number;
  readonly unchangedRankings: number;
}

export async function replaceAggregates(
  client: DynamoDBDocumentClient,
  table: string,
  sleep: (ms: number) => Promise<void>,
  existing: ExistingAggregates,
  next: { readonly aggregates: readonly AggregateItem[]; readonly rankings: readonly RankingItem[]; readonly tops: readonly TopItem[] },
  runDay: string,
): Promise<WriteReport> {
  // The whole plan is made, and checked, before the first request.
  const plan: WritePlan = existing.plan(next, runDay);
  await sendAll(client, table, sleep, plan.puts.map((Item) => ({ PutRequest: { Item } })));
  await sendAll(client, table, sleep, plan.deletes.map((Key) => ({ DeleteRequest: { Key } })));
  return { written: plan.puts.length, deleted: plan.deletes.length, unchangedAggregates: plan.unchangedAggregates, unchangedRankings: plan.unchangedRankings };
}
