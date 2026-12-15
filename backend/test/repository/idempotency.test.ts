// The Idempotency-Key items of the repository (M19-T63): the key, the stored item, the conditional put in the create's
// transaction, expiry, and the refusal of anything that is not a UUID or a route.
import { describe, expect, it } from 'vitest';
import { RecipeInputSchema } from '../../src/generated/contract.ts';
import { BrewInputSchema } from '../../src/generated/contract.ts';
import { CorruptItemError, IDEMPOTENCY_TTL_SECONDS, IdempotencyKeyTakenError, InvalidKeyError, Repository, idempotencyKey, userPk } from '../../src/repository/index.ts';
import { verifiedUserId } from '../events.ts';
import { validBrewInput, validRecipeInput } from '../fixtures.ts';
import { ConditionTable } from './condition-table.ts';

const ALICE = verifiedUserId('3f1c2b4a-9d8e-4f70-a1b2-c3d4e5f60718');
const REQUEST_UUID = '7b0c6a52-3d1e-4f60-9a8b-1c2d3e4f5a6b';
const HASH = 'a'.repeat(64);
const NOW = Date.parse('2026-12-01T12:00:00.000Z');

function setup(): { repo: Repository; table: ConditionTable; clock: { ms: number } } {
  const table = new ConditionTable();
  const clock = { ms: NOW };
  return { repo: new Repository({ client: table.client, tableName: 'cupmark-test-main', now: () => new Date(clock.ms), sleep: () => Promise.resolve() }), table, clock };
}
const recipe = RecipeInputSchema.parse(validRecipeInput());

describe('idempotencyKey', () => {
  it('is in the caller partition, per route, in lower case', () => {
    expect(idempotencyKey(ALICE, 'shelf', REQUEST_UUID.toUpperCase())).toEqual({ pk: userPk(ALICE), sk: `IDEM#shelf#${REQUEST_UUID}` });
  });
  it('refuses another route and anything but a UUID', () => {
    expect(() => idempotencyKey(ALICE, 'feedback' as 'shelf', REQUEST_UUID)).toThrow(InvalidKeyError);
    for (const bad of ['', 'x', `${REQUEST_UUID}#`, `${REQUEST_UUID}0`, REQUEST_UUID.replaceAll('-', ''), '../..', 'g'.repeat(36)]) expect(() => idempotencyKey(ALICE, 'shelf', bad)).toThrow(InvalidKeyError);
  });
});

describe('a create with a key', () => {
  it('stores the key item in the same transaction as the create, last before the tombstone check, with a 24 hour TTL', async () => {
    const { repo, table } = setup();
    const made = await repo.createRecipe(ALICE, recipe, { route: 'recipes', key: REQUEST_UUID, bodyHash: HASH });
    const transaction = table.transactions.at(-1) ?? [];
    const keyPut = transaction.at(-2) as { Put?: { Item: { sk: string } } };
    expect(keyPut.Put?.Item.sk).toBe(`IDEM#recipes#${REQUEST_UUID}`);
    expect((transaction.at(-1) as { ConditionCheck?: unknown }).ConditionCheck).toBeDefined();
    expect(table.get(userPk(ALICE), `IDEM#recipes#${REQUEST_UUID}`)).toEqual({
      pk: userPk(ALICE),
      sk: `IDEM#recipes#${REQUEST_UUID}`,
      type: 'IDEMPOTENCY',
      bodyHash: HASH,
      resultId: made.recipe_id,
      createdAt: new Date(NOW).toISOString(),
      expires_at: NOW / 1000 + IDEMPOTENCY_TTL_SECONDS,
    });
    expect(await repo.getIdempotencyEntry(ALICE, 'recipes', REQUEST_UUID.toUpperCase())).toEqual({ bodyHash: HASH, resultId: made.recipe_id });
    expect(await repo.getIdempotencyEntry(ALICE, 'shelf', REQUEST_UUID)).toBeUndefined();
  });

  it('a live key refuses a second create and writes nothing; an expired one, or one that names a deleted result, may be taken over', async () => {
    const { repo, table, clock } = setup();
    const first = await repo.createRecipe(ALICE, recipe, { route: 'recipes', key: REQUEST_UUID, bodyHash: HASH });
    await expect(repo.createRecipe(ALICE, recipe, { route: 'recipes', key: REQUEST_UUID, bodyHash: HASH })).rejects.toBeInstanceOf(IdempotencyKeyTakenError);
    expect([...table.items.keys()].filter((id) => id.includes('RECIPE#'))).toHaveLength(1);
    await expect(repo.createRecipe(ALICE, recipe, { route: 'recipes', key: REQUEST_UUID, bodyHash: HASH, replaces: 'someone-else' })).rejects.toBeInstanceOf(IdempotencyKeyTakenError);
    await repo.createRecipe(ALICE, recipe, { route: 'recipes', key: REQUEST_UUID, bodyHash: HASH, replaces: first.recipe_id });
    clock.ms += (IDEMPOTENCY_TTL_SECONDS + 1) * 1000;
    expect(await repo.getIdempotencyEntry(ALICE, 'recipes', REQUEST_UUID)).toBeUndefined();
    await repo.createRecipe(ALICE, recipe, { route: 'recipes', key: REQUEST_UUID, bodyHash: HASH });
    expect(await repo.getIdempotencyEntry(ALICE, 'recipes', REQUEST_UUID)).toBeDefined();
  });

  it('a stored key item that is not ours (a bad hash) is a corrupt item, never an answer', async () => {
    const { repo, table } = setup();
    table.put({ ...idempotencyKey(ALICE, 'recipes', REQUEST_UUID), type: 'IDEMPOTENCY', bodyHash: 'nope', resultId: 'x', expires_at: NOW / 1000 + 100 });
    await expect(repo.getIdempotencyEntry(ALICE, 'recipes', REQUEST_UUID)).rejects.toBeInstanceOf(CorruptItemError);
  });
});

