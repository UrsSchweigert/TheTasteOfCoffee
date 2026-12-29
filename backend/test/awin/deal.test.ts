import { describe, expect, it } from 'vitest';
import { dealFromItem } from '../../src/awin/deal.ts';
import { checkPromotions } from '../../src/awin/scan.ts';
import { DealDropReasonSchema } from '../../src/generated/admin.ts';
import { DealSchema } from '../../src/generated/contract.ts';
import { ADDRESS, item, MERCHANTS, NOW, PUBLISHER_ID, SHOP } from './fixtures.ts';

const context = { merchants: MERCHANTS, publisherId: PUBLISHER_ID, now: NOW };
const check = (overrides: Record<string, unknown>): ReturnType<typeof dealFromItem> => dealFromItem(item(overrides), context);
const dealOf = (overrides: Record<string, unknown> = {}): NonNullable<Extract<ReturnType<typeof dealFromItem>, { kind: 'deal' }>['deal']> => {
  const result = check(overrides);
  if (result.kind !== 'deal') throw new Error(`dropped: ${result.reason}`);
  return result.deal;
};
const reasonOf = (overrides: Record<string, unknown>): string => {
  const result = check(overrides);
  return result.kind === 'dropped' ? result.reason : 'published';
};
const voucher = (code: unknown): Record<string, unknown> => ({ type: 'voucher', voucher: { code, exclusive: false } });

