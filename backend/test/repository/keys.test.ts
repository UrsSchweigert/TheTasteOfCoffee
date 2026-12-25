// Every key format of the data model (docs/05, Data model; ADR 0010), and that
// no bad part ever reaches a key.
import { describe, expect, it } from 'vitest';
import type { UserId } from '../../src/auth/user-id.ts';
import { MethodSchema } from '../../src/generated/contract.ts';
import type { Method } from '../../src/generated/contract.ts';
import {
  InvalidKeyError,
  REVIEW_QUEUE_PK,
  tutorialConfirmationKey,
  coachBrakeKey,
  coachSpendKey,
  coachStateKey,
  coachBrewSessionKey,
  tutorialCounterKey,
  tutorialDraftKey,
  tutorialPictureKey,
  tutorialPublishedKey,
  tutorialRevisionKey,
  tutorialUploadKey,
  curatedUploadKey,
  appleNotificationKey,
  appleOwnerKey,
  isOriginalTransactionId,
  parseUserAppleTransactionSortKey,
  storedUserKeys,
  userAppleTransactionKey,
  aggregateAllKey,
  aggregateMethodKey,
  aggregateTopKey,
  barcodeKey,
  canonicalBarcode,
  beanMetaKey,
  brewKey,
  brewRefKey,
  beanLabelPhotoKey,
  brewKeyV2,
  brewSortKey,
  brewSortKeyV2,
  fixedWidthUtc,
  labelPhotoCountKey,
  labelPhotoKey,
  labelPhotoUploadCounterKey,
  feedbackDailyKey,
  feedbackKey,
  lookupCounterKey,
  openFoodFactsCacheKey,
  parseBrewSortKey,
  parseRecipeSortKey,
  parseReviewQueueSortKey,
  parseAggregateSortKey,
  parseBeanPk,
  parseRankingPk,
  parseShelfSortKey,
  pendingLabelPhotoKey,
  profileKey,
  rankingKey,
  recipeKey,
  reviewQueueKey,
  shelfEntryKey,
  userPk,
  utcOf,
} from '../../src/repository/index.ts';
import type { RankingFacet } from '../../src/repository/index.ts';
import { verifiedUserId } from '../events.ts';

const SUB = '3f1c2b4a-9d8e-4f70-a1b2-c3d4e5f60718';
const OTHER_SUB = '0a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d';
const USER = verifiedUserId(SUB);
const ID = '01JDQ8Z6V3W4X5Y6Z7A8B9C0DE';
const BEAN = '01JDQ8Z6V3W4X5Y6Z7A8B9C0DF';

/** Inputs that must never become part of a key. */
const BAD_IDS: readonly [string, unknown][] = [
  ['empty', ''],
  ['a separator', '#'],
  ['another partition', `USER#${OTHER_SUB}`],
  ['an id with a separator', `${ID}#X`],
  ['an id plus a suffix', `${ID}A`],
  ['lower case', ID.toLowerCase()],
  ['a Crockford-excluded letter (I)', `I${ID.slice(1)}`],
  ['a trailing newline', `${ID}\n`],
  ['whitespace', ` ${ID}`],
  ['a number', 42],
  ['undefined', undefined],
  ['null', null],
  ['an object', { toString: () => ID }],
];

const BAD_USERS: readonly [string, unknown][] = [
  ['a raw sub string', SUB],
  ['a partition key', `USER#${OTHER_SUB}`],
  ['an empty string', ''],
  ['a look-alike object', { value: OTHER_SUB }],
  ['undefined', undefined],
];

/** Bypasses the type system, as code that ignored it would. */
function forged(value: unknown): UserId {
  return value as UserId;
}

