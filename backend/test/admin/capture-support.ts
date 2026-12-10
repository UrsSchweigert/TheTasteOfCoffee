// Shared set-up of the admin capture tests (M11-T5, M11-T26): the real router, the
// real CaptureRepository on the in-memory admin table, the real capture photo
// store on the versioned S3 fake, a fake presigner, and events of an operator or
// of someone who is not one. Nothing reaches AWS.
import type { PresignedPost } from '@aws-sdk/s3-presigned-post';
import type { APIGatewayProxyEventV2WithJWTAuthorizer } from 'aws-lambda';
import { createAdminCaptureApi } from '../../src/admin/capture-api.ts';
import type { BarcodeCaches } from '../../src/admin/capture-api.ts';
import type { NearbyShopsLookup } from '../../src/admin/nearby-shops.ts';
import type { ApiResult } from '../../src/api/http.ts';
import type { LogEntry } from '../../src/api/router.ts';
import { captureKey, operatorUploadKey, s3CapturePhotoStore } from '../../src/images/capture-photo-store.ts';
import type { CapturePhotoStore } from '../../src/images/capture-photo-store.ts';
import type { AdminCaptureDependencies } from '../../src/admin/capture-api.ts';
import { CaptureRepository } from '../../src/repository/capture-repository.ts';
import { VersionedBucket } from '../s3-fakes.ts';
import { AdminTable } from './admin-table.ts';
import { adminEvent, APP_CLIENT, ALICE, OPERATOR_CLAIMS, OPERATOR_CLIENT, TABLE } from './support.ts';

export const PHOTO_BUCKET = 'cupmark-test-photos-000000000000';
export const APP_CLAIMS = { sub: ALICE, token_use: 'access', client_id: APP_CLIENT } as const;
export { OPERATOR_CLAIMS, OPERATOR_CLIENT, TABLE };

type Claims = Record<string, string | number | boolean | string[]> | undefined;

/** A presigner that signs nothing: the fields a real one returns for these options, with fixed dummy values. */
export function fakePresign(_client: unknown, options: { Bucket: string; Key: string }): Promise<PresignedPost> {
  return Promise.resolve({
    url: `https://${options.Bucket}.s3.eu-central-1.amazonaws.com/`,
    fields: {
      key: options.Key,
      bucket: options.Bucket,
      'Content-Type': 'image/jpeg',
      Policy: 'eyJleHBpcmF0aW9uIjoiMjAyNi0xMi0wOVQxMjoxMDowMC4wMDBaIn0=',
      'X-Amz-Algorithm': 'AWS4-HMAC-SHA256',
      'X-Amz-Credential': 'TESTACCESSKEYID00000/20261209/eu-central-1/s3/aws4_request',
      'X-Amz-Date': '20261209T120000Z',
      'X-Amz-Security-Token': 'bm90LWEtcmVhbC10b2tlbg==',
      'X-Amz-Signature': '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef',
    },
  });
}

/** A barcode cache pair that records every call and holds what a test puts in. */
export interface FakeCaches extends BarcodeCaches {
  readonly calls: string[];
}

export interface World {
  readonly table: AdminTable;
  readonly bucket: VersionedBucket;
  readonly logs: LogEntry[];
  readonly photos: CapturePhotoStore;
  /** The fake clock; move it with `advance`. */
  now: Date;
  advance(ms: number): void;
  /** A request as the operator (or as `claims`); `body` is sent as JSON. */
  call(method: string, path: string, options?: { body?: unknown; query?: string; claims?: Claims }): Promise<ApiResult>;
  json(result: ApiResult): Record<string, unknown>;
  /** Starts a visit and returns its id. */
  visit(shopKind?: string): Promise<string>;
  /** Starts a bag and returns its id. */
  bag(visitId: string): Promise<string>;
  /** Asks for an upload target and returns the photo id (the answer must be 201). */
  target(captureId: string, body?: Record<string, unknown>): Promise<string>;
  /** Puts a raw upload where the presigned POST would, then completes. */
  upload(photoId: string, bytes: Uint8Array): void;
}

