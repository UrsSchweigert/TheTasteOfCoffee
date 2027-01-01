// Which lines of the merchant's product feed may stand on a shelf (ADR 0122
// points 1 and 4). Pure. The feed is untrusted: its text is cleaned here, its
// addresses are checked against the stage's hosts and nothing of it is logged.
import { cutAtWord } from '../coffeedb/description.ts';
import { AwinDealLinkSchema } from '../generated/admin.ts';
import { canonicalBarcode } from '../repository/keys.ts';
import type { AwinMerchants } from './config.ts';
import { awinLink, destinationFault, plainLine } from './deal.ts';

/** maxLength of DealProductName and DealBrandName in contracts/openapi.yaml, in code points. */
export const PRODUCT_NAME_MAX = 100;
export const BRAND_NAME_MAX = 40;

export const COFFEE_CATEGORIES: ReadonlySet<string> = new Set(['Retail Kaffee', 'Speciality Coffee', 'Retail Eigenmarke', 'Specialty Eigenmarke']);

/**
 * Words in a product name that say it is not coffee for a bag or tin: pads,
 * capsules, instant coffee, drip-coffee bags (owner, 2027-01-01). The feed's categories hold these
 * too, so only the name tells. Whole words only, the named compounds
 * included: "Padre" is no pad.
 */
const NOT_BAG_OR_TIN = /(?<![\p{L}\p{N}])(?:(?:kaffee)?(?:pads?|kapseln?)|instant(?:kaffee|coffee)|drip[\s-]*(?:coffee|bags?)|capsules?|e\.s\.e|instant|lösliche[mnrs]?|löslich|solubile)(?![\p{L}\p{N}])/iu;

/** The columns asked of the feed. */
export const FEED_COLUMNS = [
  'aw_product_id',
  'merchant_id',
  'product_name',
  'brand_name',
  'merchant_category',
  'in_stock',
  'is_for_sale',
  'merchant_deep_link',
  'merchant_image_url',
  'ean',
] as const;

/** Asked for, but a feed without them is still read (ADR 0124 point 1). */
export const OPTIONAL_FEED_COLUMNS = ['ean'] as const;

export type FeedRow = Readonly<Record<(typeof FEED_COLUMNS)[number], string>>;

export interface Product {
  /** `awinp_<aw_product_id>`. */
  readonly placementId: string;
  readonly productId: bigint;
  readonly merchantId: number;
  readonly productName: string;
  /** As it is shown. */
  readonly brand: string;
  /** Before it was cut: what a deal's title is compared with. */
  readonly fullBrand: string;
  /** The merchant's picture address. */
  readonly imageSource: string;
  /** Our link to the product. */
  readonly link: string;
  /** The 13-digit barcode, when the feed's `ean` is one (ADR 0124 point 1). */
  readonly barcode?: string;
}

export interface ProductContext {
  readonly merchants: AwinMerchants;
  readonly pictureHosts: ReadonlySet<string>;
  readonly publisherId: string;
}

const PRODUCT_ID = /^[0-9]{1,20}$/;
const MAX_ADDRESS_LENGTH = 2000;

/** The address without its `channable` parameter; everything else stays as written. */
export function withoutChannable(address: string): string {
  const start = address.indexOf('?');
  if (start === -1) return address;
  const kept = address
    .slice(start + 1)
    .split('&')
    .filter((part) => !/^channable(?:=|$)/i.test(part));
  return kept.length === 0 ? address.slice(0, start) : `${address.slice(0, start)}?${kept.join('&')}`;
}

/**
 * The feed's `ean` as a 13-digit barcode, or undefined: 12 or 13 digits with a
 * correct check digit, or 14 digits starting with 0, which is dropped. All zeros
 * passes the check digit but is a placeholder, so it is none.
 */
export function barcodeFromEan(ean: string): string | undefined {
  try {
    const barcode = canonicalBarcode(ean.length === 14 && ean.startsWith('0') ? ean.slice(1) : ean);
    return /^0+$/.test(barcode) ? undefined : barcode;
  } catch {
    return undefined;
  }
}

/**
 * The barcodes that two or more products of the feed carry, shown or not: such
 * a barcode does not say which coffee it is.
 */
export function sharedBarcodes(rows: readonly FeedRow[]): ReadonlySet<string> {
  const owners = new Map<string, string>();
  const shared = new Set<string>();
  for (const row of rows) {
    const barcode = barcodeFromEan(row.ean);
    if (barcode === undefined) continue;
    const owner = owners.get(barcode);
    if (owner === undefined) owners.set(barcode, row.aw_product_id);
    else if (owner !== row.aw_product_id) shared.add(barcode);
  }
  return shared;
}

/** The product of a feed line, or undefined when the line may not be shown. */
export function productFromRow(row: FeedRow, context: ProductContext): Product | undefined {
  if (!COFFEE_CATEGORIES.has(row.merchant_category) || row.in_stock !== '1' || row.is_for_sale !== '1') return undefined;
  const merchantId = Number(row.merchant_id);
  const hosts = context.merchants.get(merchantId);
  if (hosts === undefined || !PRODUCT_ID.test(row.aw_product_id)) return undefined;

  const imageSource = row.merchant_image_url;
  if (imageSource.length > MAX_ADDRESS_LENGTH || destinationFault(imageSource, context.pictureHosts) !== undefined) return undefined;

  if (row.merchant_deep_link.length > MAX_ADDRESS_LENGTH) return undefined;
  const destination = withoutChannable(row.merchant_deep_link);
  if (destinationFault(destination, hosts) !== undefined) return undefined;
  const link = AwinDealLinkSchema.safeParse(awinLink(merchantId, context.publisherId, destination));
  if (!link.success) return undefined;

  const name = plainLine(row.product_name);
  const fullBrand = plainLine(row.brand_name);
  if (name === undefined || fullBrand === undefined || NOT_BAG_OR_TIN.test(name.normalize('NFC'))) return undefined;
  const barcode = barcodeFromEan(row.ean);

  return {
    placementId: `awinp_${row.aw_product_id}`,
    productId: BigInt(row.aw_product_id),
    merchantId,
    productName: cutAtWord(name, PRODUCT_NAME_MAX),
    brand: cutAtWord(fullBrand, BRAND_NAME_MAX),
    fullBrand,
    imageSource,
    link: link.data,
    ...(barcode === undefined ? {} : { barcode }),
  };
}
