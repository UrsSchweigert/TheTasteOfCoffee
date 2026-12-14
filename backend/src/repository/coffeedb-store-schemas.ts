// The shapes of the stored CoffeeDB items: only the parsed fields (split out of coffeedb-store.ts, M19-T37).
import { z } from 'zod';
import { DESCRIPTION_MAX_CODE_POINTS } from '../coffeedb/description.ts';
import { CATEGORY_ORDER } from '../coffeedb/flavour.js';
import { MAX_CATEGORIES } from '../coffeedb/flavour.ts';
import { COFFEEDB_UUID, COUNTRY_CODE, ROASTER_SLUG, parseImageUrl } from '../coffeedb/schemas.ts';
import type { CoffeeDbCoffee, CoffeeDbPoolLot, CoffeeDbRoaster } from '../coffeedb/schemas.ts';
import { FlavourCategorySchema, IdSchema } from '../generated/contract.ts';
import { DAILY_LOOK_MAX, ITEM, SOURCE } from './coffeedb-store-types.ts';
import type { HighlightFlag } from './coffeedb-store-types.ts';
import { HIGHLIGHT_SCOPE_PATTERN } from './keys.ts';

export const highlightDayItem = z.object({
  type: z.literal(ITEM.highlightDay),
  source: z.literal(SOURCE),
  date: z.string(),
  scopes: z.array(z.string().regex(HIGHLIGHT_SCOPE_PATTERN)),
});

export const highlightFlagItem = z.object({
  type: z.literal(ITEM.highlightFlag),
  catalogue_coffee_id: IdSchema,
  quality: z.enum(['good', 'poor']),
  flag_by: z.enum(['operator', 'phones']).optional(),
  set_at: z.string(),
  coffee_id: z.string().regex(COFFEEDB_UUID),
  roaster_slug: z.string().regex(ROASTER_SLUG),
  country: z.string().regex(COUNTRY_CODE).optional(),
});

export function highlightFlagOf(raw: Record<string, unknown> | undefined): HighlightFlag | undefined {
  const parsed = highlightFlagItem.safeParse(raw);
  if (!parsed.success) return undefined;
  const item = parsed.data;
  return { catalogueCoffeeId: item.catalogue_coffee_id, quality: item.quality, by: item.flag_by ?? 'operator', setAt: item.set_at, coffeeId: item.coffee_id, roasterSlug: item.roaster_slug, countryCode: item.country };
}

// ---- stored shapes: only the parsed fields ----

export const optionalText = z.string().min(1).optional();
export const countryValue = z.array(z.object({ code: z.string().regex(COUNTRY_CODE), name: z.string().min(1) }).strict());
// Absent fields are left out of the stored map; the transforms give them back as `undefined`.
export const roasterValue = z
  .object({
    slug: z.string().regex(ROASTER_SLUG),
    name: z.string().min(1),
    city: optionalText,
    countryCode: z.string().regex(COUNTRY_CODE).optional(),
    website: optionalText,
  })
  .strict()
  .transform((r): CoffeeDbRoaster => ({ slug: r.slug, name: r.name, city: r.city, countryCode: r.countryCode, website: r.website }));
export const coffeeFields = z
  .object({
    id: z.string().regex(COFFEEDB_UUID),
    roasterSlug: z.string().regex(ROASTER_SLUG).optional(),
    name: z.string().min(1),
    available: z.boolean(),
    archived: z.boolean(),
    countryCode: z.string().regex(COUNTRY_CODE).optional(),
    varietyId: optionalText,
    processId: optionalText,
    roastLevel: optionalText,
    imageUrl: z.string().refine((value) => parseImageUrl(value) === value).optional(),
    // Since M12-T23a: the mapped flavour category ids, never the roaster's words. An item written before has none.
    flavourCategories: z.array(FlavourCategorySchema).min(1).max(MAX_CATEGORIES).optional(),
  })
  .strict();
