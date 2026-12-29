// The offers reads and the redirect (ADR 0121 point 4; ADR 0081 points g, h, j).
// Everything answers its "nothing" while the offers switch is off or unset, and
// the list is not read then. Nothing here takes or returns a user id.
import { parseMerchants } from '../awin/config.ts';
import type { AwinMerchants } from '../awin/config.ts';
import type { Deal, OffersStatus } from '../generated/contract.ts';
import { DealPlacementIdSchema } from '../generated/admin.ts';
import { currentDeals, publicDeal, redirectLocation } from '../offers/deals.ts';
import type { DealReader } from '../offers/deals.ts';
import type { Repository } from '../repository/index.ts';
import { empty } from './http.ts';
import type { ApiResult } from './http.ts';

export interface OffersDependencies {
  /** True only while the stage's offers switch is exactly `on`; a failed read is off. */
  readonly switchOn: () => Promise<boolean>;
  readonly deals: DealReader;
  /** The merchants of AWIN_MERCHANTS; empty when unset or invalid, so the redirect refuses everything. */
  readonly merchants: AwinMerchants;
  readonly counter: Pick<Repository, 'countRedirect'>;
  /** Counted redirects per deal and UTC day; 0 counts nothing. */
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

async function served(offers: OffersDependencies | undefined, now: Date): Promise<readonly Deal[]> {
  if (offers === undefined || !(await offers.switchOn())) return [];
  return (await currentDeals(offers.deals, now)).map(publicDeal);
}

/** `available` stays false: an offer for one coffee has no source (ADR 0121, parked). */
export async function offersStatus(offers: OffersDependencies | undefined, now: Date): Promise<OffersStatus> {
  return { available: false, deals_available: (await served(offers, now)).length > 0 };
}

export async function listDeals(offers: OffersDependencies | undefined, now: Date): Promise<{ deals: Deal[] }> {
  return { deals: [...(await served(offers, now))] };
}

/** The ids of the deals the app can have been shown, for POST /placement_events. */
export async function currentDealIds(offers: OffersDependencies, now: Date): Promise<ReadonlySet<string>> {
  return new Set((await served(offers, now)).map((deal) => deal.placement_id));
}

export interface GoOutcome {
  readonly result: ApiResult;
  readonly error?: string;
}

/**
 * 302 to the stored link of a current deal, counted up to the daily cap; else
 * 404 with no write. A counter that cannot be written never stops the redirect.
 */
export async function goToPlacement(offers: OffersDependencies | undefined, placementId: string, now: Date): Promise<GoOutcome> {
  const notFound: GoOutcome = { result: empty(404) };
  if (offers === undefined || !DealPlacementIdSchema.safeParse(placementId).success || !(await offers.switchOn())) return notFound;
  const deal = (await currentDeals(offers.deals, now)).find((entry) => entry.placementId === placementId);
  const location = deal === undefined ? undefined : redirectLocation(deal.link, offers.merchants);
  if (location === undefined) return notFound;
  const redirect = empty(302);
  const result = { ...redirect, headers: { ...redirect.headers, location } };
  try {
    await offers.counter.countRedirect(placementId, offers.dailyCap);
  } catch {
    // The store's error is dropped: only a fixed word is logged.
    return { result, error: 'RedirectCountFailed' };
  }
  return { result };
}
