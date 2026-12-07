// The table side of the pictures (M7-T93): the way back from a picture id to
// its address with the record's 24-hour life, and the caller's daily picture
// count in the caller's own partition, apart from the CoffeeDB lookups.
import { describe, expect, it } from 'vitest';
import { pictureId } from '../../src/coffeedb/ids.ts';
import { COFFEEDB_REF_TTL_SECONDS, CoffeeDbStore } from '../../src/repository/coffeedb-store.ts';
import { AccountDeletedError, InvalidValuesError } from '../../src/repository/errors.ts';
import { tombstoneKey } from '../../src/repository/keys.ts';
import { verifiedUserId } from '../events.ts';
import { ConditionTable } from './condition-table.ts';

const ALICE = verifiedUserId('3f1c2b4a-9d8e-4f70-a1b2-c3d4e5f60718');
const BOB = verifiedUserId('9a8b7c6d-5e4f-4a3b-8c2d-1e0f9a8b7c6d');
const T0 = Date.parse('2026-12-07T10:20:30.000Z');
const ADDRESS = 'https://shop.example/pictures/coffee.jpg';
const IMAGE_ID = pictureId(ADDRESS);

function setup(): { table: ConditionTable; store: CoffeeDbStore; clock: { now: number } } {
  const table = new ConditionTable();
  const clock = { now: T0 };
  return { table, clock, store: new CoffeeDbStore({ client: table.client, tableName: 'cupmark-test-main', now: () => new Date(clock.now) }) };
}

describe('the way back from a picture id', () => {
  it('is written with the records, under CDB#, holding only the address and its life of 24 h', async () => {
    const { table, store } = setup();
    await store.writeRefs([{ kind: 'picture', imageId: IMAGE_ID, imageUrl: ADDRESS }], new Date(T0));
    expect(table.get(`CDB#PICTURE#${IMAGE_ID}`, 'META')).toStrictEqual({
      pk: `CDB#PICTURE#${IMAGE_ID}`,
      sk: 'META',
      type: 'CDB_PICTURE',
      source: 'coffeedb',
      listed_at: '2026-12-07T10:20:30.000Z',
      expires_at: T0 / 1000 + COFFEEDB_REF_TTL_SECONDS,
      image_url: ADDRESS,
    });
    expect(COFFEEDB_REF_TTL_SECONDS).toBeLessThanOrEqual(24 * 60 * 60);
  });

  it('is read while live, with the moment the record\'s cache ends', async () => {
    const { store } = setup();
    await store.writeRefs([{ kind: 'picture', imageId: IMAGE_ID, imageUrl: ADDRESS }], new Date(T0));
    expect(await store.readPicture(IMAGE_ID)).toStrictEqual({ imageUrl: ADDRESS, expiresAtMs: T0 + COFFEEDB_REF_TTL_SECONDS * 1000 });
  });

  it('is never read once expired, though the item is still in the table', async () => {
    const { table, store, clock } = setup();
    await store.writeRefs([{ kind: 'picture', imageId: IMAGE_ID, imageUrl: ADDRESS }], new Date(T0));
    clock.now = T0 + COFFEEDB_REF_TTL_SECONDS * 1000 - 1000;
    expect(await store.readPicture(IMAGE_ID)).toBeDefined();
    clock.now = T0 + COFFEEDB_REF_TTL_SECONDS * 1000;
    expect(table.get(`CDB#PICTURE#${IMAGE_ID}`, 'META')).toBeDefined();
    expect(await store.readPicture(IMAGE_ID)).toBeUndefined();
  });

  it('is unknown for an id nobody listed', async () => {
    const { store } = setup();
    expect(await store.readPicture(pictureId('https://shop.example/none.jpg'))).toBeUndefined();
  });

  it('is refused for an item whose address does not hash to its id (a changed or planted item)', async () => {
    const { table, store } = setup();
    table.put({ pk: `CDB#PICTURE#${IMAGE_ID}`, sk: 'META', type: 'CDB_PICTURE', source: 'coffeedb', expires_at: T0 / 1000 + 600, image_url: 'https://elsewhere.example/other.jpg' });
    expect(await store.readPicture(IMAGE_ID)).toBeUndefined();
  });

  it.each([
    ['an address that is no https address', 'http://shop.example/a.jpg'],
    ['an address with a port', 'https://shop.example:444/a.jpg'],
    ['an IP address', 'https://10.0.0.1/a.jpg'],
  ])('is not written for %s', async (_name, imageUrl) => {
    const { store } = setup();
    await expect(store.writeRefs([{ kind: 'picture', imageId: IMAGE_ID, imageUrl }], new Date(T0))).rejects.toBeInstanceOf(InvalidValuesError);
  });

  it('is not written with an id that is not the address\'s', async () => {
    const { store } = setup();
    await expect(store.writeRefs([{ kind: 'picture', imageId: pictureId('https://shop.example/other.jpg'), imageUrl: ADDRESS }], new Date(T0))).rejects.toBeInstanceOf(InvalidValuesError);
  });

  it('writing it twice, also at once, gives the same item', async () => {
    const { table, store } = setup();
    const ref = { kind: 'picture' as const, imageId: IMAGE_ID, imageUrl: ADDRESS };
    await Promise.all([store.writeRefs([ref], new Date(T0)), store.writeRefs([ref, ref], new Date(T0))]);
    expect(table.get(`CDB#PICTURE#${IMAGE_ID}`, 'META')?.image_url).toBe(ADDRESS);
  });
});

