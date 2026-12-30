// The checks on one Awin item (ADR 0121 points 2 and 3). Pure: an item
// becomes a deal or a drop reason of the contract. The item is untrusted; its
// text is cleaned here and never logged.
import { z } from 'zod';
import { cleanDescription, cutAtWord } from '../coffeedb/description.ts';
import { AwinCodeSchema, AwinDealLinkSchema } from '../generated/admin.ts';
import type { DealDropReason } from '../generated/admin.ts';
import { CalendarDateSchema } from '../generated/contract.ts';
import type { AwinMerchants } from './config.ts';

/** maxLength of DealShopName, DealTitle and DealShortText in contracts/openapi.yaml, in code points. */
export const SHOP_NAME_MAX = 40;
export const TITLE_MAX = 120;
export const SHORT_TEXT_MAX = 500;

/** One published deal, as the scan stores it. `terms`, `urlTracking` and everything else of Awin's item are left out. */
export interface AwinDeal {
  readonly placementId: string;
  readonly offerKind: 'coupon_code' | 'partner_link';
  readonly code?: string;
  readonly shopName: string;
  readonly title: string;
  readonly shortText: string;
  readonly link: string;
  readonly startsAt: string;
  readonly endsAt: string;
  /** The date as written in Awin's end date. */
  readonly validUntil: string;
}

export type DealCheck =
  | { readonly kind: 'deal'; readonly deal: AwinDeal; readonly promotionId: bigint; readonly repaired: boolean }
  | { readonly kind: 'dropped'; readonly reason: DealDropReason; readonly repaired: boolean };

const promotion = z.object({
  promotionId: z.union([z.int().min(1), z.string().regex(/^[0-9]{1,30}$/)]),
  type: z.unknown().optional(),
  advertiser: z.object({ id: z.int(), name: z.unknown().optional() }),
  title: z.unknown().optional(),
  description: z.unknown().optional(),
  startDate: z.string(),
  endDate: z.string(),
  url: z.string(),
  voucher: z.unknown().optional(),
});

const voucher = z.object({ code: AwinCodeSchema });

const INSTANT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,9})?(?:Z|[+-]\d{2}:\d{2})$/;

function instantOf(value: string): Date | undefined {
  if (!INSTANT.test(value) || !CalendarDateSchema.safeParse(value.slice(0, 10)).success) return undefined;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? undefined : date;
}

/** Plain text on one line; undefined when nothing is left. */
export function plainLine(value: unknown): string | undefined {
  const cleaned = cleanDescription(value)?.replace(/\s+/gu, ' ').trim();
  return cleaned === undefined || cleaned === '' ? undefined : cleaned;
}

/** plainLine, cut at a word. */
function textOf(value: unknown, max: number): string | undefined {
  const line = plainLine(value);
  return line === undefined ? undefined : cutAtWord(line, max);
}

const HTTPS = 'https://';
/** White space, control and format characters, and the backslash that URL parsers read as a slash. */
const UNSAFE_IN_ADDRESS = /[\s\p{Cc}\p{Cf}\\]/u;

/**
 * The one defect that is repaired (seen 2026-12-29): the whole string is exactly
 * the same https address twice.
 */
export function halveDoubledAddress(value: string): string | undefined {
  if (value.length % 2 !== 0) return undefined;
  const half = value.slice(0, value.length / 2);
  return half.startsWith(HTTPS) && half + half === value ? half : undefined;
}

/** Why a destination may not be linked to, or undefined when it may. */
export function destinationFault(destination: string, hosts: ReadonlySet<string>): DealDropReason | undefined {
  if (!destination.startsWith(HTTPS)) return 'not_https';
  if (UNSAFE_IN_ADDRESS.test(destination) || !destination.isWellFormed()) return 'bad_address';
  if (/https?:\/\//i.test(destination.slice(HTTPS.length))) return 'bad_address';
  if (destination.includes('#')) return 'bad_address';
  // The host is read from the string itself: a URL parser would drop a default port and rewrite other things.
  const authority = destination.slice(HTTPS.length).split(/[/?]/, 1)[0] ?? '';
  if (authority.includes('@') || authority.includes(':')) return 'bad_address';
  if (!hosts.has(authority.toLowerCase())) return 'foreign_host';
  let parsed: URL;
  try {
    parsed = new URL(destination);
  } catch {
    return 'bad_address';
  }
  if (parsed.hostname !== authority.toLowerCase()) return 'foreign_host';
  return [...parsed.searchParams.keys()].some((name) => /^clickref[0-9]*$/i.test(name)) ? 'bad_address' : undefined;
}

/** The link the server builds itself: the merchant, our publisher id and the destination, nothing about a person, device or time. */
export function awinLink(merchantId: number, publisherId: string, destination: string): string {
  // encodeURIComponent leaves the apostrophe, which the contract's Location pattern does not take.
  const encoded = encodeURIComponent(destination).replaceAll("'", '%27');
  return `https://www.awin1.com/cread.php?awinmid=${String(merchantId)}&awinaffid=${publisherId}&ued=${encoded}`;
}

export interface DealContext {
  readonly merchants: AwinMerchants;
  readonly publisherId: string;
  readonly now: Date;
}

export function dealFromItem(item: unknown, context: DealContext): DealCheck {
  let repaired = false;
  const dropped = (reason: DealDropReason): DealCheck => ({ kind: 'dropped', reason, repaired });

  const merchant = z.object({ advertiser: z.object({ id: z.int() }) }).safeParse(item);
  if (!merchant.success) return dropped('bad_item');
  const merchantId = merchant.data.advertiser.id;
  const hosts = context.merchants.get(merchantId);
  if (hosts === undefined) return dropped('unknown_merchant');

  const parsed = promotion.safeParse(item);
  if (!parsed.success) return dropped('bad_item');
  const offer = parsed.data;
  const startsAt = instantOf(offer.startDate);
  const endsAt = instantOf(offer.endDate);
  if (startsAt === undefined || endsAt === undefined || startsAt >= endsAt) return dropped('bad_item');
  if (endsAt <= context.now) return dropped('ended');

  const shopName = textOf(offer.advertiser.name, SHOP_NAME_MAX);
  const title = textOf(offer.title, TITLE_MAX);
  const shortText = textOf(offer.description, SHORT_TEXT_MAX);
  if (shopName === undefined || title === undefined || shortText === undefined) return dropped('empty_text');

  const half = halveDoubledAddress(offer.url);
  repaired = half !== undefined;
  const destination = half ?? offer.url;
  const fault = destinationFault(destination, hosts);
  if (fault !== undefined) return dropped(fault);

  if (offer.type !== 'voucher' && offer.type !== 'promotion') return dropped('unknown_type');
  let code: string | undefined;
  if (offer.type === 'voucher') {
    const found = voucher.safeParse(offer.voucher);
    if (!found.success) return dropped('bad_code');
    code = found.data.code;
  }

  const link = AwinDealLinkSchema.safeParse(awinLink(merchantId, context.publisherId, destination));
  if (!link.success) return dropped('link_too_long');

  const promotionId = BigInt(offer.promotionId);
  return {
    kind: 'deal',
    promotionId,
    repaired,
    deal: {
      placementId: `awin_${String(offer.promotionId)}`,
      offerKind: code === undefined ? 'partner_link' : 'coupon_code',
      ...(code === undefined ? {} : { code }),
      shopName,
      title,
      shortText,
      link: link.data,
      startsAt: startsAt.toISOString(),
      endsAt: endsAt.toISOString(),
      validUntil: offer.endDate.slice(0, 10),
    },
  };
}
