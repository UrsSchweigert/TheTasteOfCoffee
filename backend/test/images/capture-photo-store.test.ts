// The capture photo store (M11-T5; ADR 0088 points 4, 6, 7): keys from ULIDs only, the
// presigned POST signed for real (locally, no request is sent) and checked against the
// contract's shape and policy, the read of a staging object, the write of the stripped copy
// and the deletion of every version of both keys.
import { S3Client } from '@aws-sdk/client-s3';
import { describe, expect, it } from 'vitest';
import {
  CAPTURE_PREFIX,
  OPERATOR_UPLOAD_PREFIX,
  captureKey,
  operatorUploadKey,
  s3CapturePhotoStore,
  toCapturePhotoUpload,
} from '../../src/images/capture-photo-store.ts';
import { InvalidPhotoIdError } from '../../src/images/label-photo-store.ts';
import { VersionedBucket } from '../s3-fakes.ts';

const BUCKET = 'cupmark-dev-photos-000000000000';
const VISIT = '01JDQ8Z6V3W4X5Y6Z7A8B9C0DE';
const CAPTURE = '01JDQ8Z6V3W4X5Y6Z7A8B9C0DF';
const PHOTO = '01JDQ8Z6V3W4X5Y6Z7A8B9C0DG';
const FAKE_CREDENTIALS = { accessKeyId: 'TESTACCESSKEYID00000', secretAccessKey: 'not-a-real-secret', sessionToken: 'bm90LWEtcmVhbC10b2tlbg==' };

function signingOnlyClient(): S3Client {
  return new S3Client({ region: 'eu-central-1', credentials: FAKE_CREDENTIALS, requestHandler: { handle: () => Promise.reject(new Error('no request may be sent')) } });
}

describe('keys', () => {
  it('are built from ULIDs only', () => {
    expect(operatorUploadKey(PHOTO)).toBe(`${OPERATOR_UPLOAD_PREFIX}${PHOTO}.jpg`);
    expect(captureKey(VISIT, CAPTURE, PHOTO)).toBe(`${CAPTURE_PREFIX}${VISIT}/${CAPTURE}/${PHOTO}.jpg`);
    for (const bad of ['', 'x', `${PHOTO}/../x`, `${PHOTO}.jpg`, PHOTO.toLowerCase(), `${PHOTO}#`]) {
      expect(() => operatorUploadKey(bad), bad).toThrow(InvalidPhotoIdError);
      expect(() => captureKey(VISIT, CAPTURE, bad), bad).toThrow(InvalidPhotoIdError);
      expect(() => captureKey(bad, CAPTURE, PHOTO), bad).toThrow(InvalidPhotoIdError);
      expect(() => captureKey(VISIT, bad, PHOTO), bad).toThrow(InvalidPhotoIdError);
    }
  });

  it('the staging key is inside the uploads/ prefix whose lifecycle rule expires raw uploads, and the capture key is not', () => {
    expect(operatorUploadKey(PHOTO).startsWith('uploads/')).toBe(true);
    expect(captureKey(VISIT, CAPTURE, PHOTO).startsWith('uploads/')).toBe(false);
  });
});

