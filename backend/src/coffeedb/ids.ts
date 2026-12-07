// Our ids for CoffeeDB records (M7-T75; ADR 0053 point 2, ADR 0067 points 2 and
// 3 and the addendum of 2026-12-06). Pure functions, no table, no clock.
//
// - An id is derived by a hash from the kind and the source's identifier: a
//   country from its ISO code, a roaster from its slug (the source's roaster
//   route takes the slug), a coffee from its UUID, a picture from its checked address. The same record always gets
//   the same id, without a stored list, and the kinds never share one.
// - It has the contract's `Id` form: 26 characters of Crockford base32, 128
//   bits of SHA-256 with the two top bits clear, so it is also a well-formed
//   ULID like every other id of ours.
// - The way back from our id to the source is a table item (the lookup's
//   store), except for countries: there are only 26 x 26 two-letter codes, so
//   the id of each is known here.
// - coffeedb_url is built here from the slug or the UUID, never read from the
//   source, and checked against the contract's pattern.
//
// No CoffeeDB id or slug is ever part of a response: callers answer with these
// ids and the URL only.
import { createHash } from 'node:crypto';
import { CoffeeDbUrlSchema, IdSchema } from '../generated/contract.ts';
import { COFFEEDB_UUID, COUNTRY_CODE, ROASTER_SLUG, parseImageUrl } from './schemas.ts';

export type CoffeeDbRecordKind = 'country' | 'roaster' | 'coffee' | 'picture';

const ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
/** Changing this changes every id: a new version needs a decision and a migration of the kept records. */
const DOMAIN = 'cupmark-coffeedb-id-v1';

/** The `picture` kind (M7-T93) hashes the address checked by parseImageUrl, in its normalised form; the id is never the address. */
const SOURCE_ID: Readonly<Record<CoffeeDbRecordKind, (sourceId: string) => boolean>> = {
  country: (sourceId) => COUNTRY_CODE.test(sourceId),
  roaster: (sourceId) => ROASTER_SLUG.test(sourceId),
  coffee: (sourceId) => COFFEEDB_UUID.test(sourceId),
  picture: (sourceId) => parseImageUrl(sourceId) === sourceId,
};

/** A source identifier of the wrong form. The message is fixed: the value is never echoed. */
export class InvalidCoffeeDbSourceIdError extends Error {
  public override readonly name = 'InvalidCoffeeDbSourceIdError';

  public constructor() {
    super('invalid CoffeeDB source id');
  }
}

/** Whether `sourceId` is a valid identifier of a record of `kind` (lower-case ISO code, slug or UUID). */
export function isCoffeeDbSourceId(kind: CoffeeDbRecordKind, sourceId: string): boolean {
  return SOURCE_ID[kind](sourceId);
}

/** 128 bits as 26 base32 symbols: the first carries the top 3 bits (2 of them padding), the rest 5 each. */
function base32Of128(bytes: Uint8Array): string {
  let value = 0n;
  for (const byte of bytes.subarray(0, 16)) value = (value << 8n) | BigInt(byte);
  let text = '';
  for (let i = 0; i < 26; i += 1) {
    text = `${ALPHABET.charAt(Number(value & 31n))}${text}`;
    value >>= 5n;
  }
  return text;
}

/**
 * Our id of a CoffeeDB record. Throws InvalidCoffeeDbSourceIdError for a
 * source identifier of the wrong form (so nothing odd is ever hashed into an
 * id that then looks valid).
 */
export function coffeeDbId(kind: CoffeeDbRecordKind, sourceId: string): string {
  if (!isCoffeeDbSourceId(kind, sourceId)) throw new InvalidCoffeeDbSourceIdError();
  const digest = createHash('sha256').update(`${DOMAIN}\u0000${kind}\u0000${sourceId}`, 'utf8').digest();
  const id = base32Of128(digest);
  // Holds by construction; checked so a change here cannot slip past the contract.
  if (!IdSchema.safeParse(id).success) throw new InvalidCoffeeDbSourceIdError();
  return id;
}

export const countryId = (countryCode: string): string => coffeeDbId('country', countryCode);
export const roasterId = (roasterSlug: string): string => coffeeDbId('roaster', roasterSlug);
export const catalogueCoffeeId = (coffeeUuid: string): string => coffeeDbId('coffee', coffeeUuid);
/** The id of a picture (contract `image_id`): from its checked address, so a new address is a new picture. */
export const pictureId = (imageUrl: string): string => coffeeDbId('picture', imageUrl);

let countryCodes: ReadonlyMap<string, string> | undefined;

/** The country code of one of our country ids, or undefined for any other id. */
export function countryCodeOfId(id: string): string | undefined {
  if (countryCodes === undefined) {
    const map = new Map<string, string>();
    for (const first of 'abcdefghijklmnopqrstuvwxyz') {
      for (const second of 'abcdefghijklmnopqrstuvwxyz') {
        const code = `${first}${second}`;
        map.set(countryId(code), code);
      }
    }
    countryCodes = map;
  }
  return countryCodes.get(id);
}

const COFFEEDB_SITE = 'https://coffeedb.pro';

function checkedUrl(url: string): string {
  if (!CoffeeDbUrlSchema.safeParse(url).success) throw new InvalidCoffeeDbSourceIdError();
  return url;
}

/** The CoffeeDB page of a roaster, for the credit "Data by coffeeDB" (contract `CoffeeDbUrl`). */
export function roasterCoffeeDbUrl(roasterSlug: string): string {
  if (!isCoffeeDbSourceId('roaster', roasterSlug)) throw new InvalidCoffeeDbSourceIdError();
  return checkedUrl(`${COFFEEDB_SITE}/roasters/${roasterSlug}`);
}

/** The CoffeeDB page of a coffee, for the credit "Data by coffeeDB" (contract `CoffeeDbUrl`). */
export function coffeeCoffeeDbUrl(coffeeUuid: string): string {
  if (!isCoffeeDbSourceId('coffee', coffeeUuid)) throw new InvalidCoffeeDbSourceIdError();
  return checkedUrl(`${COFFEEDB_SITE}/coffees/${coffeeUuid}`);
}
