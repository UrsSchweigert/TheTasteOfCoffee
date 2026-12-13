// Operator capture photos in the photo bucket (M11-T5; ADR 0088 points 4, 6, 7;
// ADR 0016). The only code that signs, reads, writes and deletes the objects
// of the shop capture.
//
// - Keys are built here from validated ULIDs only, never from request input:
//   `uploads/operator/<photoId>.jpg` for the raw upload the page POSTs straight
//   to S3 (the staging prefix of ADR 0016: its lifecycle expires it), and
//   `operator-captures/<visitId>/<captureId>/<photoId>.jpg` for the stripped
//   copy. The raw object is never written to the second prefix, so no version
//   of an `operator-captures/` key holds metadata.
// - The presigned POST has the exact key, `Content-Type: image/jpeg`,
//   `content-length-range` 1 to MAX_LABEL_PHOTO_BYTES (8 MiB) and an expiry of
//   UPLOAD_EXPIRES_SECONDS (10 minutes).
// - Deleting removes every version and delete marker of both keys of a photo
//   (the bucket is versioned; D10), never a prefix.
// - Errors carry no bucket, key or id; the caller logs class names only.
import { GetObjectCommand, PutObjectCommand } from '@aws-sdk/client-s3';
import type { S3Client } from '@aws-sdk/client-s3';
import { createPresignedPost } from '@aws-sdk/s3-presigned-post';
import type { PresignedPost, PresignedPostOptions } from '@aws-sdk/s3-presigned-post';
import { CapturePhotoUploadSchema } from '../generated/admin.ts';
import type { CapturePhotoUpload } from '../generated/admin.ts';
import { IdSchema } from '../generated/contract.ts';
import { isOwnBucketName } from './catalogue-store.ts';
import { MAX_LABEL_PHOTO_BYTES } from './limits.ts';
import { DEFAULT_LABEL_WRITE_TIMEOUT_MS, DEFAULT_UPLOAD_READ_TIMEOUT_MS, InvalidPhotoIdError, LABEL_PHOTO_CONTENT_TYPE, UPLOAD_EXPIRES_SECONDS } from './label-photo-store.ts';
import type { UploadRead } from './label-photo-store.ts';
import { deleteAllVersionsOf } from './photo-deletion-store.ts';

export { MAX_LABEL_PHOTO_BYTES as MAX_CAPTURE_PHOTO_BYTES };

/** The staging prefix of operator uploads (inside the `uploads/` prefix of ADR 0016's lifecycle rule). */
export const OPERATOR_UPLOAD_PREFIX = 'uploads/operator/';
/** The prefix of the stripped capture photos. */
export const CAPTURE_PREFIX = 'operator-captures/';
const REGION = 'eu-central-1';

function validId(value: string, what: string): string {
  if (!IdSchema.safeParse(value).success) throw new InvalidPhotoIdError(`invalid ${what}`);
  return value;
}

/** `uploads/operator/<photoId>.jpg`; throws InvalidPhotoIdError unless the id is a ULID. */
export function operatorUploadKey(photoId: string): string {
  return `${OPERATOR_UPLOAD_PREFIX}${validId(photoId, 'photo id')}.jpg`;
}

/** `operator-captures/<visitId>/<captureId>/<photoId>.jpg`; throws InvalidPhotoIdError unless every id is a ULID. */
export function captureKey(visitId: string, captureId: string, photoId: string): string {
  return `${CAPTURE_PREFIX}${validId(visitId, 'visit id')}/${validId(captureId, 'capture id')}/${validId(photoId, 'photo id')}.jpg`;
}

/** The POST options for one photo: what the policy allows, nothing taken from a request. */
export function capturePostOptions(bucket: string, photoId: string, maxBytes = MAX_LABEL_PHOTO_BYTES): PresignedPostOptions {
  const key = operatorUploadKey(photoId);
  return {
    Bucket: bucket,
    Key: key,
    Fields: { 'Content-Type': LABEL_PHOTO_CONTENT_TYPE },
    Conditions: [
      ['eq', '$key', key],
      ['content-length-range', 1, maxBytes],
      ['eq', '$Content-Type', LABEL_PHOTO_CONTENT_TYPE],
      ['eq', '$bucket', bucket],
    ],
    Expires: UPLOAD_EXPIRES_SECONDS,
  };
}

/** S3 form field name to the contract's property name (CapturePhotoUploadFields). Nothing else may appear. */
const FIELD_NAMES: ReadonlyMap<string, string> = new Map([
  ['key', 'key'],
  ['bucket', 'bucket'],
  ['Content-Type', 'content_type'],
  ['Policy', 'policy'],
  ['X-Amz-Algorithm', 'x_amz_algorithm'],
  ['X-Amz-Credential', 'x_amz_credential'],
  ['X-Amz-Date', 'x_amz_date'],
  ['X-Amz-Security-Token', 'x_amz_security_token'],
  ['X-Amz-Signature', 'x_amz_signature'],
]);

/**
 * The contract's `CapturePhotoUpload` for a presigned POST, or undefined if the
 * POST is not exactly what this server signs: an unknown or missing field, a
 * value outside the contract, another key or bucket, or a URL that is not the
 * bucket's virtual-hosted endpoint in eu-central-1.
 */
