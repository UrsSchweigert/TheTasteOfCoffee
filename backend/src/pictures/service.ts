// Serving a picture (M7-T93; ADR 0072 option A2, ADR 0067, ADR 0011). The
// route `GET /catalogue_pictures/{image_id}` asks this and nothing else.
//
// Order of a read:
// 1. The pictures switch (`/cupmark/<stage>/pictures-enabled`, off unless the
//    value is exactly `on`; no bucket also means off): off is "not found", as
//    if no picture existed. Nothing is read or fetched.
// 2. The way back from the id to the address (coffeedb-store.ts): it exists
//    only while the record that named the address is within its 24-hour
//    cache. Unknown or expired is "not found"; no copy is served after it.
// 3. A copy in the bucket that is younger than 24 hours is served at once: no
//    fetch, no count against any cap.
// 4. Otherwise the caller's daily picture cap (apart from the CoffeeDB
//    lookups' cap and budget; a picture fetch is not a CoffeeDB call) is
//    counted, then the picture is fetched (fetcher.ts: https, SSRF guard, 3 s,
//    8 MiB), made into a small JPEG tile with all metadata stripped (image.ts),
//    kept in the bucket and served. Any failure is "unavailable" (503), with a
//    fixed reason word for the log.
//
// The address never leaves this module's inputs: it is not in a result, a
// reason or an error, and nothing here logs.
import type { UserId } from '../auth/user-id.ts';
import type { PictureStore } from '../repository/coffeedb-store.ts';
import { makeTile } from './image.ts';
import type { TileResult } from './image.ts';
import type { PictureFetcher } from './fetcher.ts';
import type { PictureStorage } from './store.ts';

/** A copy is served for at most this long after it was made (CoffeeDB's 24-hour cache; ADR 0072 addendum). */
export const COPY_MAX_AGE_MS = 24 * 60 * 60 * 1000;
/** Picture copies per caller and UTC day when nothing else is set (a roaster page of 50 coffees is 50). */
export const DEFAULT_PICTURE_DAILY_CAP = 200;

export type PictureOutcome =
  | { readonly kind: 'ok'; readonly jpeg: Uint8Array; /** Fixed word for the log: `copy` (served from the bucket), `made`, or `not_kept` (made, but the bucket write failed). */ readonly source: 'copy' | 'made' | 'not_kept' }
  | { readonly kind: 'not_found'; readonly reason: 'off' | 'unknown' }
  | { readonly kind: 'cap' }
  | { readonly kind: 'unavailable'; readonly reason: string };

export interface PictureService {
  /** Whether pictures are on: the switch is `on` and a bucket is configured. The field `image_id` follows this. */
  enabled(): Promise<boolean>;
  /** The caller is the token's subject, used for the daily cap only. */
  get(user: UserId, imageId: string): Promise<PictureOutcome>;
  /**
   * Makes the copy of a picture at the build of "New today" (M7-T100; ADR
   * 0073 point 3.5), counted against the job's own daily cap, not a user's.
   * Never throws for the picture: `made` or `copy` (a live copy exists),
   * otherwise a fixed word for the log. Without a job store: `off`.
   */
  warm(imageId: string): Promise<'made' | 'copy' | 'off' | 'unknown' | 'cap' | 'failed'>;
}

/** The job's picture counter (coffeedb-store.ts, reserveJobPicture). */
export interface JobPictureStore {
  reserveJobPicture(cap: number): Promise<'reserved' | 'job_cap'>;
}

/** Picture copies the "New today" build makes per UTC day at most (three pictures a day, with room for a retry). */
export const DEFAULT_JOB_PICTURE_CAP = 6;