describe('a live key already stored: every create maps it to "key taken", never to exists or a 500', () => {
  const BEAN = '01JDQ8Z6V3W4X5Y6Z7A8B9C0A1';
  const COFFEE = '01JDQ8Z6V3W4X5Y6Z7A8B9C0C2';
  const write = (route: 'beans' | 'shelf' | 'brews'): { route: typeof route; key: string; bodyHash: string } => ({ route, key: REQUEST_UUID, bodyHash: HASH });

  function withLiveKey(route: 'beans' | 'shelf' | 'brews'): { repo: Repository; table: ConditionTable } {
    const { repo, table } = setup();
    table.put({ pk: `BEAN#${BEAN}`, sk: 'META', beanId: BEAN, status: 'verified' });
    table.put({ ...idempotencyKey(ALICE, route, REQUEST_UUID), type: 'IDEMPOTENCY', bodyHash: HASH, resultId: 'first', expires_at: NOW / 1000 + 100 });
    return { repo, table };
  }
  const shelfInput = { vocabulary_version: 1, bean_id: BEAN, purchase_date: '2026-11-20' };

  it('a shelf entry', async () => {
    const { repo, table } = withLiveKey('shelf');
    await expect(repo.createShelfEntry(ALICE, shelfInput, write('shelf'))).rejects.toBeInstanceOf(IdempotencyKeyTakenError);
    expect([...table.items.keys()].some((id) => id.includes('SHELF#'))).toBe(false);
  });

  it('a brew, unrated and rated (the key is one index later)', async () => {
    for (const rated of [false, true]) {
      const { repo, table } = withLiveKey('brews');
      const entry = await repo.createShelfEntry(ALICE, shelfInput);
      const { rating, ...rest } = validBrewInput();
      const input = BrewInputSchema.parse({ ...rest, shelf_entry_id: entry.shelf_entry_id, ...(rated ? { rating } : {}) });
      await expect(repo.createBrew(ALICE, input, write('brews'))).rejects.toBeInstanceOf(IdempotencyKeyTakenError);
      expect([...table.items.keys()].some((id) => id.includes('BREW#'))).toBe(false);
    }
  });

  it('a bean, plain and from a catalogue coffee', async () => {
    const plain = withLiveKey('beans');
    await expect(plain.repo.createBean({ vocabularyVersion: 1, openFoodFactsMatch: false, pickedAttributes: {} }, ALICE, write('beans'))).rejects.toBeInstanceOf(IdempotencyKeyTakenError);
    const catalogue = withLiveKey('beans');
    await expect(
      catalogue.repo.createBean(
        {
          vocabularyVersion: 1,
          openFoodFactsMatch: false,
          pickedAttributes: {},
          catalogueCoffee: { catalogueCoffeeId: COFFEE, roasterId: BEAN, keptRecord: { pk: `CDB#KEPT#${COFFEE}`, sk: 'KEPT' } },
        },
        ALICE,
        write('beans'),
      ),
    ).rejects.toBeInstanceOf(IdempotencyKeyTakenError);
    expect([...catalogue.table.items.keys()].some((id) => id.includes('CATCOFFEE#') || id.includes('CDB#'))).toBe(false);
  });
});
