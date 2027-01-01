import { describe, expect, it } from 'vitest';
import { readCsv } from '../../src/awin/csv.ts';
import type { AwinDeal } from '../../src/awin/deal.ts';
import { awinLink } from '../../src/awin/deal.ts';
import { FEED_COLUMNS, productFromRow, withoutChannable } from '../../src/awin/product.ts';
import type { FeedRow, Product } from '../../src/awin/product.ts';
import { chooseBags, namesOf, normalised, runningDeals } from '../../src/awin/selection.ts';
import { csv, PICTURE_HOST, row } from './feed-fixtures.ts';
import { MERCHANT_ID, MERCHANTS, NOW, PUBLISHER_ID, SHOP } from './fixtures.ts';

const context = { merchants: MERCHANTS, pictureHosts: new Set([PICTURE_HOST]), publisherId: PUBLISHER_ID };

function deal(id: number, title: string, overrides: Partial<AwinDeal> = {}): AwinDeal {
  return {
    placementId: `awin_${String(id)}`,
    offerKind: 'partner_link',
    shopName: 'roastmarket DE',
    title,
    shortText: 'Made up.',
    link: awinLink(MERCHANT_ID, PUBLISHER_ID, `https://${SHOP}/offer`),
    startsAt: '2027-01-01T00:00:00.000Z',
    endsAt: '2027-01-31T00:00:00.000Z',
    validUntil: '2027-01-31',
    ...overrides,
  };
}

function product(id: number, brand: string, overrides: Partial<FeedRow> = {}): Product {
  const found = productFromRow(row(id, brand, overrides), context);
  if (found === undefined) throw new Error('fixture row was refused');
  return found;
}

const choose = (deals: readonly AwinDeal[], products: readonly Product[], removed: string[] = []): [string, string][] =>
  chooseBags(runningDeals(deals, new Set(removed), MERCHANTS, NOW), products).map((bag) => [bag.dealId, bag.product.placementId]);

describe('the CSV reader', () => {
  const read = (text: string) => readCsv(text, ['a', 'b']);

  it.each([
    ['plain', 'a,b\n1,2\n', [{ a: '1', b: '2' }]],
    ['no last line break', 'a,b\r\n1,2', [{ a: '1', b: '2' }]],
    ['a comma, a quote and a line break in a field', 'a,b\n"x,y","he said ""no""\r\nthen left"\n', [{ a: 'x,y', b: 'he said "no"\r\nthen left' }]],
    ['columns in another order and more of them, with a byte order mark', '﻿b,c,a\n2,3,1\n', [{ a: '1', b: '2' }]],
    ['empty last field and empty lines', 'a,b\n\n1,\n\n2,', [{ a: '1', b: '' }, { a: '2', b: '' }]],
    ['a line with another number of fields is skipped', 'a,b\n1\n1,2,3\n4,5\n', [{ a: '4', b: '5' }]],
  ])('%s', (_name, text, expected) => {
    expect(read(text)).toEqual(expected);
  });

  it.each([
    ['a missing column', 'a,c\n1,2\n', 'feed_columns'],
    ['an empty file', '', 'feed_columns'],
    ['a quote that never ends', 'a,b\n"1,2\n', 'feed_body'],
    ['text after a closing quote', 'a,b\n"1"x,2\n', 'feed_body'],
  ])('%s fails the file', (_name, text, reason) => {
    expect(() => read(text)).toThrow(reason);
  });

  it('reads back what the fixtures write', () => {
    const line = row(1, 'Brand', { product_name: 'A "quoted", two-line\nname' });
    expect(readCsv(csv([line]), FEED_COLUMNS)).toEqual([line]);
  });
});

