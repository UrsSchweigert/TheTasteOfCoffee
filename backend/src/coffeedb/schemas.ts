// What the lookup reads from CoffeeDB (M7-T73; ADR 0067 and its addendum of
// 2026-12-06). Everything is untrusted. Unknown keys are dropped by zod, and
// only the fields the contract's pick-flow routes (M7-T72) and the mappings of
// contracts/mappings/coffeedb/v1 need are read:
//
// - a country: the ISO code and the English name (RoasterCountry.label);
// - a roaster: the slug (our id and coffeedb_url are built from it), the name,
//   the city, and for the one-roaster read the country code and the website;
// - a coffee: the id (a UUID), the roaster's slug, the name, available,
//   archived, and the four values the mappings turn into prefill attributes
//   (origin country, variety, process, roast level).
//
// Nothing of prices, pictures, tasting notes or descriptions is read (ADR 0067
// addendum: no pictures; tasting notes are not part of prefill_attributes).
//
// Field names follow CoffeeDB's OpenAPI description as read on 2026-12-04 and
// 2026-12-06 (not in the repository); the description declares no field as
// required, so what the lookup cannot do without is required here.
//
// A record of a list that does not decode makes the whole page unusable: the
// client then refuses it, so a page is never half shown. An optional value that
// is only unusable in content (too long a URL, an odd country code) is left
// out. A country record that cannot be used is skipped instead (it could not be
// probed or shown anyway). Text is cleaned as Open Food Facts text is
// (openfoodfacts/text.ts).
//
// coffeedb_url is not read: the server builds it (ids.ts) from the roaster's
// slug or the coffee's id, which are therefore held to the contract's pattern.
import { z } from 'zod';
import { NAME_MAX_CODE_POINTS, cleanText } from '../openfoodfacts/text.ts';

/** maxLength of Roaster.name, city and website in contracts/openapi.yaml. */
export const ROASTER_NAME_MAX_CODE_POINTS = 120;
export const ROASTER_CITY_MAX_CODE_POINTS = 100;
export const ROASTER_WEBSITE_MAX_CODE_POINTS = 200;
/** maxLength of CatalogueCoffee.name in contracts/openapi.yaml, the same limit as a catalogue name. */
export const COFFEE_NAME_MAX_CODE_POINTS = NAME_MAX_CODE_POINTS;
/** maxLength of RoasterCountry.label in contracts/openapi.yaml. */
export const COUNTRY_NAME_MAX_CODE_POINTS = 100;
/** maxItems of RoasterCountryList.items in contracts/openapi.yaml: a longer list of countries is refused. */
export const MAX_COUNTRIES = 300;

/** A coffee id: a lower-case UUID, as the contract's CoffeeDbUrl takes it. */
export const COFFEEDB_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
/** A roaster slug, as the contract's CoffeeDbUrl takes it. */
export const ROASTER_SLUG = /^[a-z0-9-]{1,120}$/;
/** A country code as the lookup sends it: ISO 3166-1 alpha-2, lower case (the source wants lower case). */
export const COUNTRY_CODE = /^[a-z]{2}$/;
/** A variety, process or roast level id of CoffeeDB, bounded before it reaches a mapping. */
const REFERENCE_ID = /^[A-Za-z0-9_-]{1,64}$/;
const ANY_CASE_COUNTRY_CODE = /^[A-Za-z]{2}$/;

export interface CoffeeDbCountry {
  /** Lower case. */
  readonly code: string;
  /** The source's name of the country (English, as far as the description shows). */
  readonly name: string;
}

export interface CoffeeDbRoaster {
  readonly slug: string;
  readonly name: string;
  readonly city: string | undefined;
  /** Lower case; only asked for by the one-roaster read. */
  readonly countryCode: string | undefined;
  /** Only asked for by the one-roaster read. */
  readonly website: string | undefined;
}