describe('user partition keys', () => {
  it('builds every user item key from the verified user id', () => {
    expect(userPk(USER)).toBe(`USER#${SUB}`);
    expect(profileKey(USER)).toEqual({ pk: `USER#${SUB}`, sk: 'PROFILE' });
    expect(shelfEntryKey(USER, ID)).toEqual({ pk: `USER#${SUB}`, sk: `SHELF#${ID}` });
    expect(brewKey(USER, '2026-11-25T10:15:30+01:00', ID)).toEqual({
      pk: `USER#${SUB}`,
      sk: `BREW#2026-11-25T09:15:30.000Z#${ID}`,
    });
    expect(brewRefKey(USER, ID)).toEqual({ pk: `USER#${SUB}`, sk: `BREWID#${ID}` });
    expect(recipeKey(USER, ID)).toEqual({ pk: `USER#${SUB}`, sk: `RECIPE#${ID}` });
  });

  it('gives two users two partitions', () => {
    expect(userPk(verifiedUserId(OTHER_SUB))).toBe(`USER#${OTHER_SUB}`);
    expect(userPk(verifiedUserId(OTHER_SUB))).not.toBe(userPk(USER));
  });

  it.each(BAD_USERS)('rejects %s as the user at run time', (_name, value) => {
    const user = forged(value);
    for (const build of [
      () => userPk(user),
      () => profileKey(user),
      () => shelfEntryKey(user, ID),
      () => brewKey(user, '2026-11-25T10:15:30Z', ID),
      () => brewRefKey(user, ID),
      () => recipeKey(user, ID),
      () => lookupCounterKey(user, '2026-11-25'),
    ]) {
      expect(build).toThrow(InvalidKeyError);
    }
  });

  it('does not accept a string user id at the type level', () => {
    // @ts-expect-error a raw string is not a UserId
    expect(() => profileKey(SUB)).toThrow(InvalidKeyError);
    // @ts-expect-error an object of the same public shape is not a UserId
    expect(() => shelfEntryKey({ value: SUB }, ID)).toThrow(InvalidKeyError); // eslint-disable-line @typescript-eslint/no-unsafe-class-instance-assignment -- deliberate forgery attempt
  });

  it.each(BAD_IDS)('rejects %s as an item id', (_name, value) => {
    const bad = value as string;
    expect(() => shelfEntryKey(USER, bad)).toThrow(InvalidKeyError);
    expect(() => brewKey(USER, '2026-11-25T10:15:30Z', bad)).toThrow(InvalidKeyError);
    expect(() => brewRefKey(USER, bad)).toThrow(InvalidKeyError);
    expect(() => recipeKey(USER, bad)).toThrow(InvalidKeyError);
  });

  it('does not echo the bad value in the error', () => {
    expect(() => shelfEntryKey(USER, `USER#${OTHER_SUB}`)).toThrow(/^invalid shelf entry id$/);
  });

  it('the daily lookup counter is LOOKUPS#<YYYY-MM-DD> in the caller\'s partition', () => {
    expect(lookupCounterKey(USER, '2026-11-25')).toEqual({ pk: `USER#${SUB}`, sk: 'LOOKUPS#2026-11-25' });
    expect(lookupCounterKey(verifiedUserId(OTHER_SUB), '2026-11-25').pk).toBe(`USER#${OTHER_SUB}`);
  });

  it.each([
    ['empty', ''],
    ['a timestamp', '2026-11-25T00:00:00Z'],
    ['a day that does not exist', '2026-02-30'],
    ['a separator', '2026-11-25#x'],
    ['another partition', `USER#${OTHER_SUB}`],
  ])('rejects %s as a lookup day', (_name, value) => {
    expect(() => lookupCounterKey(USER, value)).toThrow(InvalidKeyError);
  });
});

