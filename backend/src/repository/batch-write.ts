// The batched write of the nightly job: up to 25 requests per BatchWriteItem, a bounded number of batches in flight,
// unprocessed requests asked again with a growing, jittered wait, and a failure after the attempts throws (the run
// fails and the next night repairs it). Shared by the aggregate write and the operator statistics write, which use
// their own batches (a batch never mixes the two: the nightly role's key condition refuses a mixed one).
import { BatchWriteCommand } from '@aws-sdk/lib-dynamodb';
import type { DynamoDBDocumentClient } from '@aws-sdk/lib-dynamodb';
import { AggregateWriteIncompleteError } from './errors.ts';

/** A table key. Declared here, not imported from keys.ts, so this file carries no key format. */
interface TableKey {
  readonly pk: string;
  readonly sk: string;
}
/** An item to put: any attributes and its key. */
export type PutItem = Readonly<Record<string, unknown>> & TableKey;

/** BatchWriteItem takes at most 25 requests. */
export const AGGREGATE_BATCH_SIZE = 25;
/** Batches in flight at once. */
export const AGGREGATE_BATCH_CONCURRENCY = 8;
/** Attempts of one batch, the first included, before unprocessed requests fail the run. */
export const AGGREGATE_BATCH_ATTEMPTS = 8;

export type WriteRequest = { PutRequest: { Item: PutItem } } | { DeleteRequest: { Key: TableKey } };

async function sendBatch(client: DynamoDBDocumentClient, table: string, sleep: (ms: number) => Promise<void>, batch: readonly WriteRequest[]): Promise<void> {
  let requests = batch;
  for (let attempt = 1; requests.length > 0; attempt += 1) {
    if (attempt > AGGREGATE_BATCH_ATTEMPTS) throw new AggregateWriteIncompleteError('aggregate writes are left after retries');
    if (attempt > 1) await sleep(Math.min(1000, 25 * 2 ** (attempt - 1)) * (0.5 + Math.random() / 2));
    const result = await client.send(new BatchWriteCommand({ RequestItems: { [table]: [...requests] } }));
    requests = (result.UnprocessedItems?.[table] ?? []) as WriteRequest[];
  }
}

/** Runs the batches with a bounded number in flight; the first failure stops new ones and is thrown. */
export async function sendAll(client: DynamoDBDocumentClient, table: string, sleep: (ms: number) => Promise<void>, requests: readonly WriteRequest[]): Promise<void> {
  const batches: WriteRequest[][] = [];
  for (let index = 0; index < requests.length; index += AGGREGATE_BATCH_SIZE) batches.push(requests.slice(index, index + AGGREGATE_BATCH_SIZE));
  let next = 0;
  let failed = false;
  const worker = async (): Promise<void> => {
    while (!failed && next < batches.length) {
      const batch = batches[next] ?? [];
      next += 1;
      try {
        await sendBatch(client, table, sleep, batch);
      } catch (error) {
        failed = true;
        throw error;
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(AGGREGATE_BATCH_CONCURRENCY, batches.length) }, worker));
}

