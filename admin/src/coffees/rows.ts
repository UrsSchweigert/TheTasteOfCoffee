// What one row of the Coffees table shows, worked out by the page from the server's parts
// (ADR 0118 points 6, 7 and 11), and the filters and sorting of the loaded rows (point 8).
import type { AdminCoffee } from '../api.ts';

export interface Sourced {
  readonly text: string;
  /** Where catalogue text comes from; absent for curated text and for "none". */
  readonly source?: 'CoffeeDB' | 'Open Food Facts';
}

function first(coffeedb: string | undefined, curated: string | undefined, off: string | undefined, none: string): Sourced {
  if (coffeedb !== undefined) return { text: coffeedb, source: 'CoffeeDB' };
  if (curated !== undefined) return { text: curated };
  if (off !== undefined) return { text: off, source: 'Open Food Facts' };
  return { text: none };
}

export const nameOf = (c: AdminCoffee): Sourced => first(c.coffeedb?.name, c.curated?.name, c.open_food_facts?.name, 'No name');
export const makerOf = (c: AdminCoffee): Sourced => first(c.coffeedb?.roaster, c.maker_name, c.open_food_facts?.brand, 'No maker');

/** The curated draft picture, the Open Food Facts copy, the capture fallback, in that order. */
export function pictureOf(c: AdminCoffee): { readonly id: string; readonly source?: 'Open Food Facts' } | undefined {
  if (c.curated?.image_id !== undefined) return { id: c.curated.image_id };
  if (c.open_food_facts_image_id !== undefined) return { id: c.open_food_facts_image_id, source: 'Open Food Facts' };
  return c.curated?.capture_image_id === undefined ? undefined : { id: c.curated.capture_image_id };
}

export const REVIEWS = ['unverified', 'verified', 'draft', 'published', 'changed'] as const;
export type Review = (typeof REVIEWS)[number];

export const REVIEW_LABELS: Readonly<Record<Review, string>> = {
  unverified: 'Unverified',
  verified: 'Verified',
  draft: 'Draft, not published',
  published: 'Published',
  changed: 'Published, unpublished changes',
};

export function reviewOf(c: AdminCoffee): Review {
  const entry = c.curated;
  if (entry === undefined) return c.verified ? 'verified' : 'unverified';
  if (entry.published_revision === undefined) return 'draft';
  return entry.published_revision < entry.revision ? 'changed' : 'published';
}

export const SORTS = ['newest', 'name', 'testers'] as const;

export interface Filters {
  shown: string;
  review: string;
  maker: string;
  testers: string;
  picture: string;
  sort: string;
}

export const noFilters = (): Filters => ({ shown: '', review: '', maker: '', testers: '', picture: '', sort: 'newest' });

/** `rows` come newest first, which is the order `newest` keeps (the sort is stable). */
export function select(rows: readonly AdminCoffee[], f: Filters): AdminCoffee[] {
  const out = rows.filter(
    (c) =>
      (f.shown === '' || c.state === f.shown) &&
      (f.review === '' || reviewOf(c) === f.review) &&
      (f.maker === '' || makerOf(c).text === f.maker) &&
      (f.testers === '' || c.counts !== undefined) &&
      (f.picture === '' || (pictureOf(c) !== undefined) === (f.picture === 'yes')),
  );
  if (f.sort === 'name') out.sort((a, b) => nameOf(a).text.localeCompare(nameOf(b).text));
  if (f.sort === 'testers') out.sort((a, b) => (b.counts?.testers ?? 0) - (a.counts?.testers ?? 0));
  return out;
}
