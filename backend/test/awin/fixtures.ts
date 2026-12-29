// Synthetic Awin items in the shape of the promotions answer. No real offer.
export const NOW = new Date('2027-01-10T03:00:00.000Z');
export const PUBLISHER_ID = '1234567';
export const MERCHANT_ID = 16916;
export const SHOP = 'www.roastmarket.de';
export const MERCHANTS_SETTING = JSON.stringify([{ id: MERCHANT_ID, hosts: [SHOP] }]);
export const MERCHANTS = new Map([[MERCHANT_ID, new Set([SHOP])]]);
export const TOKEN = 'synthetic-token-0000-1111';
export const ADDRESS = `https://${SHOP}/synthetic-offer`;

export function item(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    promotionId: 1000001,
    type: 'promotion',
    advertiser: { id: MERCHANT_ID, name: 'Synthetic Roasters', joined: true },
    title: 'Ten percent on synthetic beans',
    description: 'A made-up offer for tests.',
    terms: 'SYNTHETIC-TERMS valid until 1999.',
    startDate: '2027-01-01T00:00:00+01:00',
    endDate: '2027-01-31T23:59:59+01:00',
    status: 'expiringSoon',
    url: ADDRESS,
    urlTracking: 'https://www.awin1.com/cread.php?awinmid=1&ued=tracking-only',
    campaign: '',
    regions: { all: true },
    ...overrides,
  };
}

export function answer(items: readonly unknown[], total = items.length): Response {
  return new Response(JSON.stringify({ data: items, pagination: { page: 1, pageSize: 50, total } }), { status: 200, headers: { 'content-type': 'application/json' } });
}