describe('brew sort key', () => {
  it.each([
    ['Z', '2026-11-25T10:15:30Z', '2026-11-25T10:15:30.000Z'],
    ['a positive offset', '2026-11-25T00:30:00+01:00', '2026-11-24T23:30:00.000Z'],
    ['a negative offset', '2026-11-25T23:30:00-01:00', '2026-11-26T00:30:00.000Z'],
    ['nine fraction digits', '2026-11-25T10:15:30.123456789Z', '2026-11-25T10:15:30.123Z'],
    ['one fraction digit', '2026-11-25T10:15:30.5Z', '2026-11-25T10:15:30.500Z'],
  ])('normalises %s to fixed-width UTC', (_name, input, utc) => {
    expect(brewSortKey(input, ID)).toBe(`BREW#${utc}#${ID}`);
    expect(fixedWidthUtc(input)).toHaveLength(24);
  });

  it('sorts by time as a string, whatever the offset', () => {
    const earlier = brewSortKey('2026-11-25T10:00:00+05:00', ID); // 05:00Z
    const later = brewSortKey('2026-11-25T06:00:00Z', ID);
    expect(earlier < later).toBe(true);
  });

  it.each([
    ['empty', ''],
    ['a separator', '#'],
    ['a partition key', `USER#${OTHER_SUB}`],
    ['no offset', '2026-11-25T10:15:30'],
    ['lower-case t', '2026-11-25t10:15:30Z'],
    ['a date only', '2026-11-25'],
    ['a day that does not exist', '2026-02-29T10:00:00Z'],
    ['a leap second', '2026-12-31T23:59:60Z'],
    ['a time with a separator', '2026-11-25T10:15:30Z#X'],
    ['a year that leaves 0000 to 9999 in UTC', '0000-01-01T00:30:00+01:00'],
    ['a year past 9999 in UTC', '9999-12-31T23:30:00-01:00'],
    ['a number', 1_764_000_000_000],
  ])('rejects %s as the brew time', (_name, value) => {
    expect(() => brewSortKey(value as string, ID)).toThrow(InvalidKeyError);
  });

  it('builds the v2 key from the id alone, in the caller partition, and rejects a bad id (ADR 0103)', () => {
    expect(brewKeyV2(USER, ID)).toEqual({ pk: userPk(USER), sk: `BREW#${ID}` });
    expect(brewSortKeyV2(ID)).toBe(`BREW#${ID}`);
    for (const bad of ['', 'x', `${ID}#`, ID.toLowerCase()]) expect(() => brewSortKeyV2(bad)).toThrow(InvalidKeyError);
  });

  it('round-trips through its parser', () => {
    expect(parseBrewSortKey(brewSortKey('2026-11-25T10:15:30Z', ID))).toEqual({
      layout: 'v1',
      brewedAtUtc: '2026-11-25T10:15:30.000Z',
      brewId: ID,
    });
  });
});

