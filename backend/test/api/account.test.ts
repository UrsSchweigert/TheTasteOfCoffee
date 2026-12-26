// The profile, the tombstone guard and account deletion (M1-T6; ADR 0017 and
// its Addendum; D1, D2, D10, D11), against the in-memory store, a versioned
// S3 fake and a Cognito fake. Nothing reaches AWS. The same flows run against
// DynamoDB Local in test/integration/account.test.ts.
import { describe, expect, it } from 'vitest';
import { s3DeletionLogStore } from '../../src/account/deletion-log.ts';
import { cognitoUserDirectory } from '../../src/account/user-pool.ts';
import type { AccountDeletionConfig } from '../../src/api/account.ts';
import type { UserId } from '../../src/auth/user-id.ts';
import type { CoachReviewRecords } from '../../src/coach/review.ts';
import { ROUTES } from '../../src/api/router.ts';
import { ProfileSchema, RecipeSchema, ShelfEntrySchema, BrewSchema } from '../../src/generated/contract.ts';
import { s3PhotoDeletionStore } from '../../src/images/photo-deletion-store.ts';
import type { LabelPhotoStore, PresignedUpload, UploadRead } from '../../src/images/label-photo-store.ts';
import { createOpenFoodFactsClient } from '../../src/openfoodfacts/client.ts';
import { AccountDeletedError, TOMBSTONE_TTL_SECONDS, beanLabelPhotoKey, labelPhotoCountKey, labelPhotoKey, lookupCounterKey, pendingLabelPhotoKey, userPk } from '../../src/repository/index.ts';
import type { BeanRecord } from '../../src/repository/index.ts';
import { verifiedUserId } from '../events.ts';
import { minimalJpeg } from '../images/jpeg-fixtures.ts';
import { FakeUserPool, VersionedBucket, awsError } from '../s3-fakes.ts';
import { FakeStore } from './fake-store.ts';
import { ALICE_SUB, BEAN, BOB_SUB, beanBody, brewBody, harness, recipeBody, shelfBody } from './helpers.ts';
import { accountWorld } from './contributor-account-support.ts';
import type { Harness, RequestOptions } from './helpers.ts';

const ALICE = verifiedUserId(ALICE_SUB);
const BOB = verifiedUserId(BOB_SUB);
const USERNAME = 'SignInWithApple_001234.0123456789abcdef0123456789abcdef.0123';
const BOB_USERNAME = 'SignInWithApple_009999.fedcba9876543210fedcba9876543210.0999';
const PHOTO_BUCKET = 'cupmark-dev-photos-000000000000';
const LOG_BUCKET = 'cupmark-dev-deletion-log-000000000000';
const POOL = 'eu-central-1_TestPool01';
const VERIFIED_BEAN = '01JDQ8Z6V3W4X5Y6Z7A8B9C0E1';
const REJECTED_BEAN = '01JDQ8Z6V3W4X5Y6Z7A8B9C0E2';
const PHOTO_UNVERIFIED = '01JDR0000000000000000000B1';
const PHOTO_VERIFIED = '01JDR0000000000000000000B2';
const PHOTO_REJECTED = '01JDR0000000000000000000B3';
const PHOTO_PENDING = '01JDR0000000000000000000B4';
const PHOTO_BOB = '01JDR0000000000000000000B5';
const PROFILE = { locale: 'en', consent: { contribute_to_aggregates: true } } as const;
const PROFILE_WITH_OPT_OUT = { locale: 'en', consent: { contribute_to_aggregates: true, sharing_opt_out: true } } as const;
const SUBSCRIPTION = { product_id: 'explore_annual', expires_at: '2027-11-25T12:00:00.000Z', source: 'apple_transaction', environment: 'production' } as const;
const EAN13 = '4006381333931';

function bean(beanId: string, status: BeanRecord['status']): BeanRecord {
  return {
    bean: { bean_id: beanId, vocabulary_version: 1, verified: status === 'verified', open_food_facts_match: false, picked_attributes: {}, operator_attributes: {} },
    status,
    createdAt: '2026-11-01T00:00:00.000Z',
  };
}

const id = (key: { pk: string; sk: string }): string => `${key.pk}|${key.sk}`;

interface World extends Harness {
  readonly photos: VersionedBucket;
  readonly log: VersionedBucket;
  readonly pool: FakeUserPool;
  /** Every store call, S3 command (`photos:`, `log:`) and Cognito call, in order. */
  readonly journal: string[];
  /** The label photo store of the completion route, writing to `photos`. */
  readonly labels: RacingLabels;
  /** The coach's session records (M15-T19): journals `coachReview:deleteAllOf`. */
  readonly review: JournalReview;
  del(options?: RequestOptions): Promise<number>;
}

/**
 * The label photo store of the completion route on the versioned photo
 * bucket. `beforePut` runs inside putLabel, before the stripped copy is
 * written, so a test can run an account deletion exactly there.
 */
