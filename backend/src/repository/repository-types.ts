// Public types and constants of the repository (split out of repository.ts, M19-T36). repository.ts re-exports them.
import type { DynamoDBDocumentClient } from '@aws-sdk/lib-dynamodb';
import type { Barcode, Bean, BeanAttributes, Brew, OpenFoodFactsProduct, Profile, Recipe, ShelfEntry, VocabularyVersion } from '../generated/contract.ts';

export interface RepositoryOptions {
  readonly client: DynamoDBDocumentClient;
  readonly tableName: string;
  /** Clock, for tests. */
  readonly now?: () => Date;
  /** Id generator, for tests. Must return a contract `Id` (ULID). */
  readonly newId?: (now: Date) => string;
  /** Wait before retrying unprocessed batch deletes, for tests. Default: setTimeout. */
  readonly sleep?: (ms: number) => Promise<void>;
  /** A new coach review key, for tests. Must return a random (version 4) UUID. Default: randomUUID. */
  readonly newReviewKey?: () => string;
  /** ADR 0103: how brews are written, `v1` (default) or `v2`. Every read uses both layouts whatever this is. */
  readonly brewKeyLayout?: BrewKeyLayout;
}

/** ADR 0103: `v1` is `BREW#<brewedAt>#<id>` plus a pointer item, `v2` is `BREW#<id>`. */
export type BrewKeyLayout = 'v1' | 'v2';

export interface ListOptions {
  /** 1 to 100, default 50 (contracts/openapi.yaml, `LimitQuery`). */
  readonly limit?: number;
  readonly cursor?: string;
}

export interface Page<T> {
  readonly items: T[];
  readonly nextCursor?: string;
}

/**
 * `draft` is a bean an admin made for a curated entry that is not published yet (M8-T8; ADR 0069 point 1): like a rejected
 * bean it is answered 404 and takes no new shelf entry, until the first publish makes it `verified`.
 */
export type BeanStatus = 'unverified' | 'verified' | 'rejected' | 'draft';

/** The catalogue coffee reference of a bean made from one (M7-T23; ADR 0053 point 6): our ids only. */
export interface BeanCatalogueCoffeeRef {
  readonly catalogueCoffeeId: string;
  /** Our id of the coffee's roaster (`roaster_link`, `link_source: catalogue`); undefined when CoffeeDB named none. */
  readonly roasterId: string | undefined;
}

export interface BeanRecord {
  /** The stored bean. `catalogue_coffee` and `roaster` are joined by the API at read time, never stored here. */
  readonly bean: Bean;
  readonly status: BeanStatus;
  /** Fixed-width UTC (`toISOString()`). */
  readonly createdAt: string;
  /** Present only for a bean made from a catalogue coffee. */
  readonly catalogueCoffee?: BeanCatalogueCoffeeRef;
}

export interface NewBean {
  readonly vocabularyVersion: VocabularyVersion;
  readonly barcode?: Barcode;
  readonly openFoodFactsMatch: boolean;
  /** The Open Food Facts group, copied from the server's cache (M1-T4b). Only with `openFoodFactsMatch`. */
  readonly openFoodFacts?: OpenFoodFactsProduct;
  readonly pickedAttributes: BeanAttributes;
  /**
   * A bean from a catalogue coffee (M7-T23). Not with a barcode. `keptRecord`
   * is the kept `CDB#` item as the CoffeeDB store builds it
   * (coffeedb-store.ts, keptCoffeeItem); it is written in the same
   * transaction, unconditionally, and this module never looks inside it.
   */
  readonly catalogueCoffee?: BeanCatalogueCoffeeRef & { readonly keptRecord: Readonly<Record<string, unknown>> };
}

/**
 * The server's cached Open Food Facts result for a barcode (`BARCODE#<ean>` /
 * `OFF`): a hit with the cleaned text, or a miss that has not expired yet.
 */
export type OpenFoodFactsCacheEntry =
  | { readonly kind: 'hit'; readonly product: OpenFoodFactsProduct }
  | { readonly kind: 'miss' };

/** How long a cached miss stands before the barcode is fetched again (docs/05, Barcode lookup). */
export const OPEN_FOOD_FACTS_MISS_TTL_SECONDS = 30 * 24 * 60 * 60;
/** A daily lookup counter expires this long after the start of its UTC day (so 24 to 48 hours after its last use). */
export const LOOKUP_COUNTER_TTL_SECONDS = 2 * 24 * 60 * 60;
/** A write rate counter expires this long after the start of its UTC minute (M19-T28). */
export const WRITE_RATE_TTL_SECONDS = 180;