export interface PictureServiceOptions {
  /** The switch reader (coffeedb/switch.ts, `picturesSwitch`). */
  readonly switchOn: () => Promise<boolean>;
  readonly store: PictureStore;
  /** Undefined without a usable PICTURES_BUCKET: pictures are off. */
  readonly storage: PictureStorage | undefined;
  readonly fetch: PictureFetcher;
  readonly dailyCap?: number;
  /** The "New today" job's picture counter; without it `warm` does nothing. */
  readonly jobStore?: JobPictureStore;
  readonly jobCap?: number;
  /** Makes the tile from the fetched bytes. Default: the pure-JavaScript `makeTile` within `functionMemoryMb`; the picture function passes the sharp one (sharp-tile.ts, ADR 0090). */
  readonly makeTile?: (bytes: Uint8Array) => Promise<TileResult>;
  /** The function's memory in MB (image.ts, functionMemoryMb): a picture whose decode would not fit is refused, not tried. Undefined: no such limit. */
  readonly functionMemoryMb?: number | undefined;
  /** Clock in milliseconds, for tests. */
  readonly now?: () => number;
}

export function createPictureService(options: PictureServiceOptions): PictureService {
  const now = options.now ?? Date.now;
  const cap = options.dailyCap ?? DEFAULT_PICTURE_DAILY_CAP;
  const storage = options.storage;


  /** Fetches, makes the tile and keeps it; a failed keep still serves the tile (`not_kept`). */
  const makeCopy = async (storage: PictureStorage, imageId: string, imageUrl: string): Promise<PictureOutcome> => {
    const fetched = await options.fetch(imageUrl);
    if (fetched.kind === 'failed') return { kind: 'unavailable', reason: `fetch_${fetched.reason}` };
    const tile = await (options.makeTile ?? ((bytes: Uint8Array) => makeTile(bytes, { memoryMb: options.functionMemoryMb })))(fetched.bytes);
    if (tile.kind === 'failed') return { kind: 'unavailable', reason: `image_${tile.reason}` };
    try {
      await storage.put(imageId, tile.jpeg);
    } catch {
      return { kind: 'ok', jpeg: tile.jpeg, source: 'not_kept' };
    }
    return { kind: 'ok', jpeg: tile.jpeg, source: 'made' };
  };

  const enabled = async (): Promise<boolean> => storage !== undefined && (await options.switchOn());

  return {
    enabled,

    async warm(imageId) {
      const jobStore = options.jobStore;
      if (jobStore === undefined || storage === undefined || !(await options.switchOn())) return 'off';
      try {
        const record = await options.store.readPicture(imageId);
        if (record === undefined || record.expiresAtMs <= now()) return 'unknown';
        const copy = await storage.get(imageId);
        if (copy !== undefined && now() - copy.storedAt.getTime() < COPY_MAX_AGE_MS && now() < record.expiresAtMs) return 'copy';
        if ((await jobStore.reserveJobPicture(options.jobCap ?? DEFAULT_JOB_PICTURE_CAP)) === 'job_cap') return 'cap';
        const made = await makeCopy(storage, imageId, record.imageUrl);
        return made.kind === 'ok' ? 'made' : 'failed';
      } catch {
        return 'failed';
      }
    },

    async get(user, imageId) {
      if (storage === undefined || !(await options.switchOn())) return { kind: 'not_found', reason: 'off' };
      const record = await options.store.readPicture(imageId);
      if (record === undefined || record.expiresAtMs <= now()) return { kind: 'not_found', reason: 'unknown' };

      let copy;
      try {
        copy = await storage.get(imageId);
      } catch {
        return { kind: 'unavailable', reason: 'storage' };
      }
      // Never past the record's cache, and never a copy older than a day (the bucket's lifecycle is only a backstop).
      if (copy !== undefined && now() - copy.storedAt.getTime() < COPY_MAX_AGE_MS && now() < record.expiresAtMs) {
        return { kind: 'ok', jpeg: copy.bytes, source: 'copy' };
      }

      // Counts before the fetch: a failed fetch is still outbound work.
      if ((await options.store.reservePicture(user, cap)) === 'caller_cap') return { kind: 'cap' };
      return makeCopy(storage, imageId, record.imageUrl);
    },
  };
}
