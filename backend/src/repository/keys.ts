// Every key format of the data model (docs/05-system-design.md, Data model, and
// ADR 0010). Builders validate each part before it goes into a key: ids must be
// ULIDs, barcodes digits, methods and other facet values vocabulary ids, dates
// real dates. A bad part throws InvalidKeyError and is never interpolated, so no
// input can add a `#` or name another partition.
//
// User-scoped keys take a `UserId`, which only `userIdFromEvent` can make.
import type { z } from 'zod';
import { UserId, isCognitoSub } from '../auth/user-id.ts';
import {
  BarcodeSchema,
  CalendarDateSchema,
  IdSchema,
  MethodSchema,
  OriginSchema,
  PriceBandSchema,
  ProcessSchema,
  RoastLevelSchema,
  TimestampSchema,
} from '../generated/contract.ts';
import type { Method, Origin, PriceBand, Process, RoastLevel } from '../generated/contract.ts';
import { InvalidKeyError } from './errors.ts';

export interface Key {
  readonly pk: string;
  readonly sk: string;
}

/** The sparse review-queue index attributes of an unverified bean. */
export interface ReviewQueueKey {
  readonly gsi1pk: string;
  readonly gsi1sk: string;
}

export const PREFIX = {
  user: 'USER#',
  shelf: 'SHELF#',
  brew: 'BREW#',
  brewRef: 'BREWID#',
  /** `RATED#<beanId>`: the give-to-get marker, under the user's partition. */
  rated: 'RATED#',
  recipe: 'RECIPE#',
  bean: 'BEAN#',
  barcode: 'BARCODE#',
  /** The pointer from a catalogue coffee (our id) to its one bean. Our ids only, nothing from CoffeeDB. */
  catalogueCoffee: 'CATCOFFEE#',
  aggregate: 'AGG#',
  aggregateMethod: 'AGG#METHOD#',
  aggregateTop: 'AGG#TOP#',
  ranking: 'RANK#',
  lookups: 'LOOKUPS#',
  labelPhoto: 'PHOTO#',
  labelPhotoPending: 'PHOTO_PENDING#',
  labelPhotoCount: 'BEANPHOTOS#',
  labelPhotoUploads: 'PHOTO_UPLOADS#',
  deletedAccount: 'DELETED#',
  feedback: 'FEEDBACK#',
  feedbackDaily: 'FEEDBACK_DAILY#',
  /** `COACH_RATING#<ratingId>`: one coach rating of the caller, with the optional typed reason; TTL. */
  coachRating: 'COACH_RATING#',
  coachRatingDaily: 'COACH_RATING_DAILY#',
  placementCounter: 'PLACEMENT#',
  placementDay: 'DAY#',
  placementCap: 'PLACEMENT_CAP#',
  /** `WRITE_RATE#<YYYY-MM-DDTHH:MM>`: the caller's write requests in that UTC minute. */
  writeRate: 'WRITE_RATE#',
  /** `SYNC#<list>`: when the caller last changed that list (shelf, brews, recipes), for the change cursor (ADR 0101). */
  syncMarker: 'SYNC#',
  /** `SYNC_DELETED#<list>#<UTC time>#<id>`: the id of a deleted shelf entry, brew or recipe, for the change cursor; TTL. */
  syncDeleted: 'SYNC_DELETED#',
  /** `IDEM#<route>#<key>`: an Idempotency-Key the caller used on a create, 24 hours (ADR 0101). */
  idempotency: 'IDEM#',
  config: 'CONFIG#',
  appleTransaction: 'APPLE_TX#',
  appleNotification: 'APPLE_NOTIF#',
  /** The beans the operator hid or blocked. */
  moderatedBeans: 'MODERATED_BEANS',
  /** The operator's pending confirmations, one per dry run (only the admin write repository). */
  adminConfirmation: 'ADMIN_CONFIRM#',
  /** A decision record that a later operator write closed (confirmed, rejected or overridden): at most one such write. */
  adminClosed: 'ADMIN_CLOSED#',
  /** One marker per rules proposal already made for a bean, so a second run writes nothing new. */
  validationMark: 'VALIDATION_MARK#',
  audit: 'AUDIT#',
  auditSubject: 'AUDIT_SUBJECT#',
  auditOnce: 'AUDIT_ONCE#',
  /** Every item that holds anything from CoffeeDB, and the lookup's shared limits (ADR 0053 point 2, ADR 0067). */
  coffeeDb: 'CDB#',
  coffeeDbLookups: 'CDB_LOOKUPS#',
  /** The caller's picture copies made that UTC day, apart from the CoffeeDB lookups. */
  pictureDaily: 'PICTURE_DAILY#',
  /** The caller's Highlight look reports sent that UTC day, a count only. */
  lookReportDaily: 'LOOK_REPORT_DAILY#',
  /** The operator's shop visits, one item each in one partition (ADR 0088). */
  captureVisits: 'CAPTURE_VISITS',
  /** A visit's partition: its bags and their photos. */
  captureVisit: 'VISIT#',
  /** The pointer from a bag's id to its visit. */
  capturePointer: 'CAPTURE#',
  /** One analysis run and its bags (ADR 0088 points 9 to 13). */
  analysisRun: 'ANALYSIS_RUN#',
  /** The dry run's confirmation of an analysis, one per dry run; apart from the operator writes' confirmations. */
  analysisConfirmation: 'ANALYSIS_CONFIRM#',
  /** The month's analysis spend counter, one item per UTC month and stage. */
  analysisSpend: 'ANALYSIS_SPEND#',
  /** The capture analysis proposals, one partition, newest first. */
  captureProposals: 'CAPTURE_PROPOSALS',
  /** The name and maker text of one proposal, an item of its own so that its shorter TTL deletes it (ADR 0088 point 12). */
  captureProposalText: 'CAPTURE_PROPOSAL_TEXT#',
  /** The curated makers and the curated entry drafts, one partition each (ADR 0069). Our ids and the admins' typed text only. */
  curatedMakers: 'CURATED_MAKERS',
  curatedEntries: 'CURATED_ENTRIES',
  /** The operator's editorial lists, drafts and published, one partition (ADR 0083 point j). Operator text and bean ids; no user. */
  editorialLists: 'EDITORIAL_LISTS',
  /** The deals of the daily Awin scan and, apart from them, the removed ones (ADR 0121). No user in it. */
  awinDeals: 'AWIN_DEALS',
  /** The directory of all coffees for the admin list (ADR 0118 point 5). */
  adminCoffees: 'ADMIN_COFFEES',
  /** One trusted contributor's submission and its photo records (ADR 0069 point 5). */
  contribution: 'CONTRIBUTION#',
  /** `CONTRIBUTOR#<code>`: whose contributor code this is (ADR 0069 point 4), for the admins' exact lookup. */
  contributorCode: 'CONTRIBUTOR#',
  /** One method's tutorial: its published item, its draft and a copy of every published revision (ADR 0092 point 2). */
  tutorial: 'TUTORIAL#',
  /** The one global revision counter of the published tutorials. */
  tutorials: 'TUTORIALS',
  /** The reverse pointer from a tutorial picture id to the revision that first published it. */
  tutorialPicture: 'TUTORIAL_PICTURE#',
  /** The upload target issued for one tutorial photo. */
  tutorialUpload: 'TUTORIAL_UPLOAD#',
  /** A package photo upload of a curated entry (ADR 0118 point 13): which entry it was issued for. */
  curatedUpload: 'CURATED_UPLOAD#',
  /** The dry run's confirmation of a tutorial publish; apart from the other operator writes' confirmations. */
  tutorialConfirmation: 'TUTORIAL_CONFIRM#',
  /** The caller's coach state: the one-in-flight lock, the spacing, the 3-minute window, the day and the month counters (ADR 0078). */
  coachState: 'COACH#STATE',
  /** One brew session of the caller: the number of coach steps asked in it, nothing else (ADR 0078 addendum of 2026-12-20). */
  coachBrewSession: 'COACH#BREW#',
  /** The coach's spend of a UTC month in a stage, all accounts together (ADR 0078 addendum section 2). No user in it. */
  coachSpend: 'COACH_SPEND#',
  /** The coach's stage-wide error brake (ADR 0078 addendum section 5). No user in it. */
  coachBrake: 'COACH_BRAKE',
  /** The coach's session records of one person, filed under the random review key on the profile, never the user id (ADR 0078 addendum section 7). */
  coachReview: 'COACH_REVIEW#',
} as const;

export const SORT_KEY = {
  profile: 'PROFILE',
  beanMeta: 'META',
  barcodeTarget: 'BEAN',
  openFoodFactsCache: 'OFF',
  aggregateAll: 'AGG#ALL',
  tombstone: 'META',
  appleOwner: 'OWNER',
  appleNotification: 'META',
} as const;

export const REVIEW_QUEUE_PK = 'REVIEW#UNVERIFIED';

const ULID = '[0-9A-HJKMNP-TV-Z]{26}';
/** `Date.prototype.toISOString` for years 0000 to 9999: always 24 characters. */
const UTC_MS = '\\d{4}-\\d{2}-\\d{2}T\\d{2}:\\d{2}:\\d{2}\\.\\d{3}Z';
const FIXED_WIDTH_UTC = new RegExp(`^${UTC_MS}$`);

// ---- validation of key parts ----

