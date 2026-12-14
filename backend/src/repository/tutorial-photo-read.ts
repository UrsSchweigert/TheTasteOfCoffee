// The one read of the admin photo route that concerns tutorials (M10-T16; ADR 0092 point 5): whether a tutorial photo
// was uploaded and completed, so `GET /admin/photos/{photo_id}` may read `tutorial/<photoId>.jpg` for the operator,
// whether the photo is only in a draft or already published. Reads only; the admin read Lambda holds no write code.
import { GetCommand } from '@aws-sdk/lib-dynamodb';
import type { DynamoDBDocumentClient } from '@aws-sdk/lib-dynamodb';
import { IdSchema } from '../generated/contract.ts';
import { tutorialUploadKey } from './keys.ts';

/** True when an upload target of this id exists and its photo was completed. Any other id, or a failed parse, is false. */
export async function hasUploadedTutorialPhoto(client: DynamoDBDocumentClient, tableName: string, photoId: string): Promise<boolean> {
  if (!IdSchema.safeParse(photoId).success) return false;
  const result = await client.send(new GetCommand({ TableName: tableName, Key: tutorialUploadKey(photoId), ConsistentRead: true }));
  return result.Item?.state === 'complete';
}
