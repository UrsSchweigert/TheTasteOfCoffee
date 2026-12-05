// What the import reads from CoffeeDB (M7-T5; ADR 0053). Everything is
// untrusted. Unknown keys are dropped by zod; only the fields the roaster
// import (M7-T6) and the lot import (M7-T21) need are read.
//
// Field names, types and nullability were checked against CoffeeDB's OpenAPI
// description (3.1, fetched by the owner on 2026-12-04; not in the repo). It
// declares no field of a roaster or a lot as required: what this import cannot
// do without (ids, slug, name, the two flags) is required here all the same.
//
// A field of the wrong type, or a required field that is missing or empty after
// cleaning, makes the record unusable, and the client then refuses the whole
// page ("a body that does not decode writes nothing of that page", ADR 0053
// point 1). An optional value that is only unusable in content (too long a
// URL, an odd country code) is left out. Text is cleaned as Open Food Facts
// text is (openfoodfacts/text.ts).
//
// coffeedb_url is not read: the server builds it (contract, CoffeeDbUrl) from
// the roaster's slug or the lot's id, which are therefore held to its pattern.
import { z } from 'zod';
import { NAME_MAX_CODE_POINTS, cleanText } from '../openfoodfacts/text.ts';

/** maxLength of Roaster.name, city and website in contracts/openapi.yaml. */
export const ROASTER_NAME_MAX_CODE_POINTS = 120;
export const ROASTER_CITY_MAX_CODE_POINTS = 100;
export const ROASTER_WEBSITE_MAX_CODE_POINTS = 200;
/** maxLength of CatalogueCoffee.name in contracts/openapi.yaml, the same limit as a catalogue name. */
export const LOT_NAME_MAX_CODE_POINTS = NAME_MAX_CODE_POINTS;
export const TASTING_NOTE_MAX_CODE_POINTS = 100;
export const MAX_TASTING_NOTES = 30;
export const IMAGE_URL_MAX_LENGTH = 500;

/** A roaster or lot id: a lower-case UUID, as the contract's CoffeeDbUrl takes a lot's. */
export const COFFEEDB_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const ROASTER_SLUG = /^[a-z0-9-]{1,120}$/;
/** A variety, process or roast level id of CoffeeDB. Bounded, because unmapped ids are counted in the run log (M7-T21). */
const REFERENCE_ID = /^[A-Za-z0-9_-]{1,64}$/;
const COUNTRY_CODE = /^[A-Za-z]{2}$/;

export interface CoffeeDbRoaster {
  readonly id: string;
  readonly slug: string;
  readonly name: string;
  readonly city: string | undefined;
  /** Lower case. */
  readonly countryCode: string | undefined;
  readonly website: string | undefined;
}

export interface CoffeeDbCoffeeLot {
  readonly id: string;
  readonly roasterId: string;
  readonly name: string;
  readonly available: boolean;
  readonly archived: boolean;
  /** The coffee's origin, lower case. */
  readonly countryCode: string | undefined;
  readonly varietyId: string | undefined;
  readonly processId: string | undefined;
  readonly roastLevel: string | undefined;
  readonly tastingNotes: readonly string[];
  /** An https URL as CoffeeDB gave it; the image copy (M7-T24) applies its own host allowlist. */
  readonly imageUrl: string | undefined;
}

const text = z.string().nullish();

const roasterRecord = z.object({
  id: z.string().regex(COFFEEDB_UUID),
  slug: z.string().regex(ROASTER_SLUG),
  name: z.string(),
  city: text,
  country_code: text,
  website: text,
});

const coffeeLotRecord = z.object({
  id: z.string().regex(COFFEEDB_UUID),
  roaster_id: z.string().regex(COFFEEDB_UUID),
  name: z.string(),
  available: z.boolean(),
  archived: z.boolean(),
  country_code: text,
  variety_id: text,
  process_id: text,
  roast_level: text,
  tasting_notes: z.array(z.string()).nullish(),
  image_url: text,
});

/**
 * The list envelope, `{ data, pagination }`. `limit`, `offset` and `total` are
 * not read; `next_cursor` belongs to cursor walks only and is null when one is
 * complete. Which of these a call needs is the client's rule.
 */
export const pageEnvelope = z.object({
  data: z.array(z.unknown()),
  pagination: z
    .object({
      has_more: z.boolean().optional(),
      next_cursor: z.string().nullish(),
    })
    .optional(),
});

export type PageEnvelope = z.infer<typeof pageEnvelope>;

/** The error body, `{ error: { code, message } }`; only the code is read. */
export const errorEnvelope = z.object({ error: z.object({ code: z.string() }) });

function countryCode(value: string | null | undefined): string | undefined {
  return typeof value === 'string' && COUNTRY_CODE.test(value) ? value.toLowerCase() : undefined;
}

function referenceId(value: string | null | undefined): string | undefined {
  return typeof value === 'string' && REFERENCE_ID.test(value) ? value : undefined;
}

/** A URL cut short is another URL, so one over the limit is left out rather than cut. */
function wholeText(value: string | null | undefined, maxCodePoints: number): string | undefined {
  const cleaned = cleanText(value, Number.MAX_SAFE_INTEGER);
  return cleaned !== undefined && Array.from(cleaned).length <= maxCodePoints ? cleaned : undefined;
}

function httpsUrl(value: string | null | undefined): string | undefined {
  if (typeof value !== 'string' || value.length > IMAGE_URL_MAX_LENGTH || !URL.canParse(value)) return undefined;
  const url = new URL(value);
  return url.protocol === 'https:' && url.username === '' && url.password === '' ? url.href : undefined;
}

export function parseRoaster(value: unknown): CoffeeDbRoaster | undefined {
  const parsed = roasterRecord.safeParse(value);
  if (!parsed.success) return undefined;
  const record = parsed.data;
  const name = cleanText(record.name, ROASTER_NAME_MAX_CODE_POINTS);
  if (name === undefined) return undefined;
  return {
    id: record.id,
    slug: record.slug,
    name,
    city: cleanText(record.city, ROASTER_CITY_MAX_CODE_POINTS),
    countryCode: countryCode(record.country_code),
    website: wholeText(record.website, ROASTER_WEBSITE_MAX_CODE_POINTS),
  };
}

export function parseCoffeeLot(value: unknown): CoffeeDbCoffeeLot | undefined {
  const parsed = coffeeLotRecord.safeParse(value);
  if (!parsed.success) return undefined;
  const record = parsed.data;
  const name = cleanText(record.name, LOT_NAME_MAX_CODE_POINTS);
  if (name === undefined) return undefined;
  return {
    id: record.id,
    roasterId: record.roaster_id,
    name,
    available: record.available,
    archived: record.archived,
    countryCode: countryCode(record.country_code),
    varietyId: referenceId(record.variety_id),
    processId: referenceId(record.process_id),
    roastLevel: referenceId(record.roast_level),
    tastingNotes: (record.tasting_notes ?? [])
      .map((note) => cleanText(note, TASTING_NOTE_MAX_CODE_POINTS))
      .filter((note) => note !== undefined)
      .slice(0, MAX_TASTING_NOTES),
    imageUrl: httpsUrl(record.image_url),
  };
}