function id(value: unknown, what: string): string {
  const parsed = IdSchema.safeParse(value);
  if (!parsed.success) throw new InvalidKeyError(`invalid ${what}`);
  return parsed.data;
}

function userPart(user: unknown): string {
  if (!UserId.is(user)) throw new InvalidKeyError('a UserId from userIdFromEvent is required');
  return user.value;
}

/**
 * The canonical form of a barcode (contracts/openapi.yaml, `Barcode`): EAN-13, or
 * UPC-A with a leading 0, so both forms of one product give one key. The GS1
 * check digit must be right. Throws InvalidKeyError, without echoing the input.
 */
export function canonicalBarcode(value: unknown): string {
  const parsed = BarcodeSchema.safeParse(value);
  if (!parsed.success) throw new InvalidKeyError('invalid barcode');
  const ean13 = parsed.data.length === 12 ? `0${parsed.data}` : parsed.data;
  const digits = Array.from(ean13, Number);
  // GS1: weights 1 and 3 alternate from the left over the first 12 digits.
  const sum = digits.slice(0, 12).reduce((total, digit, index) => total + digit * (index % 2 === 0 ? 1 : 3), 0);
  if ((10 - (sum % 10)) % 10 !== digits[12]) throw new InvalidKeyError('invalid barcode check digit');
  return ean13;
}

function method(value: unknown): Method {
  const parsed = MethodSchema.safeParse(value);
  if (!parsed.success) throw new InvalidKeyError('invalid method');
  return parsed.data;
}

function calendarDate(value: unknown, what: string): string {
  const parsed = CalendarDateSchema.safeParse(value);
  if (!parsed.success) throw new InvalidKeyError(`invalid ${what}`);
  return parsed.data;
}

/**
 * A contract `Timestamp` (any RFC 3339 offset, up to 9 fraction digits) as
 * fixed-width UTC with milliseconds, so keys sort by time as strings.
 */
export function fixedWidthUtc(value: unknown, what = 'timestamp'): string {
  const parsed = TimestampSchema.safeParse(value);
  if (!parsed.success) throw new InvalidKeyError(`invalid ${what}`);
  return utcOf(new Date(parsed.data), what);
}

/** A Date as fixed-width UTC (`toISOString()`), rejecting years outside 0000 to 9999. */
export function utcOf(date: Date, what = 'timestamp'): string {
  if (Number.isNaN(date.getTime())) throw new InvalidKeyError(`invalid ${what}`);
  const iso = date.toISOString();
  if (!FIXED_WIDTH_UTC.test(iso)) throw new InvalidKeyError(`${what} out of range`);
  return iso;
}

// ---- user partition ----

/** `USER#<sub>`: the partition of the caller, derived from the verified token only. */
export function userPk(user: UserId): string {
  return `${PREFIX.user}${userPart(user)}`;
}

export function profileKey(user: UserId): Key {
  return { pk: userPk(user), sk: SORT_KEY.profile };
}

/** ADR 0010: the shelf entry id is the sort key; bean id and purchase date are attributes. */
export function shelfEntryKey(user: UserId, shelfEntryId: string): Key {
  return { pk: userPk(user), sk: `${PREFIX.shelf}${id(shelfEntryId, 'shelf entry id')}` };
}

/** ADR 0010 (layout v1, read until ADR 0103's migration is finished): `BREW#<brewedAt UTC>#<brewId>`. */
export function brewKey(user: UserId, brewedAt: string, brewId: string): Key {
  return { pk: userPk(user), sk: brewSortKey(brewedAt, brewId) };
}

export function brewSortKey(brewedAt: string, brewId: string): string {
  return `${PREFIX.brew}${fixedWidthUtc(brewedAt, 'brew time')}#${id(brewId, 'brew id')}`;
}

/** ADR 0103 (layout v2): the brew is one item, `BREW#<brewId>`; its key never changes, no pointer item. */
export function brewKeyV2(user: UserId, brewId: string): Key {
  return { pk: userPk(user), sk: brewSortKeyV2(brewId) };
}

export function brewSortKeyV2(brewId: string): string {
  return `${PREFIX.brew}${id(brewId, 'brew id')}`;
}

/** ADR 0010: `BREWID#<brewId>` points to the brew's sort key, for reads by id. */
export function brewRefKey(user: UserId, brewId: string): Key {
  return { pk: userPk(user), sk: `${PREFIX.brewRef}${id(brewId, 'brew id')}` };
}

/**
 * `RATED#<beanId>`: the caller has at least one rated brew of the bean. A marker only; it holds no rating.
 * In the caller's partition, so account deletion removes it; the export reads by prefix and never lists it.
 */
export function ratedMarkerKey(user: UserId, beanId: string): Key {
  return { pk: userPk(user), sk: `${PREFIX.rated}${id(beanId, 'bean id')}` };
}

export function recipeKey(user: UserId, recipeId: string): Key {
  return { pk: userPk(user), sk: `${PREFIX.recipe}${id(recipeId, 'recipe id')}` };
}

/**
 * `LOOKUPS#<YYYY-MM-DD>`: the caller's Open Food Facts fetches on that UTC day
 * (docs/05, Barcode lookup: per-user daily cap). Carries `expires_at` (TTL).
 */
export function lookupCounterKey(user: UserId, utcDay: string): Key {
  return { pk: userPk(user), sk: `${PREFIX.lookups}${calendarDate(utcDay, 'lookup day')}` };
}

/**
 * `CDB_LOOKUPS#<YYYY-MM-DD>`: the caller's CoffeeDB lookups that UTC day (the per-user cap).
 * In the caller's partition so account deletion removes it; holds a count only; TTL `expires_at`.
 */
export function coffeeDbLookupCounterKey(user: UserId, utcDay: string): Key {
  return { pk: userPk(user), sk: `${PREFIX.coffeeDbLookups}${calendarDate(utcDay, 'lookup day')}` };
}

/**
 * `PICTURE_DAILY#<YYYY-MM-DD>`: the caller's picture copies made on that UTC
 * day (ADR 0072 option A2): a separate cap from the CoffeeDB lookups.
 * In the caller's partition so account deletion removes it; a count only; TTL.
 */
export function pictureCounterKey(user: UserId, utcDay: string): Key {
  return { pk: userPk(user), sk: `${PREFIX.pictureDaily}${calendarDate(utcDay, 'picture day')}` };
}

/**
 * `LOOK_REPORT_DAILY#<YYYY-MM-DD>`: the caller's look reports of that UTC day
 * (ADR 0095 addendum): a count only, in the caller's partition so
 * account deletion removes it; TTL. The flag a report sets holds no user.
 */
export function lookReportCounterKey(user: UserId, utcDay: string): Key {
  return { pk: userPk(user), sk: `${PREFIX.lookReportDaily}${calendarDate(utcDay, 'look report day')}` };
}

// ---- label photos (ADR 0016) ----
// Every user-side item of a label photo is in the uploader's partition, so
// export finds the photos under `PHOTO#` and account deletion under
// `PHOTO#`, `PHOTO_PENDING#`, `BEANPHOTOS#` and `PHOTO_UPLOADS#`.

/** `PHOTO#<photoId>`: a completed label photo of the caller, holding its bean id. */
export function labelPhotoKey(user: UserId, photoId: string): Key {
  return { pk: userPk(user), sk: `${PREFIX.labelPhoto}${id(photoId, 'photo id')}` };
}

/** `PHOTO_PENDING#<photoId>`: an upload the caller started and has not completed; TTL `expires_at`. */
export function pendingLabelPhotoKey(user: UserId, photoId: string): Key {
  return { pk: userPk(user), sk: `${PREFIX.labelPhotoPending}${id(photoId, 'photo id')}` };
}

/** `BEANPHOTOS#<beanId>`: how many label photos the caller completed for the bean (at most 3). */
export function labelPhotoCountKey(user: UserId, beanId: string): Key {
  return { pk: userPk(user), sk: `${PREFIX.labelPhotoCount}${id(beanId, 'bean id')}` };
}

/** `PHOTO_UPLOADS#<YYYY-MM-DD>`: the label photo uploads the caller started that UTC day; TTL `expires_at`. */
export function labelPhotoUploadCounterKey(user: UserId, utcDay: string): Key {
  return { pk: userPk(user), sk: `${PREFIX.labelPhotoUploads}${calendarDate(utcDay, 'upload day')}` };
}

// ---- feedback (ADR 0043) ----
// Write-only for users. Only Repository.createFeedback uses these builders now;
// the admin read and the user's export are the only readers
// to come (a structural test pins both).

/** `FEEDBACK#<feedbackId>`: one feedback message of the caller. TTL `expires_at`. */
export function feedbackKey(user: UserId, feedbackId: string): Key {
  return { pk: userPk(user), sk: `${PREFIX.feedback}${id(feedbackId, 'feedback id')}` };
}

/** `FEEDBACK_DAILY#<YYYY-MM-DD>`: the messages the caller sent that UTC day (the rate limit); TTL `expires_at`. */
export function feedbackDailyKey(user: UserId, utcDay: string): Key {
  return { pk: userPk(user), sk: `${PREFIX.feedbackDaily}${calendarDate(utcDay, 'feedback day')}` };
}

/** The partition of the feedback list in `gsi1`: every feedback item carries it, so the operator's newest-first list needs no scan. */
export const FEEDBACK_INDEX_PK = 'FEEDBACK#ALL';