describe('a published deal', () => {
  it('has the fields of the scan and nothing of terms or urlTracking', () => {
    expect(dealOf()).toEqual({
      placementId: 'awin_1000001',
      offerKind: 'partner_link',
      shopName: 'Synthetic Roasters',
      title: 'Ten percent on synthetic beans',
      shortText: 'A made-up offer for tests.',
      link: `https://www.awin1.com/cread.php?awinmid=16916&awinaffid=${PUBLISHER_ID}&ued=https%3A%2F%2Fwww.roastmarket.de%2Fsynthetic-offer`,
      startsAt: '2026-12-31T23:00:00.000Z',
      endsAt: '2027-01-31T22:59:59.000Z',
      validUntil: '2027-01-31',
    });
  });

  it('fits the app contract', () => {
    const { placementId, offerKind, shopName, shortText, validUntil, title } = dealOf();
    expect(DealSchema.safeParse({ placement_id: placementId, offer_kind: offerKind, shop_name: shopName, short_text: shortText, title, valid_until: validUntil }).success).toBe(true);
  });

  it('builds a link with exactly awinmid, awinaffid and ued, inside the Location pattern', () => {
    const address = `https://${SHOP}/o'neil (1)!*?a=1&b=%20`.replace(' ', '%20');
    const link = new URL(dealOf({ url: address }).link);
    expect([...link.searchParams.keys()]).toEqual(['awinmid', 'awinaffid', 'ued']);
    expect(link.searchParams.get('ued')).toBe(address);
    expect(link.href).not.toContain("'");
    expect(link.href).not.toContain('tracking-only');
    expect(dealOf({ url: address }).link).toMatch(/^https:\/\/[A-Za-z0-9._~:/?#%&=+@!$()*,;-]{1,500}$/);
  });

  it('takes a voucher with a good code as coupon_code', () => {
    expect(dealOf(voucher('BEANS10'))).toMatchObject({ offerKind: 'coupon_code', code: 'BEANS10' });
  });

  it('takes a promotion id given as digits', () => {
    expect(dealOf({ promotionId: '42' }).placementId).toBe('awin_42');
  });
});

describe('drop reasons', () => {
  it.each([
    ['unknown merchant', { advertiser: { id: 1, name: 'Other' } }, 'unknown_merchant'],
    ['no advertiser', { advertiser: undefined }, 'bad_item'],
    ['id not digits', { promotionId: '12a' }, 'bad_item'],
    ['id too long', { promotionId: '1'.repeat(31) }, 'bad_item'],
    ['no end date', { endDate: undefined }, 'bad_item'],
    ['end without offset', { endDate: '2027-01-31T23:59:59' }, 'bad_item'],
    ['impossible day', { endDate: '2027-02-30T00:00:00Z' }, 'bad_item'],
    ['end before start', { startDate: '2027-03-01T00:00:00Z' }, 'bad_item'],
    ['no url', { url: undefined }, 'bad_item'],
    ['ended', { endDate: NOW.toISOString() }, 'ended'],
    ['empty title', { title: ' <p> </p> ' }, 'empty_text'],
    ['empty description', { description: '‮‏' }, 'empty_text'],
    ['no shop name', { advertiser: { id: 16916 } }, 'empty_text'],
    ['http', { url: `http://${SHOP}/x` }, 'not_https'],
    ['no scheme', { url: `//${SHOP}/x` }, 'not_https'],
    ['foreign host', { url: 'https://example.test/x' }, 'foreign_host'],
    ['look-alike host', { url: 'https://www.roastmarket.de.example.test/x' }, 'foreign_host'],
    ['host without www', { url: `https://${SHOP.slice('www.'.length)}/x` }, 'foreign_host'],
    ['credentials', { url: `https://user:pw@${SHOP}/x` }, 'bad_address'],
    ['user at a foreign host', { url: `https://${SHOP}@example.test/x` }, 'bad_address'],
    ['port', { url: `https://${SHOP}:8443/x` }, 'bad_address'],
    ['default port', { url: `https://${SHOP}:443/x` }, 'bad_address'],
    ['fragment', { url: `${ADDRESS}#top` }, 'bad_address'],
    ['empty fragment', { url: `${ADDRESS}#` }, 'bad_address'],
    ['backslash', { url: `https://${SHOP}\\@example.test/` }, 'bad_address'],
    ['line break', { url: `https://${SHOP}/\nx` }, 'bad_address'],
    ['lone surrogate', { url: `https://${SHOP}/\uD800` }, 'bad_address'],
    ['clickref', { url: `${ADDRESS}?clickref=abc` }, 'bad_address'],
    ['encoded clickref2', { url: `${ADDRESS}?a=1&click%72ef2=abc` }, 'bad_address'],
    ['three times', { url: ADDRESS.repeat(3) }, 'bad_address'],
    ['four times', { url: ADDRESS.repeat(4) }, 'bad_address'],
    ['two different addresses', { url: `${ADDRESS}${ADDRESS}-b` }, 'bad_address'],
    ['second address with a suffix', { url: `${ADDRESS}?next=https://example.test/y` }, 'bad_address'],
    ['link too long', { url: `https://${SHOP}/${'a'.repeat(400)}` }, 'link_too_long'],
    ['unknown type', { type: 'cashback' }, 'unknown_type'],
    ['bad code', voucher('SAVE 10'), 'bad_code'],
    ['lower-case code', voucher('beans10'), 'bad_code'],
    ['short code', voucher('AB1'), 'bad_code'],
    ['missing code', voucher(undefined), 'bad_code'],
    ['voucher without a voucher object', { type: 'voucher' }, 'bad_code'],
    ['unknown voucher shape', { type: 'voucher', voucher: [{ code: 'BEANS10' }] }, 'bad_code'],
  ] as const)('%s', (_name, overrides, reason) => {
    expect(DealDropReasonSchema.options).toContain(reason);
    expect(reasonOf(overrides)).toBe(reason);
  });

  it('is bad_item for something that is no object', () => {
    for (const value of [null, 7, 'x', []]) expect(dealFromItem(value, context)).toMatchObject({ kind: 'dropped', reason: 'bad_item' });
  });
});

describe('the doubled address', () => {
  it('is halved and counted', () => {
    const address = `${ADDRESS}?campaign=synthetic`;
    const result = check({ url: address + address });
    expect(result).toMatchObject({ kind: 'deal', repaired: true });
    expect(dealOf({ url: address + address }).link).toBe(dealOf({ url: address }).link);
    expect(check({ url: address })).toMatchObject({ repaired: false });
  });

  it('runs the other checks on the half', () => {
    const address = 'https://example.test/x';
    expect(check({ url: address + address })).toEqual({ kind: 'dropped', reason: 'foreign_host', repaired: true });
  });
});

describe('text', () => {
  it('removes markup, control and direction characters and collapses white space', () => {
    const deal = dealOf({
      title: '<b>Fresh</b>&nbsp;beans‮\u0007‎  <script>alert(1)</script>\n\tnow',
      description: '<p>One</p><p>Two &amp; three &euro;</p>&lt;img src=x&gt;',
    });
    expect(deal.title).toBe('Fresh beans now');
    expect(deal.shortText).toBe('One Two & three €');
  });

  it('cuts at a word with an ellipsis to 40, 120 and 500', () => {
    const long = 'word '.repeat(200);
    const deal = dealOf({ advertiser: { id: 16916, name: long }, title: long, description: long });
    for (const [text, max] of [[deal.shopName, 40], [deal.title, 120], [deal.shortText, 500]] as const) {
      expect(Array.from(text).length).toBeLessThanOrEqual(max);
      expect(Array.from(text).length).toBeGreaterThan(max - 6);
      expect(text.endsWith('word…')).toBe(true);
    }
  });

  it('cuts an unbroken string between graphemes', () => {
    const deal = dealOf({ advertiser: { id: 16916, name: 'x'.repeat(90) }, title: '👩‍🚀'.repeat(100), description: 'é'.repeat(900) });
    expect(deal.shopName).toBe(`${'x'.repeat(39)}…`);
    expect(deal.title).toBe(`${'👩‍🚀'.repeat(39)}…`);
    expect(Array.from(deal.shortText).length).toBe(500);
  });
});

describe('the whole answer', () => {
  it('orders by promotion id, keeps 50 and counts the rest and the repeats', () => {
    const items = Array.from({ length: 53 }, (_, index) => item({ promotionId: 153 - index }));
    const result = checkPromotions([...items, item({ promotionId: 101 }), item({ promotionId: 9, startDate: '2025-12-01T00:00:00Z', endDate: '2026-01-01T00:00:00Z' })], context);
    expect(result.deals.map((deal) => deal.placementId)).toEqual(Array.from({ length: 50 }, (_, index) => `awin_${String(101 + index)}`));
    expect(result.dropped).toEqual([
      { reason: 'bad_item', count: 1 },
      { reason: 'ended', count: 1 },
      { reason: 'over_limit', count: 3 },
    ]);
  });

  it('orders ids by number, not by text', () => {
    const result = checkPromotions([item({ promotionId: 100 }), item({ promotionId: 99 })], context);
    expect(result.deals.map((deal) => deal.placementId)).toEqual(['awin_99', 'awin_100']);
  });
});