export function toCapturePhotoUpload(photoId: string, presigned: PresignedPost, bucket: string, issuedAt: Date): CapturePhotoUpload | undefined {
  const fields: Record<string, string> = {};
  for (const [name, value] of Object.entries(presigned.fields)) {
    const mapped = FIELD_NAMES.get(name);
    if (mapped === undefined || Object.hasOwn(fields, mapped)) return undefined;
    fields[mapped] = value;
  }
  const parsed = CapturePhotoUploadSchema.safeParse({
    photo_id: photoId,
    upload: { url: presigned.url, fields },
    expires_at: new Date(issuedAt.getTime() + UPLOAD_EXPIRES_SECONDS * 1000).toISOString(),
    max_bytes: MAX_LABEL_PHOTO_BYTES,
  });
  if (!parsed.success) return undefined;
  const { upload } = parsed.data;
  if (upload.fields.key !== operatorUploadKey(photoId) || upload.fields.bucket !== bucket) return undefined;
  if (upload.url !== `https://${bucket}.s3.${REGION}.amazonaws.com/`) return undefined;
  return parsed.data;
}

export interface CapturePhotoStore {
  /** A presigned POST for `uploads/operator/<photoId>.jpg`. Throws on any failure. */
  presignUpload(photoId: string, issuedAt: Date): Promise<CapturePhotoUpload | undefined>;
  /** Reads `uploads/operator/<photoId>.jpg`. Throws on S3 errors other than a missing object. */
  getUpload(photoId: string): Promise<UploadRead>;
  /** Reads the stripped copy under `operator-captures/` (M11-T6: the analysis). Undefined if there is none. Throws on S3 errors other than a missing object. */
  getCapture(visitId: string, captureId: string, photoId: string): Promise<Uint8Array | undefined>;
  /** Writes the stripped bytes to the capture key, as a new object version. Throws on any failure. */
  putCapture(visitId: string, captureId: string, photoId: string, jpeg: Uint8Array): Promise<void>;
  /** Deletes every version of the staging and the capture object of a photo. Idempotent. */
  deletePhoto(visitId: string, captureId: string, photoId: string): Promise<void>;
}

export type CapturePresigner = (client: S3Client, options: PresignedPostOptions) => Promise<PresignedPost>;

export interface S3CapturePhotoStoreOptions {
  /** createPresignedPost, replaceable in tests. */
  readonly presign?: CapturePresigner;
  readonly readTimeoutMs?: number;
  readonly writeTimeoutMs?: number;
  readonly maxBytes?: number;
}

function errorName(error: unknown): string | undefined {
  return error instanceof Error ? error.name : undefined;
}

function discard(body: unknown): void {
  if (typeof body === 'object' && body !== null && 'destroy' in body && typeof body.destroy === 'function') {
    (body as { destroy: () => void }).destroy();
  }
}

/** The store for `bucket`, or undefined if the name is missing or not one of this project's buckets. */
export function s3CapturePhotoStore(client: S3Client, bucket: string | undefined, options: S3CapturePhotoStoreOptions = {}): CapturePhotoStore | undefined {
  if (!isOwnBucketName(bucket)) return undefined;
  const presign = options.presign ?? createPresignedPost;
  const readTimeoutMs = options.readTimeoutMs ?? DEFAULT_UPLOAD_READ_TIMEOUT_MS;
  const writeTimeoutMs = options.writeTimeoutMs ?? DEFAULT_LABEL_WRITE_TIMEOUT_MS;
  const maxBytes = options.maxBytes ?? MAX_LABEL_PHOTO_BYTES;

  return {
    async presignUpload(photoId, issuedAt) {
      return toCapturePhotoUpload(photoId, await presign(client, capturePostOptions(bucket, photoId, maxBytes)), bucket, issuedAt);
    },

    async getUpload(photoId) {
      const key = operatorUploadKey(photoId);
      let response;
      try {
        response = await client.send(new GetObjectCommand({ Bucket: bucket, Key: key }), { abortSignal: AbortSignal.timeout(readTimeoutMs) });
      } catch (error) {
        const name = errorName(error);
        if (name === 'NoSuchKey' || name === 'NotFound') return { kind: 'missing', reason: 'NoSuchKey' };
        if (name === 'AccessDenied') return { kind: 'missing', reason: 'AccessDenied' };
        throw error;
      }
      const length = response.ContentLength;
      if (response.Body === undefined || length === undefined || length > maxBytes) {
        discard(response.Body);
        return { kind: 'too_large' };
      }
      const bytes = await response.Body.transformToByteArray();
      if (bytes.byteLength > maxBytes) return { kind: 'too_large' };
      return { kind: 'found', bytes };
    },

    async getCapture(visitId, captureId, photoId) {
      let response;
      try {
        response = await client.send(new GetObjectCommand({ Bucket: bucket, Key: captureKey(visitId, captureId, photoId) }), { abortSignal: AbortSignal.timeout(readTimeoutMs) });
      } catch (error) {
        const name = errorName(error);
        if (name === 'NoSuchKey' || name === 'NotFound') return undefined;
        throw error;
      }
      const length = response.ContentLength;
      if (response.Body === undefined || length === undefined || length > maxBytes) {
        discard(response.Body);
        return undefined;
      }
      return response.Body.transformToByteArray();
    },

    async putCapture(visitId, captureId, photoId, jpeg) {
      // No user metadata, no tags: the object is the stripped bytes and its type.
      await client.send(
        new PutObjectCommand({ Bucket: bucket, Key: captureKey(visitId, captureId, photoId), Body: jpeg, ContentType: LABEL_PHOTO_CONTENT_TYPE, ContentLength: jpeg.byteLength }),
        { abortSignal: AbortSignal.timeout(writeTimeoutMs) },
      );
    },

    async deletePhoto(visitId, captureId, photoId) {
      await deleteAllVersionsOf(client, bucket, captureKey(visitId, captureId, photoId));
      await deleteAllVersionsOf(client, bucket, operatorUploadKey(photoId));
    },
  };
}