/** `gsi1pk` and `gsi1sk` (`<createdAt UTC>#<feedbackId>`) of a feedback item; the index drops them with the item (the table's TTL, account deletion). */
export function feedbackIndexKey(createdAt: string, feedbackId: string): ReviewQueueKey {
  return { gsi1pk: FEEDBACK_INDEX_PK, gsi1sk: `${fixedWidthUtc(createdAt, 'feedback time')}#${id(feedbackId, 'feedback id')}` };
}

/** True for a `gsi1sk` of the feedback list; the operator's paging cursor is one. */
export function isFeedbackIndexSortKey(value: string): boolean {
  return new RegExp(`^${UTC_MS}#${ULID}$`).test(value);
}

// ---- coach ratings (ADR 0117) ----
// The readers are the caller's export and the operator's list only (a structural test pins them).

/** 32 hex characters from a random source. Not a ULID, which would hold the time of day. */
const RATING_ID = /^[0-9a-f]{32}$/;

function ratingId(value: string): string {
  if (!RATING_ID.test(value)) throw new InvalidKeyError('invalid coach rating id');
  return value;
}

/** `COACH_RATING#<ratingId>`: one rating of the caller. TTL `expires_at`. */
export function coachRatingKey(user: UserId, id: string): Key {
  return { pk: userPk(user), sk: `${PREFIX.coachRating}${ratingId(id)}` };
}

/** `COACH_RATING_DAILY#<YYYY-MM-DD>`: the ratings the caller sent that UTC day (the limit); TTL `expires_at`. */
export function coachRatingDailyKey(user: UserId, utcDay: string): Key {
  return { pk: userPk(user), sk: `${PREFIX.coachRatingDaily}${calendarDate(utcDay, 'coach rating day')}` };
}

/** The partition of the operator's rating list in `gsi1`. */
export const COACH_RATING_INDEX_PK = 'COACH_RATING#ALL';

/** `gsi1sk` is `<day>#<ratingId>`: by day, with no time of day. */
export function coachRatingIndexKey(utcDay: string, id: string): ReviewQueueKey {
  return { gsi1pk: COACH_RATING_INDEX_PK, gsi1sk: `${calendarDate(utcDay, 'coach rating day')}#${ratingId(id)}` };
}

/** True for a `gsi1sk` of the rating list; the operator's paging cursor is one. */
export function isCoachRatingIndexSortKey(value: string): boolean {
  return /^\d{4}-\d{2}-\d{2}#[0-9a-f]{32}$/.test(value);
}

// ---- placement counters (ADR 0043) ----

/**
 * `PLACEMENT#<placementId>` / `DAY#<YYYY-MM-DD>`: the anonymous counters of one
 * placement and UTC day. Not in any user partition: no user id is part of it.
 */
export function placementCounterKey(placementId: string, utcDay: string): Key {
  return { pk: `${PREFIX.placementCounter}${placementIdPart(placementId)}`, sk: `${PREFIX.placementDay}${calendarDate(utcDay, 'placement day')}` };
}

/** `PLACEMENT_CAP#<YYYY-MM-DD>`: the events the caller sent that UTC day (the rate limit), in the caller's partition so account deletion removes it; TTL `expires_at`. */
export function placementCapKey(user: UserId, utcDay: string): Key {
  return { pk: userPk(user), sk: `${PREFIX.placementCap}${calendarDate(utcDay, 'placement cap day')}` };
}

/** `WRITE_RATE#<YYYY-MM-DDTHH:MM>`: the caller's write requests in that UTC minute (the per-user write rate limit), in the caller's partition so account deletion removes it; TTL `expires_at`. */
export function writeRateKey(user: UserId, utcMinute: string): Key {
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(utcMinute)) throw new InvalidKeyError('invalid write rate minute');
  return { pk: userPk(user), sk: `${PREFIX.writeRate}${calendarDate(utcMinute.slice(0, 10), 'write rate day')}${utcMinute.slice(10)}` };
}

/** The three lists of the change cursor (contract 0.41.0). */
export const SYNC_LISTS = ['shelf', 'brews', 'recipes'] as const;
export type SyncList = (typeof SYNC_LISTS)[number];

function syncList(value: unknown): SyncList {
  const found = SYNC_LISTS.find((list) => list === value);
  if (found === undefined) throw new InvalidKeyError('invalid sync list');
  return found;
}

/** `SYNC#<list>`: the caller's change marker of one list, in the caller's partition so account deletion removes it. No TTL. */
export function syncMarkerKey(user: UserId, list: SyncList): Key {
  return { pk: userPk(user), sk: `${PREFIX.syncMarker}${syncList(list)}` };
}

/** `SYNC_DELETED#<list>#<UTC time>#<id>`: one deletion, sorted by the time it happened; TTL `expires_at`. */
export function syncDeletedKey(user: UserId, list: SyncList, deletedAt: Date, itemId: string): Key {
  return { pk: userPk(user), sk: `${syncDeletedPrefix(list)}${utcOf(deletedAt, 'deletion time')}#${id(itemId, 'deleted id')}` };
}

/** The sort-key prefix of one list's deletions. */
export function syncDeletedPrefix(list: SyncList): string {
  return `${PREFIX.syncDeleted}${syncList(list)}#`;
}

const SYNC_DELETED_SK = new RegExp(`^${PREFIX.syncDeleted}(shelf|brews|recipes)#${UTC_MS}#(${ULID})$`);

/** The list and id of a deletion sort key, or undefined. */
export function parseSyncDeletedSortKey(sk: string): { list: SyncList; id: string } | undefined {
  const match = SYNC_DELETED_SK.exec(sk);
  const list = match?.[1];
  const itemId = match?.[2];
  return list === undefined || itemId === undefined ? undefined : { list: syncList(list), id: itemId };
}

/** The routes that take an Idempotency-Key (contract 0.41.0): the bean, shelf, brew and recipe creates. */
export const IDEMPOTENT_ROUTES = ['beans', 'shelf', 'brews', 'recipes'] as const;
export type IdempotentRoute = (typeof IDEMPOTENT_ROUTES)[number];

const IDEMPOTENCY_KEY = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** `IDEM#<route>#<key>`: the caller's key, lower case (a UUID has no case of its own), per route. TTL `expires_at`. */
export function idempotencyKey(user: UserId, route: IdempotentRoute, key: string): Key {
  const found = IDEMPOTENT_ROUTES.find((candidate) => candidate === route);
  const lower = typeof key === 'string' ? key.toLowerCase() : '';
  if (found === undefined || !IDEMPOTENCY_KEY.test(lower)) throw new InvalidKeyError('invalid idempotency key');
  return { pk: userPk(user), sk: `${PREFIX.idempotency}${found}#${lower}` };
}

/** `EDITORIAL_LISTS` / `<listId>`: one editorial list, a draft or published (ADR 0083 point j). */
export function editorialListKey(listId: string): Key {
  return { pk: PREFIX.editorialLists, sk: id(listId, 'list id') };
}

/** `AWIN_DEALS` / `LIST`: the one item with the whole list of the last successful scan. Only the scan writes it (ADR 0121 point 4). */
export function awinDealListKey(): Key {
  return { pk: PREFIX.awinDeals, sk: 'LIST' };
}

/** `AWIN_DEALS` / `BAGS`: the one item with the bags of the deals and their picture copies. Only the scan writes it (ADR 0122 point 9). */
export function awinBagsKey(): Key {
  return { pk: PREFIX.awinDeals, sk: 'BAGS' };
}

/** `AWIN_DEALS` / `OFFERS`: the one item with the coffees the listed shops sell. Only the scan writes it (ADR 0127 point 2). */
export function awinOffersKey(): Key {
  return { pk: PREFIX.awinDeals, sk: 'OFFERS' };
}

/** `AWIN_DEALS` / `REMOVED`: the deals Mokiva Team removed. The scan never writes it, so a removal lasts (ADR 0121 point 5). */
export function awinRemovedDealsKey(): Key {
  return { pk: PREFIX.awinDeals, sk: 'REMOVED' };
}

/** `CONFIG#PLACEMENTS` / `META`: the one configuration item with the registered placement ids (the admin page edits it). */
export function placementRegistryKey(): Key {
  return { pk: `${PREFIX.config}PLACEMENTS`, sk: 'META' };
}

const PLACEMENT_ID = /^[a-z][a-z0-9_]{2,39}$/;

function placementIdPart(placementId: string): string {
  if (!PLACEMENT_ID.test(placementId)) throw new InvalidKeyError('invalid placement id');
  return placementId;
}

// ---- subscriptions (ADR 0046 point 7) ----

/** Apple's original transaction id: a decimal string. Anything else never reaches a key. */
const ORIGINAL_TRANSACTION_ID = /^[0-9]{1,30}$/;
/** A notification uuid as Apple sends it. */
const NOTIFICATION_UUID = /^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$/;

/** True for a string that may be an original transaction id (the caller maps false to its own answer). */
export function isOriginalTransactionId(value: string): boolean {
  return ORIGINAL_TRANSACTION_ID.test(value);
}

/** True for a string that may be a notification uuid. */
export function isNotificationUuid(value: string): boolean {
  return NOTIFICATION_UUID.test(value);
}

function originalTransactionId(value: string): string {
  if (!ORIGINAL_TRANSACTION_ID.test(value)) throw new InvalidKeyError('invalid original transaction id');
  return value;
}