export interface CoffeeDbCoffee {
  /** CoffeeDB's id of the coffee, a UUID. Never part of a response. */
  readonly id: string;
  /** The roaster's slug. Never part of a response. Undefined in a roaster's list (the path names the roaster) or when the source has none. */
  readonly roasterSlug: string | undefined;
  readonly name: string;
  readonly available: boolean;
  readonly archived: boolean;
  /** The coffee's origin country, lower case. */
  readonly countryCode: string | undefined;
  readonly varietyId: string | undefined;
  readonly processId: string | undefined;
  readonly roastLevel: string | undefined;
}

const text = z.string().nullish();

const countryRecord = z.object({ iso_code: z.string(), name: z.string() });

const roasterRecord = z.object({
  slug: z.string().regex(ROASTER_SLUG),
  name: z.string(),
  city: text,
  country_code: text,
  website: text,
});

const coffeeRecord = z.object({
  id: z.string().regex(COFFEEDB_UUID),
  roaster_slug: text,
  name: z.string(),
  available: z.boolean(),
  archived: z.boolean(),
  country_code: text,
  variety_id: text,
  process_id: text,
  roast_level: text,
});

/**
 * The list envelope, `{ data, pagination }`. Only `has_more` is read: an
 * offset list must say whether more follows. `limit`, `offset` and `total` are
 * not read.
 */
export const pageEnvelope = z.object({
  data: z.array(z.unknown()),
  pagination: z.object({ has_more: z.boolean().optional() }).optional(),
});

/** The error body, `{ error: { code, message } }`; only the code is read. */
export const errorEnvelope = z.object({ error: z.object({ code: z.string() }) });

function countryCode(value: string | null | undefined): string | undefined {
  return typeof value === 'string' && ANY_CASE_COUNTRY_CODE.test(value) ? value.toLowerCase() : undefined;
}

function referenceId(value: string | null | undefined): string | undefined {
  return typeof value === 'string' && REFERENCE_ID.test(value) ? value : undefined;
}

function slugOrUndefined(value: string | null | undefined): string | undefined {
  return typeof value === 'string' && ROASTER_SLUG.test(value) ? value : undefined;
}

/** A URL cut short is another URL, so one over the limit is left out rather than cut. */
function wholeText(value: string | null | undefined, maxCodePoints: number): string | undefined {
  const cleaned = cleanText(value, Number.MAX_SAFE_INTEGER);
  return cleaned !== undefined && Array.from(cleaned).length <= maxCodePoints ? cleaned : undefined;
}

/** A country, or undefined for a record that cannot be used. */
export function parseCountry(value: unknown): CoffeeDbCountry | undefined {
  const parsed = countryRecord.safeParse(value);
  if (!parsed.success) return undefined;
  const code = countryCode(parsed.data.iso_code);
  const name = cleanText(parsed.data.name, COUNTRY_NAME_MAX_CODE_POINTS);
  return code === undefined || name === undefined ? undefined : { code, name };
}

export function parseRoaster(value: unknown): CoffeeDbRoaster | undefined {
  const parsed = roasterRecord.safeParse(value);
  if (!parsed.success) return undefined;
  const record = parsed.data;
  const name = cleanText(record.name, ROASTER_NAME_MAX_CODE_POINTS);
  if (name === undefined) return undefined;
  return {
    slug: record.slug,
    name,
    city: cleanText(record.city, ROASTER_CITY_MAX_CODE_POINTS),
    countryCode: countryCode(record.country_code),
    website: wholeText(record.website, ROASTER_WEBSITE_MAX_CODE_POINTS),
  };
}

export function parseCoffee(value: unknown): CoffeeDbCoffee | undefined {
  const parsed = coffeeRecord.safeParse(value);
  if (!parsed.success) return undefined;
  const record = parsed.data;
  const name = cleanText(record.name, COFFEE_NAME_MAX_CODE_POINTS);
  if (name === undefined) return undefined;
  return {
    id: record.id,
    roasterSlug: slugOrUndefined(record.roaster_slug),
    name,
    available: record.available,
    archived: record.archived,
    countryCode: countryCode(record.country_code),
    varietyId: referenceId(record.variety_id),
    processId: referenceId(record.process_id),
    roastLevel: referenceId(record.roast_level),
  };
}