describe('the candidate filter', () => {
  it.each(['Retail Kaffee', 'Speciality Coffee', 'Retail Eigenmarke', 'Specialty Eigenmarke'])('takes the category %s', (category) => {
    expect(productFromRow(row(1, 'Brand', { merchant_category: category }), context)).toBeDefined();
  });

  it.each<[string, Partial<FeedRow>]>([
    ['another category', { merchant_category: 'Retail Kaffeemaschinen' }],
    ['a category in another case', { merchant_category: 'retail kaffee' }],
    ['out of stock', { in_stock: '0' }],
    ['not for sale', { is_for_sale: '0' }],
    ['no id', { aw_product_id: '' }],
    ['an id that is not digits', { aw_product_id: '12a' }],
    ['another merchant', { merchant_id: '5' }],
    ['no name', { product_name: ' <b></b> ' }],
    ['no brand', { brand_name: '' }],
    ['no picture', { merchant_image_url: '' }],
    ['a picture on another host', { merchant_image_url: `https://${SHOP}/a.jpg` }],
    ['a picture without https', { merchant_image_url: `http://${PICTURE_HOST}/a.jpg` }],
    ['a picture with a port', { merchant_image_url: `https://${PICTURE_HOST}:8443/a.jpg` }],
    ['a link to another host', { merchant_deep_link: 'https://elsewhere.test/a' }],
    ['a link with a clickref', { merchant_deep_link: `https://${SHOP}/a?clickref=1` }],
    ['a link that is too long', { merchant_deep_link: `https://${SHOP}/${'a'.repeat(500)}` }],
  ])('refuses %s', (_name, overrides) => {
    expect(productFromRow(row(1, 'Brand', overrides), context)).toBeUndefined();
  });

  // Invented values with computed check digits.
  it.each([
    ['13 digits', '4000000000013', '4000000000013'],
    ['12 digits', '400000000015', '0400000000015'],
    ['14 digits starting with 0', '04000000000013', '4000000000013'],
  ])('takes a barcode of %s in its 13-digit form', (_name, ean, barcode) => {
    expect(productFromRow(row(1, 'Brand', { ean }), context)?.barcode).toBe(barcode);
  });

  it.each([
    ['nothing', ''],
    ['13 zeros', '0000000000000'],
    ['12 zeros', '000000000000'],
    ['14 zeros', '00000000000000'],
    ['EAN-8', '40000006'],
    ['11 digits', '40000000001'],
    ['15 digits', '004000000000013'],
    ['14 digits not starting with 0', '14000000000010'],
    ['a wrong check digit', '4000000000014'],
    ['a wrong check digit in 12 digits', '400000000016'],
    ['a wrong check digit in 14 digits', '04000000000014'],
    ['a letter', '400000000001a'],
    ['a space', ' 4000000000013'],
    ['other digits', '٤000000000013'],
    ['a spreadsheet number', '4.00000000001E+12'],
    ['two values', '4000000000013,4000000000013'],
  ])('leaves out a barcode of %s and keeps the bag', (_name, ean) => {
    const found = productFromRow(row(1, 'Brand', { ean }), context);
    expect(found?.placementId).toBe('awinp_1');
    expect(found).not.toHaveProperty('barcode');
  });

  it('cleans and cuts the texts', () => {
    const found = product(1, `<i>${'Brand '.repeat(20)}</i>`, { product_name: `Fine &amp; <b>dark</b> ${'bean '.repeat(40)}` });
    expect(found.productName.startsWith('Fine & dark bean')).toBe(true);
    expect(Array.from(found.productName).length).toBeLessThanOrEqual(100);
    expect(Array.from(found.brand).length).toBeLessThanOrEqual(40);
  });

  it.each([
    [`https://${SHOP}/p?channable=x`, `https://${SHOP}/p`],
    [`https://${SHOP}/p?a=1&channable=x&b=2`, `https://${SHOP}/p?a=1&b=2`],
    [`https://${SHOP}/p?Channable`, `https://${SHOP}/p`],
    [`https://${SHOP}/p?channables=1`, `https://${SHOP}/p?channables=1`],
    [`https://${SHOP}/p`, `https://${SHOP}/p`],
  ])('drops channable from %s', (address, expected) => {
    expect(withoutChannable(address)).toBe(expected);
  });

  it('builds the cread.php link with nothing added', () => {
    expect(product(7, 'Brand').link).toBe(
      `https://www.awin1.com/cread.php?awinmid=${String(MERCHANT_ID)}&awinaffid=${PUBLISHER_ID}&ued=${encodeURIComponent(`https://${SHOP}/synthetic-product-7`)}`,
    );
  });
});

