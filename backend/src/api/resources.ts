// The shelf, brew and recipe routes (task M1-T5; docs/04-specification.md F1
// step 5, F2, F3). All three follow one pattern, so each is described once as a
// `Resource` and served by the same five operations: list, create, get,
// replace, delete. What differs (input schema, method-dependent rules, the
// repository calls) is data here; references and their 404 and 409 answers
// are enforced by the repository in the same transaction as the write.
import type { z } from 'zod';
import type { UserId } from '../auth/user-id.ts';
import { BrewInputSchema, RecipeInputSchema, ShelfEntryInputSchema } from '../generated/contract.ts';
import type { Brew, BrewInput, Recipe, RecipeInput, ShelfEntry, ShelfEntryInput } from '../generated/contract.ts';
import type { ChangePage, ChangeQuery, IdempotencyWrite, IdempotentRoute, Repository } from '../repository/index.ts';
import { methodRulesHold } from '../vocabulary/method-rules.ts';

/** The part of the repository the API uses. Unit tests pass an in-memory fake. */
export type ApiStore = Pick<
  Repository,
  | 'createCoachRating'
  | 'listShelfChanges'
  | 'createShelfEntry'
  | 'getShelfEntry'
  | 'replaceShelfEntry'
  | 'deleteShelfEntry'
  | 'curatedRevisions'
  | 'listBrewChanges'
  | 'createBrew'
  | 'getBrew'
  | 'replaceBrew'
  | 'deleteBrew'
  | 'hasRatedBrewOfBean'
  | 'shelfCommunityScope'
  | 'listRecipeChanges'
  | 'createRecipe'
  | 'getRecipe'
  | 'replaceRecipe'
  | 'deleteRecipe'
  | 'createBean'
  | 'getBean'
  | 'getBeanByBarcode'
  | 'findBeanIdByCatalogueCoffee'
  | 'getOpenFoodFactsCache'
  | 'cacheOpenFoodFactsResult'
  | 'countLookup'
  | 'labelPhotoCount'
  | 'countLabelPhotoUpload'
  | 'createPendingLabelPhoto'
  | 'getPendingLabelPhoto'
  | 'discardPendingLabelPhoto'
  | 'hasLabelPhoto'
  | 'completeLabelPhoto'
  | 'getProfile'
  | 'getProfileRecord'
  | 'putProfile'
  | 'exportItems'
  | 'isAccountDeleted'
  | 'getAccountTombstone'
  | 'markAccountDeleted'
  | 'accountPhotos'
  | 'recordDeletedPhotos'
  | 'deleteBeanLabelPhoto'
  | 'deleteUserPartition'
  | 'createFeedback'
  | 'markDeletionLogged'
  | 'getIdempotencyEntry'
>;

export interface Resource<I extends { vocabulary_version: number }, O> {
  /** Path segment and cursor list name. */
  readonly collection: 'shelf' | 'brews' | 'recipes';
  /** Path parameter of the item routes (contracts/openapi.yaml). */
  readonly idParam: string;
  /** operationIds, for logs. */
  readonly operations: { readonly list: string; readonly create: string; readonly get: string; readonly replace: string; readonly delete: string };
  readonly inputSchema: z.ZodType<I>;
  /** The name of `inputSchema` in contracts/openapi.yaml, for the vocabulary bindings. */
  readonly inputSchemaName: string;
  /** Checks beyond the schema and the vocabulary: the method-dependent rules. */
  readonly accepts: (input: I, now: Date) => boolean;
  /** The route of an Idempotency-Key on the create (the key item's route part). */
  readonly route: IdempotentRoute;
  /** One page of the list: the whole list, or with `since` the changes and deletions since the cursor. */
  readonly changes: (store: ApiStore, user: UserId, query: ChangeQuery) => Promise<ChangePage<O>>;
  readonly create: (store: ApiStore, user: UserId, input: I, idempotency?: IdempotencyWrite) => Promise<O>;
  readonly get: (store: ApiStore, user: UserId, id: string) => Promise<O | undefined>;
  readonly replace: (store: ApiStore, user: UserId, id: string, input: I) => Promise<O>;
  readonly remove: (store: ApiStore, user: UserId, id: string) => Promise<void>;
}

