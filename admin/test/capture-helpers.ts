import { gs1Valid } from '../src/capture/barcode.ts';
import { AdminApi } from '../src/api.ts';
import type { Encoder } from '../src/capture/images.ts';
import { CaptureQueue } from '../src/capture/queue.ts';
import { MemoryStore } from '../src/capture/store.ts';
import type { Store } from '../src/capture/store.ts';
import { CONFIG, fakeFetch } from './helpers.ts';

const CROCKFORD = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
export function ulid(n: number): string {
  return `01HZX3K9Q7M2N4P5R6S8T0${CROCKFORD[Math.floor(n / 32) % 32] ?? '0'}${CROCKFORD[n % 32] ?? '0'}`.slice(0, 26).padEnd(26, '0');
}

export const BUCKET = 'https://cupmark-dev-photos-123456789012.s3.eu-central-1.amazonaws.com/';

export interface Server {
  visits: string[];
  captures: Map<string, string>;
  /** photo ids per capture, as the server holds them. */
  photos: Map<string, string[]>;
  uploaded: string[];
  completed: string[];
  deleted: string[];
  targetBodies: Record<string, string>[];
  log: string[];
  /** Answers to force, by route key (for example `POST /admin/visits`), consumed in order. */
  forced: Map<string, (number | 'throw')[]>;
  /** Photo ids whose object reached S3. */
  objects: Set<string>;
  s3Fails: number;
  counter: number;
  clock: { now: number };
  /** The code stored per capture id. */
  eans: Map<string, string>;
  /** What GET /admin/barcodes/{code} knows, by 13 digit or other code. */
  barcodes: Map<string, { source: string; name: string }>;
}

export function makeServer(): Server {
  return { visits: [], captures: new Map(), photos: new Map(), uploaded: [], completed: [], deleted: [], targetBodies: [], log: [], forced: new Map(), objects: new Set(), s3Fails: 0, counter: 0, clock: { now: 1_000_000 }, eans: new Map(), barcodes: new Map() };
}

function target(photoId: string): unknown {
  return {
    photo_id: photoId,
    expires_at: '2026-12-09T12:10:00Z',
    max_bytes: 8388608,
    upload: {
      url: BUCKET,
      fields: {
        key: `uploads/operator/${photoId}.jpg`,
        bucket: 'cupmark-dev-photos-123456789012',
        content_type: 'image/jpeg',
        policy: 'eyJleHBpcmF0aW9uIjoiMiJ9',
        x_amz_algorithm: 'AWS4-HMAC-SHA256',
        x_amz_credential: 'ASIAEXAMPLEEXAMPLE1/20261209/eu-central-1/s3/aws4_request',
        x_amz_date: '20261209T120000Z',
        x_amz_security_token: 'AbCdEf0123==',
        x_amz_signature: 'a'.repeat(64),
      },
    },
  };
}