describe('only coffee in a bag or tin (M12-T104)', () => {
  const named = (product_name: string) => productFromRow(row(1, 'Brand', { product_name }), context);

  it.each([
    'Hausbrandt Espresso 18 E.S.E. Pads | SYNTHETIC',
    'GEPA Bio Crema Pads 18 Stück',
    'Lavazza Classico 18 Pads',
    'Café Royal Lungo 10 Kapseln | 55 g',
    "Miscela D'Oro Black 10 Kapseln | SYNTHETIC Nespresso",
    'Hausbrandt Caffè Solubile 200 g | Instant Kaffee',
    'Julius Meinl Instant Coffee 100 g',
    'Cellini Instant Espresso Classico 100 g',
    'Izzo Caffè Arabians 150 Pads | SYNTHETIC E.S.E. Kaffee',
    'SYNTHETIC 1 PAD',
    'SYNTHETIC Kapsel',
    'SYNTHETIC Capsule',
    'SYNTHETIC capsules, 10',
    'SYNTHETIC ESE-Pads',
    'SYNTHETIC E.S.E.',
    'SYNTHETIC (e.s.e) 44 mm',
    'SYNTHETIC löslich',
    'SYNTHETIC LÖSLICH',
    'SYNTHETIC Löslicher Bohnenkaffee',
    'SYNTHETIC lo\u0308slich',
    "Little's Maple Walnut Instantkaffee 50 g",
    'SYNTHETIC Instantcoffee 100 g',
    'SYNTHETIC Kaffeepads 36',
    'SYNTHETIC Kaffeepad',
    'SYNTHETIC Kaffeekapseln 10',
    'SYNTHETIC Kaffeekapsel',
    'Hannoversche Kaffeemanufaktur Drip Coffee Box 10 Port.',
    'SYNTHETIC Drip Bag',
    'SYNTHETIC drip bags 5 x 10 g',
    'SYNTHETIC Drip-Bags',
  ])('leaves out %s', (name) => {
    expect(named(name)).toBeUndefined();
  });

  it.each([
    'Lucaffé Classic 250 g Dose | Ganze Bohne',
    'SYNTHETIC Padre 250 g',
    'SYNTHETIC Paderborn Röstung',
    'SYNTHETIC Instantanea 1 kg',
    'SYNTHETIC Launchpad Espresso',
    'SYNTHETIC Rese. 250 g',
    'SYNTHETIC Solubilissimo',
    'SYNTHETIC Espresso Milanese',
    'SYNTHETIC Coloniese 1 kg',
    'SYNTHETIC Drip Roast 250 g',
    'SYNTHETIC Filterkaffee für Drip',
  ])('keeps %s', (name) => {
    expect(named(name)).toBeDefined();
  });

  it('gives the places of the excluded products to other products', () => {
    const products = [
      ...Array.from({ length: 20 }, (_, index) => row(index + 1, 'Tre Forze', { product_name: `SYNTHETIC ${String(index + 1)} 18 Pads` })),
      ...Array.from({ length: 20 }, (_, index) => row(index + 21, 'Tre Forze')),
    ].flatMap((line) => productFromRow(line, context) ?? []);
    const chosen = chooseBags(runningDeals([deal(1, 'Tre Forze Wochen')], new Set(), MERCHANTS, NOW), products);
    expect(chosen.map((bag) => bag.product.productId)).toEqual(Array.from({ length: 12 }, (_, index) => BigInt(index + 21)));
  });
});

describe('brand matching', () => {
  it.each<[string, string, boolean]>([
    ['10% auf Mille Soli', 'MilleSoli', true],
    ['10% auf MilleSoli', 'Mille Soli', true],
    ['Tre Forze! Wochen', 'Tre Forze', true],
    ['Tre Forze Wochen', 'Tre Forze!', true],
    ['Rabatt auf Kaffee Braun', 'Kaffee Braun', true],
    ['Caffè Vergnano im Angebot', 'Caffe Vergnano', true],
    ['J.J. Darboven Aktion', 'J.J.Darboven', true],
    ['Kaffeebohnen im Angebot', 'Affee', false],
    ['Illycaffe Wochen', 'illy', false],
    ['Alle Marken außer Lavazza', 'Lavazza', false],
    ['AUSSER Lavazza', 'Lavazza', false],
    ['Lavazza ausgenommen', 'Lavazza', false],
    ['Alles ohne Lavazza', 'Lavazza', false],
    ['Jahresendverkauf: 15% auf alles', 'Lavazza', false],
    ['Mo wie Montag', 'Mo', false],
    ['Heute bei roastmarket', 'roastmarket', false],
    ['Heute bei roastmarket DE', 'roastmarket DE', false],
  ])('"%s" and the brand "%s": %s', (title, brand, matches) => {
    expect(choose([deal(1, title)], [product(1, brand)])).toHaveLength(matches ? 1 : 0);
  });

  it('joins at most four words', () => {
    expect(namesOf('a b c d e').has('abcd')).toBe(true);
    expect(namesOf('a b c d e').has('abcde')).toBe(false);
    expect(normalised('Tre Forze!')).toBe('treforze');
  });
});

