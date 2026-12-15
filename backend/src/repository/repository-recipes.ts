// Recipes. Part of the repository (M19-T36).
import type { UserId } from '../auth/user-id.ts';
import { RecipeInputSchema } from '../generated/contract.ts';
import type { Recipe, RecipeInput } from '../generated/contract.ts';
import { IdempotencyKeyTakenError, ItemExistsError, ItemNotFoundError } from './errors.ts';
import { PREFIX, parseRecipeSortKey, recipeKey, userPk, utcOf } from './keys.ts';
import { failedConditions, getItem, listUserItems, storedItem, transactAs, validValues } from './repository-core.ts';
import type { RepoContext } from './repository-core.ts';
import { RecipeItem } from './repository-schemas.ts';
import { idempotencyPut, listChanges, syncDeleteItems, touchSync } from './repository-sync.ts';
import type { ChangePage, ChangeQuery, IdempotencyWrite } from './repository-sync.ts';
import { ITEM_TYPE } from './repository-types.ts';
import type { ListOptions, Page } from './repository-types.ts';

export async function createRecipe(ctx: RepoContext, user: UserId, input: RecipeInput, idempotency?: IdempotencyWrite): Promise<Recipe> {
  const values = validValues(RecipeInputSchema, input, 'recipe');
  const now = ctx.now();
  const recipeId = ctx.newId(now);
  const at = utcOf(now);
  const key = recipeKey(user, recipeId);
  try {
    await transactAs(ctx, user, [
      {
        Put: {
          TableName: ctx.table,
          Item: { type: ITEM_TYPE.recipe, recipeId, values, createdAt: at, updatedAt: at, ...key },
          ConditionExpression: 'attribute_not_exists(pk)',
        },
      },
      touchSync(ctx, user, 'recipes'),
      // Last, so the indices above hold; its failure is a repeat that another request stored first (M19-T63).
      ...(idempotency === undefined ? [] : [idempotencyPut(ctx, user, idempotency, recipeId)]),
    ]);
  } catch (error) {
    const failed = failedConditions(error);
    if (idempotency !== undefined && failed?.includes(2)) throw new IdempotencyKeyTakenError('the idempotency key was used');
    if (failed?.length) throw new ItemExistsError('item exists');
    throw error;
  }
  return { recipe_id: recipeId, values };
}

export async function getRecipe(ctx: RepoContext, user: UserId, recipeId: string): Promise<Recipe | undefined> {
  const key = recipeKey(user, recipeId);
  const item = await getItem(ctx, key);
  if (item === undefined) return undefined;
  const stored = storedItem(RecipeItem, item, key.pk, 'recipe');
  return { recipe_id: stored.recipeId, values: stored.values };
}

export async function replaceRecipe(ctx: RepoContext, user: UserId, recipeId: string, input: RecipeInput): Promise<Recipe> {
  const key = recipeKey(user, recipeId);
  const values = validValues(RecipeInputSchema, input, 'recipe');
  try {
    await transactAs(ctx, user, [
      {
        Update: {
          TableName: ctx.table,
          Key: key,
          UpdateExpression: 'SET #values = :values, updatedAt = :now',
          ConditionExpression: 'attribute_exists(pk)',
          ExpressionAttributeNames: { '#values': 'values' },
          ExpressionAttributeValues: { ':values': values, ':now': utcOf(ctx.now()) },
        },
      },
      touchSync(ctx, user, 'recipes'),
    ]);
  } catch (error) {
    if (failedConditions(error)?.length) throw new ItemNotFoundError('no such item');
    throw error;
  }
  // The update sets exactly these values; the id is the one in the key.
  return { recipe_id: parseRecipeSortKey(key.sk) ?? recipeId, values };
}

export async function deleteRecipe(ctx: RepoContext, user: UserId, recipeId: string): Promise<void> {
  try {
    await transactAs(ctx, user, [
      { Delete: { TableName: ctx.table, Key: recipeKey(user, recipeId), ConditionExpression: 'attribute_exists(pk)' } },
      ...syncDeleteItems(ctx, user, 'recipes', recipeId),
    ]);
  } catch (error) {
    if (failedConditions(error)?.length) throw new ItemNotFoundError('no such item');
    throw error;
  }
}

/** The caller's recipes, newest first. */
export async function listRecipes(ctx: RepoContext, user: UserId, options: ListOptions = {}): Promise<Page<Recipe>> {
  const pk = userPk(user);
  return listUserItems(ctx, pk, PREFIX.recipe, options, (sk) => parseRecipeSortKey(sk) !== undefined, (item) => {
    const stored = storedItem(RecipeItem, item, pk, 'recipe');
    return { recipe_id: stored.recipeId, values: stored.values };
  });
}

/** The caller's recipes changed since a cursor, with the ids deleted since (M19-T60), or the whole list when `since` is absent. */
export async function listRecipeChanges(ctx: RepoContext, user: UserId, query: ChangeQuery): Promise<ChangePage<Recipe>> {
  const pk = userPk(user);
  return listChanges(ctx, user, 'recipes', PREFIX.recipe, (sk) => parseRecipeSortKey(sk) !== undefined, (item) => {
    const stored = storedItem(RecipeItem, item, pk, 'recipe');
    return { recipe_id: stored.recipeId, values: stored.values };
  }, query);
}
