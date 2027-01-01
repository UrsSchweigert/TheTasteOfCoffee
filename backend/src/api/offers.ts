// The offers reads, the bag pictures and the redirect (ADR 0121 point 4; ADR 0122
// points 4 and 5; ADR 0127; ADR 0081 points g, h, j).
// Everything answers its "nothing" while the offers switch is off or unset, and
// the list is not read then. Nothing here takes or returns a user id.
import { parseMerchants } from '../awin/config.ts';
import type { AwinMerchants } from '../awin/config.ts';
import type { AwinDeal } from '../awin/deal.ts';
import type { Deal, OfferCoffees, OffersStatus } from '../generated/contract.ts';
import { DealPlacementIdSchema } from '../generated/admin.ts';
import type { AwinPictureReader } from '../images/awin-picture-reader.ts';
import { currentBags, currentCoffees, currentDeals, publicCoffee, publicDeal, redirectLocation } from '../offers/deals.ts';
import type { BagReader, CoffeeReader, DealReader } from '../offers/deals.ts';
import type { Repository } from '../repository/index.ts';
import { empty } from './http.ts';
import type { ApiResult } from './http.ts';

export interface OffersDependencies {
  /** True only while the stage's offers switch is exactly `on`; a failed read is off. */
  readonly switchOn: () => Promise<boolean>;
  readonly deals: DealReader;
  readonly bags: BagReader;
  /** The coffees the listed shops sell (ADR 0127). */
  readonly coffees: CoffeeReader;
  /** The copies of the bag pictures; absent without a usable PHOTO_BUCKET (the picture route is 404). */
  readonly pictures?: AwinPictureReader;
  /** The merchants of AWIN_MERCHANTS; empty when unset or invalid, so the redirect refuses everything. */
  readonly merchants: AwinMerchants;
  readonly counter: Pick<Repository, 'countRedirect'>;
  /** Counted redirects per counter (a deal, or all offered coffees) and UTC day; 0 counts nothing. */
  readonly dailyCap: number;
}

/** Counted redirects per deal and UTC day when GO_DAILY_CAP is not set. */
export const DEFAULT_GO_DAILY_CAP = 1000;
export const MAX_GO_DAILY_CAP = 100_000;

/** GO_DAILY_CAP: absent or empty is the default; a plain integer up to the maximum; anything else counts nothing (the redirect still works). */
export function goCapFromEnv(value: string | undefined): number {
  if (value === undefined || value.trim() === '') return DEFAULT_GO_DAILY_CAP;
  const trimmed = value.trim();
  if (!/^(?:0|[1-9][0-9]{0,5})$/.test(trimmed)) return 0;
  const cap = Number(trimmed);
  return cap <= MAX_GO_DAILY_CAP ? cap : 0;
}

export function goMerchantsFromEnv(value: string | undefined): AwinMerchants {
  try {
    return parseMerchants(value);
  } catch {
    return new Map();
  }
}

/** The deals that may be served now: none while the switch is off, and then nothing is read. */
async function served(offers: OffersDependencies | undefined, now: Date): Promise<readonly AwinDeal[]> {
  if (offers === undefined || !(await offers.switchOn())) return [];
  return currentDeals(offers.deals, now);
}

/** `available` stays false: an offer for one coffee has no source (ADR 0121, parked). */
export async function offersStatus(offers: OffersDependencies | undefined, now: Date): Promise<OffersStatus> {
  return { available: false, deals_available: (await served(offers, now)).length > 0 };
}

export interface DealList {
  readonly body: { readonly deals: readonly Deal[] };
  readonly error?: string;
}

/** The current deals with their bags. A bag list that cannot be read leaves the deals as they are. */
export async function listDeals(offers: OffersDependencies | undefined, now: Date): Promise<DealList> {
  const deals = await served(offers, now);
  let bags: Awaited<ReturnType<typeof currentBags>> = new Map();
  let error: string | undefined;
  if (offers !== undefined) {
    try {
      bags = await currentBags(offers.bags, deals, now);
    } catch {
      // The store's error is dropped: only a fixed word is logged.
      error = 'DealBagsUnread';
    }
  }
  const body = { deals: deals.map((deal) => publicDeal(deal, bags.get(deal.placementId))) };
  return error === undefined ? { body } : { body, error };
}

/**
 * Every offered coffee, the same for every caller (ADR 0127). A deal that is
 * removed or over is left off its coffees; the deals are read only if a coffee names one.
 */
