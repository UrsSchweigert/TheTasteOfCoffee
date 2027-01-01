// Which coffees of the feed the offer on a person's own bag may name (ADR 0127
// point 2): every line that passes the bag filter, with a barcode no other
// product shares, of a merchant with a shop id. Pure; no bag caps.
import type { OfferShop } from '../generated/contract.ts';
import type { Product } from './product.ts';
import { dealNaming } from './selection.ts';
import type { RunningDeal } from './selection.ts';

/** maxItems of OfferCoffees. */
export const MAX_OFFER_COFFEES = 5000;

/** The shops that have an id in the API. A new merchant is a contract change. */
const SHOPS: ReadonlyMap<number, OfferShop> = new Map([[16916, 'roastmarket']]);

export interface OfferedCoffee {
  readonly barcode: string;
  /** The feed's product id; the placement is `awino_<productId>`. */
  readonly productId: string;
  readonly shop: OfferShop;
  /** Our link to the product. */
  readonly link: string;
  /** The oldest running deal of the merchant that names the brand (`awin_<promotion id>`). */
  readonly dealId?: string;
}

const compare = <T extends bigint | string>(a: T, b: T): number => (a < b ? -1 : a > b ? 1 : 0);

/** At most 5,000, lowest product id first, one per barcode and per product; the same for the same lines in any order. */
export function offeredCoffees(deals: readonly RunningDeal[], products: readonly Product[], shared: ReadonlySet<string>): readonly OfferedCoffee[] {
  const sorted = [...products].sort((a, b) => compare(a.productId, b.productId) || compare(a.barcode ?? '', b.barcode ?? '') || compare(a.link, b.link) || compare(a.fullBrand, b.fullBrand));
  const coffees: OfferedCoffee[] = [];
  const barcodes = new Set<string>();
  const seen = new Set<bigint>();
  for (const product of sorted) {
    if (coffees.length >= MAX_OFFER_COFFEES) break;
    const { barcode, link } = product;
    const shop = SHOPS.get(product.merchantId);
    if (barcode === undefined || shop === undefined || shared.has(barcode) || barcodes.has(barcode) || seen.has(product.productId)) continue;
    barcodes.add(barcode);
    seen.add(product.productId);
    const deal = dealNaming(deals, product);
    coffees.push({ barcode, productId: product.placementId.slice('awinp_'.length), shop, link, ...(deal === undefined ? {} : { dealId: deal.placementId }) });
  }
  return coffees;
}