describe('bean catalogue keys', () => {
  it('builds the bean, barcode and review-queue keys', () => {
    expect(beanMetaKey(BEAN)).toEqual({ pk: `BEAN#${BEAN}`, sk: 'META' });
    expect(barcodeKey('4006381333931')).toEqual({ pk: 'BARCODE#4006381333931', sk: 'BEAN' });
    expect(barcodeKey('0012345678905')).toEqual({ pk: 'BARCODE#0012345678905', sk: 'BEAN' });
    expect(reviewQueueKey(new Date('2026-11-25T10:15:30+01:00'), BEAN)).toEqual({
      gsi1pk: REVIEW_QUEUE_PK,
      gsi1sk: `2026-11-25T09:15:30.000Z#${BEAN}`,
    });
    expect(REVIEW_QUEUE_PK).toBe('REVIEW#UNVERIFIED');
  });

  it('writes the review-queue time as fixed-width UTC', () => {
    const { gsi1sk } = reviewQueueKey(new Date(Date.UTC(2026, 0, 2, 3, 4, 5, 6)), BEAN);
    expect(gsi1sk).toBe(`2026-01-02T03:04:05.006Z#${BEAN}`);
    expect(gsi1sk.indexOf('#')).toBe(24);
  });

  it('rejects an invalid or out-of-range creation time', () => {
    expect(() => reviewQueueKey(new Date('nonsense'), BEAN)).toThrow(InvalidKeyError);
    expect(() => reviewQueueKey(new Date(Date.UTC(10_000, 0, 1)), BEAN)).toThrow(InvalidKeyError);
    expect(() => utcOf(new Date(-62_198_755_200_001))).toThrow(InvalidKeyError);
  });

  it.each(BAD_IDS)('rejects %s as a bean id', (_name, value) => {
    const bad = value as string;
    expect(() => beanMetaKey(bad)).toThrow(InvalidKeyError);
    expect(() => reviewQueueKey(new Date(), bad)).toThrow(InvalidKeyError);
    expect(() => aggregateAllKey(bad)).toThrow(InvalidKeyError);
    expect(() => aggregateMethodKey(bad, 'v60')).toThrow(InvalidKeyError);
  });

  it('stores UPC-A as EAN-13 with a leading 0, so both forms of one product share one key', () => {
    expect(canonicalBarcode('012345678905')).toBe('0012345678905');
    expect(canonicalBarcode('0012345678905')).toBe('0012345678905');
    expect(barcodeKey('012345678905')).toEqual(barcodeKey('0012345678905'));
    expect(barcodeKey('036000291452')).toEqual({ pk: 'BARCODE#0036000291452', sk: 'BEAN' });
    expect(canonicalBarcode('4006381333931')).toBe('4006381333931');
  });

  it('the Open Food Facts cache is BARCODE#<EAN-13> / OFF, beside the pointer, for both forms', () => {
    expect(openFoodFactsCacheKey('4006381333931')).toEqual({ pk: 'BARCODE#4006381333931', sk: 'OFF' });
    expect(openFoodFactsCacheKey('036000291452')).toEqual({ pk: 'BARCODE#0036000291452', sk: 'OFF' });
    expect(openFoodFactsCacheKey('036000291452')).toEqual(openFoodFactsCacheKey('0036000291452'));
    expect(openFoodFactsCacheKey('036000291452').pk).toBe(barcodeKey('036000291452').pk);
    for (const bad of ['4006381333932', 'USER#x', '', '40063813339AB']) expect(() => openFoodFactsCacheKey(bad)).toThrow(InvalidKeyError);
  });

  it.each([
    ['an EAN-13 with a wrong check digit', '0012345678901'],
    ['an EAN-13 off by one in the check digit', '4006381333932'],
    ['a UPC-A with a wrong check digit', '012345678900'],
    ['swapped digits', '4006381339331'],
  ])('rejects %s', (_name, value) => {
    expect(() => canonicalBarcode(value)).toThrow(InvalidKeyError);
    expect(() => barcodeKey(value)).toThrow(InvalidKeyError);
  });

  it('never echoes a bad barcode in the error', () => {
    for (const value of ['0012345678901', 'USER#x', '12#4']) {
      try {
        barcodeKey(value);
        expect.unreachable();
      } catch (error) {
        expect(error).toBeInstanceOf(InvalidKeyError);
        expect((error as Error).message).not.toContain(value);
        expect((error as Error).message).toMatch(/^invalid barcode( check digit)?$/);
      }
    }
  });

  it.each([
    ['empty', ''],
    ['a separator', '#'],
    ['a partition key', `USER#${OTHER_SUB}`],
    ['too short (11 digits)', '01234567890'],
    ['too long (14 digits)', '01234567890123'],
    ['a barcode with a separator', '4006381333931#BEAN'],
    ['letters', '40063813339AB'],
    ['non-ASCII digits', '４００６３８１３３３９３１'],
    ['a number', 4006381333931],
  ])('rejects %s as a barcode', (_name, value) => {
    expect(() => barcodeKey(value as string)).toThrow(InvalidKeyError);
  });
});