describe('the caller\'s daily picture count', () => {
  it('counts per user and UTC day in the caller\'s own partition, apart from the lookups', async () => {
    const { table, store } = setup();
    expect(await store.reservePicture(ALICE, 2)).toBe('reserved');
    expect(await store.reservePicture(ALICE, 2)).toBe('reserved');
    expect(await store.reservePicture(ALICE, 2)).toBe('caller_cap');
    expect(table.get(`USER#${ALICE.value}`, 'PICTURE_DAILY#2026-12-07')).toStrictEqual({
      pk: `USER#${ALICE.value}`,
      sk: 'PICTURE_DAILY#2026-12-07',
      type: 'PICTURE_DAILY',
      pictures: 2,
      expires_at: Date.parse('2026-12-07T00:00:00.000Z') / 1000 + 2 * 24 * 60 * 60,
    });
    expect(table.get(`USER#${ALICE.value}`, 'CDB_LOOKUPS#2026-12-07')).toBeUndefined();
    // Another user has its own count.
    expect(await store.reservePicture(BOB, 2)).toBe('reserved');
    expect(table.get(`USER#${BOB.value}`, 'PICTURE_DAILY#2026-12-07')?.pictures).toBe(1);
  });

  it('does not touch the CoffeeDB budget or the caller\'s lookup count (a picture fetch is not a CoffeeDB call)', async () => {
    const { table, store } = setup();
    await store.reservePicture(ALICE, 5);
    expect([...table.keys()].filter((key) => key.startsWith('CDB#LIMIT'))).toEqual([]);
  });

  it('starts again on the next UTC day', async () => {
    const { store, clock } = setup();
    expect(await store.reservePicture(ALICE, 1)).toBe('reserved');
    expect(await store.reservePicture(ALICE, 1)).toBe('caller_cap');
    clock.now = Date.parse('2026-12-08T00:00:00.000Z');
    expect(await store.reservePicture(ALICE, 1)).toBe('reserved');
  });

  it('parallel callers cannot overshoot the cap', async () => {
    const { table, store } = setup();
    const results = await Promise.all(Array.from({ length: 10 }, () => store.reservePicture(ALICE, 3)));
    expect(results.filter((result) => result === 'reserved')).toHaveLength(3);
    expect(table.get(`USER#${ALICE.value}`, 'PICTURE_DAILY#2026-12-07')?.pictures).toBe(3);
  });

  it('a cap of 0 counts nothing; a bad cap is refused', async () => {
    const { table, store } = setup();
    expect(await store.reservePicture(ALICE, 0)).toBe('caller_cap');
    expect(table.get(`USER#${ALICE.value}`, 'PICTURE_DAILY#2026-12-07')).toBeUndefined();
    await expect(store.reservePicture(ALICE, -1)).rejects.toBeInstanceOf(InvalidValuesError);
    await expect(store.reservePicture(ALICE, 1.5)).rejects.toBeInstanceOf(InvalidValuesError);
  });

  it('a deleted account counts nothing and is an error', async () => {
    const { table, store } = setup();
    table.put({ ...tombstoneKey(ALICE), expires_at: T0 / 1000 + 3600 });
    await expect(store.reservePicture(ALICE, 5)).rejects.toBeInstanceOf(AccountDeletedError);
    expect(table.get(`USER#${ALICE.value}`, 'PICTURE_DAILY#2026-12-07')).toBeUndefined();
  });
});
