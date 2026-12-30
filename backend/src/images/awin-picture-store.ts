// The copies of the bag pictures (ADR 0122 point 3): `deals/<imageId>.jpg` in
// the photo bucket, written and deleted by the daily scan only. The bucket is
// versioned; a lifecycle rule (infra) expires what a delete leaves behind.
import { DeleteObjectCommand, PutObjectCommand } from '@aws-sdk/client-s3';
import type { S3Client } from '@aws-sdk/client-s3';
import { IdSchema } from '../generated/contract.ts';

export const AWIN_PICTURE_PREFIX = 'deals/';
const TIMEOUT_MS = 5_000;
/** A bucket of this project (CLAUDE.md, invariant 9). */
const BUCKET = /^cupmark-[a-z0-9.-]{3,55}$/;

export function awinPictureKey(imageId: string): string {
  return `${AWIN_PICTURE_PREFIX}${IdSchema.parse(imageId)}.jpg`;
}

export interface AwinPictureStore {
  /** Writes a stripped JPEG under a new id. Throws on any failure. */
  put(imageId: string, jpeg: Uint8Array): Promise<void>;
  /** Removes the copy; one that is not there is no failure. */
  delete(imageId: string): Promise<void>;
}

/** Undefined when the bucket is not one of this project. */
export function awinPictureStore(bucket: string | undefined, client: Pick<S3Client, 'send'>): AwinPictureStore | undefined {
  if (bucket === undefined || !BUCKET.test(bucket)) return undefined;
  return {
    async put(imageId, jpeg) {
      await client.send(new PutObjectCommand({ Bucket: bucket, Key: awinPictureKey(imageId), Body: jpeg, ContentType: 'image/jpeg', ContentLength: jpeg.byteLength }), {
        abortSignal: AbortSignal.timeout(TIMEOUT_MS),
      });
    },
    async delete(imageId) {
      await client.send(new DeleteObjectCommand({ Bucket: bucket, Key: awinPictureKey(imageId) }), { abortSignal: AbortSignal.timeout(TIMEOUT_MS) });
    },
  };
}