describe('aggregate, rater and ranking keys', () => {
  it('builds the aggregate keys for every method in the vocabulary', () => {
    expect(aggregateAllKey(BEAN)).toEqual({ pk: `BEAN#${BEAN}`, sk: 'AGG#ALL' });
    for (const method of MethodSchema.options) {
      expect(aggregateMethodKey(BEAN, method)).toEqual({ pk: `BEAN#${BEAN}`, sk: `AGG#METHOD#${method}` });
    }
  });

  it('builds the top item key AGG#TOP#<method> for every method, and rejects what is not a method (ADR 0047)', () => {
    for (const method of MethodSchema.options) {
      expect(aggregateTopKey(BEAN, method)).toEqual({ pk: `BEAN#${BEAN}`, sk: `AGG#TOP#${method}` });
      expect(parseAggregateSortKey(`AGG#TOP#${method}`)).toEqual({ kind: 'top', method });
    }
    for (const bad of ['', 'ALL', 'V60', 'v60#x', '#']) expect(() => aggregateTopKey(BEAN, bad as Method)).toThrow(InvalidKeyError);
    expect(() => aggregateTopKey('not-an-id', 'v60')).toThrow(InvalidKeyError);
    for (const sk of ['AGG#TOP#', 'AGG#TOP#ALL', 'AGG#TOP#v60#x', 'AGG#TOP', 'AGG#top#v60']) expect(parseAggregateSortKey(sk)).toBeUndefined();
    // The other two kinds keep their own keys.
    expect(aggregateTopKey(BEAN, 'v60').sk).not.toBe(aggregateMethodKey(BEAN, 'v60').sk);
  });

  it.each([
    ['empty', ''],
    ['a separator', '#'],
    ['ALL, to collide with the all-methods item', 'ALL'],
    ['a partition key', `USER#${OTHER_SUB}`],
    ['an upper-case id', 'V60'],
    ['an id plus a separator', 'v60#x'],
  ])('rejects %s as a method', (_name, value) => {
    expect(() => aggregateMethodKey(BEAN, value as Method)).toThrow(InvalidKeyError);
  });

  it('builds the ranking keys for each facet', () => {
    expect(rankingKey({ kind: 'all' }, '2026-11-25')).toEqual({ pk: 'RANK#ALL', sk: '2026-11-25' });
    expect(rankingKey({ kind: 'method', value: 'v60' }, '2026-11-25')).toEqual({ pk: 'RANK#METHOD#v60', sk: '2026-11-25' });
    expect(rankingKey({ kind: 'process', value: 'washed' }, '2026-11-25').pk).toBe('RANK#PROCESS#washed');
    expect(rankingKey({ kind: 'roast_level', value: 'medium_light' }, '2026-11-25').pk).toBe('RANK#ROAST_LEVEL#medium_light');
    expect(rankingKey({ kind: 'price_band', value: 'under_15' }, '2026-11-25').pk).toBe('RANK#PRICE_BAND#under_15');
    expect(rankingKey({ kind: 'origin', value: 'indonesia' }, '2026-11-25')).toEqual({ pk: 'RANK#ORIGIN#indonesia', sk: '2026-11-25' });
  });

  it.each([
    ['an unknown kind', { kind: 'region', value: 'ethiopia' }],
    ['an origin from another list', { kind: 'origin', value: 'v60' }],
    ['an injected origin', { kind: 'origin', value: 'kenya#x' }],
    ['a value from another list', { kind: 'method', value: 'washed' }],
    ['an injected value', { kind: 'process', value: 'washed#x' }],
    ['an empty value', { kind: 'price_band', value: '' }],
    ['all with a value', { kind: 'all', value: 'v60' }],
    ['no kind', {}],
    ['null', null],
  ])('rejects %s as a ranking facet', (_name, facet) => {
    expect(() => rankingKey(facet as RankingFacet, '2026-11-25')).toThrow(InvalidKeyError);
  });

  it.each([
    ['empty', ''],
    ['a separator', '#'],
    ['a day that does not exist', '2026-02-30'],
    ['a timestamp', '2026-11-25T00:00:00Z'],
    ['a date with a suffix', '2026-11-25#x'],
  ])('rejects %s as a ranking period', (_name, period) => {
    expect(() => rankingKey({ kind: 'all' }, period)).toThrow(InvalidKeyError);
  });
});

describe('aggregate and ranking key parsers', () => {
  it('read back what the builders make, and nothing else', () => {
    for (const facet of [
      { kind: 'all' },
      { kind: 'method', value: 'v60' },
      { kind: 'process', value: 'washed' },
      { kind: 'roast_level', value: 'medium_light' },
      { kind: 'price_band', value: 'under_15' },
      { kind: 'origin', value: 'indonesia' },
    ] as const) {
      expect(parseRankingPk(rankingKey(facet, '2026-11-25').pk)).toEqual(facet);
    }
    for (const pk of ['RANK#', 'RANK#ORIGIN#v60', 'RANK#METHOD#washed', 'RANK#ALL#x', 'RANK#all', 'RANK#NOPE#v60', 'RANK#ORIGIN#kenya#x', 'BEAN#' + BEAN]) {
      expect(parseRankingPk(pk)).toBeUndefined();
    }
    expect(parseBeanPk(`BEAN#${BEAN}`)).toBe(BEAN);
    expect(parseBeanPk(`BEAN#${BEAN}#x`)).toBeUndefined();
    expect(parseAggregateSortKey('AGG#ALL')).toEqual({ kind: 'all' });
    expect(parseAggregateSortKey('AGG#METHOD#v60')).toEqual({ kind: 'method', method: 'v60' });
    for (const sk of ['AGG#', 'AGG#METHOD#', 'AGG#METHOD#ALL', 'AGG#METHOD#v60#x', 'META', 'AGG#all']) {
      expect(parseAggregateSortKey(sk)).toBeUndefined();
    }
  });
});

