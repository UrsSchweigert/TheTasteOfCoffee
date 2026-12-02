// Does a scanned product look like coffee? (task M2-T111; contract
// LooksLikeCoffee.) Decided only from the Open Food Facts category tags
// (`categories_tags`, for example `en:roasted-coffees`), never from the
// product name, which is untrusted text. The tags are read, compared with
// fixed words and thrown away: nothing about the tags, the product or the
// caller is stored besides the one answer.
//
// - yes: a tag names coffee, and no tag names another kind of food or drink.
// - no: at least one tag names another kind of food or drink (tea, juice,
//   soda, milk, ...) and no tag names coffee.
// - unknown: everything else. No tags, tags that say nothing ("beverages",
//   "plant-based-foods"), or a list with both coffee and another food or
//   drink (a mixed list is not trusted either way). Never "no" for a product
//   without categories.
import type { LooksLikeCoffee } from '../generated/contract.ts';

/** Words of a tag (split at `-`) that name coffee. */
const COFFEE_WORDS: ReadonlySet<string> = new Set(['coffee', 'coffees']);

/**
 * Words that name another kind of food or drink. A tag such as
 * `en:coffee-creamers` has a coffee word and one of these, so it counts as
 * "other", not as coffee: the product is not coffee, it goes with coffee.
 */
const OTHER_WORDS: ReadonlySet<string> = new Set([
  'tea', 'teas', 'infusions', 'herbal', 'matcha', 'rooibos',
  'juice', 'juices', 'nectar', 'nectars', 'smoothies',
  'soda', 'sodas', 'lemonades', 'colas', 'energy', 'waters', 'beers', 'wines', 'spirits', 'liqueurs',
  'milks', 'milk', 'yogurts', 'creamers', 'creamer', 'cream', 'creams',
  'cocoa', 'chocolates', 'chocolate', 'biscuits', 'cakes', 'cookies', 'candies', 'confectioneries', 'desserts', 'ice', 'syrups',
  'cereals', 'breads', 'pastas', 'cheeses', 'meats', 'fishes', 'vegetables', 'fruits', 'soups', 'sauces', 'snacks',
  'substitutes', 'chicory',
]);

/** The words of a category tag: the language prefix (`en:`) dropped, split at `-`. */
function wordsOf(tag: string): readonly string[] {
  const colon = tag.indexOf(':');
  const name = colon === -1 ? tag : tag.slice(colon + 1);
  return name.toLowerCase().split('-').filter((word) => word !== '');
}

/** `tags` is whatever Open Food Facts sent (untrusted): anything but an array of strings is read as no tags. */
export function looksLikeCoffee(tags: unknown): LooksLikeCoffee {
  if (!Array.isArray(tags)) return 'unknown';
  let coffee = false;
  let other = false;
  for (const tag of tags as readonly unknown[]) {
    if (typeof tag !== 'string') continue;
    const words = wordsOf(tag);
    if (words.some((word) => OTHER_WORDS.has(word))) other = true;
    else if (words.some((word) => COFFEE_WORDS.has(word))) coffee = true;
  }
  if (coffee && !other) return 'yes';
  if (other && !coffee) return 'no';
  return 'unknown';
}
