// Stored item shapes (unknown attributes are stripped on read) and the bean record built from a stored bean (split out of repository.ts, M19-T36).
import { z } from 'zod';
import type { EntitlementInput } from '../entitlement/entitlement.ts';
import { BarcodeSchema, BeanAttributesSchema, BrewInputSchema, IdSchema, OpenFoodFactsProductSchema, PlacementIdSchema, ProfileInputSchema, RecipeInputSchema, RoasterLinkSourceSchema, ShelfEntryInputSchema, SubscriptionSchema, TimestampSchema, VocabularyVersionSchema } from '../generated/contract.ts';
import type { Bean, ProfileInput } from '../generated/contract.ts';
import type { BeanRecord } from './repository-types.ts';

// ---- stored item shapes (unknown attributes are stripped on read) ----

export const KeyAttributes = z.object({ pk: z.string(), sk: z.string() });

export const ProfileItem = KeyAttributes.extend({ values: ProfileInputSchema });
/**
 * What the profile item holds besides `values` (M4-T8, ADR 0046): the
 * server-set `createdAt` (the trial clock, set once by the first profile write)
 * and the subscription record, written only from a verified Apple payload
 * (M4-T10). Unknown attributes are stripped on read.
 */
export const StoredSubscriptionSchema = z.object({ ...SubscriptionSchema.shape, revoked_at: TimestampSchema.optional() });
export const ProfileRecordItem = KeyAttributes.extend({
  values: ProfileInputSchema,
  createdAt: TimestampSchema.optional(),
  subscription: StoredSubscriptionSchema.optional(),
  /** Server-set dates of the sharing and offers answers and of the AI-terms answer (ADR 0112, 0114); never from a request. */
  answeredAt: TimestampSchema.optional(),
  aiTermsAt: TimestampSchema.optional(),
  updatedAt: z.string().optional(),
});

/** The profile's values with what the entitlement is computed from. Never returned as is by a route. */
export interface ProfileRecord extends EntitlementInput {
  readonly values: ProfileInput;
  readonly answeredAt?: string | undefined;
  readonly aiTermsAt?: string | undefined;
}
export const ShelfItem = KeyAttributes.extend({
  shelfEntryId: IdSchema,
  beanId: IdSchema,
  values: ShelfEntryInputSchema,
  /** The server time the entry was created, written once (an old item may lack it). */
  createdAt: z.string().optional(),
}).refine((item) => item.beanId === item.values.bean_id);
/** What give-to-get reads of a shelf entry (its own id) and of a brew (its entry's id). */
export const ShelfReference = KeyAttributes.extend({ shelfEntryId: IdSchema });
/**
 * `shelfEntryId` names the brew's shelf entry, whose bean is the brew's bean.
 * `beanId` is a copy of that bean at the time of the last write of the brew; it
 * may differ from the entry's bean since, and nothing is decided from it
 * (ADR 0064 point 4).
 */