describe('which deals take part', () => {
  const products = [product(1, 'Mille Soli'), product(2, 'Mille Soli')];
  const older = deal(5, 'Mille Soli Woche');
  const newer = deal(10, 'MilleSoli Rabatt');
  const all = (id: string): [string, string][] => [
    [id, 'awinp_1'],
    [id, 'awinp_2'],
  ];

  it.each<[string, AwinDeal[], string[], string]>([
    ['both running: the older only', [newer, older], [], 'awin_5'],
    ['the older removed', [newer, older], ['awin_5'], 'awin_10'],
    ['the older ended', [newer, deal(5, older.title, { endsAt: NOW.toISOString() })], [], 'awin_10'],
    ['the older not yet started', [newer, deal(5, older.title, { startsAt: '2027-01-20T00:00:00.000Z' })], [], 'awin_10'],
  ])('%s', (_name, deals, removed, owner) => {
    expect(choose(deals, products, removed)).toEqual(all(owner));
  });

  it('a removed and an ended deal take no places', () => {
    const many = Array.from({ length: 60 }, (_, n) => product(n + 1, ['Alpha', 'Bravo', 'Charlie', 'Delta', 'Echo'][n % 5] ?? ''));
    const deals = ['Alpha', 'Bravo', 'Charlie', 'Delta', 'Echo'].map((brand, n) => deal(n + 1, brand, n === 1 ? { endsAt: NOW.toISOString() } : {}));
    const chosen = choose(deals, many, ['awin_1']);
    expect(chosen).toHaveLength(36);
    expect(new Set(chosen.map(([id]) => id))).toEqual(new Set(['awin_3', 'awin_4', 'awin_5']));
  });

  it('gives no bags of another merchant', () => {
    const other = deal(1, 'Mille Soli', { link: awinLink(5, PUBLISHER_ID, 'https://other.test/a') });
    expect(choose([other], products)).toEqual([]);
  });
});

describe('the choice', () => {
  const range = (from: number, length: number, brand: string): Product[] => Array.from({ length }, (_, n) => product(from + n, brand));

  it('takes 12 per deal, the brands in turn, each by product id', () => {
    const chosen = choose([deal(1, 'Alpha und Bravo')], [...range(100, 20, 'Bravo'), ...range(1, 3, 'Alpha')]);
    expect(chosen.map(([, id]) => id)).toEqual([1, 100, 2, 101, 3, 102, 103, 104, 105, 106, 107, 108].map((id) => `awinp_${String(id)}`));
  });

  it('shares 36 among the deals in turn, oldest first', () => {
    const brands = ['Alpha', 'Bravo', 'Charlie', 'Delta', 'Echo'];
    const chosen = choose(
      brands.map((brand, n) => deal(n + 1, brand)),
      brands.flatMap((brand, n) => range(n * 100 + 1, 15, brand)),
    );
    const perDeal = brands.map((_, n) => chosen.filter(([id]) => id === `awin_${String(n + 1)}`).length);
    expect(perDeal).toEqual([8, 7, 7, 7, 7]);
  });

  it('takes one product per picture address', () => {
    const same = { merchant_image_url: `https://${PICTURE_HOST}/same.jpg` };
    expect(choose([deal(1, 'Alpha'), deal(2, 'Bravo')], [product(1, 'Alpha', same), product(2, 'Alpha', same), product(3, 'Alpha'), product(4, 'Bravo', same)])).toEqual([
      ['awin_1', 'awinp_1'],
      ['awin_1', 'awinp_3'],
    ]);
  });

  it('gives the same output for the same input in any order', () => {
    const deals = [deal(1, 'Alpha'), deal(2, 'Bravo Charlie')];
    const products = [...range(1, 20, 'Alpha'), ...range(50, 5, 'Bravo'), ...range(80, 9, 'Charlie'), product(1, 'Alpha', { product_name: 'Twice' })];
    const all = () => chooseBags(runningDeals(deals, new Set(), MERCHANTS, NOW), products);
    const first = all();
    deals.reverse();
    products.reverse();
    expect(all()).toEqual(first);
    products.sort(() => 0.5 - Math.random());
    expect(all()).toEqual(first);
  });
});
