// Typed reads and writes of the table `cupmark-<stage>-main`. The only module
// that talks to DynamoDB; key formats come from keys.ts (ADR 0010).
//
// Rules every method follows:
// - User-scoped methods take a `UserId` (only `userIdFromEvent` makes one) and
//   derive the partition key from it. No method takes a user id as a string.
// - Every item read in a user context is checked to lie in that user's partition.
// - Creates are conditional on `attribute_not_exists(pk)`; updates and deletes on
//   the item existing. A failed condition becomes a typed error from errors.ts.
// - Values are parsed with the generated contract schemas on the way in and on
//   the way out, so nothing outside the contract is stored or returned.
// - References are kept in the same transaction as the write: a shelf entry
//   needs its bean in the catalogue, a brew needs its shelf entry in the
//   caller's partition, and each shelf entry counts the brews that reference it
//   (`brewCount`, ADR 0012), so a shelf entry with brews cannot be deleted.
//   Its bean may change with brews: a brew's bean is its entry's (ADR 0064).
// - Every write of a caller carries a ConditionCheck that the caller's
//   account tombstone (`DELETED#<sub>` / `META`) is not in force, in the same
//   transaction, so a token issued before the account was deleted cannot
//   recreate the partition (ADR 0017, Addendum). A failed check is
//   AccountDeletedError (API: 401). Single puts, updates and deletes of the
//   caller's items are transactions for that reason.
// - The aggregation pipeline (M3) is not here: aggregate-repository.ts (scan, replace,
//   readAggregate) is its own class, so this one never touches aggregate keys.
// The class is the public type; each method delegates to the function of its item family (repository-<family>.ts, M19-T36).
import type { UserId } from '../auth/user-id.ts';
import type { BeanAttributes, Brew, BrewInput, PlacementEvent, Profile, ProfileInput, Recipe, RecipeInput, ShelfEntry, ShelfEntryInput } from '../generated/contract.ts';
import { newUlid } from '../ids/ulid.ts';
import { InvalidValuesError } from './errors.ts';
import type { IdempotentRoute } from './keys.ts';
import { accountPhotos, deleteUserPartition, exportItems, getAccountTombstone, isAccountDeleted, markAccountDeleted, markDeletionLogged, recordDeletedPhotos } from './repository-account.ts';
import { createBean, curatedRevisions, findBeanIdByBarcode, findBeanIdByCatalogueCoffee, getBean, getBeanByBarcode, listReviewQueue, rejectBean, verifyBean } from './repository-beans.ts';
import { createBrew, deleteBrew, getBrew, hasRatedBrewOfBean, listBrewChanges, listBrews, replaceBrew } from './repository-brews.ts';
import type { RepoContext } from './repository-core.ts';
import { addPlacementEvents, countRedirect, countWrite, createFeedback, registeredPlacementIds } from './repository-counters.ts';
import { createCoachRating } from './repository-coach-rating.ts';
import { cacheOpenFoodFactsResult, countLookup, getOpenFoodFactsCache } from './repository-lookups.ts';
import { completeLabelPhoto, countLabelPhotoUpload, createPendingLabelPhoto, deleteBeanLabelPhoto, discardPendingLabelPhoto, getPendingLabelPhoto, hasLabelPhoto, labelPhotoCount } from './repository-photos.ts';
import { getProfile, getProfileRecord, putProfile } from './repository-profile.ts';
import { shelfCommunityScope } from './repository-shelf-community.ts';
import type { ShelfCommunityScope } from './repository-shelf-community.ts';
import { createRecipe, deleteRecipe, getRecipe, listRecipeChanges, listRecipes, replaceRecipe } from './repository-recipes.ts';
import type { ProfileRecord } from './repository-schemas.ts';
import { createShelfEntry, deleteShelfEntry, getShelfEntry, listShelfChanges, listShelfEntries, replaceShelfEntry } from './repository-shelf.ts';
import { getIdempotencyEntry } from './repository-sync.ts';
import type { ChangePage, ChangeQuery, IdempotencyEntry, IdempotencyWrite } from './repository-sync.ts';
import type { AccountPhotos, AccountTombstone, BeanRecord, ExportItems, ListOptions, NewBean, NewCoachRating, NewFeedback, OpenFoodFactsCacheEntry, Page, PendingLabelPhoto, RepositoryOptions } from './repository-types.ts';
import { randomUUID } from 'node:crypto';

