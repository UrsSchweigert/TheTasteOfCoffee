// What the lookup reads from CoffeeDB (M7-T73; ADR 0067 and its addendum of
// 2026-12-06). Everything is untrusted. Unknown keys are dropped by zod, and
// only the fields the contract's pick-flow routes (M7-T72) and the mappings of
// contracts/mappings/coffeedb/v1 need are read:
//
// - a country: the ISO code and the English name (RoasterCountry.label);
// - a roaster: the slug (our id and coffeedb_url are built from it), the name,
//   the city, and for the one-roaster read the country code and the website;
// - a coffee: the id (a UUID), the roaster's slug, the name, available,
//   archived, the four values the mappings turn into prefill attributes
//   (origin country, variety, process, roast level), and since M12-T23a the
//   tasting notes, which are turned into flavour category ids at once
//   (flavour.ts) and never kept as words.
//
// Nothing of prices is read. A coffee's `description` (M7-T116; ADR 0076) is read by
// one call only, the one-coffee read behind GET /catalogue_coffees/{id} while
// the descriptions switch is on: it is cleaned to plain text (description.ts),
// lives in the 24-hour cache only and is never logged. No list asks for it. The
// one picture field read is a coffee's
// `image_url` (M7-T93; ADR 0072 option A2): it is kept only when it passes
// `parseImageUrl`, lives in the 24-hour cache only, and never reaches the app
// or a log line; the app gets our own `image_id` of it (ids.ts, `picture`).
// The roaster's logo is not read.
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
import type { FlavourCategory } from '../generated/contract.ts';
import { cleanDescription } from './description.ts';
import { flavourCategoriesOf } from './flavour.ts';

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
/** The longest picture address kept (our own bound; the address is never part of a response). */
export const IMAGE_URL_MAX_LENGTH = 500;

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
  /** The source's picture address, checked by parseImageUrl; undefined when there is none or it is not usable. Never part of a response or a log. */
  readonly imageUrl: string | undefined;
  /**
   * The flavour categories the roaster's tasting notes map to (M12-T23a, flavour.ts): ids only, in the vocabulary's order, at
   * least one. Absent when there are no notes or none maps. The notes themselves are not kept.
   */
  readonly flavourCategories?: readonly FlavourCategory[];
  /**
   * The roaster's description as plain text (description.ts), `null` when it
   * was asked for and there is none, absent when it was not asked for. Only the
   * one-coffee read asks. Never logged.
   */
  readonly description?: string | null;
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
  image_url: text,
  // A list of the roaster's words; read leniently by flavour.ts and never a reason to refuse the coffee.
  tasting_notes: z.unknown().optional(),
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

/**
 * The picture address of a coffee, or undefined. Kept only when it is an
 * https address of at most IMAGE_URL_MAX_LENGTH characters, with no
 * whitespace or control character, no userinfo, no port, no fragment, and a
 * host name (not an IP address). The WHATWG parser must agree: the address is
 * kept in its normalised form, which parseImageUrl returns again unchanged.
 * Which addresses may be fetched is decided again at fetch time (pictures/).
 */
export function parseImageUrl(value: string | null | undefined): string | undefined {
  if (typeof value !== 'string' || value.length === 0 || value.length > IMAGE_URL_MAX_LENGTH) return undefined;
  // eslint-disable-next-line no-control-regex -- control characters are the point
  if (/[\u0000-\u0020\u007f-\u009f]/.test(value)) return undefined;
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return undefined;
  }
  if (url.protocol !== 'https:' || url.username !== '' || url.password !== '' || url.port !== '' || url.hash !== '' || value.includes('#')) return undefined;
  if (url.hostname === '' || url.hostname.startsWith('[') || /^[0-9.]+$/.test(url.hostname)) return undefined;
  return url.href.length <= IMAGE_URL_MAX_LENGTH ? url.href : undefined;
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
  const flavourCategories = flavourCategoriesOf(record.tasting_notes);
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
    imageUrl: parseImageUrl(record.image_url),
    ...(flavourCategories === undefined ? {} : { flavourCategories }),
  };
}

