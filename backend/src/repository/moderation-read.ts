// Whether the operator hid or blocked a bean (M4-T37; ADR 0048 point 6). One
// strongly consistent GetItem on `MODERATED_BEANS` / `<beanId>`; no item means the
// bean is visible. The aggregate reads call it, so a hidden bean is gone from
// the community read, the rankings and the top recipes at the next read, and no
// user data is touched. Never writes.
import { GetCommand } from '@aws-sdk/lib-dynamodb';
import type { DynamoDBDocumentClient } from '@aws-sdk/lib-dynamodb';
import { batchGetItems } from './batch-get.ts';
import type { BatchGetOptions } from './batch-get.ts';
import { CorruptItemError } from './errors.ts';
import { PREFIX, moderatedBeanKey } from './keys.ts';

/** True when the bean has a moderation item (hidden or blocked). */
export async function isModerated(client: DynamoDBDocumentClient, table: string, beanId: string): Promise<boolean> {
  const result = await client.send(new GetCommand({ TableName: table, Key: moderatedBeanKey(beanId), ConsistentRead: true, ProjectionExpression: 'pk' }));
  return result.Item !== undefined;
}

/** Of at most 100 distinct beans, the ones the operator hid or blocked: one strongly consistent BatchGetItem (the batch variant of isModerated). */
export async function moderatedAmong(options: Omit<BatchGetOptions, 'consistent'>, beanIds: readonly string[]): Promise<ReadonlySet<string>> {
  if (beanIds.length === 0) return new Set();
  const items = await batchGetItems({ ...options, consistent: true }, beanIds.map((beanId) => moderatedBeanKey(beanId)));
  const wanted = new Set(beanIds);
  const moderated = new Set<string>();
  for (const item of items) {
    const { pk, sk } = item;
    if (pk !== PREFIX.moderatedBeans || typeof sk !== 'string' || !wanted.has(sk)) throw new CorruptItemError('a moderation read returned something that was not asked for');
    moderated.add(sk);
  }
  return moderated;
}

/** Of at most 100 distinct beans, the blocked ones only: a hidden bean still takes a new shelf entry, a blocked one does not. */
export async function blockedAmong(options: Omit<BatchGetOptions, 'consistent'>, beanIds: readonly string[]): Promise<ReadonlySet<string>> {
  if (beanIds.length === 0) return new Set();
  const items = await batchGetItems({ ...options, consistent: true }, beanIds.map((beanId) => moderatedBeanKey(beanId)));
  return new Set(items.flatMap((item) => (item.state === 'blocked' && typeof item.sk === 'string' ? [item.sk] : [])));
}