/**
 * `APPLE_TX#<originalTransactionId>` / `OWNER`: which account owns an Apple original
 * transaction (one subscription, one account). Not in a user partition: the notification
 * route finds the account through it. Deleted with the account.
 */
export function appleOwnerKey(originalId: string): Key {
  return { pk: `${PREFIX.appleTransaction}${originalTransactionId(originalId)}`, sk: SORT_KEY.appleOwner };
}

/** `APPLE_TX#<originalTransactionId>`: the caller's side of the owner item, so account deletion finds it. */
export function userAppleTransactionKey(user: UserId, originalId: string): Key {
  return { pk: userPk(user), sk: `${PREFIX.appleTransaction}${originalTransactionId(originalId)}` };
}

/** The original transaction id in a `userAppleTransactionKey` sort key, or undefined. */
export function parseUserAppleTransactionSortKey(sk: string): string | undefined {
  if (!sk.startsWith(PREFIX.appleTransaction)) return undefined;
  const found = sk.slice(PREFIX.appleTransaction.length);
  return ORIGINAL_TRANSACTION_ID.test(found) ? found : undefined;
}

/** `APPLE_NOTIF#<uuid>` / `META`: a consumed notification (the replay marker); TTL `expires_at`. */
export function appleNotificationKey(uuid: string): Key {
  if (!NOTIFICATION_UUID.test(uuid)) throw new InvalidKeyError('invalid notification uuid');
  return { pk: `${PREFIX.appleNotification}${uuid.toLowerCase()}`, sk: SORT_KEY.appleNotification };
}

/**
 * The partition and tombstone keys of an account named by the `sub` stored in an owner item
 * (written by this repository from a token's subject). Only the notification path uses it:
 * there is no token. The sub is checked for its shape like the nightly scan's.
 */
export function storedUserKeys(sub: string): { readonly pk: string; readonly tombstone: Key } {
  if (!isCognitoSub(sub)) throw new InvalidKeyError('a stored user id is invalid');
  return { pk: `${PREFIX.user}${sub}`, tombstone: { pk: `${PREFIX.deletedAccount}${sub}`, sk: SORT_KEY.tombstone } };
}

// ---- audit records (ADR 0048 points 4 and 5) ----
// None of these is in a user partition: account deletion keeps the records (ADR
// 0048 point 5); they leave by the table's TTL. Only AuditRepository writes them.

/** `AUDIT#<YYYY-MM>` / `<auditId>`: one record of the log, a partition per UTC month; ULIDs sort by time. */
export function auditLogKey(at: Date, auditId: string): Key {
  return { pk: `${PREFIX.audit}${utcOf(at, 'audit time').slice(0, 7)}`, sk: id(auditId, 'audit id') };
}

/** `AUDIT_SUBJECT#<sub>` / `<auditId>`: the copy of a record about one account, for the per-account view. */
export function auditAccountKey(sub: string, auditId: string): Key {
  return { pk: `${PREFIX.auditSubject}${accountPart(sub)}`, sk: id(auditId, 'audit id') };
}

const AUDIT_WORD = /^[a-z][a-z0-9_]{1,39}$/;

/**
 * `AUDIT_ONCE#<YYYY-MM-DD>` / `<process>#<decision>#<reason>#<sub or none>`: the marker of a
 * record that is written at most once per UTC day; TTL `expires_at`.
 */
export function auditOnceKey(at: Date, process: string, decision: string, reason: string, sub: string | undefined): Key {
  const words = [process, decision, reason].map((word) => {
    if (!AUDIT_WORD.test(word)) throw new InvalidKeyError('invalid audit id part');
    return word;
  });
  return {
    pk: `${PREFIX.auditOnce}${utcOf(at, 'audit time').slice(0, 10)}`,
    sk: [...words, sub === undefined ? 'none' : accountPart(sub)].join('#'),
  };
}

/**
 * The partition of the account the operator looked up (the admin read routes only).
 * It takes the opaque id the operator typed, never an app caller's: the app's code
 * builds `USER#` keys from a UserId only (a structural test holds the admin
 * repository to be the one user of this).
 */
export function adminAccountPk(lookupId: string): string {
  return `${PREFIX.user}${accountPart(lookupId)}`;
}

// ---- trusted contributors (ADR 0069 point 4) ----

/** `USER#<sub>` / `CONTRIBUTOR`: the caller's contributor code, role and consent. */
export function contributorKey(user: UserId): Key {
  return { pk: userPk(user), sk: 'CONTRIBUTOR' };
}

/** The same item for the operator's routes, from the account id the code pointer holds. */
export function adminContributorKey(lookupId: string): Key {
  return { pk: adminAccountPk(lookupId), sk: 'CONTRIBUTOR' };
}

/** `CONTRIBUTOR#<code>` / `META`: the pointer from a code to its account. It goes with the account. */
export function contributorCodeKey(code: string): Key {
  if (!CONTRIBUTOR_CODE.test(code)) throw new InvalidKeyError('invalid contributor code');
  return { pk: `${PREFIX.contributorCode}${code}`, sk: 'META' };
}

const CONTRIBUTOR_CODE = /^[0-9A-HJKMNP-TV-Z]{10}$/;

/** The partition of `gsi1` that lists the accounts with the role. */
export const CONTRIBUTORS_INDEX_PK = 'CONTRIBUTORS';

/** `gsi1pk` and `gsi1sk` (`<role given UTC>#<code>`) of an account with the role; removed when the role is taken back. */
export function contributorIndexKey(grantedAt: string, code: string): ReviewQueueKey {
  contributorCodeKey(code);
  return { gsi1pk: CONTRIBUTORS_INDEX_PK, gsi1sk: `${fixedWidthUtc(grantedAt, 'role time')}#${code}` };
}

/** True for a `gsi1sk` of the contributor list; the operator's paging cursor is one. */
export function isContributorIndexSortKey(value: string): boolean {
  return new RegExp(`^${UTC_MS}#[0-9A-HJKMNP-TV-Z]{10}$`).test(value);
}

// A submission's items in the account's partition (ADR 0069 points 4 and 8): its pointer, the uploads not yet completed and
// the daily counters. The submission itself (`CONTRIBUTION#<id>`) holds no user id.

/** `USER#<sub>` / `CONTRIBUTION#<id>`: the account's pointer to one of its submissions, with every photo id issued for it. */
export function userContributionKey(user: UserId, contributionId: string): Key {
  return { pk: userPk(user), sk: contributionPartition(contributionId) };
}

/** `CONTRIBUTION_UPLOAD#<photoId>`: a submission photo upload the caller started and has not completed; TTL `expires_at`. */
export function contributionUploadKey(user: UserId, photoId: string): Key {
  return { pk: userPk(user), sk: `CONTRIBUTION_UPLOAD#${id(photoId, 'photo id')}` };
}

/** `CONTRIBUTION_DAILY#<YYYY-MM-DD>`: the submissions the caller sent that UTC day (the day cap); TTL `expires_at`. */
export function contributionDailyKey(user: UserId, utcDay: string): Key {
  return { pk: userPk(user), sk: `CONTRIBUTION_DAILY#${calendarDate(utcDay, 'contribution day')}` };
}

/** `CONTRIBUTION_UPLOADS#<YYYY-MM-DD>`: the submission photo uploads the caller started that UTC day; TTL `expires_at`. */
export function contributionUploadDailyKey(user: UserId, utcDay: string): Key {
  return { pk: userPk(user), sk: `CONTRIBUTION_UPLOADS#${calendarDate(utcDay, 'upload day')}` };
}

/** `DELETED#<sub>` / `META` for the operator's lookup: only to learn that an account was deleted. */
export function adminTombstoneKey(lookupId: string): Key {
  return { pk: `${PREFIX.deletedAccount}${accountPart(lookupId)}`, sk: SORT_KEY.tombstone };
}

/** `AUDIT#<YYYY-MM>`: the partition of one month of the audit log, for the operator's reads. */
export function auditLogPartition(month: string): string {
  if (!/^\d{4}-(?:0[1-9]|1[0-2])$/.test(month)) throw new InvalidKeyError('invalid audit month');
  return `${PREFIX.audit}${month}`;
}

/** `AUDIT_SUBJECT#<sub>` for the operator's lookup of one account. */
export function auditAccountPartition(lookupId: string): string {
  return `${PREFIX.auditSubject}${accountPart(lookupId)}`;
}

// ---- moderated beans (the operator reads them; a write removes the item on unhide) ----

/** `MODERATED_BEANS` / `<beanId>`: one hidden or blocked bean, with its state, the audit record that set it and the time. */
export function moderatedBeanKey(beanId: string): Key {
  return { pk: PREFIX.moderatedBeans, sk: id(beanId, 'bean id') };
}

// ---- operator writes (only repository/admin-write-repository.ts builds these, except the threshold reads) ----

/** `ADMIN_CONFIRM#<confirmationId>` / `META`: one dry run's confirmation. Single use, 10 minutes, TTL `expires_at`. */
export function adminConfirmationKey(confirmationId: string): Key {
  return { pk: `${PREFIX.adminConfirmation}${id(confirmationId, 'confirmation id')}`, sk: 'META' };
}