/** A deletion record of the change cursor lives this long (ADR 0101); the table's TTL deletes it, up to two days later. */
export const SYNC_DELETED_TTL_SECONDS = 30 * 24 * 60 * 60;
/** A cursor older than this is `full_resync`: 28 days, two days less than the records live, because TTL deletion is lazy. */
export const SYNC_RESYNC_WINDOW_MS = 28 * 24 * 60 * 60 * 1000;
/** A new cursor is made this far before the pull started, so a write that was assigned its time before the pull and committed after it is still seen next time. A repeat is harmless: the app upserts by id. */
export const SYNC_OVERLAP_MS = 2 * 60 * 1000;
/** The change marker is trusted only this much beyond the cursor, because two concurrent writes may leave the earlier time in it. */
export const SYNC_MARKER_SLACK_MS = 60 * 1000;
/** Deleted ids in one page (contract: at most 100). */
export const SYNC_DELETED_PAGE = 100;
/** An Idempotency-Key and its first result are kept this long. */
export const IDEMPOTENCY_TTL_SECONDS = 24 * 60 * 60;

/** Feedback items expire this many calendar months after their timestamp (ADR 0043; the deletion is the table's TTL). */
export const FEEDBACK_RETENTION_MONTHS = 12;

/** Coach ratings expire this many calendar months after the start of their day (ADR 0117; the table's TTL deletes them). */
export const COACH_RATING_RETENTION_MONTHS = 12;

/** What `createCoachRating` stores. The reason is already trimmed and checked by the API. */
export interface NewCoachRating {
  readonly vocabularyVersion: number;
  readonly surface: string;
  readonly rating: string;
  readonly method?: string | undefined;
  readonly reason?: string | undefined;
  /** The model the coach is set to, added by the server. */
  readonly modelId: string;
}

/** Placement counter items expire this many calendar months after the end of their day (ADR 0046 default; the deletion is the table's TTL). */
export const PLACEMENT_COUNTER_RETENTION_MONTHS = 24;
/** Transactions tried in total for one placement batch that meets concurrent counter writes (M19-T24); a wait with jitter between them. */
export const PLACEMENT_WRITE_ATTEMPTS = 12;

/** What `createFeedback` stores. The message is already trimmed and checked by the API. */
export interface NewFeedback {
  readonly vocabularyVersion: number;
  readonly topic: string;
  readonly satisfaction?: number | undefined;
  readonly appVersion: string;
  readonly message: string;
}

/** Item types, stored in the `type` attribute so readers (the nightly rebuild, the exports, the admin routes) can tell items apart. */
export const ITEM_TYPE = {
  profile: 'PROFILE',
  shelfEntry: 'SHELF',
  brew: 'BREW',
  brewRef: 'BREW_REF',
  ratedMarker: 'RATED_MARKER',
  recipe: 'RECIPE',
  bean: 'BEAN',
  barcode: 'BARCODE',
  catalogueCoffee: 'CATCOFFEE',
  openFoodFactsCache: 'OFF_CACHE',
  lookupCounter: 'LOOKUPS',
  labelPhotoPending: 'PHOTO_PENDING',
  labelPhoto: 'LABEL_PHOTO',
  beanLabelPhoto: 'BEAN_LABEL_PHOTO',
  labelPhotoCount: 'BEAN_PHOTOS',
  labelPhotoUploads: 'PHOTO_UPLOADS',
  feedback: 'FEEDBACK',
  feedbackDaily: 'FEEDBACK_DAILY',
  coachRating: 'COACH_RATING',
  coachRatingDaily: 'COACH_RATING_DAILY',
  placementCounter: 'PLACEMENT_COUNTER',
  placementCap: 'PLACEMENT_CAP',
  writeRate: 'WRITE_RATE',
  syncMarker: 'SYNC_MARKER',
  syncDeleted: 'SYNC_DELETED',
  idempotency: 'IDEMPOTENCY',
  placementRegistry: 'PLACEMENT_REGISTRY',
  tombstone: 'ACCOUNT_TOMBSTONE',
  curatedMaker: 'CURATED_MAKER',
  curatedEntry: 'CURATED_ENTRY',
  contribution: 'CONTRIBUTION',
  contributionPhoto: 'CONTRIBUTION_PHOTO',
} as const;

/**
 * How long a tombstone stays in force after the last DELETE /account call:
 * longer than any access token issued before the deletion can live (60
 * minutes; docs/05, Security). ADR 0017, Addendum.
 */