// The public surface of this module, as before the split (M19-T36): the types and constants, the item schemas other modules read with, and the class.
export type {
  AccountPhotos,
  AccountTombstone,
  BeanCatalogueCoffeeRef,
  BeanRecord,
  BeanStatus,
  BrewKeyLayout,
  ExportCoachRating,
  ExportFeedback,
  ExportItems,
  LabelPhoto,
  ListOptions,
  NewBean,
  NewCoachRating,
  NewFeedback,
  OpenFoodFactsCacheEntry,
  Page,
  PendingLabelPhoto,
  RepositoryOptions,
} from './repository-types.ts';
export {
  BATCH_WRITE_ATTEMPTS,
  BATCH_WRITE_CONCURRENCY,
  BATCH_WRITE_SIZE,
  CURATED_REVISION_ATTEMPTS,
  CURATED_REVISION_BATCH,
  COACH_RATING_RETENTION_MONTHS,
  FEEDBACK_RETENTION_MONTHS,
  ITEM_TYPE,
  KEPT_CONSENT_FLAGS,
  LABEL_PHOTOS_PER_BEAN,
  LOOKUP_COUNTER_TTL_SECONDS,
  OPEN_FOOD_FACTS_MISS_TTL_SECONDS,
  PENDING_LABEL_PHOTO_TTL_SECONDS,
  PLACEMENT_COUNTER_RETENTION_MONTHS,
  PLACEMENT_WRITE_ATTEMPTS,
  TOMBSTONE_TTL_SECONDS,
  WRITE_RATE_TTL_SECONDS,
} from './repository-types.ts';
export type { ProfileRecord } from './repository-schemas.ts';
export { BeanItem, BrewItem, ProfileItem, ProfileRecordItem, ShelfItem, StoredSubscriptionSchema, beanOf } from './repository-schemas.ts';

export class Repository {
  readonly #ctx: RepoContext;

