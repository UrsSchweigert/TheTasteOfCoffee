// GET /catalogue_pictures/{image_id} checks the entitlement before any read, fetch, copy or cap count
// (ADR 0093 points 1 and 2.3, ADR 0090). The picture function and the API function are the same router
// (handlers/pictures.ts builds the API of handlers/api.ts with other picture limits), so the one check of
// api/paid.ts serves both; the fallback path in the API function is therefore this route too.
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { pictureId } from '../../src/coffeedb/ids.ts';
import { createPictureService } from '../../src/pictures/service.ts';
import type { PictureCopy, PictureStorage } from '../../src/pictures/store.ts';
import type { PictureStore, StoredPicture } from '../../src/repository/coffeedb-store.ts';
import { userPk } from '../../src/repository/index.ts';
import { FakeStore } from '../api/fake-store.ts';
import { ALICE_SUB, harness } from '../api/helpers.ts';
import { verifiedUserId } from '../events.ts';
import { busyPixels, jpegOf } from './picture-fixtures.ts';

const NOW = new Date('2026-12-17T10:00:00.000Z');
const DAY = 24 * 3600 * 1000;
const ADDRESS = 'https://images.example/coffee.jpg';
const IMAGE = pictureId(ADDRESS);
const SOURCE = jpegOf(busyPixels(320, 240));

type Who = 'free' | 'expired' | 'none' | 'trial' | 'subscribed';

function accountStore(who: Who): FakeStore {
  const store = new FakeStore();
  if (who === 'none') return store;
  const pk = userPk(verifiedUserId(ALICE_SUB));
  store.profiles.set(pk, { locale: 'en', consent: { contribute_to_aggregates: true } });
  const at = (ms: number): string => new Date(NOW.getTime() + ms).toISOString();
  const subscription = (ms: number): { product_id: 'explore_annual'; expires_at: string; source: 'apple_transaction'; environment: 'production' } => ({
    product_id: 'explore_annual',
    expires_at: at(ms),
    source: 'apple_transaction',
    environment: 'production',
  });
  store.profileMeta.set(pk, {
    free: { createdAt: at(-400 * DAY) },
    expired: { createdAt: at(-400 * DAY), subscription: subscription(-DAY) },
    trial: { createdAt: at(-3 * DAY) },
    subscribed: { createdAt: at(-400 * DAY), subscription: subscription(100 * DAY) },
  }[who]);
  return store;
}

function rig(who: Who, switchOn = true) {
  const counts = { picture_reads: 0, cap_counts: 0, bucket_reads: 0, bucket_writes: 0, fetches: 0, switch_reads: 0 };
  const stored: StoredPicture = { imageUrl: ADDRESS, expiresAtMs: NOW.getTime() + DAY };
  const pictureStore: PictureStore = {
    readPicture: () => {
      counts.picture_reads += 1;
      return Promise.resolve(stored);
    },
    reservePicture: () => {
      counts.cap_counts += 1;
      return Promise.resolve('reserved');
    },
  };
  const bucket: PictureStorage = {
    get: (): Promise<PictureCopy | undefined> => {
      counts.bucket_reads += 1;
      return Promise.resolve(undefined);
    },
    put: () => {
      counts.bucket_writes += 1;
      return Promise.resolve();
    },
  };
  const pictures = createPictureService({
    switchOn: () => {
      counts.switch_reads += 1;
      return Promise.resolve(switchOn);
    },
    store: pictureStore,
    storage: bucket,
    fetch: () => {
      counts.fetches += 1;
      return Promise.resolve({ kind: 'ok', bytes: SOURCE });
    },
    now: () => NOW.getTime(),
  });
  const profileReads: string[] = [];
  const store = accountStore(who);
  const read = store.getProfileRecord.bind(store);
  store.getProfileRecord = (user) => {
    profileReads.push('profile');
    return read(user);
  };
  return { h: harness({ store, pictures, now: () => NOW }), counts, profileReads };
}

const NOTHING = { picture_reads: 0, cap_counts: 0, bucket_reads: 0, bucket_writes: 0, fetches: 0 };

describe('GET /catalogue_pictures/{image_id} and the entitlement', () => {
  it.each(['free', 'expired', 'none'] as const)('%s: 403 with no body, before any read, fetch, copy or cap count', async (who) => {
    const r = rig(who);
    const response = await r.h.call('GET', `/catalogue_pictures/${IMAGE}`);
    expect(response.status).toBe(403);
    expect(response.result.body).toBeUndefined();
    expect(r.counts).toMatchObject(NOTHING);
    expect(r.h.logs.at(-1)).toMatchObject({ operation: 'getCataloguePicture', status: 403, error: 'entitlement_required' });
  });

  it.each(['trial', 'subscribed'] as const)('%s: the picture as today (made, kept, one cap count)', async (who) => {
    const r = rig(who);
    const response = await r.h.call('GET', `/catalogue_pictures/${IMAGE}`);
    expect(response.status).toBe(200);
    expect(response.result.headers).toMatchObject({ 'content-type': 'image/jpeg', 'cache-control': 'private, no-store' });
    expect(r.counts).toMatchObject({ cap_counts: 1, fetches: 1, bucket_writes: 1 });
  });

  it.each(['free', 'expired', 'none', 'trial', 'subscribed'] as const)('the switch off: %s gets the 404 of today, and the entitlement is not read', async (who) => {
    const r = rig(who, false);
    const response = await r.h.call('GET', `/catalogue_pictures/${IMAGE}`);
    expect(response.status).toBe(404);
    expect(r.profileReads).toEqual([]);
    expect(r.counts).toMatchObject(NOTHING);
  });

  it('the picture function and the API function are one router and one check', () => {
    const here = dirname(fileURLToPath(import.meta.url));
    const src = join(here, '..', '..', 'src');
    const picturesLambda = readFileSync(join(src, 'handlers', 'pictures.ts'), 'utf8');
    expect(picturesLambda).toMatch(/import \{ createHandler \} from '\.\/api\.ts'/);
    const photos = readFileSync(join(src, 'api', 'routes', 'photos.ts'), 'utf8');
    expect(photos).toContain('picturesGate');
    // The check itself lives in one module; the route table, not the handler of the picture, calls it.
    expect(readFileSync(join(src, 'api', 'router.ts'), 'utf8')).toMatch(/from '\.\/paid\.ts'/);
    expect(readFileSync(join(src, 'api', 'catalogue-pictures.ts'), 'utf8')).not.toMatch(/requirePaid|computeEntitlement/);
  });
});
