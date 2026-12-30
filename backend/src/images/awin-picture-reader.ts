// The API function's one read of a bag picture (ADR 0122 point 3): `deals/<imageId>.jpg`.
import { GetObjectCommand } from '@aws-sdk/client-s3';
import type { S3Client } from '@aws-sdk/client-s3';
import { awinPictureKey } from './awin-picture-key.ts';
import { isOwnBucketName } from './catalogue-store.ts';

/** The most the scan stores (awin/download.ts). */
export const MAX_AWIN_PICTURE_BYTES = 500_000;
const TIMEOUT_MS = 2_000;

export interface AwinPictureReader {
  /** The stored copy, or undefined when there is none. Throws on any other failure and on an object over the limit. */
  get(imageId: string): Promise<Uint8Array | undefined>;
}

/** Undefined when the bucket is not one of this project. */
export function awinPictureReader(bucket: string | undefined, client: Pick<S3Client, 'send'>): AwinPictureReader | undefined {
  if (!isOwnBucketName(bucket)) return undefined;
  return {
    async get(imageId) {
      let response;
      try {
        response = await client.send(new GetObjectCommand({ Bucket: bucket, Key: awinPictureKey(imageId) }), { abortSignal: AbortSignal.timeout(TIMEOUT_MS) });
      } catch (error) {
        // S3 answers AccessDenied instead of NoSuchKey to a role without s3:ListBucket.
        if (error instanceof Error && ['NoSuchKey', 'NotFound', 'AccessDenied'].includes(error.name)) return undefined;
        throw error;
      }
      if (response.Body === undefined || response.ContentLength === undefined || response.ContentLength > MAX_AWIN_PICTURE_BYTES) {
        throw new Error('stored picture over the limit or of unknown size');
      }
      const bytes = await response.Body.transformToByteArray();
      if (bytes.byteLength > MAX_AWIN_PICTURE_BYTES) throw new Error('stored picture over the limit');
      return bytes;
    },
  };
}