describe('sort key parsers', () => {
  it('accept their own keys and nothing else', () => {
    expect(parseShelfSortKey(`SHELF#${ID}`)).toBe(ID);
    expect(parseRecipeSortKey(`RECIPE#${ID}`)).toBe(ID);
    expect(parseReviewQueueSortKey(`2026-11-25T09:15:30.000Z#${BEAN}`)).toEqual({
      createdAtUtc: '2026-11-25T09:15:30.000Z',
      beanId: BEAN,
    });
    for (const sk of ['', '#', 'PROFILE', `SHELF#${ID}#x`, `RECIPE#${ID}`, `BREWID#${ID}`, `USER#${OTHER_SUB}`]) {
      expect(parseShelfSortKey(sk)).toBeUndefined();
    }
    for (const sk of ['', `BREWID#${ID}`, `BREW#${ID}#`, `BREW#${ID.slice(1)}`, `BREW#${ID}0`, `BREW#2026-13-45T09:15:30.000Z#${ID}`, `BREW#2026-11-25T09:15:30Z#${ID}`]) {
      expect(parseBrewSortKey(sk)).toBeUndefined();
    }
    // ADR 0103: the v2 brew key is the id alone; the two layouts are told apart by their patterns.
    expect(parseBrewSortKey(`BREW#${ID}`)).toEqual({ layout: 'v2', brewId: ID });
    expect(parseRecipeSortKey(`SHELF#${ID}`)).toBeUndefined();
    expect(parseReviewQueueSortKey(`2026-02-30T09:15:30.000Z#${BEAN}`)).toBeUndefined();
  });
});

describe('label photo keys (M1-T4d, ADR 0016)', () => {
  it('user-side items in the caller partition, the bean item without a user id', () => {
    expect(labelPhotoKey(USER, ID)).toEqual({ pk: `USER#${SUB}`, sk: `PHOTO#${ID}` });
    expect(pendingLabelPhotoKey(USER, ID)).toEqual({ pk: `USER#${SUB}`, sk: `PHOTO_PENDING#${ID}` });
    expect(labelPhotoCountKey(USER, ID)).toEqual({ pk: `USER#${SUB}`, sk: `BEANPHOTOS#${ID}` });
    expect(labelPhotoUploadCounterKey(USER, '2026-11-25')).toEqual({ pk: `USER#${SUB}`, sk: 'PHOTO_UPLOADS#2026-11-25' });
    const beanPhoto = beanLabelPhotoKey(ID, ID);
    expect(beanPhoto).toEqual({ pk: `BEAN#${ID}`, sk: `PHOTO#${ID}` });
    expect(JSON.stringify(beanPhoto)).not.toContain(SUB);
  });

  it('the prefixes do not overlap: a begins_with on PHOTO# finds only completed photos', () => {
    for (const sk of [pendingLabelPhotoKey(USER, ID).sk, labelPhotoUploadCounterKey(USER, '2026-11-25').sk, labelPhotoCountKey(USER, ID).sk]) {
      expect(sk.startsWith('PHOTO#')).toBe(false);
    }
  });

  it.each(['', ID.toLowerCase(), `${ID}#x`, ID.slice(1), `../${ID}`])('refuses the id %s', (bad) => {
    for (const build of [
      () => labelPhotoKey(USER, bad),
      () => pendingLabelPhotoKey(USER, bad),
      () => labelPhotoCountKey(USER, bad),
      () => beanLabelPhotoKey(bad, ID),
      () => beanLabelPhotoKey(ID, bad),
    ]) {
      expect(build).toThrow(InvalidKeyError);
    }
  });

  it('refuses a bad day and anything but a UserId', () => {
    expect(() => labelPhotoUploadCounterKey(USER, '2026-02-30')).toThrow(InvalidKeyError);
    expect(() => labelPhotoUploadCounterKey(USER, '2026-11-25#x')).toThrow(InvalidKeyError);
    const fake = { value: SUB } as unknown as UserId;
    expect(() => labelPhotoKey(fake, ID)).toThrow(InvalidKeyError);
    expect(() => pendingLabelPhotoKey(fake, ID)).toThrow(InvalidKeyError);
    expect(() => labelPhotoCountKey(fake, ID)).toThrow(InvalidKeyError);
    expect(() => labelPhotoUploadCounterKey(fake, '2026-11-25')).toThrow(InvalidKeyError);
  });
});