/** `ADMIN_CLOSED#<auditId>` / `META`: written once, in the transaction of the write that confirms, rejects or overrides that record. */
export function adminClosedKey(auditId: string): Key {
  return { pk: `${PREFIX.adminClosed}${id(auditId, 'audit id')}`, sk: 'META' };
}

/**
 * `VALIDATION_MARK#<beanId>` / `<rule version>#<decision id>#<reason id>`: the proposal the rules made for a bean. Written in the
 * transaction of that proposal's audit record, with the same retention; only the validation repository builds it.
 */
export function validationMarkKey(beanId: string, ruleVersion: string, decision: string, reason: string): Key {
  if (!/^[a-z0-9._-]{1,32}$/.test(ruleVersion) || !SETTING_WORD.test(decision) || !SETTING_WORD.test(reason)) throw new InvalidKeyError('invalid validation marker');
  return { pk: `${PREFIX.validationMark}${id(beanId, 'bean id')}`, sk: `${ruleVersion}#${decision}#${reason}` };
}

const SETTING_WORD = /^[a-z][a-z0-9_]{1,39}$/;

/** `CONFIG#THRESHOLDS` / `<setting id>`: the stored value of one plausibility threshold (absent: the code's constant). */
export function thresholdKey(settingId: string): Key {
  if (!SETTING_WORD.test(settingId)) throw new InvalidKeyError('invalid setting id');
  return { pk: thresholdPartition(), sk: settingId };
}

/** The partition of every stored threshold. */
export function thresholdPartition(): string {
  return `${PREFIX.config}THRESHOLDS`;
}

// ---- operator shop capture (ADR 0088; only repository/capture-repository.ts builds these) ----

/** `CAPTURE_VISITS` / `<visitId>`: one shop visit. ULIDs sort by time, so the partition reads newest first by key order. */
export function captureVisitKey(visitId: string): Key {
  return { pk: PREFIX.captureVisits, sk: id(visitId, 'visit id') };
}

/** `VISIT#<visitId>` / `CAP#<captureId>`: one bag. */
export function captureBagKey(visitId: string, captureId: string): Key {
  return { pk: `${PREFIX.captureVisit}${id(visitId, 'visit id')}`, sk: `CAP#${id(captureId, 'capture id')}` };
}

/** `VISIT#<visitId>` / `CAP#<captureId>#<photoId>`: one photo of a bag, right after its bag in key order. */
export function capturePhotoKey(visitId: string, captureId: string, photoId: string): Key {
  return { pk: `${PREFIX.captureVisit}${id(visitId, 'visit id')}`, sk: `CAP#${id(captureId, 'capture id')}#${id(photoId, 'photo id')}` };
}

/** The sort-key prefix of a bag's photos in its visit's partition. */
export function capturePhotoPrefix(captureId: string): string {
  return `CAP#${id(captureId, 'capture id')}#`;
}

/** The partition of one visit's bags and photos. */
export function captureVisitPartition(visitId: string): string {
  return `${PREFIX.captureVisit}${id(visitId, 'visit id')}`;
}

/** `CAPTURE#<captureId>` / `META`: names the visit of a bag, because the routes carry the bag's id only. */
export function capturePointerKey(captureId: string): Key {
  return { pk: `${PREFIX.capturePointer}${id(captureId, 'capture id')}`, sk: 'META' };
}

function accountPart(sub: string): string {
  if (!isCognitoSub(sub)) throw new InvalidKeyError('invalid account id');
  return sub;
}

// ---- account deletion (ADR 0017, Addendum) ----

/**
 * `DELETED#<sub>` / `META`: the tombstone of a deleted account. Its own
 * partition, outside `USER#<sub>`, so emptying the user partition keeps it.
 * Every write of the caller is conditional on it not being in force.
 */
export function tombstoneKey(user: UserId): Key {
  return { pk: `${PREFIX.deletedAccount}${userPart(user)}`, sk: SORT_KEY.tombstone };
}

// ---- bean catalogue ----

export function beanPk(beanId: string): string {
  return `${PREFIX.bean}${id(beanId, 'bean id')}`;
}

export function beanMetaKey(beanId: string): Key {
  return { pk: beanPk(beanId), sk: SORT_KEY.beanMeta };
}

/** `BEAN#<beanId>` / `PHOTO#<photoId>`: a label photo of the bean for the operator. No user id (ADR 0016, D10). */
export function beanLabelPhotoKey(beanId: string, photoId: string): Key {
  return { pk: beanPk(beanId), sk: `${PREFIX.labelPhoto}${id(photoId, 'photo id')}` };
}

/** infra/README.md, Index `gsi1`: `REVIEW#UNVERIFIED` and `<createdAt UTC>#<beanId>`. */
export function reviewQueueKey(createdAt: Date, beanId: string): ReviewQueueKey {
  return { gsi1pk: REVIEW_QUEUE_PK, gsi1sk: `${utcOf(createdAt, 'bean creation time')}#${id(beanId, 'bean id')}` };
}

/** `BARCODE#<EAN-13>`: the 12- and 13-digit forms of one product give the same key. */
export function barcodeKey(ean: string): Key {
  return { pk: barcodePk(ean), sk: SORT_KEY.barcodeTarget };
}

/**
 * `BARCODE#<EAN-13>` / `OFF`: the server's Open Food Facts result for the
 * barcode, a hit (name, brand) or a miss with `expires_at` (TTL). Same
 * partition as the barcode pointer, so both forms of one product share it.
 */
export function openFoodFactsCacheKey(ean: string): Key {
  return { pk: barcodePk(ean), sk: SORT_KEY.openFoodFactsCache };
}

function barcodePk(ean: string): string {
  return `${PREFIX.barcode}${canonicalBarcode(ean)}`;
}

/**
 * `CATCOFFEE#<catalogueCoffeeId>` / `BEAN`: the one bean made from a catalogue
 * coffee, like the barcode pointer. Our ids only; no user id, nothing
 * from CoffeeDB, so it is not under `CDB#`.
 */
export function catalogueCoffeeBeanKey(catalogueCoffeeId: string): Key {
  return { pk: `${PREFIX.catalogueCoffee}${id(catalogueCoffeeId, 'catalogue coffee id')}`, sk: SORT_KEY.barcodeTarget };
}

// ---- CoffeeDB lookups (ADR 0067, ADR 0053 point 2) ----
// Every partition starts with `CDB#` (a structural test holds every builder to
// it, and every other module off the prefix). Only the lookup's store
// (coffeedb-store.ts) and, for the kept record, the bean store of saved coffees use
// these. No user id is part of any of them. The nightly rebuild skips them by
// prefix.

const COFFEEDB_SK = { meta: 'META', ref: 'REF', kept: 'KEPT', list: 'LIST', build: 'BUILD', pause: 'PAUSE' } as const;
const COUNTRY_CODE = /^[a-z]{2}$/;
/** The largest page position the source takes (client.ts, LIST_RESULT_LIMIT). */
const MAX_LIST_RESULTS = 1000;

function countryCodePart(code: string): string {
  if (!COUNTRY_CODE.test(code)) throw new InvalidKeyError('invalid country code');
  return code;
}

/** The size of every cached source page (client.ts, PAGE_LIMIT; ADR 0070 point 3.4): lists are read at offsets 0, 200, 400, 600 and 800 only. */
const SOURCE_PAGE = 200;

/** `<offset>`, zero-padded so the pages of one list sort in order; only a fixed page offset of 200 within the source's 1,000. */
function pagePart(offset: number): string {
  if (!Number.isInteger(offset) || offset < 0 || offset % SOURCE_PAGE !== 0 || offset + SOURCE_PAGE > MAX_LIST_RESULTS) {
    throw new InvalidKeyError('invalid page position');
  }
  return String(offset).padStart(4, '0');
}

/** `CDB#COUNTRIES` / `LIST`: the cached countries that have roasters (24 h). */
export function coffeeDbCountriesKey(): Key {
  return { pk: `${PREFIX.coffeeDb}COUNTRIES`, sk: COFFEEDB_SK.list };
}

/**
 * `CDB#COUNTRIES` / `BUILD`: the one build of the countries list that may run
 * (about 60 s), or a failed build remembered for a few minutes; TTL. Only one
 * build at a time, and none right after one failed.
 */
export function coffeeDbCountriesBuildKey(): Key {
  return { pk: `${PREFIX.coffeeDb}COUNTRIES`, sk: COFFEEDB_SK.build };
}

/**
 * `CDB#COUNTRY#<code>` / `ROASTERS200#<offset>`: one cached source page of 200
 * of a country's roasters, at offset 0, 200, 400, 600 or 800. The old
 * `ROASTERS#<offset>#<limit>` items are never read; they expire by their TTL.
 */
export function coffeeDbRoasterPageKey(countryCode: string, offset: number): Key {
  return { pk: `${PREFIX.coffeeDb}COUNTRY#${countryCodePart(countryCode)}`, sk: `ROASTERS200#${pagePart(offset)}` };
}

function coffeeDbRoasterPk(roasterId: string): string {
  return `${PREFIX.coffeeDb}ROASTER#${id(roasterId, 'roaster id')}`;
}

/** `CDB#ROASTER#<roasterId>` / `META`: one cached roaster, or a cached source 404. */
export function coffeeDbRoasterKey(roasterId: string): Key {
  return { pk: coffeeDbRoasterPk(roasterId), sk: COFFEEDB_SK.meta };
}