export const BrewItem = KeyAttributes.extend({
  brewId: IdSchema,
  shelfEntryId: IdSchema,
  beanId: IdSchema,
  values: BrewInputSchema,
  createdAt: z.string().optional(),
  updatedAt: z.string().optional(),
  /** ADR 0103: set on a v1 item whose v2 twin exists (only the migration copy sets it). */
  migratedAt: z.string().optional(),
  /** ADR 0103: set on a v2 item whose v1 twin exists: the v1 sort key. */
  migratedFrom: z.string().optional(),
}).refine((item) => item.shelfEntryId === item.values.shelf_entry_id);
export const RatedMarkerItem = KeyAttributes.extend({ beanId: IdSchema });
export const BrewRefItem = KeyAttributes.extend({ brewId: IdSchema, brewSk: z.string(), createdAt: z.string() });
export const RecipeItem = KeyAttributes.extend({ recipeId: IdSchema, values: RecipeInputSchema });
export const BeanItem = KeyAttributes.extend({
  beanId: IdSchema,
  status: z.enum(['unverified', 'verified', 'rejected', 'draft']),
  createdAt: z.string(),
  vocabularyVersion: VocabularyVersionSchema,
  barcode: BarcodeSchema.optional(),
  openFoodFactsMatch: z.boolean(),
  openFoodFacts: OpenFoodFactsProductSchema.optional(),
  pickedAttributes: BeanAttributesSchema,
  operatorAttributes: BeanAttributesSchema,
  /** Our id of the catalogue coffee the bean was made from (M7-T23; ADR 0053 point 6). Ids only, no CoffeeDB text. */
  catalogue_coffee_id: IdSchema.optional(),
  /** The bean's roaster as our id and how it got here (ADR 0053 point 6). Only `catalogue` is written for now. */
  roaster_link: z.object({ roaster_id: IdSchema, link_source: RoasterLinkSourceSchema }).optional(),
  /**
   * The published curated entry (M8-T8; ADR 0069 point 1): written only by repository/curated-store.ts, with its own source tag
   * (the group name). Absent while there is no published entry; the draft lives in `CURATED_ENTRIES`. `revision` is the entry's
   * revision when it was published.
   */
  curated: z
    .object({ name: z.string(), makerId: IdSchema, maker: z.string(), imageId: IdSchema.optional(), revision: z.number().int().min(1).max(1000000) })
    .optional(),
});
export const BarcodeItem = KeyAttributes.extend({ beanId: IdSchema });
export const CuratedRevisionItem = z.object({ pk: z.string(), curated: z.object({ revision: z.number().int().min(1).max(1000000) }).optional() });
/** Epoch seconds, as the table's TTL attribute `expires_at` holds them. */
export const EpochSeconds = z.number().int().nonnegative();
export const OpenFoodFactsCacheItem = z.discriminatedUnion('result', [
  KeyAttributes.extend({ result: z.literal('hit'), product: OpenFoodFactsProductSchema, fetchedAt: z.string() }),
  KeyAttributes.extend({ result: z.literal('miss'), fetchedAt: z.string(), expires_at: EpochSeconds }),
]);
export const PendingLabelPhotoItem = KeyAttributes.extend({ photoId: IdSchema, beanId: IdSchema, createdAt: z.string(), expires_at: EpochSeconds });
export const LabelPhotoItem = KeyAttributes.extend({ photoId: IdSchema, beanId: IdSchema, createdAt: z.string() });
/**
 * A stored feedback message (M4-T14); read only by the caller's own export
 * (M4-T15). Loose on purpose: the contract's strictness (topic ids, message
 * rules) applies when a message is written. A later vocabulary version that
 * drops a topic, or a tighter message rule, must not make the whole export
 * fail, so only the shape and types are checked here.
 */
export const FeedbackItem = KeyAttributes.extend({
  feedbackId: IdSchema,
  topic: z.string().regex(/^[a-z][a-z0-9_]{0,63}$/),
  satisfaction: z.number().int().optional(),
  message: z.string(),
  createdAt: z.string(),
  expires_at: EpochSeconds,
});
/** A stored coach rating as the export reads it: shape only, so a later vocabulary cannot fail the export. */
export const CoachRatingStoredItem = KeyAttributes.extend({
  ratingId: z.string(),
  day: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  vocabularyVersion: z.number().int(),
  surface: z.string().regex(/^[a-z][a-z0-9_]{0,63}$/),
  rating: z.string().regex(/^[a-z][a-z0-9_]{0,63}$/),
  method: z.string().regex(/^[a-z][a-z0-9_]{0,63}$/).optional(),
  reason: z.string().optional(),
  expires_at: EpochSeconds,
});
export const LabelPhotoCountItem = KeyAttributes.extend({ beanId: IdSchema, photos: z.number().int().nonnegative() });
export const PlacementRegistryItem = KeyAttributes.extend({ placementIds: z.array(PlacementIdSchema) });
export const LastKey = z.object({ pk: z.string(), sk: z.string(), gsi1sk: z.string().optional() });
export const TombstoneItem = KeyAttributes.extend({
  deletedAt: z.string(),
  expires_at: EpochSeconds,
  photoIds: z.set(IdSchema).optional(),
  loggedAt: z.string().optional(),
});

export function beanOf(item: BeanItemShape): BeanRecord {
  const bean: Bean = {
    bean_id: item.beanId,
    vocabulary_version: item.vocabularyVersion,
    verified: item.status === 'verified',
    open_food_facts_match: item.openFoodFactsMatch,
    ...(item.openFoodFacts === undefined ? {} : { open_food_facts: item.openFoodFacts }),
    picked_attributes: item.pickedAttributes,
    operator_attributes: item.operatorAttributes,
    ...(item.barcode === undefined ? {} : { barcode: item.barcode }),
    ...(item.curated === undefined
      ? {}
      : {
          curated: {
            name: item.curated.name,
            maker_id: item.curated.makerId,
            maker: item.curated.maker,
            ...(item.curated.imageId === undefined ? {} : { image_id: item.curated.imageId }),
            revision: item.curated.revision,
          },
        }),
  };
  if (item.catalogue_coffee_id === undefined) return { bean, status: item.status, createdAt: item.createdAt };
  const link = item.roaster_link;
  const catalogueCoffee = { catalogueCoffeeId: item.catalogue_coffee_id, roasterId: link?.link_source === 'catalogue' ? link.roaster_id : undefined };
  return { bean, status: item.status, createdAt: item.createdAt, catalogueCoffee };
}
export type BeanItemShape = z.infer<typeof BeanItem>;
