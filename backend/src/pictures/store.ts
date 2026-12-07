// The server's small picture copies in the pictures bucket (M7-T93; ADR 0072
// option A2). The only code that reads or writes that bucket.
//
// - Key `<imageId>.jpg`, built from a validated id only. The bucket is
//   `cupmark-catalogue-pictures-<stage>` (infra, M7-T104): private, a lifecycle
//   rule deletes an object a day after it was written. The lifecycle is a
//   backstop; `storedAt` is what the service checks (a copy is served for at
//   most 24 hours and never past its record's cache).
// - The bucket name comes from PICTURES_BUCKET and must be one this project
//   owns (`cupmark-` prefix, CLAUDE.md invariant 9). Without it there is no
//   store: the route answers 404 and the field is left out.
// - A copy is overwritten by the next one of the same id (the same picture, a
//   day later); nothing else is written. No user id is part of a key or a
//   value, so account deletion has nothing to remove here.
// - Errors carry no bucket, key or id; the caller logs class names only.
import { GetObjectCommand, PutObjectCommand } from '@aws-sdk/client-s3';
import type { S3Client } from '@aws-sdk/client-s3';
import { IdSchema } from '../generated/contract.ts';
import { isOwnBucketName } from '../images/catalogue-store.ts';

/** The largest stored copy read back; the tile is about 30 KB, so anything near this is not ours. */
export const MAX_COPY_BYTES = 256 * 1024;
export const PICTURE_S3_TIMEOUT_MS = 2_000;
export const PICTURES_BUCKET_ENV = 'PICTURES_BUCKET';

export class InvalidPictureIdError extends Error {
  public override readonly name = 'InvalidPictureIdError';
}

export class PictureCopyTooLargeError extends Error {
  public override readonly name = 'PictureCopyTooLargeError';
}

/** `<imageId>.jpg`; throws InvalidPictureIdError unless the id is a contract `Id`. */
export function pictureObjectKey(imageId: string): string {
  if (!IdSchema.safeParse(imageId).success) throw new InvalidPictureIdError('invalid picture id');
  return `${imageId}.jpg`;
}

export interface PictureCopy {
  readonly bytes: Uint8Array;
  /** When the copy was written (S3's LastModified). */
  readonly storedAt: Date;
}

export interface PictureStorage {
  /** The copy of `imageId`, or undefined if there is none (S3 answers AccessDenied instead of NoSuchKey to a role without s3:ListBucket). Throws on other errors. */
  get(imageId: string): Promise<PictureCopy | undefined>;
  /** Writes the copy. Throws on any failure. */
  put(imageId: string, jpeg: Uint8Array): Promise<void>;
}

function errorName(error: unknown): string | undefined {
  return error instanceof Error ? error.name : undefined;
}

/** The storage for `bucket`, or undefined if the name is missing or not one of this project's buckets. */
export function s3PictureStorage(client: Pick<S3Client, 'send'>, bucket: string | undefined, timeoutMs = PICTURE_S3_TIMEOUT_MS): PictureStorage | undefined {
  if (!isOwnBucketName(bucket)) return undefined;
  return {
    async get(imageId) {
      const key = pictureObjectKey(imageId);
      let response;
      try {
        response = await client.send(new GetObjectCommand({ Bucket: bucket, Key: key }), { abortSignal: AbortSignal.timeout(timeoutMs) });
      } catch (error) {
        const name = errorName(error);
        if (name === 'NoSuchKey' || name === 'NotFound' || name === 'AccessDenied') return undefined;
        throw error;
      }
      const length = response.ContentLength;
      if (response.Body === undefined || response.LastModified === undefined || length === undefined || length > MAX_COPY_BYTES) {
        throw new PictureCopyTooLargeError('stored copy over the limit, of unknown size or without a time');
      }
      const bytes = await response.Body.transformToByteArray();
      if (bytes.byteLength > MAX_COPY_BYTES) throw new PictureCopyTooLargeError('stored copy over the limit');
      return { bytes, storedAt: response.LastModified };
    },

    async put(imageId, jpeg) {
      const key = pictureObjectKey(imageId);
      if (jpeg.byteLength > MAX_COPY_BYTES) throw new PictureCopyTooLargeError('copy over the limit');
      // No user metadata, no tags: the object is the stripped bytes and its type.
      await client.send(new PutObjectCommand({ Bucket: bucket, Key: key, Body: jpeg, ContentType: 'image/jpeg', ContentLength: jpeg.byteLength }), {
        abortSignal: AbortSignal.timeout(timeoutMs),
      });
    },
  };
}
