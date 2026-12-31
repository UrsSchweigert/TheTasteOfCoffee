// Made-up feed lines and pictures. No real shop data.
import { gzipSync } from 'node:zlib';
import { FEED_COLUMNS } from '../../src/awin/product.ts';
import type { FeedRow } from '../../src/awin/product.ts';
import { MERCHANT_ID, SHOP } from './fixtures.ts';

export const PICTURE_HOST = 's.roastmarket.de';
export const FEED_ID = '999999';

export function row(id: number, brand: string, overrides: Partial<FeedRow> = {}): FeedRow {
  return {
    aw_product_id: String(id),
    merchant_id: String(MERCHANT_ID),
    product_name: `SYNTHETIC-PRODUCT ${String(id)}`,
    brand_name: brand,
    merchant_category: 'Retail Kaffee',
    in_stock: '1',
    is_for_sale: '1',
    merchant_deep_link: `https://${SHOP}/synthetic-product-${String(id)}?channable=abc`,
    merchant_image_url: `https://${PICTURE_HOST}/synthetic-${String(id)}.jpg`,
    ean: '',
    ...overrides,
  };
}

const quoted = (value: string): string => `"${value.replaceAll('"', '""')}"`;

export function csv(rows: readonly FeedRow[], columns: readonly string[] = FEED_COLUMNS): string {
  return [columns.join(','), ...rows.map((line) => columns.map((column) => quoted((line as Record<string, string>)[column] ?? '')).join(','))].join('\n');
}

export const feedAnswer = (text: string): Response => new Response(new Uint8Array(gzipSync(text)), { status: 200, headers: { 'content-type': 'application/gzip' } });

/** The smallest JPEG the stripper accepts, with a comment segment that must not survive. */
export function jpeg(): Uint8Array {
  const segment = (marker: number, payload: number[]): number[] => [0xff, marker, (payload.length + 2) >> 8, (payload.length + 2) & 0xff, ...payload];
  return Uint8Array.from([
    0xff, 0xd8,
    ...segment(0xfe, [...Buffer.from('SYNTHETIC-COMMENT')]),
    ...segment(0xdb, [0, ...new Array<number>(64).fill(1)]),
    ...segment(0xc0, [8, 0, 1, 0, 1, 1, 1, 0x11, 0]),
    ...segment(0xc4, [0, 1, ...new Array<number>(15).fill(0), 0]),
    ...segment(0xda, [1, 1, 0, 0, 63, 0]),
    0x00,
    0xff, 0xd9,
  ]);
}

export const pictureAnswer = (bytes: Uint8Array = jpeg(), type = 'image/jpeg', status = 200): Response =>
  new Response(new Uint8Array(bytes), { status, headers: { 'content-type': type } });