/** What a test needs to build the analysis on this world's table, bucket and clock (M11-T6). */
export interface AnalysisParts {
  readonly table: AdminTable;
  readonly photos: CapturePhotoStore;
  readonly now: () => Date;
}

export function world(options: { caches?: BarcodeCaches; withPhotos?: boolean; maxBytes?: number; nearby?: NearbyShopsLookup; analysis?: (parts: AnalysisParts) => NonNullable<AdminCaptureDependencies['analysis']> } = {}): World {
  const table = new AdminTable();
  const bucket = new VersionedBucket(PHOTO_BUCKET);
  const logs: LogEntry[] = [];
  const clock = { now: new Date('2026-12-09T12:00:00.000Z') };
  const photos = s3CapturePhotoStore(bucket.client, PHOTO_BUCKET, { presign: fakePresign, ...(options.maxBytes === undefined ? {} : { maxBytes: options.maxBytes }) });
  if (photos === undefined) throw new Error('the test bucket name is not valid');
  const caches: BarcodeCaches =
    options.caches ??
    ({
      getBeanByBarcode: () => Promise.resolve(undefined),
      getOpenFoodFactsCache: () => Promise.resolve(undefined),
    });
  const api = createAdminCaptureApi({
    store: new CaptureRepository({ client: table.client, tableName: TABLE, now: () => clock.now }),
    photos: options.withPhotos === false ? undefined : photos,
    barcodes: caches,
    ...(options.nearby === undefined ? {} : { nearby: options.nearby }),
    ...(options.analysis === undefined ? {} : { analysis: options.analysis({ table, photos, now: () => clock.now }) }),
    operatorClientId: OPERATOR_CLIENT,
    log: (entry) => logs.push(entry),
  });
  const eventFor = (method: string, path: string, query: string, body: unknown, claims: Claims): APIGatewayProxyEventV2WithJWTAuthorizer =>
    ({
    ...adminEvent(path, query, claims, method),
    headers: body === undefined ? {} : { 'content-type': 'application/json' },
    ...(body === undefined ? { body: undefined } : { body: typeof body === 'string' ? body : JSON.stringify(body) }),
  }) as unknown as APIGatewayProxyEventV2WithJWTAuthorizer;
  const w: World = {
    table,
    bucket,
    logs,
    photos,
    get now() {
      return clock.now;
    },
    set now(value: Date) {
      clock.now = value;
    },
    advance: (ms) => {
      clock.now = new Date(clock.now.getTime() + ms);
    },
    call: (method, path, o = {}) => api(eventFor(method, path, o.query ?? '', o.body, 'claims' in o ? o.claims : OPERATOR_CLAIMS)),
    json: (result) => JSON.parse(result.body ?? '{}') as Record<string, unknown>,
    visit: async (shopKind = 'cafe') => {
      w.advance(1000);
      const result = await w.call('POST', '/admin/visits', { body: { shop_kind: shopKind } });
      if (result.statusCode !== 201) throw new Error(`start visit: ${String(result.statusCode)}`);
      return String(w.json(result).visit_id);
    },
    bag: async (visitId) => {
      w.advance(1000);
      const result = await w.call('POST', `/admin/visits/${visitId}/captures`);
      if (result.statusCode !== 201) throw new Error(`start bag: ${String(result.statusCode)}`);
      return String(w.json(result).capture_id);
    },
    target: async (captureId, body = {}) => {
      w.advance(1000);
      const result = await w.call('POST', `/admin/captures/${captureId}/photos`, { body });
      if (result.statusCode !== 201) throw new Error(`photo target: ${String(result.statusCode)}`);
      return String(w.json(result).photo_id);
    },
    upload: (photoId, bytes) => {
      bucket.put(operatorUploadKey(photoId), Buffer.from(bytes).toString('latin1'));
    },
  };
  return w;
}

/** Every stored version of every object under `operator-captures/`, as text. */
export function captureVersions(bucket: VersionedBucket): { key: string; body: string }[] {
  return [...bucket.objects]
    .filter(([key]) => key.startsWith('operator-captures/'))
    .flatMap(([key, versions]) => versions.filter((v) => !v.deleteMarker).map((v) => ({ key, body: v.body ?? '' })));
}

export { captureKey, operatorUploadKey };