export function coffeeFrom(c: z.infer<typeof coffeeFields>): CoffeeDbCoffee {
  return {
    id: c.id,
    roasterSlug: c.roasterSlug,
    name: c.name,
    available: c.available,
    archived: c.archived,
    countryCode: c.countryCode,
    varietyId: c.varietyId,
    processId: c.processId,
    roastLevel: c.roastLevel,
    imageUrl: c.imageUrl,
    ...(c.flavourCategories === undefined ? {} : { flavourCategories: CATEGORY_ORDER.filter((id) => c.flavourCategories?.includes(id)) }),
  };
}
/** A coffee in a list or a pool page: no description can be in it. */
export const coffeeValue = coffeeFields.transform(coffeeFrom);
/** The one-coffee item (M7-T116): it may also hold the description. */
export const coffeeRecordValue = coffeeFields
  .extend({
    description: z
      .string()
      .min(1)
      .refine((value) => Array.from(value).length <= DESCRIPTION_MAX_CODE_POINTS)
      .nullable()
      .optional(),
  })
  .transform(({ description, ...c }): CoffeeDbCoffee => ({ ...coffeeFrom(c), ...(description === undefined ? {} : { description }) }));
export const poolLotValue = z
  .object({ coffee: coffeeValue, releasedAtMs: z.number().int().optional(), roasterCountryCode: z.string().regex(COUNTRY_CODE).optional() })
  .strict()
  .transform((l): CoffeeDbPoolLot => ({ coffee: l.coffee, releasedAtMs: l.releasedAtMs, roasterCountryCode: l.roasterCountryCode }));
export const poolPageValue = z.object({ items: z.array(poolLotValue), hasMore: z.boolean() }).strict();
export const roasterPageValue = z.object({ items: z.array(roasterValue), hasMore: z.boolean() }).strict();
export const coffeePageValue = z.object({ items: z.array(coffeeValue), hasMore: z.boolean() }).strict();

export const epochSeconds = z.number().int().nonnegative();
export const dailyLookItem = z.object({
  type: z.literal(ITEM.dailyLook),
  source: z.literal(SOURCE),
  date: z.string(),
  limit: z.number().int().min(1).max(DAILY_LOOK_MAX),
  complete: z.boolean(),
  computed_at: epochSeconds,
  expires_at: epochSeconds,
  entries: z
    .array(z.object({ catalogue_coffee_id: IdSchema, coffee_id: z.string().regex(COFFEEDB_UUID), roaster_slug: z.string().regex(ROASTER_SLUG), image_id: IdSchema }).strict())
    .max(DAILY_LOOK_MAX),
});

export const dailyPickItem = z.object({
  type: z.enum([ITEM.daily, ITEM.highlightList]),
  source: z.literal(SOURCE),
  /** A country code, or `global` for the list of all countries (M7-T153). */
  country: z.string().regex(HIGHLIGHT_SCOPE_PATTERN),
  date: z.string(),
  expires_at: epochSeconds,
  picks: z
    .array(z.object({ catalogue_coffee_id: IdSchema, coffee_id: z.string().regex(COFFEEDB_UUID), roaster_slug: z.string().regex(ROASTER_SLUG) }).strict())
    .max(3),
});
export const cacheItem = z.object({
  type: z.literal(ITEM.cache),
  source: z.literal(SOURCE),
  expires_at: epochSeconds,
  result: z.enum(['ok', 'not_found']),
  value: z.unknown().optional(),
});
export const roasterRefItem = z.object({ type: z.literal(ITEM.ref), expires_at: epochSeconds, slug: z.string().regex(ROASTER_SLUG) });
export const coffeeRefItem = z.object({
  type: z.literal(ITEM.ref),
  expires_at: epochSeconds,
  coffee_id: z.string().regex(COFFEEDB_UUID),
  roaster_slug: z.string().regex(ROASTER_SLUG).optional(),
  roaster_country: z.string().regex(COUNTRY_CODE).optional(),
});
export const pictureRefItem = z.object({ type: z.literal(ITEM.picture), expires_at: epochSeconds, image_url: z.string().refine((value) => parseImageUrl(value) === value) });
/** The ids of a kept record (M7-T23); its other attributes are that task's. No `expires_at`: kept for good. */
export const keptItem = z.object({ coffee_id: z.string().regex(COFFEEDB_UUID), roaster_slug: z.string().regex(ROASTER_SLUG).optional() });
/** The whole kept record, as keptCoffeeItem writes it. */
export const keptRecordItem = z.object({
  type: z.literal(ITEM.kept),
  source: z.literal(SOURCE),
  catalogue_coffee_id: IdSchema,
  coffee_id: z.string().regex(COFFEEDB_UUID),
  roaster_id: IdSchema.optional(),
  roaster_slug: z.string().regex(ROASTER_SLUG).optional(),
  name: z.string().min(1),
});