/** `CDB#ROASTER#<roasterId>` / `REF`: the way back to the roaster's slug, at most 24 h after it was last listed. */
export function coffeeDbRoasterRefKey(roasterId: string): Key {
  return { pk: coffeeDbRoasterPk(roasterId), sk: COFFEEDB_SK.ref };
}

/**
 * `CDB#ROASTER#<roasterId>` / `OFFERED#<offset>`: one cached source page of 200
 * of the roaster's offered coffees (read with `available=true`), at offset 0,
 * 200, 400, 600 or 800, or a cached source 404. The old
 * `COFFEES#<offset>#<limit>` items, which may hold coffees no longer offered,
 * are never read; they expire by their TTL.
 */
export function coffeeDbRoasterCoffeesKey(roasterId: string, offset: number): Key {
  return { pk: coffeeDbRoasterPk(roasterId), sk: `OFFERED#${pagePart(offset)}` };
}

function coffeeDbCoffeePk(catalogueCoffeeId: string): string {
  return `${PREFIX.coffeeDb}COFFEE#${id(catalogueCoffeeId, 'catalogue coffee id')}`;
}

/** `CDB#COFFEE#<catalogueCoffeeId>` / `META`: one cached coffee, or a cached source 404. */
export function coffeeDbCoffeeKey(catalogueCoffeeId: string): Key {
  return { pk: coffeeDbCoffeePk(catalogueCoffeeId), sk: COFFEEDB_SK.meta };
}

/** `CDB#COFFEE#<catalogueCoffeeId>` / `REF`: the way back to the coffee's UUID and roaster slug, at most 24 h after it was last listed. */
export function coffeeDbCoffeeRefKey(catalogueCoffeeId: string): Key {
  return { pk: coffeeDbCoffeePk(catalogueCoffeeId), sk: COFFEEDB_SK.ref };
}

/** `CDB#COFFEE#<catalogueCoffeeId>` / `KEPT`: the kept record of a saved coffee, without TTL (written when a coffee is saved). */
export function coffeeDbCoffeeKeptKey(catalogueCoffeeId: string): Key {
  return { pk: coffeeDbCoffeePk(catalogueCoffeeId), sk: COFFEEDB_SK.kept };
}

/**
 * `CDB#PICTURE#<imageId>` / `META`: the way back from our picture id to the
 * source's address (ADR 0072 option A2), with `expires_at` 24 h after
 * the record that named the address was fetched. Holds the one address that
 * hashes to the id; never in a response or a log.
 */
export function coffeeDbPictureKey(imageId: string): Key {
  return { pk: `${PREFIX.coffeeDb}PICTURE#${id(imageId, 'image id')}`, sk: COFFEEDB_SK.meta };
}

const COFFEEDB_LIMIT_PK = `${PREFIX.coffeeDb}LIMIT`;

/** `CDB#LIMIT` / `HOUR#<YYYY-MM-DDTHH>`: the source calls of the stage in that UTC clock hour (the shared budget); TTL. */
export function coffeeDbHourBudgetKey(at: Date): Key {
  return { pk: COFFEEDB_LIMIT_PK, sk: `HOUR#${utcOf(at, 'budget hour').slice(0, 13)}` };
}

/**
 * `CDB#DAILY#<country>#<date>` / `PICK`: the coffees of one UTC day for "New
 * today" (ADR 0073 point 3): ids only, TTL the end of that day.
 */
export function coffeeDbDailyPickKey(countryCode: string, utcDay: string): Key {
  return { pk: `${PREFIX.coffeeDb}DAILY#${countryCodePart(countryCode)}#${calendarDate(utcDay, 'daily day')}`, sk: 'PICK' };
}

/**
 * `CDB#HIGHLIGHT` / `COFFEE#<catalogueCoffeeId>`: the operator's flag of one
 * catalogue coffee for the Highlight of the day (ADR 0095): a closed
 * good/poor id, the time it was set and the ids the daily job needs. All flags
 * share one partition, so the pool is one query. No user id, no text.
 */
export function coffeeDbHighlightFlagKey(catalogueCoffeeId: string): Key {
  return { pk: coffeeDbHighlightPoolPk(), sk: `COFFEE#${id(catalogueCoffeeId, 'catalogue coffee id')}` };
}

/** The partition of every Highlight flag (`CDB#HIGHLIGHT`). Not a full key: the store queries it. */
export function coffeeDbHighlightPoolPk(): string {
  return `${PREFIX.coffeeDb}HIGHLIGHT`;
}

/**
 * The scope of a prepared Highlight list: a lower-case country code, or `global` for the list of all
 * countries (ADR 0095 addendum). Server-internal: never part of a response.
 */
export const HIGHLIGHT_SCOPE_PATTERN = /^(?:[a-z]{2}|global)$/;

/**
 * `CDB#HIGHLIGHTLIST#<country or global>#<date>` / `LIST`: the list the daily job
 * prepared for one country (or all countries, `global`) and one UTC day (ADR 0095 point 3): ids only, TTL
 * the end of that day.
 */
export function coffeeDbHighlightListKey(scope: string, utcDay: string): Key {
  if (!HIGHLIGHT_SCOPE_PATTERN.test(scope)) throw new InvalidKeyError('invalid highlight scope');
  return { pk: `${PREFIX.coffeeDb}HIGHLIGHTLIST#${scope}#${calendarDate(utcDay, 'highlight day')}`, sk: 'LIST' };
}

/**
 * `CDB#HIGHLIGHTDAY#<YYYY-MM-DD>` / `INDEX`: the scopes that have a prepared list of the day, so the dev replace can
 * clear the lists of a scope that has no good coffee left. Ids only (scope codes), TTL the end of that day. Starts with
 * `CDB#HIGHLIGHT`, like the flags and the lists, which is what the dev wipe's delete is allowed on (infra).
 */
export function coffeeDbHighlightDayKey(utcDay: string): Key {
  return { pk: `${PREFIX.coffeeDb}HIGHLIGHTDAY#${calendarDate(utcDay, 'highlight day')}`, sk: 'INDEX' };
}

/** `CDB#DAILYPOOL#<date>` / `NEWEST#<offset>`: one cached source page of 200 of the newest offered lots, read for that day's pick (24 h). */
export function coffeeDbDailyPoolKey(utcDay: string, offset: number): Key {
  return { pk: `${PREFIX.coffeeDb}DAILYPOOL#${calendarDate(utcDay, 'daily day')}`, sk: `NEWEST#${pagePart(offset)}` };
}

/**
 * `CDB#DAILYLOOK#<date>` / `CANDIDATES`: the look candidates of one UTC day, computed once and kept for a short time by the daily
 * service (ADR 0095 addendum): our ids and a picture's id only, TTL the end of that day.
 */
export function coffeeDbDailyLookKey(utcDay: string): Key {
  return { pk: `${PREFIX.coffeeDb}DAILYLOOK#${calendarDate(utcDay, 'daily day')}`, sk: 'CANDIDATES' };
}

/** `CDB#LIMIT` / `DAILYJOB#<date>`: the source calls and picture copies the "New today" job made that UTC day (its own cap, not a user's). */
export function coffeeDbDailyJobKey(utcDay: string): Key {
  return { pk: COFFEEDB_LIMIT_PK, sk: `DAILYJOB#${calendarDate(utcDay, 'daily day')}` };
}

/** `CDB#LIMIT` / `PAUSE`: until when no source call is made, after a 429; TTL. */
export function coffeeDbPauseKey(): Key {
  return { pk: COFFEEDB_LIMIT_PK, sk: COFFEEDB_SK.pause };
}

// ---- aggregates and rankings (written by the nightly rebuild; ADR 0035) ----
// Only the aggregate store files of this directory use these builders, and only
// `readAggregate` reads an aggregate item (a structural test pins both).

export function aggregateAllKey(beanId: string): Key {
  return { pk: beanPk(beanId), sk: SORT_KEY.aggregateAll };
}

export function aggregateMethodKey(beanId: string, brewMethod: Method): Key {
  return { pk: beanPk(beanId), sk: `${PREFIX.aggregateMethod}${method(brewMethod)}` };
}

/** `AGG#TOP#<method>`: the top-scoring quarter of cups of a bean and method (ADR 0047). */
export function aggregateTopKey(beanId: string, brewMethod: Method): Key {
  return { pk: beanPk(beanId), sk: `${PREFIX.aggregateTop}${method(brewMethod)}` };
}

/**
 * A ranking facet (docs/04 F4: filtered by origin, process, roast level, method,
 * price band). Origin is ranked by country (ADR 0035 point 14).
 */
export type RankingFacet =
  | { readonly kind: 'all' }
  | { readonly kind: 'method'; readonly value: Method }
  | { readonly kind: 'process'; readonly value: Process }
  | { readonly kind: 'roast_level'; readonly value: RoastLevel }
  | { readonly kind: 'price_band'; readonly value: PriceBand }
  | { readonly kind: 'origin'; readonly value: Origin };