  public constructor(options: RepositoryOptions) {
    if (options.tableName === '') throw new InvalidValuesError('a table name is required');
    this.#ctx = {
      client: options.client,
      table: options.tableName,
      now: options.now ?? (() => new Date()),
      newId: options.newId ?? ((now) => newUlid(now.getTime())),
      sleep: options.sleep ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms))),
      newReviewKey: options.newReviewKey ?? randomUUID,
      brewKeyLayout: options.brewKeyLayout ?? 'v1',
    };
  }

  // ---- profile (repository-profile.ts) ----

  public getProfile(user: UserId): Promise<Profile | undefined> {
    return getProfile(this.#ctx, user);
  }

  public getProfileRecord(user: UserId): Promise<ProfileRecord | undefined> {
    return getProfileRecord(this.#ctx, user);
  }

  public putProfile(user: UserId, profile: ProfileInput, at?: Date): Promise<ProfileInput> {
    return putProfile(this.#ctx, user, profile, at);
  }


  // ---- shelf (repository-shelf.ts) ----

  public createShelfEntry(user: UserId, input: ShelfEntryInput, idempotency?: IdempotencyWrite): Promise<ShelfEntry> {
    return createShelfEntry(this.#ctx, user, input, idempotency);
  }

  public getShelfEntry(user: UserId, shelfEntryId: string): Promise<ShelfEntry | undefined> {
    return getShelfEntry(this.#ctx, user, shelfEntryId);
  }

  public replaceShelfEntry(user: UserId, shelfEntryId: string, input: ShelfEntryInput): Promise<ShelfEntry> {
    return replaceShelfEntry(this.#ctx, user, shelfEntryId, input);
  }

  public deleteShelfEntry(user: UserId, shelfEntryId: string): Promise<void> {
    return deleteShelfEntry(this.#ctx, user, shelfEntryId);
  }

  public listShelfEntries(user: UserId, options: ListOptions = {}): Promise<Page<ShelfEntry>> {
    return listShelfEntries(this.#ctx, user, options);
  }


  // ---- change cursor and idempotency keys (repository-sync.ts) ----

  public listShelfChanges(user: UserId, query: ChangeQuery): Promise<ChangePage<ShelfEntry>> {
    return listShelfChanges(this.#ctx, user, query);
  }

  public listBrewChanges(user: UserId, query: ChangeQuery): Promise<ChangePage<Brew>> {
    return listBrewChanges(this.#ctx, user, query);
  }

  public listRecipeChanges(user: UserId, query: ChangeQuery): Promise<ChangePage<Recipe>> {
    return listRecipeChanges(this.#ctx, user, query);
  }

  public getIdempotencyEntry(user: UserId, route: IdempotentRoute, key: string): Promise<IdempotencyEntry | undefined> {
    return getIdempotencyEntry(this.#ctx, user, route, key);
  }

  // ---- brews (repository-brews.ts) ----

  public createBrew(user: UserId, input: BrewInput, idempotency?: IdempotencyWrite): Promise<Brew> {
    return createBrew(this.#ctx, user, input, idempotency);
  }

  public getBrew(user: UserId, brewId: string): Promise<Brew | undefined> {
    return getBrew(this.#ctx, user, brewId);
  }

  public replaceBrew(user: UserId, brewId: string, input: BrewInput): Promise<Brew> {
    return replaceBrew(this.#ctx, user, brewId, input);
  }

  public deleteBrew(user: UserId, brewId: string): Promise<void> {
    return deleteBrew(this.#ctx, user, brewId);
  }

  public listBrews(user: UserId, options: ListOptions = {}): Promise<Page<Brew>> {
    return listBrews(this.#ctx, user, options);
  }

  public hasRatedBrewOfBean(user: UserId, beanId: string): Promise<boolean> {
    return hasRatedBrewOfBean(this.#ctx, user, beanId);
  }

  /** GET /shelf_community: the caller's current beans in shelf order (at most 50) and, with `withRated`, the beans with a rated brew. */
  public shelfCommunityScope(user: UserId, options: { readonly withRated: boolean }): Promise<ShelfCommunityScope> {
    return shelfCommunityScope(this.#ctx, user, options);
  }


  // ---- recipes (repository-recipes.ts) ----

  public createRecipe(user: UserId, input: RecipeInput, idempotency?: IdempotencyWrite): Promise<Recipe> {
    return createRecipe(this.#ctx, user, input, idempotency);
  }

  public getRecipe(user: UserId, recipeId: string): Promise<Recipe | undefined> {
    return getRecipe(this.#ctx, user, recipeId);
  }

  public replaceRecipe(user: UserId, recipeId: string, input: RecipeInput): Promise<Recipe> {
    return replaceRecipe(this.#ctx, user, recipeId, input);
  }

  public deleteRecipe(user: UserId, recipeId: string): Promise<void> {
    return deleteRecipe(this.#ctx, user, recipeId);
  }

  public listRecipes(user: UserId, options: ListOptions = {}): Promise<Page<Recipe>> {
    return listRecipes(this.#ctx, user, options);
  }


  // ---- beans (repository-beans.ts) ----

  public createBean(input: NewBean, caller?: UserId, idempotency?: IdempotencyWrite): Promise<BeanRecord> {
    return createBean(this.#ctx, input, caller, idempotency);
  }

  public curatedRevisions(beanIds: readonly string[]): Promise<ReadonlyMap<string, number>> {
    return curatedRevisions(this.#ctx, beanIds);
  }

  public findBeanIdByCatalogueCoffee(catalogueCoffeeId: string): Promise<string | undefined> {
    return findBeanIdByCatalogueCoffee(this.#ctx, catalogueCoffeeId);
  }

  public getBean(beanId: string): Promise<BeanRecord | undefined> {
    return getBean(this.#ctx, beanId);
  }

  public findBeanIdByBarcode(barcode: string): Promise<string | undefined> {
    return findBeanIdByBarcode(this.#ctx, barcode);
  }

  public getBeanByBarcode(barcode: string): Promise<BeanRecord | undefined> {
    return getBeanByBarcode(this.#ctx, barcode);
  }


  // ---- lookups (repository-lookups.ts) ----

  public getOpenFoodFactsCache(barcode: string): Promise<OpenFoodFactsCacheEntry | undefined> {
    return getOpenFoodFactsCache(this.#ctx, barcode);
  }

  public cacheOpenFoodFactsResult(barcode: string, result: OpenFoodFactsCacheEntry): Promise<OpenFoodFactsCacheEntry> {
    return cacheOpenFoodFactsResult(this.#ctx, barcode, result);
  }

  public countLookup(user: UserId, cap: number): Promise<boolean> {
    return countLookup(this.#ctx, user, cap);
  }


  // ---- counters (repository-counters.ts) ----

  public countWrite(user: UserId, limit: number): Promise<boolean> {
    return countWrite(this.#ctx, user, limit);
  }

  public createCoachRating(user: UserId, rating: NewCoachRating, dailyLimit: number): Promise<'stored' | 'limit'> {
    return createCoachRating(this.#ctx, user, rating, dailyLimit);
  }

  public createFeedback(user: UserId, feedback: NewFeedback, dailyLimit: number): Promise<'stored' | 'limit'> {
    return createFeedback(this.#ctx, user, feedback, dailyLimit);
  }

  public countRedirect(placementId: string, dailyCap: number): Promise<void> {
    return countRedirect(this.#ctx, placementId, dailyCap);
  }

  public registeredPlacementIds(): Promise<ReadonlySet<string>> {
    return registeredPlacementIds(this.#ctx);
  }

  public addPlacementEvents(user: UserId, counts: ReadonlyMap<string, Readonly<Partial<Record<PlacementEvent, number>>>>, dailyCap: number): Promise<'stored' | 'cap'> {
    return addPlacementEvents(this.#ctx, user, counts, dailyCap);
  }


  // ---- photos (repository-photos.ts) ----

  public countLabelPhotoUpload(user: UserId, cap: number): Promise<boolean> {
    return countLabelPhotoUpload(this.#ctx, user, cap);
  }

  public labelPhotoCount(user: UserId, beanId: string): Promise<number> {
    return labelPhotoCount(this.#ctx, user, beanId);
  }

  public createPendingLabelPhoto(user: UserId, beanId: string): Promise<string> {
    return createPendingLabelPhoto(this.#ctx, user, beanId);
  }

  public getPendingLabelPhoto(user: UserId, photoId: string): Promise<PendingLabelPhoto | undefined> {
    return getPendingLabelPhoto(this.#ctx, user, photoId);
  }

  public discardPendingLabelPhoto(user: UserId, photoId: string): Promise<void> {
    return discardPendingLabelPhoto(this.#ctx, user, photoId);
  }

  public hasLabelPhoto(user: UserId, photoId: string): Promise<boolean> {
    return hasLabelPhoto(this.#ctx, user, photoId);
  }

  public completeLabelPhoto(user: UserId, photoId: string, beanId: string): Promise<void> {
    return completeLabelPhoto(this.#ctx, user, photoId, beanId);
  }


  // ---- beans (repository-beans.ts) ----

  public verifyBean(beanId: string, operatorAttributes?: BeanAttributes): Promise<BeanRecord> {
    return verifyBean(this.#ctx, beanId, operatorAttributes);
  }

  public rejectBean(beanId: string): Promise<BeanRecord> {
    return rejectBean(this.#ctx, beanId);
  }

  public listReviewQueue(options: ListOptions = {}): Promise<Page<BeanRecord>> {
    return listReviewQueue(this.#ctx, options);
  }


  // ---- account (repository-account.ts) ----

  public exportItems(user: UserId): Promise<ExportItems> {
    return exportItems(this.#ctx, user);
  }

  public isAccountDeleted(user: UserId): Promise<boolean> {
    return isAccountDeleted(this.#ctx, user);
  }

  public getAccountTombstone(user: UserId): Promise<AccountTombstone | undefined> {
    return getAccountTombstone(this.#ctx, user);
  }

  public markAccountDeleted(user: UserId): Promise<AccountTombstone> {
    return markAccountDeleted(this.#ctx, user);
  }

  public recordDeletedPhotos(user: UserId, photoIds: readonly string[]): Promise<void> {
    return recordDeletedPhotos(this.#ctx, user, photoIds);
  }

  public markDeletionLogged(user: UserId): Promise<void> {
    return markDeletionLogged(this.#ctx, user);
  }

  public accountPhotos(user: UserId): Promise<AccountPhotos> {
    return accountPhotos(this.#ctx, user);
  }


  // ---- photos (repository-photos.ts) ----

  public deleteBeanLabelPhoto(beanId: string, photoId: string): Promise<void> {
    return deleteBeanLabelPhoto(this.#ctx, beanId, photoId);
  }


  // ---- account (repository-account.ts) ----

  public deleteUserPartition(user: UserId): Promise<number> {
    return deleteUserPartition(this.#ctx, user);
  }
}