describe('feedback keys (M4-T14, ADR 0043)', () => {
  it('a message is FEEDBACK#<id> and the daily counter FEEDBACK_DAILY#<day>, both in the caller partition', () => {
    expect(feedbackKey(USER, ID)).toEqual({ pk: `USER#${SUB}`, sk: `FEEDBACK#${ID}` });
    expect(feedbackDailyKey(USER, '2026-11-25')).toEqual({ pk: `USER#${SUB}`, sk: 'FEEDBACK_DAILY#2026-11-25' });
    expect(feedbackKey(verifiedUserId(OTHER_SUB), ID).pk).toBe(`USER#${OTHER_SUB}`);
  });

  it('rejects ids and days that are not well formed, without echoing them', () => {
    expect(() => feedbackKey(USER, 'abc')).toThrow(InvalidKeyError);
    expect(() => feedbackKey(USER, `${ID}#x`)).toThrow(InvalidKeyError);
    expect(() => feedbackDailyKey(USER, '2026-02-30')).toThrow(InvalidKeyError);
    expect(() => feedbackDailyKey(USER, '2026-11-25#x')).toThrow(InvalidKeyError);
  });

  it('FEEDBACK# does not match FEEDBACK_DAILY#, so a begins_with on the message prefix finds no counter', () => {
    expect(feedbackDailyKey(USER, '2026-11-25').sk.startsWith('FEEDBACK#')).toBe(false);
  });
});