function facetPart(facet: RankingFacet): string {
  // Checked at run time as well: a facet may come from a parsed query.
  const raw: unknown = facet;
  if (typeof raw !== 'object' || raw === null || !('kind' in raw)) throw new InvalidKeyError('invalid ranking facet');
  const value: unknown = 'value' in raw ? raw.value : undefined;
  const pick = (schema: z.ZodType<string>, tag: string): string => {
    const parsed = schema.safeParse(value);
    if (!parsed.success) throw new InvalidKeyError('invalid ranking facet');
    return `${tag}#${parsed.data}`;
  };
  switch (raw.kind) {
    case 'all':
      if (value !== undefined) throw new InvalidKeyError('invalid ranking facet');
      return 'ALL';
    case 'method':
      return pick(MethodSchema, 'METHOD');
    case 'process':
      return pick(ProcessSchema, 'PROCESS');
    case 'roast_level':
      return pick(RoastLevelSchema, 'ROAST_LEVEL');
    case 'price_band':
      return pick(PriceBandSchema, 'PRICE_BAND');
    case 'origin':
      return pick(OriginSchema, 'ORIGIN');
    default:
      throw new InvalidKeyError('invalid ranking facet');
  }
}

/** `RANK#<facet>` / `<period>`; the period is the calendar day of the nightly run (ADR 0010). */
export function rankingKey(facet: RankingFacet, period: string): Key {
  return { pk: `${PREFIX.ranking}${facetPart(facet)}`, sk: calendarDate(period, 'ranking period') };
}

// ---- parsers for sort keys read back from cursors and pointer items ----

const SHELF_SK = new RegExp(`^${PREFIX.shelf}(${ULID})$`);
const BREW_SK = new RegExp(`^${PREFIX.brew}(${UTC_MS})#(${ULID})$`);
const BREW_SK_V2 = new RegExp(`^${PREFIX.brew}(${ULID})$`);
const RECIPE_SK = new RegExp(`^${PREFIX.recipe}(${ULID})$`);
const REVIEW_SK = new RegExp(`^(${UTC_MS})#(${ULID})$`);

/** The shelf entry id of a `SHELF#` sort key, or undefined. */
export function parseShelfSortKey(sk: string): string | undefined {
  return SHELF_SK.exec(sk)?.[1];
}

/** A `BREW#` sort key of either layout (ADR 0103): v1 carries the time, v2 only the id. */
export type ParsedBrewSortKey = { layout: 'v1'; brewedAtUtc: string; brewId: string } | { layout: 'v2'; brewId: string };

/** The layout, id and (v1) time of a `BREW#` sort key, or undefined if it matches neither pattern. */
export function parseBrewSortKey(sk: string): ParsedBrewSortKey | undefined {
  const v2 = BREW_SK_V2.exec(sk)?.[1];
  if (v2 !== undefined) return { layout: 'v2', brewId: v2 };
  const match = BREW_SK.exec(sk);
  const brewedAtUtc = match?.[1];
  const brewId = match?.[2];
  if (brewedAtUtc === undefined || brewId === undefined) return undefined;
  // The pattern alone accepts 2026-13-45; the time must be one toISOString can produce.
  const date = new Date(brewedAtUtc);
  if (Number.isNaN(date.getTime()) || date.toISOString() !== brewedAtUtc) return undefined;
  return { layout: 'v1', brewedAtUtc, brewId };
}

/** The recipe id of a `RECIPE#` sort key, or undefined. */
export function parseRecipeSortKey(sk: string): string | undefined {
  return RECIPE_SK.exec(sk)?.[1];
}

/** The bean id of a review-queue `gsi1sk`, or undefined. */
export function parseReviewQueueSortKey(gsi1sk: string): { createdAtUtc: string; beanId: string } | undefined {
  const match = REVIEW_SK.exec(gsi1sk);
  const createdAtUtc = match?.[1];
  const beanId = match?.[2];
  if (createdAtUtc === undefined || beanId === undefined) return undefined;
  const date = new Date(createdAtUtc);
  if (Number.isNaN(date.getTime()) || date.toISOString() !== createdAtUtc) return undefined;
  return { createdAtUtc, beanId };
}

const FACET_PK = new RegExp(`^${PREFIX.ranking}(ALL|(METHOD|PROCESS|ROAST_LEVEL|PRICE_BAND|ORIGIN)#([a-z0-9_]+))$`);
const FACET_KINDS = { METHOD: 'method', PROCESS: 'process', ROAST_LEVEL: 'roast_level', PRICE_BAND: 'price_band', ORIGIN: 'origin' } as const;

/** The facet of a `RANK#<facet>` partition key, or undefined. Every part is checked against its vocabulary schema. */
export function parseRankingPk(pk: string): RankingFacet | undefined {
  const match = FACET_PK.exec(pk);
  if (match === null) return undefined;
  if (match[1] === 'ALL') return { kind: 'all' };
  const tag = match[2];
  if (tag !== 'METHOD' && tag !== 'PROCESS' && tag !== 'ROAST_LEVEL' && tag !== 'PRICE_BAND' && tag !== 'ORIGIN') return undefined;
  const facet = { kind: FACET_KINDS[tag], value: match[3] };
  try {
    facetPart(facet as RankingFacet);
  } catch (error) {
    if (error instanceof InvalidKeyError) return undefined;
    throw error;
  }
  return facet as RankingFacet;
}

const BEAN_PK = new RegExp(`^${PREFIX.bean}(${ULID})$`);

/** The bean id of a `BEAN#<id>` partition key, or undefined. */
export function parseBeanPk(pk: string): string | undefined {
  return BEAN_PK.exec(pk)?.[1];
}

/** The kind (and method) of an aggregate sort key `AGG#ALL`, `AGG#METHOD#<method>` or `AGG#TOP#<method>`, or undefined. */
export function parseAggregateSortKey(
  sk: string,
): { readonly kind: 'all' } | { readonly kind: 'method'; readonly method: Method } | { readonly kind: 'top'; readonly method: Method } | undefined {
  if (sk === SORT_KEY.aggregateAll) return { kind: 'all' };
  if (sk.startsWith(PREFIX.aggregateTop)) {
    const top = MethodSchema.safeParse(sk.slice(PREFIX.aggregateTop.length));
    return top.success ? { kind: 'top', method: top.data } : undefined;
  }
  if (!sk.startsWith(PREFIX.aggregateMethod)) return undefined;
  const parsed = MethodSchema.safeParse(sk.slice(PREFIX.aggregateMethod.length));
  return parsed.success ? { kind: 'method', method: parsed.data } : undefined;
}

// ---- curated entries, makers and submissions (ADR 0069) ----
// Only repository/curated-store.ts and the admin write repository build these
// (a structural test holds every other module off them). No user id is part of
// a maker or an entry: a published entry stays when its contributor is gone.

/** `CURATED_MAKERS` / `<makerId>`: one maker's record. The partition is small (the owner's 30 to 50 coffees), so the A to Z list is one Query. */
export function curatedMakerKey(makerId: string): Key {
  return { pk: PREFIX.curatedMakers, sk: id(makerId, 'maker id') };
}

/** `CURATED_ENTRIES` / `<beanId>`: one bean's curated entry (the draft, and the revision counter). */
export function curatedEntryKey(beanId: string): Key {
  return { pk: PREFIX.curatedEntries, sk: id(beanId, 'bean id') };
}

/** `ADMIN_COFFEES` / `<beanId>`: one row per bean for the admin's coffee list (ADR 0118 point 5). The key is all it holds. */
export function adminCoffeeKey(beanId: string): Key {
  return { pk: PREFIX.adminCoffees, sk: id(beanId, 'bean id') };
}

/** The partitions of the curated makers and entries, for the A to Z reads. */
export function curatedPartitions(): { readonly makers: string; readonly entries: string } {
  return { makers: PREFIX.curatedMakers, entries: PREFIX.curatedEntries };
}

/** The submission states of the review queue (`contribution_state` of the admin contract). */
export type ContributionStateKey = 'pending' | 'accepted' | 'rejected';
const CONTRIBUTION_STATES: readonly string[] = ['pending', 'accepted', 'rejected'];

/** `CONTRIBUTION#<contributionId>` / `META`: one submission. */
export function contributionKey(contributionId: string): Key {
  return { pk: `${PREFIX.contribution}${id(contributionId, 'contribution id')}`, sk: 'META' };
}

/** `CONTRIBUTION#<contributionId>` / `PHOTO#<photoId>`: one stored photo of a submission. */
export function contributionPhotoKey(contributionId: string, photoId: string): Key {
  return { pk: `${PREFIX.contribution}${id(contributionId, 'contribution id')}`, sk: `${PREFIX.labelPhoto}${id(photoId, 'photo id')}` };
}

/** The partition of one submission: its META item and its photo items. */
export function contributionPartition(contributionId: string): string {
  return `${PREFIX.contribution}${id(contributionId, 'contribution id')}`;
}

/** `gsi1` of a submission: its state, then `<createdAt UTC>#<contributionId>` (oldest first). The index follows the item when the state changes. */
export function contributionIndexKey(state: string, createdAt: string, contributionId: string): ReviewQueueKey {
  if (!CONTRIBUTION_STATES.includes(state)) throw new InvalidKeyError('invalid contribution state');
  return { gsi1pk: `REVIEW#CONTRIBUTION#${state}`, gsi1sk: `${fixedWidthUtc(createdAt, 'contribution time')}#${id(contributionId, 'contribution id')}` };
}

/** `gsi1` of a submission's photo item: finds the submission by the photo id alone (the admin photo route). */
export function contributionPhotoIndexKey(photoId: string, contributionId: string): ReviewQueueKey {
  return { gsi1pk: `CONTRIBUTION_PHOTO#${id(photoId, 'photo id')}`, gsi1sk: id(contributionId, 'contribution id') };
}

