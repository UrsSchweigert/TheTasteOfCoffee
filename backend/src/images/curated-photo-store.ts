// The photo bucket as the package photo upload of a curated entry uses it (ADR 0118 point 13), put together from the two
// stores that already own these objects:
// - the operator's staging upload `uploads/operator/<photoId>.jpg` (capture-photo-store.ts: the presigned POST with the exact
//   key, `image/jpeg`, 1 byte to 8 MiB, 10 minutes; the `uploads/` lifecycle rule expires it);
// - the stripped copy under `catalogue/<imageId>.jpg` (admin-photo-store.ts `putCuratedPicture`: a new id, at most 1 MiB).
// Nothing here deletes an object, and nothing reads or writes `contributions/` or `labels/`.
//
// The bucket comes from its own variable, not PHOTO_BUCKET: that one also switches on the contribution photo reads and
// deletes of the admin write function, which have no grant yet (M8-T15).
import { S3Client } from '@aws-sdk/client-s3';
import { s3AdminPhotoStore } from './admin-photo-store.ts';
import type { CuratedPictureWriter } from './admin-photo-store.ts';
import { s3CapturePhotoStore } from './capture-photo-store.ts';
import type { CapturePhotoStore, S3CapturePhotoStoreOptions } from './capture-photo-store.ts';
import { isOwnBucketName } from './catalogue-store.ts';

/** The variable that names the photo bucket for these two routes. */
export const PACKAGE_PHOTO_BUCKET_ENV = 'PACKAGE_PHOTO_BUCKET';

export type CuratedPhotoStore = Pick<CapturePhotoStore, 'presignUpload' | 'getUpload'> & CuratedPictureWriter;

/** The store for `bucket`, or undefined if the name is missing or not one of this project's buckets. */
export function s3CuratedPhotoStore(client: S3Client, bucket: string | undefined, options: S3CapturePhotoStoreOptions = {}): CuratedPhotoStore | undefined {
  const uploads = s3CapturePhotoStore(client, bucket, options);
  const catalogue = s3AdminPhotoStore(client, bucket);
  if (uploads === undefined || catalogue === undefined) return undefined;
  return {
    presignUpload: (photoId, issuedAt) => uploads.presignUpload(photoId, issuedAt),
    getUpload: (photoId) => uploads.getUpload(photoId),
    putCuratedPicture: (imageId, jpeg) => catalogue.putCuratedPicture(imageId, jpeg),
  };
}

/** The store of the admin write Lambda: a client made here. Undefined when the variable is not a bucket of this project. */
export function curatedPhotoStoreFromEnvironment(bucket: string | undefined): CuratedPhotoStore | undefined {
  return isOwnBucketName(bucket) ? s3CuratedPhotoStore(new S3Client({}), bucket) : undefined;
}