describe('the presigned POST', () => {
  it('is signed for the exact staging key, image/jpeg, 1 byte to 8 MiB, 10 minutes, and fits the contract', async () => {
    const store = s3CapturePhotoStore(signingOnlyClient(), BUCKET);
    const issuedAt = new Date('2026-12-09T12:00:00.000Z');
    const upload = await store?.presignUpload(PHOTO, issuedAt);
    expect(upload).toBeDefined();
    expect(upload?.upload.url).toBe(`https://${BUCKET}.s3.eu-central-1.amazonaws.com/`);
    expect(upload?.upload.fields).toMatchObject({ key: `uploads/operator/${PHOTO}.jpg`, bucket: BUCKET, content_type: 'image/jpeg' });
    expect(upload?.expires_at).toBe('2026-12-09T12:10:00.000Z');
    expect(upload?.max_bytes).toBe(8 * 1024 * 1024);
    const policy = JSON.parse(Buffer.from(upload?.upload.fields.policy ?? '', 'base64').toString('utf8')) as { conditions: unknown[]; expiration: string };
    expect(policy.conditions).toEqual(
      expect.arrayContaining([['eq', '$key', `uploads/operator/${PHOTO}.jpg`], ['content-length-range', 1, 8 * 1024 * 1024], ['eq', '$Content-Type', 'image/jpeg'], ['eq', '$bucket', BUCKET]]),
    );
    expect(Date.parse(policy.expiration) - Date.now()).toBeLessThanOrEqual(600_000);
  });

  it('is refused (undefined) when the signer returns a field the contract does not know, another key or another endpoint', () => {
    const base = {
      url: `https://${BUCKET}.s3.eu-central-1.amazonaws.com/`,
      fields: {
        key: `uploads/operator/${PHOTO}.jpg`,
        bucket: BUCKET,
        'Content-Type': 'image/jpeg',
        Policy: 'e30=',
        'X-Amz-Algorithm': 'AWS4-HMAC-SHA256',
        'X-Amz-Credential': 'TESTACCESSKEYID00000/20261209/eu-central-1/s3/aws4_request',
        'X-Amz-Date': '20261209T120000Z',
        'X-Amz-Signature': '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef',
      },
    };
    const at = new Date('2026-12-09T12:00:00.000Z');
    expect(toCapturePhotoUpload(PHOTO, base, BUCKET, at)).toBeDefined();
    expect(toCapturePhotoUpload(PHOTO, { ...base, fields: { ...base.fields, 'x-amz-meta-note': 'x' } }, BUCKET, at)).toBeUndefined();
    expect(toCapturePhotoUpload(PHOTO, { ...base, fields: { ...base.fields, key: `uploads/${PHOTO}.jpg` } }, BUCKET, at)).toBeUndefined();
    expect(toCapturePhotoUpload(PHOTO, { ...base, url: `https://${BUCKET}.s3.us-east-1.amazonaws.com/` }, BUCKET, at)).toBeUndefined();
    expect(toCapturePhotoUpload(PHOTO, base, 'cupmark-other-bucket', at)).toBeUndefined();
  });

  it('a store exists only for one of this project\'s buckets', () => {
    const client = new VersionedBucket(BUCKET).client;
    expect(s3CapturePhotoStore(client, undefined)).toBeUndefined();
    expect(s3CapturePhotoStore(client, 'derschweigert-site')).toBeUndefined();
    expect(s3CapturePhotoStore(client, BUCKET)).toBeDefined();
  });
});

describe('reading, writing and deleting', () => {
  it('reads a staging object, reports a missing one and an over-size one, and writes the copy as image/jpeg with no metadata', async () => {
    const bucket = new VersionedBucket(BUCKET);
    const store = s3CapturePhotoStore(bucket.client, BUCKET, { maxBytes: 8 });
    expect(await store?.getUpload(PHOTO)).toEqual({ kind: 'missing', reason: 'NoSuchKey' });
    bucket.put(operatorUploadKey(PHOTO), 'abcd');
    expect(await store?.getUpload(PHOTO)).toEqual({ kind: 'found', bytes: new Uint8Array(Buffer.from('abcd')) });
    bucket.put(operatorUploadKey(PHOTO), 'abcdefghijkl');
    expect(await store?.getUpload(PHOTO)).toEqual({ kind: 'too_large' });
    await store?.putCapture(VISIT, CAPTURE, PHOTO, Uint8Array.of(1, 2, 3));
    const put = bucket.sent.find((command) => command.name === 'PutObject');
    expect(put?.input).toMatchObject({ Bucket: BUCKET, Key: captureKey(VISIT, CAPTURE, PHOTO), ContentType: 'image/jpeg', ContentLength: 3 });
    expect(Object.keys(put?.input ?? {}).sort()).toEqual(['Body', 'Bucket', 'ContentLength', 'ContentType', 'Key']);
  });

  it('deletes every version and delete marker of both keys of a photo and nothing else, in a bucket paged one entry at a time', async () => {
    const bucket = new VersionedBucket(BUCKET, 1);
    const store = s3CapturePhotoStore(bucket.client, BUCKET);
    const keys = [captureKey(VISIT, CAPTURE, PHOTO), operatorUploadKey(PHOTO)];
    for (const key of keys) {
      bucket.put(key, 'one');
      bucket.put(key, 'two');
      bucket.put(key, '', true);
    }
    // A key that only shares a prefix, and another photo, must stay.
    bucket.put(`${captureKey(VISIT, CAPTURE, PHOTO)}.tmp`, 'longer key');
    bucket.put(captureKey(VISIT, CAPTURE, '01JDQ8Z6V3W4X5Y6Z7A8B9C0DH'), 'another photo');
    await store?.deletePhoto(VISIT, CAPTURE, PHOTO);
    expect(bucket.keys()).toEqual([captureKey(VISIT, CAPTURE, '01JDQ8Z6V3W4X5Y6Z7A8B9C0DH'), `${captureKey(VISIT, CAPTURE, PHOTO)}.tmp`].sort());
    // Idempotent.
    await store?.deletePhoto(VISIT, CAPTURE, PHOTO);
    expect(bucket.keys()).toHaveLength(2);
    // Every delete named a version id: a plain delete would only add a marker.
    expect(bucket.sent.filter((c) => c.name === 'DeleteObject').every((c) => typeof c.input.VersionId === 'string')).toBe(true);
  });
});