export const TOMBSTONE_TTL_SECONDS = 2 * 60 * 60;

/** BatchGetItem takes at most 100 keys. */
export const CURATED_REVISION_BATCH = 100;
/** Requests of one batch of curated revisions, the first one included, before the read fails (ADR 0069 point 7). */
export const CURATED_REVISION_ATTEMPTS = 8;

/** BatchWriteItem takes at most 25 requests. */
export const BATCH_WRITE_SIZE = 25;
/**
 * Batches of deletes in flight at once. About 26,000 items (13,000 brews, the
 * export limit) are 1,040 batches; at 8 at a time and 20 to 40 ms each that is
 * about 3 to 5 s, inside the 10 s timeout (backend/README.md, Account deletion).
 */
export const BATCH_WRITE_CONCURRENCY = 8;
/** Attempts of one batch of deletes, the first one included, before unprocessed items fail the deletion. */
export const BATCH_WRITE_ATTEMPTS = 8;

/** The account tombstone (`DELETED#<sub>` / `META`), as account deletion uses it. */
export interface AccountTombstone {
  /** When the deletion that this tombstone belongs to began; fixed-width UTC. */
  readonly deletedAt: string;
  /** Photo ids whose label photo was deleted in full (D10), recorded before any of it was deleted. */
  readonly photoIds: readonly string[];
  /** True once the deletion log entry for this tombstone was written. */
  readonly logged: boolean;
}

/** A completed label photo of the caller (the user-side `PHOTO#` item). */
export interface LabelPhoto {
  readonly photoId: string;
  readonly beanId: string;
}

/** What account deletion must handle in S3 for a caller: completed and pending label photos. */
export interface AccountPhotos {
  readonly photos: readonly LabelPhoto[];
  readonly pendingPhotoIds: readonly string[];
}

/** The caller's contributor state as the export needs it (ADR 0069 point 8). */
export interface ExportContributor {
  readonly contributorCode: string;
  readonly contributor: boolean;
  readonly publicationConsent: boolean;
  readonly roleGrantedAt?: string | undefined;
  readonly consentGivenAt?: string | undefined;
}

/** One kept submission of the caller: what they sent, and the photos still stored. */
export interface ExportContribution {
  readonly contributionId: string;
  readonly state: string;
  readonly createdAt: string;
  readonly vocabularyVersion: number;
  readonly beanId?: string | undefined;
  readonly barcode?: string | undefined;
  readonly name?: string | undefined;
  readonly maker?: string | undefined;
  readonly makerId?: string | undefined;
  readonly attributes: Readonly<Record<string, string | undefined>>;
  readonly photoIds: readonly string[];
}

/** One of the caller's own feedback messages as the export needs it (the app version is not exported). */
export interface ExportFeedback {
  readonly createdAt: string;
  readonly topic: string;
  readonly satisfaction?: number;
  readonly message: string;
}

/** One of the caller's own coach ratings as the export needs it (the model id is not exported). */
export interface ExportCoachRating {
  readonly day: string;
  readonly vocabularyVersion: number;
  readonly surface: string;
  readonly rating: string;
  readonly method?: string;
  readonly reason?: string;
}

/** Every exported item of a caller (GET /export), each kind sorted by ascending id (feedback by ascending creation time, then storage order). */
export interface ExportItems {
  readonly profile?: Profile;
  readonly shelfEntries: readonly ShelfEntry[];
  readonly brews: readonly Brew[];
  readonly recipes: readonly Recipe[];
  readonly labelPhotos: readonly LabelPhoto[];
  readonly feedback: readonly ExportFeedback[];
  readonly coachRatings: readonly ExportCoachRating[];
  readonly contributor?: ExportContributor | undefined;
  readonly contributions?: readonly ExportContribution[] | undefined;
}

/** Completed label photos per user and bean (docs/04 F1 step 4; ADR 0016). */
export const LABEL_PHOTOS_PER_BEAN = 3;
/** A pending label photo upload expires this long after it was started; the presigned POST itself lasts 10 minutes. */
export const PENDING_LABEL_PHOTO_TTL_SECONDS = 24 * 60 * 60;

/** A label photo upload the caller started and has not completed. */
export interface PendingLabelPhoto {
  readonly photoId: string;
  readonly beanId: string;
}

/** The optional consent flags a profile write keeps when it leaves them out (ADR 0078; older app builds do not send them). */
export const KEPT_CONSENT_FLAGS = ['ai_coach', 'coach_review', 'sharing_opt_out'] as const;