/** The one-coffee read that asked for the description too (M7-T116). A description that is no text is "none", never a reason to refuse the coffee. */
export function parseCoffeeWithDescription(value: unknown): CoffeeDbCoffee | undefined {
  const coffee = parseCoffee(value);
  if (coffee === undefined) return undefined;
  return { ...coffee, description: cleanDescription((value as { readonly description?: unknown }).description) ?? null };
}

// ---- the newest offered lots, for "New today" (M7-T100; ADR 0073 point 1.2) ----

/**
 * A lot of the newest-offered list: the coffee as every list has it (with the
 * roaster's slug), when it was released and the country of its roaster. Only
 * what the pick needs; the roaster's name and city are not read (the roaster
 * is read by its own call when shown).
 */
export interface CoffeeDbPoolLot {
  readonly coffee: CoffeeDbCoffee;
  /** `released_at` as epoch milliseconds; undefined when the lot has none or it does not read. */
  readonly releasedAtMs: number | undefined;
  /** The country of the lot's roaster, lower case (not the coffee's origin); undefined when the lot does not carry it. */
  readonly roasterCountryCode: string | undefined;
}

const poolRecord = coffeeRecord.extend({
  released_at: text,
  // The shape of the roaster a lot carries is confirmed by the lead's live read (ADR 0073); read leniently below, and never a reason to drop the lot.
  roaster: z.unknown().optional(),
  roaster_country_code: z.unknown().optional(),
});

const GERMAN_NAMES = new Set(['germany', 'deutschland', 'federal republic of germany']);

/**
 * A country as a lot may carry it: a two-letter code, a name ("Germany",
 * "Deutschland"), or an object with `code`, `iso_code`, `country_code` or
 * `name`. Anything else is undefined (not German), and never an error.
 */
function lenientCountry(value: unknown, depth = 0): string | undefined {
  if (typeof value === 'string') {
    const trimmed = value.trim();
    const code = countryCode(trimmed);
    if (code !== undefined) return code;
    return GERMAN_NAMES.has(trimmed.toLowerCase()) ? 'de' : undefined;
  }
  if (typeof value === 'object' && value !== null && !Array.isArray(value) && depth < 2) {
    const record = value as Record<string, unknown>;
    for (const key of ['code', 'iso_code', 'country_code', 'name']) {
      const found = lenientCountry(record[key], depth + 1);
      if (found !== undefined) return found;
    }
  }
  return undefined;
}

function nestedField(value: unknown, key: string): unknown {
  return typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>)[key] : undefined;
}

/** A lot of the newest-offered list, or undefined for a record the pick cannot use (no name, no roaster slug, a bad id). */
export function parsePoolLot(value: unknown): CoffeeDbPoolLot | undefined {
  const parsed = poolRecord.safeParse(value);
  if (!parsed.success) return undefined;
  const record = parsed.data;
  const coffee = parseCoffee(record);
  if (coffee === undefined) return undefined;
  const nestedSlug = nestedField(record.roaster, 'slug');
  const roasterSlug = slugOrUndefined(record.roaster_slug) ?? slugOrUndefined(typeof nestedSlug === 'string' ? nestedSlug : undefined);
  if (roasterSlug === undefined) return undefined;
  const released = typeof record.released_at === 'string' && /^\d{4}-\d{2}-\d{2}/.test(record.released_at) ? Date.parse(record.released_at) : Number.NaN;
  return {
    coffee: { ...coffee, roasterSlug },
    releasedAtMs: Number.isNaN(released) ? undefined : released,
    roasterCountryCode:
      lenientCountry(nestedField(record.roaster, 'country_code')) ??
      lenientCountry(nestedField(record.roaster, 'country')) ??
      lenientCountry(record.roaster_country_code),
  };
}
