// Which deals of the daily Awin scan may be served now (ADR 0121 points 4 and
// 5): from a list at most 72 hours old, started, not ended and not removed. And
// which of their bags (ADR 0122 point 5): from a bag list at most 72 hours old.
// GET /offers/status, GET /deals, the bag pictures, GET /offers/coffees,
// GET /go/{placement_id} and the placement events all ask here. No aggregate, ranking, rebuild
// or search module imports this one (ADR 0081 point e; a test checks it).
import { destinationFault } from '../awin/deal.ts';
import type { AwinDeal } from '../awin/deal.ts';
import type { AwinMerchants } from '../awin/config.ts';
import { DealBagSchema, DealSchema, OfferCoffeeSchema } from '../generated/contract.ts';
import type { Deal, DealBag, OfferCoffee } from '../generated/contract.ts';
import type { AwinBag, AwinBagStore } from '../repository/awin-bag-store.ts';
import type { AwinDealStore } from '../repository/awin-deal-store.ts';
import type { AwinOfferStore } from '../repository/awin-offer-store.ts';
import type { OfferedCoffee } from '../awin/coffees.ts';

export const MAX_LIST_AGE_MS = 72 * 60 * 60 * 1000;

export type DealReader = Pick<AwinDealStore, 'readScan' | 'readRemoved'>;
export type BagReader = Pick<AwinBagStore, 'read'>;
export type CoffeeReader = Pick<AwinOfferStore, 'read'>;

/** maxItems of Deal.bags. */
const MAX_BAGS_PER_DEAL = 12;

const promotionId = (deal: AwinDeal): bigint => BigInt(deal.placementId.slice('awin_'.length));

/** The deals that are current at `now`, oldest promotion id first. */
export async function currentDeals(store: DealReader, now: Date): Promise<readonly AwinDeal[]> {
  const scan = await store.readScan();
  if (scan === undefined || now.getTime() - scan.scannedAt.getTime() > MAX_LIST_AGE_MS) return [];
  const removed = await store.readRemoved();
  const at = now.getTime();
  return scan.deals
    .filter((deal) => Date.parse(deal.startsAt) <= at && at < Date.parse(deal.endsAt) && !removed.has(deal.placementId))
    .sort((a, b) => (promotionId(a) < promotionId(b) ? -1 : promotionId(a) > promotionId(b) ? 1 : 0));
}

/**
 * The bags that are served at `now`, by deal id, in shelf order: those of the
 * given current deals, from a bag list at most 72 hours old. With no current
 * deal the list is not read.
 */
export async function currentBags(store: BagReader, deals: readonly AwinDeal[], now: Date): Promise<ReadonlyMap<string, readonly AwinBag[]>> {
  const served = new Map<string, AwinBag[]>();
  if (deals.length === 0) return served;
  const list = await store.read();
  if (now.getTime() - list.scannedAt.getTime() > MAX_LIST_AGE_MS) return served;
  const ids = new Set(deals.map((deal) => deal.placementId));
  for (const bag of list.bags) {
    if (!ids.has(bag.dealId)) continue;
    const mine = served.get(bag.dealId) ?? [];
    if (mine.length < MAX_BAGS_PER_DEAL) served.set(bag.dealId, [...mine, bag]);
  }
  return served;
}

/** The offered coffees at `now` (ADR 0127): none from a list older than 72 hours. */
export async function currentCoffees(store: CoffeeReader, now: Date): Promise<readonly OfferedCoffee[]> {
  const list = await store.read();
  return now.getTime() - list.scannedAt.getTime() > MAX_LIST_AGE_MS ? [] : list.coffees;
}

/** The contract's `OfferCoffee`: never the link, and a deal id only for one of the served deals. */
export function publicCoffee(coffee: OfferedCoffee, dealIds: ReadonlySet<string>): OfferCoffee {
  return OfferCoffeeSchema.parse({
    barcode: coffee.barcode,
    placement_id: `awino_${coffee.productId}`,
    shop: coffee.shop,
    ...(coffee.dealId !== undefined && dealIds.has(coffee.dealId) ? { deal_id: coffee.dealId } : {}),
  });
}

/** The contract's `DealBag`: never the link or the merchant's picture address. */
function publicBag(bag: AwinBag): DealBag {
  return DealBagSchema.parse({ placement_id: bag.placementId, product_name: bag.productName, brand: bag.brand, image_id: bag.imageId, ...(bag.barcode === undefined ? {} : { barcode: bag.barcode }) });
}

/** The contract's `Deal`: never the link, the instants or anything else of the stored deal. */
export function publicDeal(deal: AwinDeal, bags: readonly AwinBag[] = []): Deal {
  return DealSchema.parse({
    placement_id: deal.placementId,
    offer_kind: deal.offerKind,
    ...(deal.code === undefined ? {} : { code: deal.code }),
    valid_until: deal.validUntil,
    shop_name: deal.shopName,
    title: deal.title,
    short_text: deal.shortText,
    ...(bags.length === 0 ? {} : { bags: bags.map(publicBag) }),
  });
}

const AWIN_LINK = /^https:\/\/www\.awin1\.com\/cread\.php\?awinmid=([0-9]{1,10})&awinaffid=[0-9]{1,10}&ued=([^&#]+)$/;

/**
 * The stored link if it may still be followed: it is on www.awin1.com and its
 * `ued` is on a shop host of its merchant as the stage lists them today.
 */
export function redirectLocation(link: string, merchants: AwinMerchants): string | undefined {
  const [, merchantId, encoded] = AWIN_LINK.exec(link) ?? [];
  if (merchantId === undefined || encoded === undefined) return undefined;
  const hosts = merchants.get(Number(merchantId));
  if (hosts === undefined) return undefined;
  let destination: string;
  try {
    destination = decodeURIComponent(encoded);
  } catch {
    return undefined;
  }
  return destinationFault(destination, hosts) === undefined ? link : undefined;
}