class RacingLabels implements LabelPhotoStore {
  public readonly bucket = PHOTO_BUCKET;
  public beforePut: (() => Promise<void>) | undefined;
  readonly #photos: VersionedBucket;
  public constructor(photos: VersionedBucket) {
    this.#photos = photos;
  }
  public presignUpload(): Promise<PresignedUpload> {
    return Promise.reject(new Error('not used'));
  }
  public getUpload(photoId: string): Promise<UploadRead> {
    const found = (this.#photos.objects.get(`uploads/${photoId}.jpg`) ?? []).some((version) => !version.deleteMarker);
    return Promise.resolve(found ? { kind: 'found', bytes: minimalJpeg() } : { kind: 'missing', reason: 'NoSuchKey' });
  }
  public async putLabel(photoId: string): Promise<void> {
    await this.beforePut?.();
    this.#photos.put(`labels/${photoId}.jpg`, 'stripped');
  }
}

/** The coach's session record store as account deletion sees it (M15-T19): one journal entry per deletion; `failNext` fails one. */
class JournalReview implements CoachReviewRecords {
  public failNext = false;
  public readonly deletedFor: string[] = [];
  readonly #journal: string[];
  public constructor(journal: string[]) {
    this.#journal = journal;
  }
  public deleteAllOf(user: UserId): Promise<void> {
    this.#journal.push('coachReview:deleteAllOf');
    if (this.failNext) {
      this.failNext = false;
      return Promise.reject(Object.assign(new Error('x'), { name: 'DeletionIncompleteError' }));
    }
    this.deletedFor.push(user.value);
    return Promise.resolve();
  }
}

function world(options: { config?: Partial<Record<keyof AccountDeletionConfig, null>> } = {}): World {
  const store = new FakeStore();
  store.catalogue.set(BEAN, bean(BEAN, 'unverified'));
  store.catalogue.set(VERIFIED_BEAN, bean(VERIFIED_BEAN, 'verified'));
  store.catalogue.set(REJECTED_BEAN, bean(REJECTED_BEAN, 'rejected'));
  const photos = new VersionedBucket(PHOTO_BUCKET);
  photos.label = 'photos';
  const log = new VersionedBucket(LOG_BUCKET);
  log.label = 'log';
  const pool = new FakeUserPool(POOL, [USERNAME, BOB_USERNAME]);
  const journal = store.calls;
  photos.journal = journal;
  log.journal = journal;
  pool.journal = journal;
  const parts = options.config ?? {};
  const photoStore = s3PhotoDeletionStore(photos.client, PHOTO_BUCKET);
  const logStore = s3DeletionLogStore(log.client, LOG_BUCKET);
  const users = cognitoUserDirectory(pool.client, POOL);
  const labels = new RacingLabels(photos);
  const review = new JournalReview(journal);
  const h = harness({
    store,
    coachReview: review,
    labelPhotos: { store: labels, ...(photoStore === undefined ? {} : { cleanup: photoStore }) },
    accountDeletion: {
      ...(parts.photos === null || photoStore === undefined ? {} : { photos: photoStore }),
      ...(parts.deletionLog === null || logStore === undefined ? {} : { deletionLog: logStore }),
      ...(parts.users === null || users === undefined ? {} : { users }),
    },
    retryDelayMs: () => 0,
  });
  return Object.assign(h, {
    photos,
    log,
    pool,
    journal,
    labels,
    review,
    async del(request: RequestOptions = {}) {
      const response = await h.call('DELETE', '/account', { username: USERNAME, ...request });
      if (response.result.body !== undefined) throw new Error('DELETE /account must have no body');
      return response.status;
    },
  });
}

const ALICE_FEEDBACK = 'Alice secret wish zq81';
const BOB_FEEDBACK = 'Bob feedback must stay';
const feedbackBody = (message: string): Record<string, unknown> => ({ vocabulary_version: 5, topic: 'wish', app_version: '1.0', message });

/** Alice with a bit of everything: profile, shelf, brew, recipe, label photos of three bean states, a pending upload, counters. */
async function populate(w: World): Promise<void> {
  expect((await w.call('PUT', '/profile', { json: PROFILE_WITH_OPT_OUT })).status).toBe(200);
  // The opt-out is stored with the profile (ADR 0102); account deletion removes it with the item.
  expect((await w.store.getProfileRecord(ALICE))?.values.consent.sharing_opt_out).toBe(true);
  // An active subscription on the profile item (M4-T8): account deletion must remove it with the item.
  w.store.profileMeta.set(userPk(ALICE), { ...w.store.profileMeta.get(userPk(ALICE)), subscription: SUBSCRIPTION });
  const shelf = ShelfEntrySchema.parse((await w.call('POST', '/shelf', { json: shelfBody() })).body);
  expect((await w.call('POST', '/brews', { json: brewBody(shelf.shelf_entry_id) })).status).toBe(201);
  expect((await w.call('POST', '/recipes', { json: recipeBody() })).status).toBe(201);
  const s = w.store;
  for (const [photoId, beanId] of [
    [PHOTO_UNVERIFIED, BEAN],
    [PHOTO_VERIFIED, VERIFIED_BEAN],
    [PHOTO_REJECTED, REJECTED_BEAN],
  ] as const) {
    s.userPhotos.set(id(labelPhotoKey(ALICE, photoId)), { beanId, createdAt: 'x' });
    s.beanPhotos.set(id(beanLabelPhotoKey(beanId, photoId)), { createdAt: 'x' });
    s.photoCounts.set(id(labelPhotoCountKey(ALICE, beanId)), 1);
    w.photos.put(`labels/${photoId}.jpg`, 'stripped v1');
    w.photos.put(`labels/${photoId}.jpg`, 'stripped v2');
    w.photos.put(`uploads/${photoId}.jpg`, 'raw');
    w.photos.put(`uploads/${photoId}.jpg`, '', true);
  }
  s.pendingPhotos.set(id(pendingLabelPhotoKey(ALICE, PHOTO_PENDING)), { beanId: BEAN, expiresAt: 2_000_000_000 });
  w.photos.put(`uploads/${PHOTO_PENDING}.jpg`, 'raw');
  s.lookupCounters.set(id(lookupCounterKey(ALICE, '2026-11-25')), 4);
  // Two feedback messages (and the daily counter) of Alice: account deletion must remove them (M4-T15).
  for (const message of [ALICE_FEEDBACK, `${ALICE_FEEDBACK} two`]) expect((await w.call('POST', '/feedback', { json: feedbackBody(message) })).status).toBe(204);
  // Bob, who must be untouched.
  expect((await w.call('POST', '/recipes', { sub: BOB_SUB, json: recipeBody() })).status).toBe(201);
  expect((await w.call('POST', '/feedback', { sub: BOB_SUB, json: feedbackBody(BOB_FEEDBACK) })).status).toBe(204);
  s.userPhotos.set(id(labelPhotoKey(BOB, PHOTO_BOB)), { beanId: BEAN, createdAt: 'x' });
  s.beanPhotos.set(id(beanLabelPhotoKey(BEAN, PHOTO_BOB)), { createdAt: 'x' });
  w.photos.put(`labels/${PHOTO_BOB}.jpg`, 'bob');
  w.photos.put(`labels/${PHOTO_UNVERIFIED}.jpg.bak`, 'not this key');
  w.journal.length = 0;
}

function logEntries(w: World): { sub: string; photo_ids: string[]; deleted_at: string }[] {
  return w.log
    .keys()
    .flatMap((key) => (w.log.objects.get(key) ?? []).map((version) => JSON.parse(version.body ?? '{}') as { sub: string; photo_ids: string[]; deleted_at: string }));
}

describe('GET and PUT /profile', () => {
  it('contribute_shelf_statistics (ADR 0086): stored as given, false when absent, returned by GET, withdrawn by a plain PUT, aggregates flag untouched', async () => {
    const h = harness();
    const on = await h.call('PUT', '/profile', { json: { locale: 'en', consent: { contribute_to_aggregates: false, contribute_shelf_statistics: true } } });
    expect(ProfileSchema.parse(on.body).consent).toEqual({ contribute_to_aggregates: false, contribute_shelf_statistics: true, contribute_roaster_talks: false, offers: false });
    expect(ProfileSchema.parse((await h.call('GET', '/profile')).body).consent).toEqual({ contribute_to_aggregates: false, contribute_shelf_statistics: true, contribute_roaster_talks: false, offers: false });
    // An older build omits the field: stored false, never kept, never derived from the aggregates flag.
    const old = await h.call('PUT', '/profile', { json: { locale: 'en', consent: { contribute_to_aggregates: true } } });
    expect(ProfileSchema.parse(old.body).consent).toEqual({ contribute_to_aggregates: true, contribute_shelf_statistics: false, contribute_roaster_talks: false, offers: false });
    expect(ProfileSchema.parse((await h.call('GET', '/profile')).body).consent.contribute_shelf_statistics).toBe(false);
    // Switching the aggregates flag off does not touch the shelf-statistics flag, and withdrawing is a plain PUT.
    await h.call('PUT', '/profile', { json: { locale: 'en', consent: { contribute_to_aggregates: true, contribute_shelf_statistics: true } } });
    const aggOff = await h.call('PUT', '/profile', { json: { locale: 'en', consent: { contribute_to_aggregates: false, contribute_shelf_statistics: true } } });
    expect(ProfileSchema.parse(aggOff.body).consent).toEqual({ contribute_to_aggregates: false, contribute_shelf_statistics: true, contribute_roaster_talks: false, offers: false });
    const withdrawn = await h.call('PUT', '/profile', { json: { locale: 'en', consent: { contribute_to_aggregates: true, contribute_shelf_statistics: false } } });
    expect(ProfileSchema.parse(withdrawn.body).consent).toEqual({ contribute_to_aggregates: true, contribute_shelf_statistics: false, contribute_roaster_talks: false, offers: false });
    expect((await h.call('PUT', '/profile', { json: { locale: 'en', consent: { contribute_to_aggregates: true, contribute_shelf_statistics: 'yes' } } })).status).toBe(400);
  });

  it('contribute_shelf_statistics is the caller\'s own: another user\'s profile is unaffected', async () => {
    const h = harness();
    await h.call('PUT', '/profile', { json: { locale: 'en', consent: { contribute_to_aggregates: true, contribute_shelf_statistics: true } } });
    expect((await h.call('GET', '/profile', { sub: BOB_SUB })).status).toBe(404);
  });

  it('GET is 404 before the first PUT; PUT stores and answers 200 with the stored profile; GET then returns it', async () => {
    const h = harness();
    const before = await h.call('GET', '/profile');
    expect(before.status).toBe(404);
    expect(before.result.body).toBeUndefined();
    const put = await h.call('PUT', '/profile', { json: PROFILE });
    expect(put.status).toBe(200);
    expect(ProfileSchema.parse(put.body)).toEqual({ ...PROFILE, consent: { ...PROFILE.consent, contribute_shelf_statistics: false, contribute_roaster_talks: false, offers: false } });
    // GET adds the computed entitlement (M4-T8): the first write started the trial.
    const got = await h.call('GET', '/profile');
    expect(ProfileSchema.parse(got.body)).toMatchObject({ ...PROFILE, entitlement: { state: 'trial' } });
    const replaced = { locale: 'de', consent: { contribute_to_aggregates: false } };
    expect((await h.call('PUT', '/profile', { json: replaced })).body).toEqual({ ...replaced, consent: { ...replaced.consent, contribute_shelf_statistics: false, contribute_roaster_talks: false, offers: false } });
    expect((await h.call('GET', '/profile')).body).toMatchObject(replaced);
  });

  it('is the caller’s own: Bob sees no profile of Alice’s, and his PUT changes only his', async () => {
    const h = harness();
    await h.call('PUT', '/profile', { json: PROFILE });
    expect((await h.call('GET', '/profile', { sub: BOB_SUB })).status).toBe(404);
    await h.call('PUT', '/profile', { sub: BOB_SUB, json: { locale: 'de', consent: { contribute_to_aggregates: false } } });
    expect((await h.call('GET', '/profile')).body).toMatchObject(PROFILE);
  });

  it.each([
    ['an unknown property', { ...PROFILE, sub: BOB_SUB }],
    ['an unknown consent property', { ...PROFILE, consent: { contribute_to_aggregates: true, marketing: true } }],
    ['a locale outside the list', { ...PROFILE, locale: 'fr' }],
    ['a free-text locale', { ...PROFILE, locale: 'English please' }],
    ['no consent', { locale: 'en' }],
    ['no locale', { consent: { contribute_to_aggregates: false } }],
    ['consent as a string', { ...PROFILE, consent: { contribute_to_aggregates: 'yes' } }],
    ['a vocabulary version (not part of Profile)', { ...PROFILE, vocabulary_version: 1 }],
    ['an entitlement (read-only, ADR 0046)', { ...PROFILE, entitlement: { state: 'subscribed' } }],
    ['an entitlement that is only a state string', { ...PROFILE, entitlement: 'subscribed' }],
    ['an array', [PROFILE]],
    ['null', null],
  ])('PUT with %s is 400 and stores nothing', async (_name, body) => {
    const h = harness();
    expect((await h.call('PUT', '/profile', { json: body })).status).toBe(400);
    expect(h.store.profiles.size).toBe(0);
  });

  it('PUT needs JSON; a query on either is 400; a body on GET is 400', async () => {
    const h = harness();
    expect((await h.call('PUT', '/profile', { body: JSON.stringify(PROFILE), headers: { 'content-type': 'text/plain' } })).status).toBe(400);
    expect((await h.call('PUT', '/profile', { body: '{"locale":' })).status).toBe(400);
    expect((await h.call('PUT', '/profile', { json: PROFILE, query: 'sub=x' })).status).toBe(400);
    expect((await h.call('GET', '/profile', { query: 'sub=x' })).status).toBe(400);
    expect((await h.call('GET', '/profile', { json: PROFILE })).status).toBe(400);
    expect(h.store.profiles.size).toBe(0);
  });
});

// ---- the tombstone guard (ADR 0017, Addendum) ----

class StubLabelPhotos implements LabelPhotoStore {
  public readonly bucket = PHOTO_BUCKET;
  public readonly written: string[] = [];
  public presignUpload(photoId: string): Promise<PresignedUpload> {
    // The shape createPresignedPost returns; made-up values, not credentials.
    return Promise.resolve({
      url: `https://${PHOTO_BUCKET}.s3.eu-central-1.amazonaws.com/`,
      fields: {
        'Content-Type': 'image/jpeg',
        bucket: PHOTO_BUCKET,
        'X-Amz-Algorithm': 'AWS4-HMAC-SHA256',
        'X-Amz-Credential': 'TESTACCESSKEYID00000/20261125/eu-central-1/s3/aws4_request',
        'X-Amz-Date': '20261125T120000Z',
        key: `uploads/${photoId}.jpg`,
        Policy: Buffer.from('{}').toString('base64'),
        'X-Amz-Signature': '0'.repeat(64),
      },
    });
  }
  public getUpload(): Promise<UploadRead> {
    return Promise.resolve({ kind: 'found', bytes: minimalJpeg() });
  }
  public putLabel(photoId: string): Promise<void> {
    this.written.push(photoId);
    return Promise.resolve();
  }
}

/** Every write route, with a request that would succeed for a caller without a tombstone. */
interface WriteCase {
  readonly operation: string;
  readonly method: string;
  readonly path: (ids: Ids) => string;
  readonly json?: (ids: Ids) => unknown;
}
interface Ids {
  readonly shelf: string;
  /** A shelf entry without brews, which a delete would remove. */
  readonly emptyShelf: string;
  readonly brew: string;
  readonly recipe: string;
  readonly pending: string;
}

const SEEDED_CONTRIBUTION = '01JDQ8Z6V3W4X5Y6Z7A8B9C0DG';

/** Alice as a contributor with one pending submission, in the table of the contributor stores. */
function seedContributor(table: Harness['contributorTable']): void {
  table.put({ pk: `USER#${ALICE_SUB}`, sk: 'CONTRIBUTOR', contributorCode: 'AAAAAAAAAA', contributor: true, publicationConsent: true });
  table.put({ pk: `USER#${ALICE_SUB}`, sk: `CONTRIBUTION#${SEEDED_CONTRIBUTION}`, contributionId: SEEDED_CONTRIBUTION, createdAt: '2026-11-25T10:00:00.000Z', photoIds: [], uploads: 0 });
  table.put({ pk: `CONTRIBUTION#${SEEDED_CONTRIBUTION}`, sk: 'META', contributionId: SEEDED_CONTRIBUTION, state: 'pending', createdAt: '2026-11-25T10:00:00.000Z', contributorCode: 'AAAAAAAAAA', vocabularyVersion: 1, attributes: {}, photoIds: [], expires_at: 4_000_000_000 });
}

const WRITE_CASES: readonly WriteCase[] = [
  { operation: 'createShelfEntry', method: 'POST', path: () => '/shelf', json: () => shelfBody() },
  { operation: 'replaceShelfEntry', method: 'PUT', path: (ids) => `/shelf/${ids.shelf}`, json: () => shelfBody({ bag_size: 'g_1000' }) },
  { operation: 'deleteShelfEntry', method: 'DELETE', path: (ids) => `/shelf/${ids.emptyShelf}` },
  { operation: 'createBrew', method: 'POST', path: () => '/brews', json: (ids) => brewBody(ids.shelf) },
  { operation: 'replaceBrew', method: 'PUT', path: (ids) => `/brews/${ids.brew}`, json: (ids) => ({ ...brewBody(ids.shelf), brewed_at: '2026-11-26T07:00:00Z' }) },
  { operation: 'deleteBrew', method: 'DELETE', path: (ids) => `/brews/${ids.brew}` },
  { operation: 'createRecipe', method: 'POST', path: () => '/recipes', json: () => recipeBody() },
  { operation: 'replaceRecipe', method: 'PUT', path: (ids) => `/recipes/${ids.recipe}`, json: () => recipeBody({ dose_dg: 180 }) },
  { operation: 'deleteRecipe', method: 'DELETE', path: (ids) => `/recipes/${ids.recipe}` },
  { operation: 'createContribution', method: 'POST', path: () => '/contributions', json: () => ({ vocabulary_version: 1, name: 'Guji', attributes: {} }) },
  { operation: 'deleteContribution', method: 'DELETE', path: () => `/contributions/${SEEDED_CONTRIBUTION}` },
  { operation: 'createContributionPhotoUpload', method: 'POST', path: () => `/contributions/${SEEDED_CONTRIBUTION}/photos` },
  { operation: 'putContributorConsent', method: 'PUT', path: () => '/contributor/consent', json: () => ({ publication_consent: false }) },
  { operation: 'putProfile', method: 'PUT', path: () => '/profile', json: () => PROFILE },
  { operation: 'createBean', method: 'POST', path: () => '/beans', json: () => beanBody({ barcode: EAN13 }) },
  { operation: 'createLabelPhotoUpload', method: 'POST', path: () => `/beans/${BEAN}/label_photos` },
  { operation: 'completeLabelPhoto', method: 'POST', path: (ids) => `/label_photos/${ids.pending}/complete` },
  { operation: 'lookupOpenFoodFacts', method: 'GET', path: () => '/barcodes/4006381333931/open_food_facts' },
  { operation: 'postFeedback', method: 'POST', path: () => '/feedback', json: () => ({ vocabulary_version: 5, topic: 'wish', app_version: '1.0', message: 'More origins please' }) },
  { operation: 'postCoachRating', method: 'POST', path: () => '/coach/ratings', json: () => ({ vocabulary_version: 5, surface: 'shop', rating: 'not_helpful', reason: 'Too vague' }) },
  { operation: 'postPlacementEvents', method: 'POST', path: () => '/placement_events', json: () => ({ vocabulary_version: 5, items: [{ placement_id: 'roaster_shelf', event: 'shown' }] }) },
];

function guardWorld(): { h: Harness; labels: StubLabelPhotos; fetched: string[] } {
  const store = new FakeStore();
  store.catalogue.set(BEAN, bean(BEAN, 'unverified'));
  const labels = new StubLabelPhotos();
  const fetched: string[] = [];
  const h = harness({
    store,
    labelPhotos: { store: labels },
    coachRating: { enabled: () => Promise.resolve(true), modelId: 'eu.test-model' },
    openFoodFacts: {
      client: createOpenFoodFactsClient({
        contact: 'operator@example.org',
        fetch: (url) => {
          fetched.push(url);
          const hit = { status: 1, product: { product_name: 'Some Coffee' } };
          return Promise.resolve(new Response(JSON.stringify(hit), { status: 200, headers: { 'content-type': 'application/json' } }));
        },
      }),
      dailyCap: 50,
    },
    // The placement counters live in the real repository; this double refuses a deleted account like its tombstone check does.
    placements: {
      registeredPlacementIds: () => Promise.resolve(new Set(['roaster_shelf'])),
      addPlacementEvents: (user) => (store.tombstones.has(userPk(user)) ? Promise.reject(new AccountDeletedError('the account is deleted')) : Promise.resolve('stored' as const)),
    },
    retryDelayMs: () => 0,
  });
  return { h, labels, fetched };
}

async function seed(h: Harness): Promise<Ids> {
  const shelf = ShelfEntrySchema.parse((await h.call('POST', '/shelf', { json: shelfBody() })).body).shelf_entry_id;
  const emptyShelf = ShelfEntrySchema.parse((await h.call('POST', '/shelf', { json: shelfBody() })).body).shelf_entry_id;
  // A pending upload with a known id, and its upload in the stub bucket, for the completion case.
  h.store.photoIds.push('01JDR0000000000000000000D1');
  await h.call('POST', `/beans/${BEAN}/label_photos`);
  const brew = BrewSchema.parse((await h.call('POST', '/brews', { json: brewBody(shelf) })).body).brew_id;
  const recipe = RecipeSchema.parse((await h.call('POST', '/recipes', { json: recipeBody() })).body).recipe_id;
  return { shelf, emptyShelf, brew, recipe, pending: '01JDR0000000000000000000D1' };
}

/** Everything the fake holds, to prove a request wrote nothing. */
function state(store: FakeStore): string {
  return JSON.stringify(
    {
      alice: store.snapshot(ALICE),
      maps: [store.profiles, store.lookupCounters, store.pendingPhotos, store.userPhotos, store.beanPhotos, store.photoCounts, store.uploadCounters, store.feedbackItems, store.feedbackCounters, store.coachRatingItems, store.coachRatingCounters, store.catalogue, store.barcodes, store.openFoodFactsCache].map((map) => [
        ...(map as Map<string, unknown>),
      ]),
    },
    (_key, value: unknown) => (value instanceof Set ? [...(value as Set<unknown>)] : value),
  );
}

describe('the tombstone guard: every write of a deleted account is 401, and nothing is written', () => {
  it('covers every route that writes, and only DELETE /account is exempt', () => {
    // putCatalogueCoffeeLookResult counts through the CoffeeDB store with the same tombstone check; test/api/look-result.test.ts pins its 401.
    // postSubscriptionTransaction writes through SubscriptionRepository, with the same tombstone check as its last
    // transaction item; test/api/subscription.test.ts pins its 401.
    // postCoachExplanation, postCoachShopExplanation and postCoachBrewStep write through CoachRepository, with the same tombstone check in its reservation; test/coach/routes.test.ts,
    // test/coach/shop.test.ts, test/coach/brew.test.ts and test/coach/coach-repository.test.ts pin its 401 and that nothing is written.
    const writes = ROUTES.filter(
      (route) =>
        (route.method !== 'GET' || route.operation === 'lookupOpenFoodFacts') &&
        route.operation !== 'postSubscriptionTransaction' &&
        route.operation !== 'putCatalogueCoffeeLookResult' &&
        route.operation !== 'postCoachExplanation' &&
        route.operation !== 'postCoachShopExplanation' &&
        route.operation !== 'postCoachBrewStep',
    ).map((route) => route.operation);
    expect([...writes, 'putProfile'].filter((op, i, all) => all.indexOf(op) === i).sort()).toEqual([...WRITE_CASES.map((c) => c.operation), 'deleteAccount'].sort());
  });

  it.each(WRITE_CASES.map((c) => [c.operation, c] as const))('%s', async (_operation, write) => {
    // Without a tombstone the request succeeds (so the 401 below is the guard, not something else).
    {
      const { h } = guardWorld();
      seedContributor(h.contributorTable);
      const ids = await seed(h);
      const ok = await h.call(write.method, write.path(ids), write.json === undefined ? {} : { json: write.json(ids) });
      expect(ok.status, 'succeeds without a tombstone').toBeLessThan(300);
      expect(ok.status).toBeGreaterThanOrEqual(200);
    }
    const { h, labels, fetched } = guardWorld();
    seedContributor(h.contributorTable);
    const ids = await seed(h);
    fetched.length = 0;
    h.store.tombstones.set(userPk(ALICE), { deletedAt: h.store.now.toISOString(), expiresAt: Math.floor(h.store.now.getTime() / 1000) + 60, photoIds: new Set(), logged: true });
    h.contributorTable.put({ pk: `DELETED#${ALICE_SUB}`, sk: 'META', expires_at: Math.floor(h.store.now.getTime() / 1000) + 60 });
    const before = state(h.store);
    const contributorBefore = [...h.contributorTable.items.values()];
    const response = await h.call(write.method, write.path(ids), write.json === undefined ? {} : { json: write.json(ids) });
    expect(response.status).toBe(401);
    expect(response.result.body).toBeUndefined();
    expect(state(h.store)).toBe(before);
    expect([...h.contributorTable.items.values()]).toEqual(contributorBefore);
    expect(labels.written).toEqual([]);
    expect(fetched).toEqual([]);
    expect(h.logs.at(-1)).toEqual({ operation: write.operation, status: 401, request_id: 'request-1', error: 'AccountDeletedError' });
    // Another caller is not affected.
    expect((await h.call('POST', '/recipes', { sub: BOB_SUB, json: recipeBody() })).status).toBe(201);
  });

  it('reads still answer (the partition is empty after a deletion), and an expired tombstone no longer blocks', async () => {
    const { h } = guardWorld();
    const now = Math.floor(h.store.now.getTime() / 1000);
    h.store.tombstones.set(userPk(ALICE), { deletedAt: 'x', expiresAt: now + 1, photoIds: new Set(), logged: true });
    expect((await h.call('GET', '/recipes')).status).toBe(200);
    expect((await h.call('GET', '/export')).status).toBe(200);
    expect((await h.call('POST', '/recipes', { json: recipeBody() })).status).toBe(401);
    h.store.tombstones.set(userPk(ALICE), { deletedAt: 'x', expiresAt: now, photoIds: new Set(), logged: true });
    expect((await h.call('POST', '/recipes', { json: recipeBody() })).status).toBe(201);
  });
});

// ---- DELETE /account ----

describe('DELETE /account', () => {
  it('deletes the partition, the photos of beans that are not verified with every version, logs, deletes the user: 204', async () => {
    const w = world();
    await populate(w);
    expect(await w.del()).toBe(204);

    // Nothing of Alice remains in the table.
    expect(w.store.partitionIsEmpty(ALICE)).toBe(true);
    // The subscription fields went with the profile item (M4-T8).
    expect(w.store.profileMeta.has(userPk(ALICE))).toBe(false);
    expect(await w.store.getProfileRecord(ALICE)).toBeUndefined();
    expect((await w.call('GET', '/profile')).status).toBe(404);
    // Bean-side records: gone for the unverified and the rejected bean, kept for the verified bean (D10). Bob's kept.
    expect([...w.store.beanPhotos.keys()].sort()).toEqual([id(beanLabelPhotoKey(BEAN, PHOTO_BOB)), id(beanLabelPhotoKey(VERIFIED_BEAN, PHOTO_VERIFIED))].sort());
    // S3: every version and marker gone, except the verified bean's stored photo, Bob's photo and a key that only shares a prefix.
    expect(w.photos.keys()).toEqual([`labels/${PHOTO_BOB}.jpg`, `labels/${PHOTO_UNVERIFIED}.jpg.bak`, `labels/${PHOTO_VERIFIED}.jpg`].sort());
    expect(w.photos.objects.get(`labels/${PHOTO_VERIFIED}.jpg`)).toHaveLength(2);
    expect(w.photos.sent.filter((c) => c.name === 'DeleteObject').every((c) => typeof c.input.VersionId === 'string')).toBe(true);
    // The log entry: ids only.
    const entries = logEntries(w);
    expect(entries).toEqual([{ sub: ALICE_SUB, photo_ids: [PHOTO_UNVERIFIED, PHOTO_REJECTED, PHOTO_PENDING].sort(), deleted_at: '2026-11-25T12:00:00.000Z' }]);
    expect(w.log.keys()[0]).toMatch(/^entries\/[0-9A-HJKMNP-TV-Z]{26}\.json$/);
    expect(w.log.sent[0]?.input.ContentType).toBe('application/json');
    // The Cognito user: Alice's only.
    expect(w.pool.sent).toEqual([{ UserPoolId: POOL, Username: USERNAME }]);
    expect([...w.pool.users]).toEqual([BOB_USERNAME]);
    // The tombstone stays in force for two hours.
    const tombstone = w.store.tombstones.get(userPk(ALICE));
    expect(tombstone?.expiresAt).toBe(Math.floor(w.store.now.getTime() / 1000) + TOMBSTONE_TTL_SECONDS);
    expect(TOMBSTONE_TTL_SECONDS).toBe(7200);
    // Her feedback items and its daily counter are gone; Bob's feedback stays (M4-T15).
    expect([...w.store.feedbackItems.values()].map((item) => item.message)).toEqual([BOB_FEEDBACK]);
    expect([...w.store.feedbackCounters.keys()].every((key) => key.startsWith(`${userPk(BOB)}|`))).toBe(true);
    expect(w.store.feedbackCounters.size).toBe(1);
    // The deletion log holds no message.
    expect(JSON.stringify(entries) + w.log.keys().map((key) => w.log.objects.get(key)?.map((v) => v.body).join('')).join('')).not.toContain('secret wish');
    // Bob is untouched.
    expect(w.store.partitionIsEmpty(BOB)).toBe(false);
    expect((await w.call('GET', '/recipes', { sub: BOB_SUB })).body).toMatchObject({ items: [{}] });
  });

  it('removes brews and recipes that carry machine settings (M9-T3), and leaves Bob\u2019s alone', async () => {
    const w = world();
    const shelf = ShelfEntrySchema.parse((await w.call('POST', '/shelf', { json: shelfBody() })).body);
    const machine = { vocabulary_version: 7, shelf_entry_id: shelf.shelf_entry_id, brewed_at: '2026-11-25T07:30:00Z', parameters: { method: 'pod_machine', machine_strength: 'strong', machine_amount: 'long' } };
    const brewId = BrewSchema.parse((await w.call('POST', '/brews', { json: machine })).body).brew_id;
    expect((await w.call('POST', '/recipes', { json: { vocabulary_version: 7, parameters: machine.parameters } })).status).toBe(201);
    const bobShelf = ShelfEntrySchema.parse((await w.call('POST', '/shelf', { sub: BOB_SUB, json: shelfBody() })).body);
    const bobBrew = BrewSchema.parse((await w.call('POST', '/brews', { sub: BOB_SUB, json: { ...machine, shelf_entry_id: bobShelf.shelf_entry_id } })).body).brew_id;
    expect(await w.del()).toBe(204);
    expect(w.store.partitionIsEmpty(ALICE)).toBe(true);
    expect(JSON.stringify(w.store.snapshot(ALICE))).not.toContain('machine_strength');
    expect((await w.call('GET', `/brews/${brewId}`)).status).toBe(404);
    expect((await w.call('GET', `/brews/${bobBrew}`, { sub: BOB_SUB })).status).toBe(200);
  });

  it('runs the steps in the order of ADR 0017: tombstone, S3 and bean records, partition, log, Cognito', async () => {
    const w = world();
    await populate(w);
    await w.del();
    const j = w.journal;
    const first = (entry: string): number => j.indexOf(entry);
    const last = (entry: string): number => j.lastIndexOf(entry);
    expect(first('markAccountDeleted')).toBe(0);
    expect(first('recordDeletedPhotos')).toBeLessThan(first('photos:DeleteObject'));
    expect(last('photos:DeleteObject')).toBeLessThan(first('deleteUserPartition'));
    expect(last('deleteBeanLabelPhoto')).toBeLessThan(first('deleteUserPartition'));
    // The coach's session records (M15-T19): after the tombstone, before the partition that holds their review key.
    expect(first('coachReview:deleteAllOf')).toBeGreaterThan(first('markAccountDeleted'));
    expect(first('coachReview:deleteAllOf')).toBeLessThan(first('deleteUserPartition'));
    expect(w.review.deletedFor).toEqual([ALICE_SUB]);
    expect(first('deleteUserPartition')).toBeLessThan(first('log:PutObject'));
    expect(first('log:PutObject')).toBeLessThan(first('markDeletionLogged'));
    expect(first('markDeletionLogged')).toBeLessThan(first('cognito:AdminDeleteUser'));
    expect(j.at(-1)).toBe('cognito:AdminDeleteUser');
    // A photo's S3 objects go before its bean record: the bean record is never removed while the photo is still stored.
    expect(j.filter((e) => e === 'deleteBeanLabelPhoto')).toHaveLength(2);
  });

  it('a repeat after the 204 is 204 again and adds nothing: no second log entry, the user already gone counts as success', async () => {
    const w = world();
    await populate(w);
    expect(await w.del()).toBe(204);
    const versions = w.photos.keys();
    expect(await w.del()).toBe(204);
    expect(logEntries(w)).toHaveLength(1);
    expect(w.photos.keys()).toEqual(versions);
    expect(w.pool.sent).toHaveLength(2);
  });

  it('a later write with the same token is 401 and writes nothing; export of the deleted user is the header only', async () => {
    const w = world();
    await populate(w);
    await w.del();
    expect((await w.call('POST', '/recipes', { json: recipeBody() })).status).toBe(401);
    expect((await w.call('PUT', '/profile', { json: PROFILE })).status).toBe(401);
    expect(w.store.partitionIsEmpty(ALICE)).toBe(true);
    const exported = await w.call('GET', '/export');
    expect(exported.status).toBe(200);
    expect((exported.result.body ?? '').split('\r\n')).toHaveLength(2);
  });

  describe('a failure at any step is 500, and the retry finishes the deletion', () => {
    it.each([
      ['listing versions', (w: World) => (w.photos.failWith = (c) => (c.name === 'ListObjectVersions' ? awsError('SlowDown') : undefined))],
      ['deleting a version', (w: World) => (w.photos.failWith = (c) => (c.name === 'DeleteObject' ? awsError('InternalError') : undefined))],
      ['writing the log', (w: World) => (w.log.failWith = () => awsError('AccessDenied'))],
      ['deleting the Cognito user', (w: World) => (w.pool.failWith = awsError('TooManyRequestsException'))],
      [
        'deleting the coach session records',
        (w: World) => {
          w.review.failNext = true;
        },
      ],
      [
        'emptying the partition',
        (w: World) => {
          const original = w.store.deleteUserPartition.bind(w.store);
          let calls = 0;
          w.store.deleteUserPartition = (user) => (++calls === 1 ? Promise.reject(Object.assign(new Error('x'), { name: 'DeletionIncompleteError' })) : original(user));
        },
      ],
    ])('%s', async (_step, breakIt) => {
      const w = world();
      await populate(w);
      breakIt(w);
      expect(await w.del()).toBe(500);
      expect(w.logs.at(-1)?.status).toBe(500);
      expect(typeof w.logs.at(-1)?.error).toBe('string');
      // Writes are already refused after the failure.
      expect((await w.call('POST', '/recipes', { json: recipeBody() })).status).toBe(401);
      w.photos.failWith = undefined;
      w.log.failWith = undefined;
      w.pool.failWith = undefined;
      expect(await w.del()).toBe(204);
      expect(w.store.partitionIsEmpty(ALICE)).toBe(true);
      expect(w.photos.keys()).toEqual([`labels/${PHOTO_BOB}.jpg`, `labels/${PHOTO_UNVERIFIED}.jpg.bak`, `labels/${PHOTO_VERIFIED}.jpg`].sort());
      const entries = logEntries(w);
      expect(entries).toHaveLength(1);
      // The photo ids survive a first attempt that already deleted the user-side items: they are on the tombstone.
      expect(entries[0]?.photo_ids).toEqual([PHOTO_UNVERIFIED, PHOTO_REJECTED, PHOTO_PENDING].sort());
      expect(w.pool.users.has(USERNAME)).toBe(false);
      // The feedback of the user is gone after the retry, Bob's is not, and no log entry holds a message (M4-T15).
      expect([...w.store.feedbackItems.values()].map((item) => item.message)).toEqual([BOB_FEEDBACK]);
      expect(w.store.feedbackCounters.size).toBe(1);
      expect(w.log.keys().map((key) => w.log.objects.get(key)?.map((v) => v.body).join('')).join('')).not.toContain(ALICE_FEEDBACK);
    });

    it('a photo recorded by the first attempt is deleted in full on retry even if its bean was verified in between', async () => {
      const w = world();
      await populate(w);
      w.photos.failWith = (c) => (c.name === 'ListObjectVersions' ? awsError('SlowDown') : undefined);
      expect(await w.del()).toBe(500);
      w.store.catalogue.set(BEAN, bean(BEAN, 'verified'));
      w.photos.failWith = undefined;
      expect(await w.del()).toBe(204);
      expect(w.photos.objects.get(`labels/${PHOTO_UNVERIFIED}.jpg`)).toEqual([]);
      expect(w.store.beanPhotos.has(id(beanLabelPhotoKey(BEAN, PHOTO_UNVERIFIED)))).toBe(false);
    });
  });

  it('keeps the earlier tombstone on a retry, moving only its expiry forward; an expired one is replaced', async () => {
    const w = world();
    await populate(w);
    w.pool.failWith = awsError('InternalErrorException');
    expect(await w.del()).toBe(500);
    const first = { ...w.store.tombstones.get(userPk(ALICE)) };
    w.store.now = new Date(w.store.now.getTime() + 30 * 60 * 1000);
    w.pool.failWith = undefined;
    expect(await w.del()).toBe(204);
    const second = w.store.tombstones.get(userPk(ALICE));
    expect(second?.deletedAt).toBe(first.deletedAt);
    expect(second?.expiresAt).toBe((first.expiresAt ?? 0) + 30 * 60);
    expect(logEntries(w)[0]?.deleted_at).toBe(first.deletedAt);
  });

  it.each([
    ['photos', 'PhotoBucketNotConfigured'],
    ['deletionLog', 'DeletionLogNotConfigured'],
    ['users', 'UserPoolNotConfigured'],
  ] as const)('without %s it is 500 %s before anything changes; other routes keep working', async (part, code) => {
    const w = world({ config: { [part]: null } });
    await populate(w);
    expect(await w.del()).toBe(500);
    expect(w.logs.at(-1)).toEqual({ operation: 'deleteAccount', status: 500, request_id: 'request-1', error: code, fingerprint: (expect.stringMatching(/^[0-9a-f]{8}$/) as string) });
    expect(w.journal).toEqual([]);
    expect(w.store.tombstones.size).toBe(0);
    expect((await w.call('POST', '/recipes', { json: recipeBody() })).status).toBe(201);
  });

  it('removes the caller’s coach ratings and their counter, and nobody else’s (ADR 0117)', async () => {
    const w = world();
    await populate(w);
    const rating = { vocabularyVersion: 5, surface: 'shop', rating: 'not_helpful', reason: 'Too vague', modelId: 'eu.test-model' };
    await w.store.createCoachRating(ALICE, rating, 10);
    await w.store.createCoachRating(verifiedUserId(BOB_SUB), rating, 10);
    expect((await w.call('DELETE', '/account', { username: USERNAME })).status).toBe(204);
    const bob = userPk(verifiedUserId(BOB_SUB));
    expect([...w.store.coachRatingItems.keys()].map((key) => key.split('|')[0])).toEqual([bob]);
    expect([...w.store.coachRatingCounters.keys()].map((key) => key.split('|')[0])).toEqual([bob]);
  });

  it('without accountDeletion at all it is 500 too', async () => {
    const h = harness();
    expect((await h.call('DELETE', '/account', { username: USERNAME })).status).toBe(500);
    expect(h.store.calls).toEqual([]);
  });

  it('a token without a valid username claim is 500 UsernameMissing before anything changes', async () => {
    const w = world();
    await populate(w);
    for (const request of [{ username: undefined }, { username: 'a b' }, { username: '' }] as RequestOptions[]) {
      const response = await w.call('DELETE', '/account', request);
      expect(response.status).toBe(500);
      expect(w.logs.at(-1)?.error).toBe('UsernameMissing');
    }
    expect(w.journal).toEqual([]);
    expect(w.pool.users.has(USERNAME)).toBe(true);
  });

  it('no token is 401; a query or a body is 400; nothing changes', async () => {
    const w = world();
    await populate(w);
    expect(await w.del({ sub: null })).toBe(401);
    expect(await w.del({ query: 'sub=x' })).toBe(400);
    expect(await w.del({ json: { sub: BOB_SUB } })).toBe(400);
    expect(w.journal).toEqual([]);
  });

  it('the user id and username come from the token only: a planted id deletes nothing of Bob', async () => {
    const w = world();
    await populate(w);
    expect(await w.del({ headers: { 'x-user-id': BOB_SUB, 'x-username': BOB_USERNAME } })).toBe(204);
    expect(w.store.partitionIsEmpty(BOB)).toBe(false);
    expect(w.pool.users.has(BOB_USERNAME)).toBe(true);
    expect(w.store.beanPhotos.has(id(beanLabelPhotoKey(BEAN, PHOTO_BOB)))).toBe(true);
  });

  it('a caller with nothing is 204 and logs an entry without photos', async () => {
    const w = world();
    expect(await w.del()).toBe(204);
    expect(logEntries(w)).toEqual([{ sub: ALICE_SUB, photo_ids: [], deleted_at: '2026-11-25T12:00:00.000Z' }]);
    expect(w.photos.sent).toEqual([]);
  });

  it('logs fixed codes only: never the sub, the username, an id, a key, a bucket, a pool or a count', async () => {
    const w = world();
    await populate(w);
    const start = w.logs.length;
    w.pool.failWith = awsError('InternalErrorException');
    await w.del();
    w.pool.failWith = undefined;
    await w.del();
    await w.del({ username: 'a b' });
    await w.call('GET', '/export');
    await w.call('GET', '/profile');
    await w.call('PUT', '/profile', { json: PROFILE });
    const text = JSON.stringify(w.logs);
    for (const leaked of [
      ALICE_FEEDBACK,
      BOB_FEEDBACK,
      ALICE_SUB,
      BOB_SUB,
      USERNAME,
      'SignInWithApple',
      PHOTO_UNVERIFIED,
      PHOTO_VERIFIED,
      PHOTO_REJECTED,
      PHOTO_PENDING,
      BEAN,
      VERIFIED_BEAN,
      PHOTO_BUCKET,
      LOG_BUCKET,
      POOL,
      'cupmark-',
      'labels/',
      'uploads/',
      'entries/',
      'DELETED#',
      'USER#',
      'eu-central-1',
    ]) {
      expect(text).not.toContain(leaked);
    }
    for (const entry of w.logs) {
      expect(Object.keys(entry).every((key) => ['operation', 'status', 'request_id', 'error', 'fingerprint'].includes(key))).toBe(true);
      for (const value of Object.values(entry)) if (typeof value === 'string') expect(value).toMatch(/^[A-Za-z0-9_-]*$/);
    }
    expect(w.logs.slice(start).map((entry) => [entry.operation, entry.status, entry.error])).toEqual([
      ['deleteAccount', 500, 'InternalErrorException'],
      ['deleteAccount', 204, undefined],
      ['deleteAccount', 500, 'UsernameMissing'],
      ['exportData', 200, undefined],
      ['getProfile', 404, undefined],
      ['putProfile', 401, 'AccountDeletedError'],
    ]);
  });
});

describe('a label photo completion that races DELETE /account (M1-T6 review)', () => {
  /** Alice has a pending upload with its raw file in the bucket. */
  function racing(): World {
    const w = world();
    w.store.pendingPhotos.set(id(pendingLabelPhotoKey(ALICE, PHOTO_PENDING)), { beanId: BEAN, expiresAt: 2_000_000_000 });
    w.photos.put(`uploads/${PHOTO_PENDING}.jpg`, 'raw');
    return w;
  }
  const complete = (w: World): ReturnType<World['call']> => w.call('POST', `/label_photos/${PHOTO_PENDING}/complete`);
  const leftovers = (w: World): string[] => w.photos.keys().filter((key) => key.includes(PHOTO_PENDING));

  it('the deletion runs between the tombstone check and the S3 write: the late copy is deleted, 401', async () => {
    const w = racing();
    let deletion = 0;
    w.labels.beforePut = async () => {
      // The whole deletion: it finds labels/<id>.jpg not there yet, deletes the upload, empties the partition.
      deletion = await w.del();
    };
    const response = await complete(w);
    expect(deletion).toBe(204);
    expect(response.status).toBe(401);
    expect(w.logs.at(-1)).toEqual({ operation: 'completeLabelPhoto', status: 401, request_id: 'request-1', error: 'AccountDeletedError', reason: 'label_deleted' });
    expect(leftovers(w)).toEqual([]);
    expect(w.store.partitionIsEmpty(ALICE)).toBe(true);
    // The copy was deleted by the completion, after the deletion had finished (Cognito is its last step).
    const labelDeletes = w.journal.flatMap((entry, index) => (entry === 'photos:DeleteObject' ? [index] : []));
    expect(labelDeletes.at(-1) ?? -1).toBeGreaterThan(w.journal.indexOf('cognito:AdminDeleteUser'));
  });

  it('any transaction failure while the tombstone is in force cleans up too', async () => {
    const w = racing();
    w.labels.beforePut = () => {
      w.store.tombstones.set(userPk(ALICE), { deletedAt: 'x', expiresAt: 2_000_000_000, photoIds: new Set(), logged: false });
      return Promise.resolve();
    };
    w.store.failComplete = Object.assign(new Error('gone'), { name: 'ItemNotFoundError' });
    const response = await complete(w);
    expect(response.status).toBe(401);
    expect(leftovers(w)).toEqual([]);
  });

  it('a cleanup that fails is 500, records the id on the tombstone, and the retry of the completion deletes the copy', async () => {
    const w = racing();
    w.labels.beforePut = async () => {
      expect(await w.del()).toBe(204);
      w.photos.failWith = (c) => (c.name === 'DeleteObject' ? awsError('InternalError') : undefined);
    };
    const response = await complete(w);
    expect(response.status).toBe(500);
    expect(w.logs.at(-1)).toMatchObject({ operation: 'completeLabelPhoto', status: 500, error: 'LabelCleanupFailed', reason: 'label_cleanup_failed' });
    expect(w.store.tombstones.get(userPk(ALICE))?.photoIds.has(PHOTO_PENDING)).toBe(true);
    expect(leftovers(w)).toEqual([`labels/${PHOTO_PENDING}.jpg`]);
    w.photos.failWith = undefined;
    w.labels.beforePut = undefined;
    const retried = await complete(w);
    expect(retried.status).toBe(401);
    expect(w.logs.at(-1)?.reason).toBe('label_deleted');
    expect(leftovers(w)).toEqual([]);
  });

  it('or the retry of DELETE /account deletes it', async () => {
    const w = racing();
    w.labels.beforePut = async () => {
      expect(await w.del()).toBe(204);
      w.photos.failWith = (c) => (c.name === 'DeleteObject' ? awsError('InternalError') : undefined);
    };
    expect((await complete(w)).status).toBe(500);
    w.photos.failWith = undefined;
    expect(await w.del()).toBe(204);
    expect(leftovers(w)).toEqual([]);
  });

  it('a tombstone that does not list the photo is a plain 401 with no S3 call (another user’s photo id is never deleted)', async () => {
    const w = world();
    w.photos.put(`labels/${PHOTO_BOB}.jpg`, 'bob');
    w.store.tombstones.set(userPk(ALICE), { deletedAt: 'x', expiresAt: 2_000_000_000, photoIds: new Set([PHOTO_PENDING]), logged: true });
    const response = await w.call('POST', `/label_photos/${PHOTO_BOB}/complete`);
    expect(response.status).toBe(401);
    expect(w.photos.sent).toEqual([]);
    expect(w.photos.keys()).toEqual([`labels/${PHOTO_BOB}.jpg`]);
  });
});

describe('DELETE /account of a trusted contributor (ADR 0069 point 8)', () => {
  const photoObjects = (w: ReturnType<typeof accountWorld>, photoId: string): string[] => w.bucket.keys().filter((key) => key.includes(photoId));

  it('deletes the code, role, consent, every submission and every version of their photos, and logs the ids', async () => {
    const w = accountWorld();
    const pending = await w.contribute({ name: 'Guji' });
    const decided = await w.contribute({ name: 'Huila' });
    // Decided, its photo deletion failed: the submission names no photo any more, the account's pointer still does.
    const meta = w.table.get(`CONTRIBUTION#${decided.contributionId}`, 'META') as Record<string, unknown>;
    w.table.put({ ...meta, state: 'accepted', photoIds: [], gsi1pk: 'REVIEW#CONTRIBUTION#accepted' });
    // What stays: the published entry and the picture copied from a photo; neither names the account.
    w.table.put({ pk: 'CURATED_ENTRIES', sk: '01JDQ8Z6V3W4X5Y6Z7A8B9C0DF', name: 'Guji' });
    w.bucket.put('catalogue/01JDQ8Z6V3W4X5Y6Z7A8B9C0DF.jpg');
    const bob = await w.contribute({ name: 'Kenya' }, BOB_SUB);

    expect((await w.call('DELETE', '/account')).status).toBe(204);

    for (const item of [pending, decided]) {
      expect(w.table.keys(`CONTRIBUTION#${item.contributionId}`)).toEqual([]);
      expect(photoObjects(w, item.photoId)).toEqual([]);
    }
    expect(w.table.keys(`USER#${ALICE_SUB}`)).toEqual([]);
    expect(w.table.get(`CONTRIBUTOR#${pending.code}`, 'META')).toBeUndefined();
    expect(w.table.keys('CURATED_ENTRIES')).toHaveLength(1);
    expect(w.bucket.keys()).toContain('catalogue/01JDQ8Z6V3W4X5Y6Z7A8B9C0DF.jpg');
    // Another contributor keeps everything.
    expect(w.table.keys(`CONTRIBUTION#${bob.contributionId}`)).toHaveLength(2);
    expect(photoObjects(w, bob.photoId)).toHaveLength(2);
    expect(w.log).toEqual([expect.objectContaining({ sub: ALICE_SUB, photo_ids: [pending.photoId, decided.photoId].sort(), contribution_ids: [pending.contributionId, decided.contributionId].sort(), contributor_code: pending.code })]);
    expect((await w.call('DELETE', '/account')).status).toBe(204);
    expect(w.log).toHaveLength(1);
  });

  it('finishes on the repeat after a failure at the photos, and still logs every id', async () => {
    const w = accountWorld();
    const one = await w.contribute({ name: 'Guji' });
    const two = await w.contribute({ name: 'Huila' });
    let deletes = 0;
    w.bucket.failWith = (command) => (command.name === 'DeleteObject' && ++deletes === 5 ? new Error('s3 is down') : undefined);
    expect((await w.call('DELETE', '/account')).status).toBe(500);
    expect(w.log).toEqual([]);
    w.bucket.failWith = undefined;
    expect((await w.call('DELETE', '/account')).status).toBe(204);
    expect(w.table.keys('CONTRIBUT')).toEqual([]);
    expect(photoObjects(w, one.photoId)).toEqual([]);
    expect(photoObjects(w, two.photoId)).toEqual([]);
    expect(w.log).toEqual([expect.objectContaining({ photo_ids: [one.photoId, two.photoId].sort(), contribution_ids: [one.contributionId, two.contributionId].sort(), contributor_code: one.code })]);
  });

  it('logs the contributor code of a contributor without submissions, and none for an account without a code', async () => {
    const w = accountWorld();
    const { contributor_code: code } = JSON.parse((await w.call('GET', '/contributor')).body) as { contributor_code: string };
    expect((await w.call('DELETE', '/account')).status).toBe(204);
    expect((await w.call('DELETE', '/account', { sub: BOB_SUB })).status).toBe(204);
    expect(w.log[0]).toMatchObject({ sub: ALICE_SUB, contributor_code: code });
    expect(w.log[0]).not.toHaveProperty('contribution_ids');
    expect(w.log[1]).not.toHaveProperty('contributor_code');
    expect(w.table.get(`CONTRIBUTOR#${code}`, 'META')).toBeUndefined();
  });

  it('keeps the code for the log when the log write failed after the partition was deleted', async () => {
    const w = accountWorld();
    const one = await w.contribute({ name: 'Guji' });
    let failures = 1;
    const append = w.log.push.bind(w.log);
    w.log.push = (...entries) => {
      if (failures-- > 0) throw new Error('log is down');
      return append(...entries);
    };
    expect((await w.call('DELETE', '/account')).status).toBe(500);
    expect(w.table.keys(`USER#${ALICE_SUB}`)).toEqual([]);
    expect((await w.call('DELETE', '/account')).status).toBe(204);
    expect([...w.log]).toEqual([expect.objectContaining({ contribution_ids: [one.contributionId], contributor_code: one.code })]);
  });
});