/**
 * Every shelf entry the server answers carries `curated_revision`, the revision of its bean's published curated entry, read when the
 * answer is made (ADR 0069 point 7): one batched read per page. Absent when the bean has none (never published, or unpublished).
 * It is catalogue data, not the caller's: it is never stored on the entry and never in the export.
 */
async function withCuratedRevisions(store: ApiStore, entries: readonly ShelfEntry[]): Promise<ShelfEntry[]> {
  if (entries.length === 0) return [];
  const revisions = await store.curatedRevisions(entries.map((entry) => entry.values.bean_id));
  return entries.map((entry) => {
    const revision = revisions.get(entry.values.bean_id);
    return revision === undefined ? entry : { ...entry, curated_revision: revision };
  });
}

async function withCuratedRevision(store: ApiStore, entry: ShelfEntry): Promise<ShelfEntry> {
  return (await withCuratedRevisions(store, [entry]))[0] ?? entry;
}

/**
 * `finished_date` (ADR 0086 point 3): only on a bag that is finished (`finished` true), and not more than one day after
 * today's UTC date (a phone ahead of UTC by up to 14 hours has a local date at most one day ahead). Calendar dates compare as strings.
 */
export function finishedDateHolds(input: ShelfEntryInput, now: Date): boolean {
  if (input.finished_date === undefined) return true;
  if (input.finished !== true) return false;
  const latest = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1)).toISOString().slice(0, 10);
  return input.finished_date <= latest;
}

export const shelfResource: Resource<ShelfEntryInput, ShelfEntry> = {
  collection: 'shelf',
  idParam: 'shelf_entry_id',
  operations: {
    list: 'listShelfEntries',
    create: 'createShelfEntry',
    get: 'getShelfEntry',
    replace: 'replaceShelfEntry',
    delete: 'deleteShelfEntry',
  },
  route: 'shelf',
  inputSchema: ShelfEntryInputSchema,
  inputSchemaName: 'ShelfEntryInput',
  accepts: finishedDateHolds,
  changes: async (store, user, query) => {
    const page = await store.listShelfChanges(user, query);
    return { ...page, items: await withCuratedRevisions(store, page.items) };
  },
  create: async (store, user, input, idempotency) => withCuratedRevision(store, await store.createShelfEntry(user, input, idempotency)),
  get: async (store, user, id) => {
    const entry = await store.getShelfEntry(user, id);
    return entry === undefined ? undefined : withCuratedRevision(store, entry);
  },
  replace: async (store, user, id, input) => withCuratedRevision(store, await store.replaceShelfEntry(user, id, input)),
  remove: (store, user, id) => store.deleteShelfEntry(user, id),
};

export const brewResource: Resource<BrewInput, Brew> = {
  collection: 'brews',
  idParam: 'brew_id',
  operations: { list: 'listBrews', create: 'createBrew', get: 'getBrew', replace: 'replaceBrew', delete: 'deleteBrew' },
  route: 'brews',
  inputSchema: BrewInputSchema,
  inputSchemaName: 'BrewInput',
  accepts: (input) => methodRulesHold(input),
  changes: (store, user, query) => store.listBrewChanges(user, query),
  create: (store, user, input, idempotency) => store.createBrew(user, input, idempotency),
  get: (store, user, id) => store.getBrew(user, id),
  replace: (store, user, id, input) => store.replaceBrew(user, id, input),
  remove: (store, user, id) => store.deleteBrew(user, id),
};

export const recipeResource: Resource<RecipeInput, Recipe> = {
  collection: 'recipes',
  idParam: 'recipe_id',
  operations: { list: 'listRecipes', create: 'createRecipe', get: 'getRecipe', replace: 'replaceRecipe', delete: 'deleteRecipe' },
  route: 'recipes',
  inputSchema: RecipeInputSchema,
  inputSchemaName: 'RecipeInput',
  accepts: (input) => methodRulesHold(input),
  changes: (store, user, query) => store.listRecipeChanges(user, query),
  create: (store, user, input, idempotency) => store.createRecipe(user, input, idempotency),
  get: (store, user, id) => store.getRecipe(user, id),
  replace: (store, user, id, input) => store.replaceRecipe(user, id, input),
  remove: (store, user, id) => store.deleteRecipe(user, id),
};
