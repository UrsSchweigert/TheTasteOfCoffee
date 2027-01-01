// The offered coffees of the scan (ADR 0127 point 2): which feed lines are
// listed, which deal applies, and the one compressed item. Made-up lines.
import { gunzipSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { MAX_OFFER_COFFEES, offeredCoffees } from '../../src/awin/coffees.ts';
import type { OfferedCoffee } from '../../src/awin/coffees.ts';
import { awinLink } from '../../src/awin/deal.ts';
import { productFromRow, sharedBarcodes } from '../../src/awin/product.ts';
import type { FeedRow } from '../../src/awin/product.ts';
import { checkPromotions } from '../../src/awin/scan.ts';
import { runningDeals } from '../../src/awin/selection.ts';
import { AwinOfferStore, MAX_PACKED_BYTES, OFFER_CACHE_MS } from '../../src/repository/awin-offer-store.ts';
import { awinOffersKey, canonicalBarcode } from '../../src/repository/keys.ts';
import { DealTable } from './deal-table.ts';
import { PICTURE_HOST, row } from './feed-fixtures.ts';
import { item, MERCHANT_ID, MERCHANTS, NOW, PUBLISHER_ID, SHOP } from './fixtures.ts';

/** A valid 13-digit barcode for each n. */
function ean(n: number): string {
  const body = `40${String(n).padStart(10, '0')}`;
  const sum = Array.from(body).reduce((total, digit, index) => total + Number(digit) * (index % 2 === 0 ? 1 : 3), 0);
  return canonicalBarcode(`${body}${String((10 - (sum % 10)) % 10)}`);
}

const OTHER_MERCHANT = 222;
const merchants = new Map([...MERCHANTS, [OTHER_MERCHANT, new Set([SHOP])]]);

const deals = checkPromotions(
  [item({ promotionId: 2000002, title: 'Mille Soli again' }), item({ title: 'Mille Soli Wochen' }), item({ promotionId: 3000003, title: 'Alles zehn Prozent' })],
  { merchants, publisherId: PUBLISHER_ID, now: NOW },
).deals;

function built(rows: readonly FeedRow[], removed: ReadonlySet<string> = new Set()): readonly OfferedCoffee[] {
  const products = rows.flatMap((line) => productFromRow(line, { merchants, pictureHosts: new Set([PICTURE_HOST]), publisherId: PUBLISHER_ID }) ?? []);
  return offeredCoffees(runningDeals(deals, removed, merchants, NOW), products, sharedBarcodes(rows));
}

describe('the offered coffees', () => {
  it('lists a coffee with our link, its shop and the oldest deal that names its brand', () => {
    expect(built([row(1, 'Mille Soli', { ean: ean(1) }), row(2, 'Madeup', { ean: ean(2) })])).toEqual([
      { barcode: ean(1), productId: '1', shop: 'roastmarket', link: awinLink(MERCHANT_ID, PUBLISHER_ID, `https://${SHOP}/synthetic-product-1`), dealId: 'awin_1000001' },
      { barcode: ean(2), productId: '2', shop: 'roastmarket', link: awinLink(MERCHANT_ID, PUBLISHER_ID, `https://${SHOP}/synthetic-product-2`) },
    ]);
  });

  it('takes the next deal when the oldest one is removed', () => {
    expect(built([row(1, 'Mille Soli', { ean: ean(1) })], new Set(['awin_1000001']))[0]?.dealId).toBe('awin_2000002');
  });

  it('leaves out a shared barcode (also of a line that is not shown), pads, sold out, no barcode and a merchant without a shop id', () => {
    const coffees = built([
      row(1, 'Madeup', { ean: ean(1) }),
      row(2, 'Madeup', { ean: ean(1) }),
      row(3, 'Madeup', { ean: ean(3) }),
      row(4, 'Madeup', { ean: ean(3), in_stock: '0' }),
      row(5, 'Madeup', { ean: ean(5), product_name: 'SYNTHETIC-PRODUCT 18 Pads' }),
      row(6, 'Madeup', { ean: ean(6), in_stock: '0' }),
      row(7, 'Madeup'),
      row(8, 'Madeup', { ean: ean(8), merchant_id: String(OTHER_MERCHANT) }),
      row(9, 'Madeup', { ean: ean(9) }),
      row(9, 'Madeup', { ean: ean(9) }),
    ]);
    expect(coffees.map((coffee) => coffee.productId)).toEqual(['9']);
  });

  it('has no bag caps, stops at 5,000, lowest product id first, in any order', () => {
    const rows = Array.from({ length: MAX_OFFER_COFFEES + 2 }, (_, n) => row(n + 1, 'Mille Soli', { ean: ean(n + 1) }));
    const coffees = built([...rows].reverse());
    expect(coffees).toHaveLength(MAX_OFFER_COFFEES);
    expect(coffees.map((coffee) => coffee.productId).slice(0, 3)).toEqual(['1', '2', '3']);
    expect(coffees.at(-1)?.productId).toBe(String(MAX_OFFER_COFFEES));
    expect(coffees.filter((coffee) => coffee.dealId !== undefined)).toHaveLength(MAX_OFFER_COFFEES);
  });
});

describe('the offer item', () => {
  const full: OfferedCoffee[] = Array.from({ length: MAX_OFFER_COFFEES }, (_, n) => ({
    barcode: ean(n + 1),
    productId: String(30_000_000_000 + n * 7919),
    shop: 'roastmarket',
    link: awinLink(MERCHANT_ID, PUBLISHER_ID, `https://${SHOP}/synthetic-roaster-espresso-blend-${String(n * 104729)}-ganze-bohne-1000g.html`),
    ...(n % 3 === 0 ? { dealId: 'awin_1000001' } : {}),
  }));

  function made(): { table: DealTable; store: AwinOfferStore } {
    const table = new DealTable();
    return { table, store: new AwinOfferStore({ client: table.client, tableName: 'table' }) };
  }

  it('is one item under 400 KB at 5,000 entries and reads back', async () => {
    const { table, store } = made();
    const written = await store.write({ scannedAt: NOW, coffees: full });
    expect(written.coffees).toBe(MAX_OFFER_COFFEES);
    expect(written.bytes).toBeLessThan(MAX_PACKED_BYTES);
    expect(table.writes).toEqual([awinOffersKey()]);
    expect(await store.read()).toEqual({ scannedAt: NOW, coffees: full });
  });

  it('leaves out the highest product ids when the links are too long to fit', async () => {
    const { table, store } = made();
    let seed = 1;
    const noise = (): string => Array.from({ length: 30 }, () => (seed = (seed * 48271) % 2147483647).toString(36)).join('');
    const long = full.map((coffee) => ({ ...coffee, link: awinLink(MERCHANT_ID, PUBLISHER_ID, `https://${SHOP}/${noise()}`) }));
    const written = await store.write({ scannedAt: NOW, coffees: long });
    expect(written.coffees).toBeLessThan(MAX_OFFER_COFFEES);
    expect(written.bytes).toBeLessThanOrEqual(MAX_PACKED_BYTES);
    expect((await store.read()).coffees).toEqual(long.slice(0, written.coffees));
    const stored = table.get(awinOffersKey().pk, awinOffersKey().sk)?.coffees;
    expect(gunzipSync(stored as Uint8Array).toString()).toContain('roastmarket');
  });

  it('reads no item, an unpackable one and wrong rows as empty', async () => {
    const { table, store } = made();
    expect((await store.read()).coffees).toEqual([]);
    table.put({ ...awinOffersKey(), type: 'awin_offers', scanned_at: NOW.toISOString(), coffees: new Uint8Array([1, 2, 3]) });
    expect((await new AwinOfferStore({ client: table.client, tableName: 'table' }).read()).coffees).toEqual([]);
  });

  it('answers from what it read for 60 seconds, the empty answer too', async () => {
    const table = new DealTable();
    const writer = new AwinOfferStore({ client: table.client, tableName: 'table' });
    let clock = 0;
    const reader = new AwinOfferStore({ client: table.client, tableName: 'table', now: () => clock });
    expect((await reader.read()).coffees).toEqual([]);
    await writer.write({ scannedAt: NOW, coffees: full.slice(0, 1) });
    clock = OFFER_CACHE_MS - 1;
    expect((await reader.read()).coffees).toEqual([]);
    clock = OFFER_CACHE_MS;
    expect((await reader.read()).coffees).toHaveLength(1);
  });
});
