// The photo bucket as the admin routes use it (M8-T10; ADR 0069 points 5, 6 and 8): reading a stored
// photo for review and deleting every version of a decided submission's photos.
//
// - Keys are built here from a validated ULID only, never from a request:
//   `contributions/<photoId>.jpg` (a trusted contributor's stripped photo; the lifecycle rule of M8-T15
//   expires it after 180 days as a backstop), `labels/<photoId>.jpg` (a label photo, ADR 0016) and
//   `catalogue/<imageId>.jpg` (a curated picture, ADR 0011) and `tutorial/<photoId>.jpg` (a tutorial photo, ADR 0092; read only).
// - Writing is one thing only: a promoted photo's stripped bytes under a new image id in `catalogue/`, and removing that
//   copy again when the save is refused. The admin write role has PutObject and DeleteObject on `catalogue/*` for it.
// - Reading is by kind, which the caller found out from the table: a label photo is read only when its
//   bean is still in the review queue, so this module never decides who may see what.
// - Deleting removes every version and delete marker of exactly one key (the bucket is versioned, D10),
//   through photo-deletion-store.ts. Only `contributions/` keys lose their versions here.
// - infra grants: GetObject on the prefixes to the admin read function; to the admin write function also
//   ListBucketVersions with the `contributions/*` prefix condition and DeleteObject and DeleteObjectVersion on
//   `contributions/*`. Nothing is granted here.
// - Errors carry no bucket, key or id; the caller logs class names only.
import { DeleteObjectCommand, GetObjectCommand, PutObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { catalogueImageKey, isOwnBucketName, MAX_CATALOGUE_IMAGE_BYTES } from './catalogue-store.ts';
import { CONTRIBUTION_PREFIX, contributionPhotoObjectKey, labelKey } from './label-photo-store.ts';
import { deleteAllVersionsOf } from './photo-deletion-store.ts';
import { tutorialPhotoKey } from './tutorial-photo-store.ts';

/** The admin page shows one photo at a time; over this the answer is refused (the proxy response limit is 6 MB as base64). */
export const MAX_ADMIN_PHOTO_BYTES = 4 * 1024 * 1024;
/** Deadline of reading one photo. */
export const ADMIN_PHOTO_READ_TIMEOUT_MS = 4000;

/** `tutorial`: a tutorial photo or hero picture, in a draft or published (ADR 0092 point 5; stripped copy under `tutorial/`). */
export type PhotoKind = 'contribution' | 'label' | 'curated' | 'tutorial';

export class CuratedPictureTooLargeError extends Error {
  public override readonly name = 'CuratedPictureTooLargeError';
}

export { CONTRIBUTION_PREFIX, contributionPhotoObjectKey };

export type AdminPhotoRead =
  | { readonly kind: 'found'; readonly bytes: Uint8Array }
  | { readonly kind: 'missing' }
  | { readonly kind: 'too_large' };

/** Reads the admin photo route needs. */
export interface AdminPhotoReader {
  read(kind: PhotoKind, photoId: string): Promise<AdminPhotoRead>;
}

/** Deletes a decided submission's photos. */
export interface ContributionPhotoDeleter {
  /** Deletes every version and delete marker of `contributions/<photoId>.jpg`. Returns how many. Idempotent. */
  deleteContributionPhoto(photoId: string): Promise<number>;
}

/** Writes the one stored size of a curated picture (M8-T11; ADR 0069 point 6). */
export interface CuratedPictureWriter {
  /** Writes a stripped JPEG to `catalogue/<imageId>.jpg`. An object is never overwritten: the id is new. Throws on any failure. */
  putCuratedPicture(imageId: string, jpeg: Uint8Array): Promise<void>;
}

/** Takes a promoted copy back when its save is refused. */
export interface CuratedPictureDiscarder {
  /**
   * Removes a copy that no entry came to name. A plain delete (no version id): a delete marker, and the bucket's rule removes
   * the noncurrent version later.
   */
  discardCuratedPicture(imageId: string): Promise<void>;
}

export type AdminPhotoStore = AdminPhotoReader & ContributionPhotoDeleter & CuratedPictureWriter & CuratedPictureDiscarder;

function keyOf(kind: PhotoKind, photoId: string): string {
  switch (kind) {
    case 'contribution':
      return contributionPhotoObjectKey(photoId);
    case 'label':
      return labelKey(photoId);
    case 'curated':
      return catalogueImageKey(photoId);
    case 'tutorial':
      return tutorialPhotoKey(photoId);
  }
}

function errorName(error: unknown): string | undefined {
  return error instanceof Error ? error.name : undefined;
}

/** The store over `client` for `bucket`, or undefined if the name is missing or not one of this project's buckets. */
export function s3AdminPhotoStore(client: Pick<S3Client, 'send'>, bucket: string | undefined, timeoutMs: number = ADMIN_PHOTO_READ_TIMEOUT_MS): AdminPhotoStore | undefined {
  if (!isOwnBucketName(bucket)) return undefined;
  return {
    async read(kind, photoId) {
      let response;
      try {
        response = await client.send(new GetObjectCommand({ Bucket: bucket, Key: keyOf(kind, photoId) }), { abortSignal: AbortSignal.timeout(timeoutMs) });
      } catch (error) {
        const name = errorName(error);
        // A role without s3:ListBucket gets AccessDenied for a missing key.
        if (name === 'NoSuchKey' || name === 'NotFound' || name === 'AccessDenied') return { kind: 'missing' };
        throw error;
      }
      const body = response.Body;
      if (body === undefined || response.ContentLength === undefined || response.ContentLength > MAX_ADMIN_PHOTO_BYTES) {
        if (typeof body === 'object' && 'destroy' in body && typeof body.destroy === 'function') (body as { destroy: () => void }).destroy();
        return { kind: 'too_large' };
      }
      const bytes = await body.transformToByteArray();
      return bytes.byteLength > MAX_ADMIN_PHOTO_BYTES ? { kind: 'too_large' } : { kind: 'found', bytes };
    },
    async putCuratedPicture(imageId, jpeg) {
      const key = catalogueImageKey(imageId);
      if (jpeg.byteLength > MAX_CATALOGUE_IMAGE_BYTES) throw new CuratedPictureTooLargeError('picture over the limit');
      await client.send(new PutObjectCommand({ Bucket: bucket, Key: key, Body: jpeg, ContentType: 'image/jpeg', ContentLength: jpeg.byteLength }), {
        abortSignal: AbortSignal.timeout(timeoutMs),
      });
    },
    async discardCuratedPicture(imageId) {
      await client.send(new DeleteObjectCommand({ Bucket: bucket, Key: catalogueImageKey(imageId) }), { abortSignal: AbortSignal.timeout(timeoutMs) });
    },
    deleteContributionPhoto: (photoId) => deleteAllVersionsOf(client, bucket, contributionPhotoObjectKey(photoId)),
  };
}

/** The store for the admin Lambdas: the bucket from `PHOTO_BUCKET`, a client made here. Undefined when the variable is not a bucket of this project. */
export function adminPhotoStoreFromEnvironment(bucket: string | undefined): AdminPhotoStore | undefined {
  return isOwnBucketName(bucket) ? s3AdminPhotoStore(new S3Client({}), bucket) : undefined;
}
