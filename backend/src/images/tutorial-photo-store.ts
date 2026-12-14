// The tutorial photos in the photo bucket (M10-T16, M10-T17; ADR 0092 points 5, 7 and 8). The only code that signs,
// reads and writes the objects of a tutorial photo.
//
// - The operator's upload goes to the staging key `uploads/operator/<photoId>.jpg` by a presigned POST: the same target
//   as the capture photos (capture-photo-store.ts, ADR 0088 point 4): the exact key, `Content-Type: image/jpeg`,
//   `content-length-range` 1 byte to 8 MiB, an expiry of 10 minutes. The staging prefix expires by its lifecycle rule.
// - The stripped copy is the only thing written under `tutorial/<photoId>.jpg`; the raw object is never written there,
//   so no version of a `tutorial/` key holds metadata. An id names one picture forever, so an object is never overwritten
//   (the id is new for every upload) and nothing here deletes an object.
// - Keys are built here from a validated ULID only, never from request input.
// - Errors carry no bucket, key or id; the callers log class names only.
import { GetObjectCommand, PutObjectCommand } from '@aws-sdk/client-s3';
import type { S3Client } from '@aws-sdk/client-s3';
import { IdSchema } from '../generated/contract.ts';
import { s3CapturePhotoStore } from './capture-photo-store.ts';
import type { CapturePhotoStore, S3CapturePhotoStoreOptions } from './capture-photo-store.ts';
import { DEFAULT_LABEL_WRITE_TIMEOUT_MS, DEFAULT_UPLOAD_READ_TIMEOUT_MS, InvalidPhotoIdError, LABEL_PHOTO_CONTENT_TYPE } from './label-photo-store.ts';
import { isOwnBucketName } from './catalogue-store.ts';

/** The prefix of the stripped tutorial photos. */
export const TUTORIAL_PREFIX = 'tutorial/';
/** The longest side the operator's upload may have, in pixels (ADR 0092 point 5; the page resizes to 1600). */
export const MAX_TUTORIAL_PHOTO_EDGE = 2048;
/** A stripped picture over this is refused at completion and never served (the proxy response limit is 6 MB as base64). */
export const MAX_TUTORIAL_PICTURE_BYTES = 4 * 1024 * 1024;

/** `tutorial/<photoId>.jpg`; throws InvalidPhotoIdError unless the id is a ULID. */
export function tutorialPhotoKey(photoId: string): string {
  if (!IdSchema.safeParse(photoId).success) throw new InvalidPhotoIdError('invalid photo id');
  return `${TUTORIAL_PREFIX}${photoId}.jpg`;
}

/** What the operator's tutorial routes use: the upload target and the raw upload (as for a capture photo), and the stripped copy. */
export interface TutorialPhotoStore extends Pick<CapturePhotoStore, 'presignUpload' | 'getUpload'> {
  /** Writes the stripped bytes to `tutorial/<photoId>.jpg` as a new object. Throws on any failure. */
  putTutorialPhoto(photoId: string, jpeg: Uint8Array): Promise<void>;
}

/** What the app's picture route uses: the stripped copy only. */
export interface TutorialPictureReader {
  /** Reads `tutorial/<photoId>.jpg`. Undefined if there is none or it is over the limit. Throws on S3 errors other than a missing object. */
  getTutorialPhoto(photoId: string): Promise<Uint8Array | undefined>;
}

function errorName(error: unknown): string | undefined {
  return error instanceof Error ? error.name : undefined;
}

export interface TutorialPhotoOptions extends S3CapturePhotoStoreOptions {
  readonly readTimeoutMs?: number;
  readonly writeTimeoutMs?: number;
}

/** The operator's store for `bucket`, or undefined if the name is missing or not one of this project's buckets. */
export function s3TutorialPhotoStore(client: S3Client, bucket: string | undefined, options: TutorialPhotoOptions = {}): TutorialPhotoStore | undefined {
  const uploads = s3CapturePhotoStore(client, bucket, options);
  if (uploads === undefined || !isOwnBucketName(bucket)) return undefined;
  const writeTimeoutMs = options.writeTimeoutMs ?? DEFAULT_LABEL_WRITE_TIMEOUT_MS;
  return {
    presignUpload: (photoId, issuedAt) => uploads.presignUpload(photoId, issuedAt),
    getUpload: (photoId) => uploads.getUpload(photoId),
    async putTutorialPhoto(photoId, jpeg) {
      // No user metadata, no tags: the object is the stripped bytes and its type.
      await client.send(new PutObjectCommand({ Bucket: bucket, Key: tutorialPhotoKey(photoId), Body: jpeg, ContentType: LABEL_PHOTO_CONTENT_TYPE, ContentLength: jpeg.byteLength }), {
        abortSignal: AbortSignal.timeout(writeTimeoutMs),
      });
    },
  };
}

/** The app's reader for `bucket`, or undefined if the name is missing or not one of this project's buckets. */
export function s3TutorialPictureReader(client: Pick<S3Client, 'send'>, bucket: string | undefined, timeoutMs: number = DEFAULT_UPLOAD_READ_TIMEOUT_MS): TutorialPictureReader | undefined {
  if (!isOwnBucketName(bucket)) return undefined;
  return {
    async getTutorialPhoto(photoId) {
      let response;
      try {
        response = await client.send(new GetObjectCommand({ Bucket: bucket, Key: tutorialPhotoKey(photoId) }), { abortSignal: AbortSignal.timeout(timeoutMs) });
      } catch (error) {
        const name = errorName(error);
        // A role without s3:ListBucket gets AccessDenied for a missing key.
        if (name === 'NoSuchKey' || name === 'NotFound' || name === 'AccessDenied') return undefined;
        throw error;
      }
      const body = response.Body;
      if (body === undefined || response.ContentLength === undefined || response.ContentLength > MAX_TUTORIAL_PICTURE_BYTES) {
        if (typeof body === 'object' && 'destroy' in body && typeof body.destroy === 'function') (body as { destroy: () => void }).destroy();
        return undefined;
      }
      const bytes = await body.transformToByteArray();
      return bytes.byteLength > MAX_TUTORIAL_PICTURE_BYTES ? undefined : bytes;
    },
  };
}
