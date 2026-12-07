// Whether the operator hid or blocked a bean (M4-T37; ADR 0048 point 6). One
// strongly consistent GetItem on `MODERATED_BEANS` / `<beanId>`; no item means the
// bean is visible. The aggregate reads call it, so a hidden bean is gone from
// the community read, the rankings and the top recipes at the next read, and no
// user data is touched. Never writes.
import { GetCommand } from '@aws-sdk/lib-dynamodb';
import type { DynamoDBDocumentClient } from '@aws-sdk/lib-dynamodb';
import { moderatedBeanKey } from './keys.ts';

/** True when the bean has a moderation item (hidden or blocked). */
export async function isModerated(client: DynamoDBDocumentClient, table: string, beanId: string): Promise<boolean> {
  const result = await client.send(new GetCommand({ TableName: table, Key: moderatedBeanKey(beanId), ConsistentRead: true, ProjectionExpression: 'pk' }));
  return result.Item !== undefined;
}
