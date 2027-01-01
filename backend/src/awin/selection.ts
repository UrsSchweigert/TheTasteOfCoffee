// Which deal a product belongs to and which products become bags (ADR 0122
// point 1). Pure, and the same for the same input in any order. Price,
// commission and counts are not even read.
import type { AwinMerchants } from './config.ts';
import type { AwinDeal } from './deal.ts';
import type { Product } from './product.ts';

export const MAX_BAGS_PER_DEAL = 12;
export const MAX_BAGS = 36;
const MIN_BRAND_LENGTH = 3;
const MAX_BRAND_WORDS = 4;

/** A title with one of these excludes something, so it gets no bags: which brand is meant cannot be told. */
const EXCLUDING_WORDS: ReadonlySet<string> = new Set(['außer', 'ausser', 'ausgenommen', 'ohne']);

/** Lower case, without accents and without anything that is not a letter or digit. */
export function normalised(value: string): string {
  return value
    .normalize('NFD')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]/gu, '');
}

/** The words of a title, normalised. A hyphen does not end a word, so a brand is not found inside a compound. */
function wordsOf(title: string): string[] {
  return title
    .split(/[\s/,;:|+()]+/u)
    .map(normalised)
    .filter((word) => word !== '');
}

/** Every run of one to four neighbouring words, joined; empty for a title that excludes something. */
export function namesOf(title: string): ReadonlySet<string> {
  const words = wordsOf(title);
  const names = new Set<string>();
  if (words.some((word) => EXCLUDING_WORDS.has(word))) return names;
  for (let from = 0; from < words.length; from += 1) {
    for (let to = from + 1; to <= Math.min(words.length, from + MAX_BRAND_WORDS); to += 1) names.add(words.slice(from, to).join(''));
  }
  return names;
}

export interface RunningDeal {
  readonly placementId: string;
  readonly merchantId: number;
  readonly names: ReadonlySet<string>;
  /** The shop's own name, which never matches. */
  readonly ownNames: ReadonlySet<string>;
}

const MERCHANT_OF_LINK = /[?&]awinmid=([0-9]{1,10})&/;
const promotionId = (deal: AwinDeal): bigint => BigInt(deal.placementId.slice('awin_'.length));
const compare = <T extends bigint | string>(a: T, b: T): number => (a < b ? -1 : a > b ? 1 : 0);

/** The deals that are running at `now` and not removed, oldest first (the lowest promotion id). */
export function runningDeals(deals: readonly AwinDeal[], removed: ReadonlySet<string>, merchants: AwinMerchants, now: Date): readonly RunningDeal[] {
  const at = now.getTime();
  return deals
    .filter((deal) => Date.parse(deal.startsAt) <= at && at < Date.parse(deal.endsAt) && !removed.has(deal.placementId))
    .sort((a, b) => compare(promotionId(a), promotionId(b)))
    .flatMap((deal) => {
      const merchantId = Number(MERCHANT_OF_LINK.exec(deal.link)?.[1]);
      const hosts = merchants.get(merchantId);
      if (hosts === undefined) return [];
      // The shop's name as Awin writes it, and the name in its host ("www.<name>.de").
      const ownNames = new Set([normalised(deal.shopName), ...[...hosts].map((host) => normalised(host.split('.').at(-2) ?? ''))]);
      return [{ placementId: deal.placementId, merchantId, names: namesOf(deal.title), ownNames }];
    });
}

function owns(deal: RunningDeal, product: Product): boolean {
  const brand = normalised(product.fullBrand);
  return deal.merchantId === product.merchantId && Array.from(brand).length >= MIN_BRAND_LENGTH && !deal.ownNames.has(brand) && deal.names.has(brand);
}

/** The deal a product belongs to: the first of the given ones (oldest first) that names its brand. */
export function dealNaming(deals: readonly RunningDeal[], product: Product): RunningDeal | undefined {
  return deals.find((deal) => owns(deal, product));
}

/** Takes one item of each list in turn until all are empty. */
function takingTurns<T>(lists: readonly (readonly T[])[]): T[] {
  const taken: T[] = [];
  for (let round = 0; lists.some((list) => round < list.length); round += 1) {
    for (const list of lists) {
      const item = list[round];
      if (item !== undefined) taken.push(item);
    }
  }
  return taken;
}

export interface ChosenBag {
  readonly dealId: string;
  readonly product: Product;
}

/**
 * The bags, at most 12 per deal and 36 in all. A product belongs to the oldest
 * deal that names its brand. Inside a deal the brands take turns, each by
 * product id; then the deals take turns, oldest first. One product per picture
 * address. The result lists the deals oldest first, each deal's bags in the
 * order they were taken.
 */
export function chooseBags(deals: readonly RunningDeal[], products: readonly Product[]): readonly ChosenBag[] {
  // Every field takes part, so that two lines with one id are settled the same way in any order.
  const sorted = [...products].sort(
    (a, b) => compare(a.productId, b.productId) || compare(a.imageSource, b.imageSource) || compare(a.link, b.link) || compare(a.productName, b.productName) || compare(a.fullBrand, b.fullBrand),
  );
  const owned = deals.map(() => new Map<string, Product[]>());
  const seen = new Set<string>();
  for (const product of sorted) {
    if (seen.has(product.placementId)) continue;
    seen.add(product.placementId);
    const owner = dealNaming(deals, product);
    const brands = owner === undefined ? undefined : owned[deals.indexOf(owner)];
    if (brands === undefined) continue;
    const brand = normalised(product.fullBrand);
    const list = brands.get(brand);
    if (list === undefined) brands.set(brand, [product]);
    else list.push(product);
  }

  const queues = owned.map((brands) => takingTurns([...brands].sort(([a], [b]) => compare(a, b)).map(([, list]) => list)));
  const chosen = deals.map((): Product[] => []);
  const pictures = new Set<string>();
  const next = queues.map(() => 0);
  let total = 0;
  let took = true;
  while (took && total < MAX_BAGS) {
    took = false;
    for (const [index, queue] of queues.entries()) {
      const mine = chosen[index];
      if (mine === undefined || mine.length >= MAX_BAGS_PER_DEAL || total >= MAX_BAGS) continue;
      let at = next[index] ?? 0;
      while (pictures.has(queue[at]?.imageSource ?? '')) at += 1;
      const product = queue[at];
      next[index] = at + 1;
      if (product === undefined) continue;
      pictures.add(product.imageSource);
      mine.push(product);
      total += 1;
      took = true;
    }
  }
  return deals.flatMap((deal, index) => (chosen[index] ?? []).map((product) => ({ dealId: deal.placementId, product })));
}