export function serverFetch(server: Server): { fetchFn: typeof fetch; calls: { url: string; init: RequestInit | undefined }[] } {
  const { fetchFn, calls } = fakeFetch((url, init) => {
    const method = init?.method ?? 'GET';
    const path = url.pathname;
    const key = url.host.includes('s3.') ? 'S3' : `${method} ${path.replace(/[0-9A-HJKMNP-TV-Z]{26}/g, ':id')}`;
    server.log.push(key);
    const forced = server.forced.get(key)?.shift();
    if (forced === 'throw') throw new Error('network');
    if (forced !== undefined) return { status: forced };
    if (key === 'S3') {
      if (server.s3Fails > 0) {
        server.s3Fails--;
        return { status: 500 };
      }
      const body = init?.body as FormData;
      const file = body.get('file');
      expectOrder(body);
      server.uploaded.push(String(body.get('key')));
      server.objects.add(String(body.get('key')).replace('uploads/operator/', '').replace('.jpg', ''));
      return { status: file instanceof Blob ? 204 : 400 };
    }
    if (key === 'POST /admin/visits') {
      const id = ulid(++server.counter);
      server.visits.push(id);
      return { status: 201, body: { visit_id: id, started_at: '2026-12-09T12:00:00Z', audit_id: ulid(++server.counter) } };
    }
    if (key === 'POST /admin/visits/:id/captures') {
      const id = ulid(++server.counter);
      server.captures.set(id, path.split('/')[3] ?? '');
      return { status: 201, body: { capture_id: id } };
    }
    if (key === 'POST /admin/captures/:id/photos') {
      server.targetBodies.push(JSON.parse(String(init?.body)) as Record<string, string>);
      const cap = path.split('/')[3] ?? '';
      const sent = server.targetBodies.at(-1)?.photo_id;
      const id = sent ?? ulid(++server.counter);
      const list = server.photos.get(cap) ?? [];
      if (!list.includes(id)) list.push(id);
      server.photos.set(cap, list);
      return { status: 201, body: target(id) };
    }
    if (key === 'POST /admin/captures/:id/photos/:id/complete') {
      const pid = path.split('/')[5] ?? '';
      if (!server.objects.has(pid)) return { status: 409 };
      server.completed.push(pid);
      return { status: 200, body: { photo_id: path.split('/')[5], state: 'uploaded' } };
    }
    if (key === 'PUT /admin/captures/:id/ean') {
      const cap = path.split('/')[3] ?? '';
      if (!server.captures.has(cap)) return { status: 404 };
      const code = (JSON.parse(String(init?.body)) as { ean: string }).ean;
      if (![8, 12, 13, 14].includes(code.length) || !gs1Valid(code)) return { status: 400 };
      const stored = code.length === 12 ? `0${code}` : code;
      server.eans.set(cap, stored);
      return { status: 200, body: { ean: stored } };
    }
    if (method === 'GET' && /^\/admin\/barcodes\/[0-9]{8,14}$/.test(path)) {
      const found = server.barcodes.get(path.split('/')[3] ?? '');
      return { status: 200, body: found === undefined ? { known: false } : { known: true, ...found } };
    }
    if (key === 'DELETE /admin/captures/:id/photos/:id') {
      server.deleted.push(path.split('/')[5] ?? '');
      return { status: 204 };
    }
    if (key === 'DELETE /admin/captures/:id') {
      server.deleted.push(path.split('/')[3] ?? '');
      return { status: 200, body: { audit_id: ulid(++server.counter) } };
    }
    return { status: 404 };
  });
  return { fetchFn, calls };
}

function expectOrder(form: FormData): void {
  const names = [...form.keys()];
  if (names.at(-1) !== 'file') throw new Error('file must be the last form field');
}

/** An encoder that returns a small fake JPEG whose size follows the requested edge. */
export function fakeEncoder(sizes: Record<number, number> = {}, seen: number[] = []): Encoder {
  return (_source, edge) => {
    seen.push(edge);
    const size = sizes[edge] ?? 10;
    return Promise.resolve(size < 0 ? undefined : new Blob([new Uint8Array(size)], { type: 'image/jpeg' }));
  };
}

export interface Rig {
  readonly queue: CaptureQueue;
  readonly server: Server;
  readonly store: Store;
  readonly calls: { url: string; init: RequestInit | undefined }[];
}

export function rig(options: { store?: Store; server?: Server; encode?: Encoder; acknowledged?: boolean } = {}): Rig {
  const server = options.server ?? makeServer();
  const store = options.store ?? new MemoryStore();
  const { fetchFn, calls } = serverFetch(server);
  const api = new AdminApi(fetchFn, 'token.token.token', CONFIG.apiUrl);
  let n = 0;
  const queue = new CaptureQueue({ store, api, encode: options.encode ?? fakeEncoder(), now: () => server.clock.now, newId: () => `local-${String(++n).padStart(3, '0')}-${String(Math.random()).slice(2, 6)}` });
  if (options.acknowledged !== false) queue.acknowledge();
  return { queue, server, store, calls };
}

export const jpeg = (): Blob => new Blob([new Uint8Array(50)], { type: 'image/jpeg' });
