// One `BatchGetItem` of up to 100 keys of the table, the keys DynamoDB leaves unprocessed asked again with a growing, jittered wait,
// up to CURATED_REVISION_ATTEMPTS requests; then the read fails (BatchReadUnavailableError) rather than answer with missing items
//. Knows no key format: callers pass keys they built and decode what comes back.
import { BatchGetCommand } from '@aws-sdk/lib-dynamodb';
import type { DynamoDBDocumentClient } from '@aws-sdk/lib-dynamodb';
import { BatchReadUnavailableError, CorruptItemError } from './errors.ts';
import type { Key } from './keys.ts';
import { CURATED_REVISION_ATTEMPTS } from './repository-types.ts';

/** The most keys one BatchGetItem takes. */
export const BATCH_GET_KEYS = 100;

export interface BatchGetOptions {
  readonly client: DynamoDBDocumentClient;
  readonly table: string;
  readonly sleep: (ms: number) => Promise<void>;
  readonly consistent?: boolean;
}

/** The items found for `keys` (at most BATCH_GET_KEYS, no key twice), in no particular order. A missing item is simply absent. */
export async function batchGetItems(options: BatchGetOptions, keys: readonly Key[]): Promise<Record<string, unknown>[]> {
  if (keys.length > BATCH_GET_KEYS) throw new RangeError('a batch read takes at most 100 keys');
  const found: Record<string, unknown>[] = [];
  let pending: Key[] = [...keys];
  for (let attempt = 1; pending.length > 0; attempt += 1) {
    if (attempt > CURATED_REVISION_ATTEMPTS) throw new BatchReadUnavailableError('keys were left unprocessed after retries');
    if (attempt > 1) await options.sleep(Math.min(1000, 25 * 2 ** (attempt - 1)) * (0.5 + Math.random() / 2));
    const result = await options.client.send(
      new BatchGetCommand({ RequestItems: { [options.table]: { Keys: pending, ...(options.consistent === true ? { ConsistentRead: true } : {}) } } }),
    );
    found.push(...((result.Responses?.[options.table] ?? []) as Record<string, unknown>[]));
    pending = (result.UnprocessedKeys?.[options.table]?.Keys ?? []).map((key) => {
      const { pk, sk } = key;
      if (typeof pk !== 'string' || typeof sk !== 'string') throw new CorruptItemError('an unprocessed key is malformed');
      return { pk, sk };
    });
  }
  return found;
}
