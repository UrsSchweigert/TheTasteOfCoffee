// Shared set-up of the admin tutorial tests (M10-T14, M10-T16): the real router, the real TutorialStore on the in-memory
// table that evaluates conditions, and events of an operator or of someone who is not one. Nothing reaches AWS.
import type { APIGatewayProxyEventV2WithJWTAuthorizer } from 'aws-lambda';
import { createAdminReadApi } from '../../src/admin/read-api.ts';
import { createAdminTutorialApi } from '../../src/admin/tutorial-api.ts';
import type { AdminTutorialDependencies } from '../../src/admin/tutorial-api.ts';
import type { ApiResult } from '../../src/api/http.ts';
import type { LogEntry } from '../../src/api/router.ts';
import { s3AdminPhotoStore } from '../../src/images/admin-photo-store.ts';
import { s3TutorialPhotoStore } from '../../src/images/tutorial-photo-store.ts';
import { AdminRepository } from '../../src/repository/admin-repository.ts';
import { hasUploadedTutorialPhoto } from '../../src/repository/tutorial-photo-read.ts';
import { TutorialStore } from '../../src/repository/tutorial-store.ts';
import { seedOf } from '../../src/tutorials/reference.ts';
import { CuratedTable } from '../repository/curated-table.ts';
import { VersionedBucket } from '../s3-fakes.ts';
import { fakePresign, PHOTO_BUCKET } from './capture-support.ts';
import { adminEvent, ALICE, APP_CLIENT, NOW, OPERATOR_CLAIMS, OPERATOR_CLIENT, TABLE } from './support.ts';

export { ALICE, APP_CLIENT, OPERATOR_CLAIMS, OPERATOR_CLIENT, TABLE };
export const APP_CLAIMS = { sub: ALICE, token_use: 'access', client_id: APP_CLIENT } as const;

export type Claims = Record<string, string | number | boolean | string[]> | undefined;

export interface TutorialWorld {
  readonly table: CuratedTable;
  readonly store: TutorialStore;
  readonly logs: LogEntry[];
  now: Date;
  advance(ms: number): void;
  call(method: string, path: string, options?: { body?: unknown; query?: string; claims?: Claims }): Promise<ApiResult>;
  json(result: ApiResult): Record<string, unknown>;
  /** Saves every step of a method (plain texts, safety words where the step needs them) into the draft. */
  edit(method: string, base?: number): Promise<void>;
}

export const NEW_EN = 'Pour slowly in small circles and keep the kettle low.';
export const NEW_DE = 'Gieße langsam in kleinen Kreisen und halte den Kessel niedrig.';
export const SAFE_EN = 'Careful: the water and the steam are hot, so keep your hands clear.';
export const SAFE_DE = 'Vorsicht: Wasser und Dampf sind heiß, halte die Hände fern.';

export function tutorialWorld(options: Partial<AdminTutorialDependencies> = {}): TutorialWorld {
  const table = new CuratedTable();
  const logs: LogEntry[] = [];
  const clock = { now: new Date('2026-12-14T10:00:00.000Z') };
  const store = new TutorialStore({ client: table.client, tableName: TABLE, now: () => clock.now });
  const api = createAdminTutorialApi({ store, operatorClientId: OPERATOR_CLIENT, log: (entry) => logs.push(entry), ...options });
  const eventFor = (method: string, path: string, query: string, body: unknown, claims: Claims): APIGatewayProxyEventV2WithJWTAuthorizer =>
    ({
      ...adminEvent(path, query, claims, method),
      headers: body === undefined ? {} : { 'content-type': 'application/json' },
      ...(body === undefined ? { body: undefined } : { body: typeof body === 'string' ? body : JSON.stringify(body) }),
    }) as unknown as APIGatewayProxyEventV2WithJWTAuthorizer;
  const w: TutorialWorld = {
    table,
    store,
    logs,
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
    edit: async (method, base = 0) => {
      for (const step of seedOf(method)) {
        w.advance(1000);
        const result = await w.call('PUT', `/admin/tutorials/${method}/steps/${step.stepId}`, {
          body: { base_revision: base, text_en: step.safety ? SAFE_EN : NEW_EN, text_de: step.safety ? SAFE_DE : NEW_DE },
        });
        if (result.statusCode !== 200) throw new Error(`save ${method}.${step.stepId}: ${String(result.statusCode)}`);
      }
    },
  };
  return w;
}

export interface PhotoWorld extends TutorialWorld {
  readonly bucket: VersionedBucket;
  /** Asks for a target and returns the photo id (the answer must be 201). */
  target(method: string, body?: Record<string, unknown>): Promise<string>;
  /** Puts a raw upload where the presigned POST would put it. */
  upload(photoId: string, bytes: Uint8Array): void;
  /** The operator's read route over the same table and bucket. */
  read(path: string, ...claims: [] | [Record<string, string | number | boolean | string[]> | undefined]): Promise<ApiResult>;
}

export function photoWorld(options: { maxBytes?: number } = {}): PhotoWorld {
  const bucket = new VersionedBucket(PHOTO_BUCKET);
  const photos = s3TutorialPhotoStore(bucket.client, PHOTO_BUCKET, { presign: fakePresign, ...(options.maxBytes === undefined ? {} : { maxBytes: options.maxBytes }) });
  if (photos === undefined) throw new Error('the test bucket name is not valid');
  const w = tutorialWorld({ photos });
  const reader = createAdminReadApi({
    store: new AdminRepository({ client: w.table.client, tableName: TABLE, now: () => NOW }),
    operatorClientId: OPERATOR_CLIENT,
    curated: { listMakers: () => Promise.reject(new Error('unused')), listEntries: () => Promise.reject(new Error('unused')), listContributions: () => Promise.reject(new Error('unused')), findPhoto: () => Promise.resolve(undefined), listUnverifiedBeans: () => Promise.reject(new Error('unused')) },
    photos: s3AdminPhotoStore(bucket.client, PHOTO_BUCKET),
    tutorials: { hasUploadedPhoto: (photoId) => hasUploadedTutorialPhoto(w.table.client, TABLE, photoId) },
    now: () => NOW,
  });
  return Object.assign(w, {
    bucket,
    target: async (method: string, body: Record<string, unknown> = {}) => {
      w.advance(1000);
      const result = await w.call('POST', `/admin/tutorials/${method}/photos`, { body });
      if (result.statusCode !== 201) throw new Error(`target: ${String(result.statusCode)}`);
      return String(w.json(result).photo_id);
    },
    upload: (photoId: string, bytes: Uint8Array) => {
      bucket.put(`uploads/operator/${photoId}.jpg`, Buffer.from(bytes).toString('latin1'));
    },
    read: (path: string, ...claims: [] | [Record<string, string | number | boolean | string[]> | undefined]) => reader(adminEvent(path, '', claims.length === 0 ? OPERATOR_CLAIMS : claims[0])),
  });
}