export async function listOfferCoffees(offers: OffersDependencies | undefined, now: Date): Promise<OfferCoffees> {
  if (offers === undefined || !(await offers.switchOn())) return { coffees: [] };
  const coffees = await currentCoffees(offers.coffees, now);
  const deals = coffees.some((coffee) => coffee.dealId !== undefined) ? await currentDeals(offers.deals, now) : [];
  const ids = new Set(deals.map((deal) => deal.placementId));
  return { coffees: coffees.map((coffee) => publicCoffee(coffee, ids)) };
}

export interface DealPictureOutcome {
  readonly result: ApiResult;
  readonly error?: string;
}

/**
 * The stored copy of the picture of a bag that GET /deals would answer now;
 * anything else is 404. Not cacheable over HTTP: the app keeps its own copy
 * and drops it when the list does.
 */
export async function getDealPicture(offers: OffersDependencies | undefined, imageId: string, now: Date): Promise<DealPictureOutcome> {
  const notFound: DealPictureOutcome = { result: empty(404) };
  if (offers === undefined) return notFound;
  const bags = await currentBags(offers.bags, await served(offers, now), now);
  if (![...bags.values()].some((list) => list.some((bag) => bag.imageId === imageId))) return notFound;
  if (offers.pictures === undefined) return { result: empty(404), error: 'PhotoBucketNotConfigured' };
  const bytes = await offers.pictures.get(imageId);
  if (bytes === undefined) return { result: empty(404), error: 'DealPictureMissing' };
  if (bytes[0] !== 0xff || bytes[1] !== 0xd8 || bytes[2] !== 0xff) return { result: empty(500), error: 'DealPictureNotJpeg' };
  return {
    result: {
      statusCode: 200,
      headers: { 'content-type': 'image/jpeg', 'x-content-type-options': 'nosniff', 'cache-control': 'private, no-store' },
      body: Buffer.from(bytes).toString('base64'),
      isBase64Encoded: true,
    },
  };
}

/** The ids of the deals the app can have been shown, for POST /placement_events. */
export async function currentDealIds(offers: OffersDependencies, now: Date): Promise<ReadonlySet<string>> {
  return new Set((await served(offers, now)).map((deal) => deal.placementId));
}

export interface GoOutcome {
  readonly result: ApiResult;
  readonly error?: string;
}

const BAG_PLACEMENT_ID = /^awinp_[0-9]{1,20}$/;
const COFFEE_PLACEMENT_ID = /^awino_([0-9]{1,20})$/;
/** The one counter of all offered coffees: no count says which coffee was opened (ADR 0127 point 6). */
export const COFFEE_COUNTER_ID = 'awin_offers';

interface Target {
  readonly link: string;
  readonly counterId: string;
}

/** The stored link to follow and the counter it counts on; undefined for anything that is not current. */
async function targetOf(offers: OffersDependencies, placementId: string, now: Date): Promise<Target | undefined> {
  const isBag = BAG_PLACEMENT_ID.test(placementId);
  const productId = COFFEE_PLACEMENT_ID.exec(placementId)?.[1];
  if ((!isBag && productId === undefined && !DealPlacementIdSchema.safeParse(placementId).success) || !(await offers.switchOn())) return undefined;
  if (productId !== undefined) {
    // No deal is read: the coffee's link is not part of a deal.
    const coffee = (await currentCoffees(offers.coffees, now)).find((entry) => entry.productId === productId);
    return coffee === undefined ? undefined : { link: coffee.link, counterId: COFFEE_COUNTER_ID };
  }
  const deals = await currentDeals(offers.deals, now);
  if (!isBag) {
    const deal = deals.find((entry) => entry.placementId === placementId);
    return deal === undefined ? undefined : { link: deal.link, counterId: deal.placementId };
  }
  const bag = [...(await currentBags(offers.bags, deals, now)).values()].flat().find((entry) => entry.placementId === placementId);
  return bag === undefined ? undefined : { link: bag.link, counterId: bag.dealId };
}

/**
 * 302 to the stored link of a current deal, bag or offered coffee, counted up to
 * the daily cap; else 404 with no write. A counter that cannot be written never
 * stops the redirect.
 */
export async function goToPlacement(offers: OffersDependencies | undefined, placementId: string, now: Date): Promise<GoOutcome> {
  const notFound: GoOutcome = { result: empty(404) };
  if (offers === undefined) return notFound;
  const target = await targetOf(offers, placementId, now);
  const location = target === undefined ? undefined : redirectLocation(target.link, offers.merchants);
  if (target === undefined || location === undefined) return notFound;
  const redirect = empty(302);
  const result = { ...redirect, headers: { ...redirect.headers, location } };
  try {
    await offers.counter.countRedirect(target.counterId, offers.dailyCap);
  } catch {
    // The store's error is dropped: only a fixed word is logged.
    return { result, error: 'RedirectCountFailed' };
  }
  return { result };
}