describe('subscription keys (M4-T10)', () => {
  const user = verifiedUserId('3f1c2b4a-9d8e-4f70-a1b2-c3d4e5f60718');

  it('builds the owner, user-side and marker keys and refuses parts that are not ids', () => {
    expect(appleOwnerKey('2000000123456789')).toEqual({ pk: 'APPLE_TX#2000000123456789', sk: 'OWNER' });
    expect(userAppleTransactionKey(user, '2000000123456789')).toEqual({ pk: 'USER#3f1c2b4a-9d8e-4f70-a1b2-c3d4e5f60718', sk: 'APPLE_TX#2000000123456789' });
    expect(parseUserAppleTransactionSortKey('APPLE_TX#42')).toBe('42');
    expect(parseUserAppleTransactionSortKey('APPLE_TX#4#2')).toBeUndefined();
    expect(parseUserAppleTransactionSortKey('SHELF#42')).toBeUndefined();
    expect(appleNotificationKey('AAAAAAAA-BBBB-4CCC-8DDD-EEEEEEEEEEEE')).toEqual({ pk: 'APPLE_NOTIF#aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee', sk: 'META' });
    for (const bad of ['', 'abc', '12#34', '1'.repeat(31), '\uff11\uff12\uff13']) {
      expect(() => appleOwnerKey(bad)).toThrow(InvalidKeyError);
      expect(isOriginalTransactionId(bad)).toBe(false);
    }
    for (const bad of ['', 'x', 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee#1']) expect(() => appleNotificationKey(bad)).toThrow(InvalidKeyError);
    expect(storedUserKeys('3f1c2b4a-9d8e-4f70-a1b2-c3d4e5f60718')).toEqual({
      pk: 'USER#3f1c2b4a-9d8e-4f70-a1b2-c3d4e5f60718',
      tombstone: { pk: 'DELETED#3f1c2b4a-9d8e-4f70-a1b2-c3d4e5f60718', sk: 'META' },
    });
    expect(() => storedUserKeys('x#y')).toThrow(InvalidKeyError);
  });
});

describe('tutorial keys (M10-T13; ADR 0092 point 2)', () => {
  const ULID = '01JABCDEFGHJKMNPQRSTVWXYZ0';

  it('builds the published, draft, history, counter, picture, upload and confirmation keys', () => {
    expect(tutorialPublishedKey('v60')).toEqual({ pk: 'TUTORIAL#v60', sk: 'PUBLISHED' });
    expect(tutorialDraftKey('v60')).toEqual({ pk: 'TUTORIAL#v60', sk: 'DRAFT' });
    expect(tutorialRevisionKey('v60', 12)).toEqual({ pk: 'TUTORIAL#v60', sk: 'REV#0000012' });
    expect(tutorialCounterKey()).toEqual({ pk: 'TUTORIALS', sk: 'REVISION' });
    expect(tutorialPictureKey(ULID)).toEqual({ pk: `TUTORIAL_PICTURE#${ULID}`, sk: 'META' });
    expect(tutorialUploadKey(ULID)).toEqual({ pk: `TUTORIAL_UPLOAD#${ULID}`, sk: 'META' });
    expect(curatedUploadKey(ULID)).toEqual({ pk: `CURATED_UPLOAD#${ULID}`, sk: 'META' });
    expect(tutorialConfirmationKey(ULID)).toEqual({ pk: `TUTORIAL_CONFIRM#${ULID}`, sk: 'META' });
  });

  it('sorts the revision copies by number', () => {
    expect(tutorialRevisionKey('v60', 9).sk < tutorialRevisionKey('v60', 10).sk).toBe(true);
  });

  it('refuses a part that is not a vocabulary method, an integer revision or a ULID', () => {
    for (const bad of ['', 'V60', 'v60#x', 'turkish_coffee', '__proto__']) {
      expect(() => tutorialPublishedKey(bad)).toThrow(InvalidKeyError);
      expect(() => tutorialDraftKey(bad)).toThrow(InvalidKeyError);
    }
    for (const bad of [0, -1, 1.5, 1_000_001, Number.NaN]) expect(() => tutorialRevisionKey('v60', bad)).toThrow(InvalidKeyError);
    for (const bad of ['', 'x', `${ULID}#1`]) {
      expect(() => tutorialPictureKey(bad)).toThrow(InvalidKeyError);
      expect(() => tutorialUploadKey(bad)).toThrow(InvalidKeyError);
      expect(() => curatedUploadKey(bad)).toThrow(InvalidKeyError);
      expect(() => tutorialConfirmationKey(bad)).toThrow(InvalidKeyError);
    }
  });
});

describe('coach keys (M15-T6)', () => {
  it('keeps the account state in the caller partition and the stage items outside any user', () => {
    const user = verifiedUserId('3f1c2b4a-9d8e-4f70-a1b2-c3d4e5f60718');
    expect(coachStateKey(user)).toEqual({ pk: 'USER#3f1c2b4a-9d8e-4f70-a1b2-c3d4e5f60718', sk: 'COACH#STATE' });
    expect(coachSpendKey('2026-12')).toEqual({ pk: 'COACH_SPEND#2026-12', sk: 'META' });
    expect(coachBrakeKey()).toEqual({ pk: 'COACH_BRAKE', sk: 'META' });
  });

  it('keeps a brew session under the caller partition, keyed by a server id only', () => {
    const user = verifiedUserId('3f1c2b4a-9d8e-4f70-a1b2-c3d4e5f60718');
    expect(coachBrewSessionKey(user, '01HZX3V9K5M7N2P4Q6R8S0T1VW')).toEqual({ pk: 'USER#3f1c2b4a-9d8e-4f70-a1b2-c3d4e5f60718', sk: 'COACH#BREW#01HZX3V9K5M7N2P4Q6R8S0T1VW' });
    for (const bad of ['', 'a note', '01HZX3V9K5M7N2P4Q6R8S0T1V', '01HZX3V9K5M7N2P4Q6R8S0T1VW#X', '01hzx3v9k5m7n2p4q6r8s0t1vw']) {
      expect(() => coachBrewSessionKey(user, bad)).toThrow(InvalidKeyError);
    }
  });

  it.each(['2026-13', '2026-1', '26-12', '2026-12#X', ''])('refuses the month %j', (month) => {
    expect(() => coachSpendKey(month)).toThrow(InvalidKeyError);
  });

  it('refuses a user id that did not come from the token', () => {
    expect(() => coachStateKey({ value: '3f1c2b4a-9d8e-4f70-a1b2-c3d4e5f60718' } as unknown as UserId)).toThrow(InvalidKeyError);
  });
});