/** `gsi1` of a bean's label photo item: finds the bean by the photo id alone (the admin photo route). Written by completeLabelPhoto. */
export function beanLabelPhotoIndexKey(photoId: string, createdAt: string): ReviewQueueKey {
  return { gsi1pk: `LABEL_PHOTO#${id(photoId, 'photo id')}`, gsi1sk: fixedWidthUtc(createdAt, 'label photo time') };
}

/** The `gsi1` partition of a photo's lookup, by kind. */
export function photoLookupPartition(kind: 'contribution' | 'label', photoId: string): string {
  return kind === 'contribution' ? `CONTRIBUTION_PHOTO#${id(photoId, 'photo id')}` : `LABEL_PHOTO#${id(photoId, 'photo id')}`;
}

/** The `gsi1` partition of the submissions in `state`. */
export function contributionQueuePartition(state: string): string {
  if (!CONTRIBUTION_STATES.includes(state)) throw new InvalidKeyError('invalid contribution state');
  return `REVIEW#CONTRIBUTION#${state}`;
}

/** The submission id of a `CONTRIBUTION#<id>` partition key, or undefined. */
export function parseContributionPk(pk: string): string | undefined {
  return pk.startsWith(PREFIX.contribution) && IdSchema.safeParse(pk.slice(PREFIX.contribution.length)).success ? pk.slice(PREFIX.contribution.length) : undefined;
}

// ---- operator capture analysis (ADR 0088 points 9 to 13; only repository/analysis-repository.ts builds these) ----

/** `ANALYSIS_RUN#<runId>` / `META`: one run. */
export function analysisRunKey(runId: string): Key {
  return { pk: `${PREFIX.analysisRun}${id(runId, 'run id')}`, sk: 'META' };
}

/** `ANALYSIS_RUN#<runId>` / `BAG#<captureId>`: one bag of a run. */
export function analysisRunBagKey(runId: string, captureId: string): Key {
  return { pk: `${PREFIX.analysisRun}${id(runId, 'run id')}`, sk: `BAG#${id(captureId, 'capture id')}` };
}

/** The partition of one run: its item and its bags. */
export function analysisRunPartition(runId: string): string {
  return `${PREFIX.analysisRun}${id(runId, 'run id')}`;
}

/** `ANALYSIS_CONFIRM#<confirmationId>` / `META`: one analysis dry run's confirmation. Single use, 10 minutes, TTL `expires_at`. */
export function analysisConfirmationKey(confirmationId: string): Key {
  return { pk: `${PREFIX.analysisConfirmation}${id(confirmationId, 'confirmation id')}`, sk: 'META' };
}

const MONTH = /^\d{4}-(0[1-9]|1[0-2])$/;

/** `ANALYSIS_SPEND#<yyyy-mm>` / `META`: the month's spend counter (UTC month). */
export function analysisSpendKey(month: string): Key {
  if (!MONTH.test(month)) throw new InvalidKeyError('invalid month');
  return { pk: `${PREFIX.analysisSpend}${month}`, sk: 'META' };
}

/** `CAPTURE_PROPOSALS` / `<proposalId>`: one proposal. ULIDs sort by time, so the partition reads newest first. */
export function captureProposalKey(proposalId: string): Key {
  return { pk: PREFIX.captureProposals, sk: id(proposalId, 'proposal id') };
}

/** `CAPTURE_PROPOSAL_TEXT#<proposalId>` / `META`: the text read off the pack for one proposal. */
export function captureProposalTextKey(proposalId: string): Key {
  return { pk: `${PREFIX.captureProposalText}${id(proposalId, 'proposal id')}`, sk: 'META' };
}

// ---- brew tutorials (ADR 0092 point 2; only repository/tutorial-store.ts builds these) ----

const TUTORIAL_REVISION_WIDTH = 7;

function tutorialMethod(method: unknown): string {
  const parsed = MethodSchema.safeParse(method);
  if (!parsed.success) throw new InvalidKeyError('invalid tutorial method');
  return parsed.data;
}

/** `TUTORIAL#<method>` / `PUBLISHED`: what the app gets for the method. Absent until the method is first published (the seed shows). */
export function tutorialPublishedKey(method: string): Key {
  return { pk: `${PREFIX.tutorial}${tutorialMethod(method)}`, sk: 'PUBLISHED' };
}

/** `TUTORIAL#<method>` / `DRAFT`: the operator's unpublished working copy. */
export function tutorialDraftKey(method: string): Key {
  return { pk: `${PREFIX.tutorial}${tutorialMethod(method)}`, sk: 'DRAFT' };
}

/** `TUTORIAL#<method>` / `REV#<revision, 7 digits>`: the copy of one published revision, never overwritten; also the history. */
export function tutorialRevisionKey(method: string, revision: number): Key {
  if (!Number.isInteger(revision) || revision < 1 || revision > 1_000_000) throw new InvalidKeyError('invalid tutorial revision');
  return { pk: `${PREFIX.tutorial}${tutorialMethod(method)}`, sk: `REV#${String(revision).padStart(TUTORIAL_REVISION_WIDTH, '0')}` };
}

/** `TUTORIALS` / `REVISION`: the global revision counter; every publish adds one. */
export function tutorialCounterKey(): Key {
  return { pk: PREFIX.tutorials, sk: 'REVISION' };
}

/** `TUTORIAL_PICTURE#<photoId>` / `META`: written at publish for every picture a published revision references; the app route serves only these. */
export function tutorialPictureKey(photoId: string): Key {
  return { pk: `${PREFIX.tutorialPicture}${id(photoId, 'photo id')}`, sk: 'META' };
}

/** `TUTORIAL_UPLOAD#<photoId>` / `META`: the method and step an upload target was issued for, and whether it was completed. Built by the tutorial store and read by the operator's photo reader (repository/tutorial-photo-read.ts). */
export function tutorialUploadKey(photoId: string): Key {
  return { pk: `${PREFIX.tutorialUpload}${id(photoId, 'photo id')}`, sk: 'META' };
}

/** `CURATED_UPLOAD#<photoId>` / `META`: the entry a package photo upload was issued for, and whether it was applied (ADR 0118 point 13). No user id. */
export function curatedUploadKey(photoId: string): Key {
  return { pk: `${PREFIX.curatedUpload}${id(photoId, 'photo id')}`, sk: 'META' };
}

/** `TUTORIAL_CONFIRM#<confirmationId>` / `META`: one publish dry run's confirmation. Single use, 10 minutes, TTL `expires_at`. */
export function tutorialConfirmationKey(confirmationId: string): Key {
  return { pk: `${PREFIX.tutorialConfirmation}${id(confirmationId, 'confirmation id')}`, sk: 'META' };
}

// ---- the AI coach (ADR 0078 and its addendum of 2026-12-09) ----

/**
 * `USER#<sub>` / `COACH#STATE`: the caller's coach counters and lock in one item, so that one
 * conditional write checks and moves all of them together. In the caller's partition, so account
 * deletion removes it; TTL `expires_at`.
 */
export function coachStateKey(user: UserId): Key {
  return { pk: userPk(user), sk: PREFIX.coachState };
}

/**
 * `USER#<sub>` / `COACH#BREW#<sessionId>`: one brew session's step count. Under the caller's partition, so
 * another person's session id is never found and account deletion removes it; TTL `expires_at`.
 */
export function coachBrewSessionKey(user: UserId, sessionId: string): Key {
  return { pk: userPk(user), sk: `${PREFIX.coachBrewSession}${id(sessionId, 'brew session id')}` };
}

/** `COACH_SPEND#<yyyy-mm>` / `META`: the stage's coach spend in a UTC month (nano-USD), reservations included. TTL `expires_at`. */
export function coachSpendKey(month: string): Key {
  if (!MONTH.test(month)) throw new InvalidKeyError('invalid month');
  return { pk: `${PREFIX.coachSpend}${month}`, sk: 'META' };
}

/** `COACH_BRAKE` / `META`: the recent model failures of the stage and the brake's end. TTL `expires_at`. */
export function coachBrakeKey(): Key {
  return { pk: PREFIX.coachBrake, sk: 'META' };
}

// ---- the coach's session records (ADR 0078 addendum of 2026-12-09, section 7) ----

/** The attribute of the profile item that holds the person's random review key (never in `values`, never served or exported). */
export const COACH_REVIEW_KEY_ATTRIBUTE = 'coachReviewKey';

const REVIEW_KEY = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

/** True for a review key or a record id: a random (version 4) UUID in lower case. */
export function isCoachReviewKey(value: unknown): value is string {
  return typeof value === 'string' && REVIEW_KEY.test(value);
}

function reviewKeyPart(value: string, what: string): string {
  if (!isCoachReviewKey(value)) throw new InvalidKeyError(`invalid ${what}`);
  return value;
}

/** `COACH_REVIEW#<reviewKey>`: the partition of one person's session records. No user id in it. */
export function coachReviewPartition(reviewKey: string): string {
  return `${PREFIX.coachReview}${reviewKeyPart(reviewKey, 'review key')}`;
}

/** True for the sort key of a session record. */
export function isCoachReviewRecordSortKey(value: string): boolean {
  return /^REC#\d{4}-\d{2}-\d{2}#[0-9a-f-]{36}$/.test(value) && isCoachReviewKey(value.slice(-36));
}
