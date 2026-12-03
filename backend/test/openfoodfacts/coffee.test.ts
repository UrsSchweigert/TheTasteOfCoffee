// Does a scanned product look like coffee? (M2-T111.) The rule reads only
// Open Food Facts category tags, through the client; the product name is never
// looked at, and a product without categories is "unknown", never "no".
import { describe, expect, it } from 'vitest';
import { LooksLikeCoffeeSchema } from '../../src/generated/contract.ts';
import { createOpenFoodFactsClient } from '../../src/openfoodfacts/client.ts';
import type { FetchOutcome } from '../../src/openfoodfacts/client.ts';
import { looksLikeCoffee } from '../../src/openfoodfacts/coffee.ts';

describe('looksLikeCoffee (category tags)', () => {
  it.each([
    ['coffee', ['en:beverages', 'en:hot-beverages', 'en:coffees', 'en:roasted-coffees']],
    ['coffee beans, one tag', ['en:coffee-beans']],
    ['coffee with a German prefix', ['de:kaffee', 'en:ground-coffees']],
    ['instant coffee', ['en:instant-coffees']],
    ['decaffeinated coffee', ['en:decaffeinated-coffees']],
    ['coffee capsules', ['en:coffee-capsules']],
    ['iced coffee (the word iced is not ice)', ['en:iced-coffees']],
  ])('%s is yes', (_name, tags) => {
    expect(looksLikeCoffee(tags)).toBe('yes');
  });

  it.each([
    ['tea', ['en:beverages', 'en:hot-beverages', 'en:teas', 'en:black-teas']],
    ['juice', ['en:beverages', 'en:fruit-juices', 'en:orange-juices']],
    ['a soda', ['en:beverages', 'en:sodas']],
    ['a coffee substitute', ['en:coffee-substitutes']],
    ['chicory', ['en:chicory-roots']],
    ['a coffee creamer (has the word, is not coffee)', ['en:dairies', 'en:coffee-creamers']],
  ])('%s is no', (_name, tags) => {
    expect(looksLikeCoffee(tags)).toBe('no');
  });

  it('rice and slice are not the word ice', () => {
    expect(looksLikeCoffee(['en:rices', 'en:slices'])).toBe('unknown');
  });

  it('a list with both coffee and tea is unknown', () => {
    expect(looksLikeCoffee(['en:coffees', 'en:teas'])).toBe('unknown');
  });

  it.each([
    ['no tags at all', undefined],
    ['null', null],
    ['an empty list', []],
    ['not a list', 'en:coffees'],
    ['an object', { 0: 'en:coffees' }],
    ['tags that say nothing', ['en:beverages', 'en:plant-based-foods', 'en:groceries']],
    ['entries that are not strings', [1, null, { tag: 'en:coffees' }]],
  ])('%s is unknown, never no', (_name, tags) => {
    expect(looksLikeCoffee(tags)).toBe('unknown');
  });

  it('the answer is always a value of the contract enum', () => {
    for (const tags of [undefined, [], ['en:coffees'], ['en:teas'], ['en:coffees', 'en:teas']]) {
      expect(LooksLikeCoffeeSchema.safeParse(looksLikeCoffee(tags)).success).toBe(true);
    }
  });
});

describe('the client sets it from the tags and never from the name', () => {
  const EAN13 = '4006381333931';
  const lookup = async (fields: Record<string, unknown>): Promise<FetchOutcome> => {
    const response = new Response(JSON.stringify({ status: 1, product: fields }), { status: 200, headers: { 'content-type': 'application/json' } });
    return createOpenFoodFactsClient({ contact: 'ops@example.org', fetch: () => Promise.resolve(response) }).lookup(EAN13);
  };
  const flag = (outcome: FetchOutcome): string => (outcome.kind === 'hit' ? outcome.looksLikeCoffee : outcome.kind);

  it('coffee, tea and juice tags', async () => {
    expect(flag(await lookup({ product_name: 'Guji', categories_tags: ['en:coffees'] }))).toBe('yes');
    expect(flag(await lookup({ product_name: 'Guji', categories_tags: ['en:teas'] }))).toBe('no');
    expect(flag(await lookup({ product_name: 'Guji', categories_tags: ['en:orange-juices'] }))).toBe('no');
  });

  it('no category tags: unknown, even when the name says juice or coffee', async () => {
    expect(flag(await lookup({ product_name: 'Orange Juice' }))).toBe('unknown');
    expect(flag(await lookup({ product_name: 'Espresso Coffee Beans' }))).toBe('unknown');
    expect(flag(await lookup({ product_name: 'Orange Juice', categories_tags: [] }))).toBe('unknown');
  });

  it('the name is not read: a juice name with coffee tags is yes, a coffee name with tea tags is no', async () => {
    expect(flag(await lookup({ product_name: 'Orange Juice', categories_tags: ['en:coffees'] }))).toBe('yes');
    expect(flag(await lookup({ product_name: 'Coffee', categories_tags: ['en:teas'] }))).toBe('no');
  });

  it('both coffee and tea tags: unknown', async () => {
    expect(flag(await lookup({ product_name: 'x', categories_tags: ['en:coffees', 'en:teas'] }))).toBe('unknown');
  });

  it('tags of the wrong type are no tags, not an error', async () => {
    expect(flag(await lookup({ product_name: 'x', categories_tags: 'en:coffees' }))).toBe('unknown');
  });
});
