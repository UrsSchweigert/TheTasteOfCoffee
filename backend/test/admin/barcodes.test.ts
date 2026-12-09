// The barcode routes of the capture (M11-T26; ADR 0088 addendum 3):
// GET /admin/barcodes/{barcode} is cache-only and read-only; PUT /admin/captures/{capture_id}/ean
// stores the code of a bag after the GS1 check digit. The check is also tested on its own,
// against fixtures whose digits are worked out independently of the code under test.
import { describe, expect, it, vi } from 'vitest';
import type { BarcodeCaches } from '../../src/admin/capture-api.ts';
import { checkedEan } from '../../src/admin/gs1.ts';
import { AdminBarcodeLookupSchema } from '../../src/generated/admin.ts';
import type { Bean } from '../../src/generated/contract.ts';
import type { BeanRecord, OpenFoodFactsCacheEntry } from '../../src/repository/index.ts';
import { APP_CLAIMS, world } from './capture-support.ts';
import type { World } from './capture-support.ts';

// Check digits worked out by hand (GS1: weights 3 and 1 from the right, over the digits before the check digit).
const EAN13 = '4006381333931';
const UPC_A = '036000291452';
const UPC_A_STORED = '0036000291452';
const EAN8 = '96385074';
const GTIN14 = '10012345678902';
const GTIN14_OF_EAN13 = '04006381333931';
const BEAN_ID = '01JDQ8Z6V3W4X5Y6Z7A8B9C0DF';

describe('the GS1 check digit', () => {
  it.each([
    ['EAN-13', EAN13, EAN13],
    ['UPC-A, stored as 13 digits', UPC_A, UPC_A_STORED],
    ['EAN-8', EAN8, EAN8],
    ['a 14-digit code', GTIN14, GTIN14],
    ['a 14-digit code that is an EAN-13 with a leading 0', GTIN14_OF_EAN13, GTIN14_OF_EAN13],
  ])('accepts a valid %s', (_name, code, stored) => {
    expect(checkedEan(code)).toBe(stored);
  });

  it.each([
    ['EAN-13', '4006381333932'],
    ['UPC-A', '036000291453'],
    ['EAN-8', '96385075'],
    ['a 14-digit code', '10012345678903'],
    ['all zeros except the check', '0000000000001'],
  ])('refuses an %s with a wrong check digit', (_name, code) => {
    expect(checkedEan(code)).toBeUndefined();
  });

  it.each([
    ['too short', '9638507'],
    ['too long', '100123456789021'],
    ['9 digits (no GS1 length)', '963850740'],
    ['10 digits', '4006381333'],
    ['11 digits', '40063813339'],
    ['letters', '40063813339A1'],
    ['a space', '4006381 333931'],
    ['empty', ''],
    ['a sign', '-4006381333931'],
  ])('refuses a code that is %s', (_name, code) => {
    expect(checkedEan(code)).toBeUndefined();
  });

  it('every single-digit change of a valid code is caught', () => {
    for (const code of [EAN13, UPC_A, EAN8, GTIN14]) {
      for (let index = 0; index < code.length; index += 1) {
        const changed = `${code.slice(0, index)}${String((Number(code[index]) + 1) % 10)}${code.slice(index + 1)}`;
        expect(checkedEan(changed), `${code} at ${String(index)}`).toBeUndefined();
      }
    }
  });
});

describe('PUT /admin/captures/{capture_id}/ean', () => {
  const setup = async (): Promise<{ w: World; captureId: string; visitId: string }> => {
    const w = world();
    const visitId = await w.visit();
    return { w, visitId, captureId: await w.bag(visitId) };
  };
  const listed = async (w: World, visitId: string): Promise<{ ean?: string }> => (w.json(await w.call('GET', `/admin/visits/${visitId}/captures`)).items as { ean?: string }[])[0] ?? {};

  it.each([
    ['EAN-13', EAN13, EAN13],
    ['UPC-A, stored as 13 digits', UPC_A, UPC_A_STORED],
    ['EAN-8', EAN8, EAN8],
    ['a 14-digit code', GTIN14, GTIN14],
  ])('stores a valid %s and answers the stored code', async (_name, code, stored) => {
    const { w, captureId, visitId } = await setup();
    const result = await w.call('PUT', `/admin/captures/${captureId}/ean`, { body: { ean: code } });
    expect(result.statusCode).toBe(200);
    expect(w.json(result)).toEqual({ ean: stored });
    expect((await listed(w, visitId)).ean).toBe(stored);
  });

  it.each([
    ['a wrong EAN-13 check digit', '4006381333932'],
    ['a wrong UPC-A check digit', '036000291453'],
    ['a wrong EAN-8 check digit', '96385075'],
    ['a wrong 14-digit check digit', '10012345678903'],
    ['a length GS1 does not define', '40063813339'],
    ['letters', '40063813339AB'],
    ['text', 'coffee from the shop'],
  ])('answers 400 for %s and stores nothing', async (_name, code) => {
    const { w, captureId, visitId } = await setup();
    expect((await w.call('PUT', `/admin/captures/${captureId}/ean`, { body: { ean: code } })).statusCode).toBe(400);
    expect((await listed(w, visitId)).ean).toBeUndefined();
  });

  it('answers 400 for no body, a number instead of a string, an unknown property and a query', async () => {
    const { w, captureId } = await setup();
    expect((await w.call('PUT', `/admin/captures/${captureId}/ean`)).statusCode).toBe(400);
    expect((await w.call('PUT', `/admin/captures/${captureId}/ean`, { body: { ean: 4006381333931 } })).statusCode).toBe(400);
    expect((await w.call('PUT', `/admin/captures/${captureId}/ean`, { body: { ean: EAN13, name: 'x' } })).statusCode).toBe(400);
    expect((await w.call('PUT', `/admin/captures/${captureId}/ean`, { body: { ean: EAN13 }, query: 'x=1' })).statusCode).toBe(400);
  });

  it('replaces an earlier code, answers 404 for an unknown bag and 400 for a bad id', async () => {
    const { w, captureId, visitId } = await setup();
    await w.call('PUT', `/admin/captures/${captureId}/ean`, { body: { ean: EAN13 } });
    await w.call('PUT', `/admin/captures/${captureId}/ean`, { body: { ean: EAN8 } });
    expect((await listed(w, visitId)).ean).toBe(EAN8);
    expect((await w.call('PUT', '/admin/captures/01JDQ8Z6V3W4X5Y6Z7A8B9C0DF/ean', { body: { ean: EAN13 } })).statusCode).toBe(404);
    expect((await w.call('PUT', '/admin/captures/nope/ean', { body: { ean: EAN13 } })).statusCode).toBe(400);
  });

  it('keeps the photos and the bag state when the code is set, and is not audited', async () => {
    const { w, captureId, visitId } = await setup();
    const photoId = await w.target(captureId);
    w.upload(photoId, Uint8Array.from([0xff, 0xd8, 0xff, 0xd9]));
    const before = [...w.table.items.values()].filter((i) => String(i.pk).startsWith('AUDIT#')).length;
    await w.call('PUT', `/admin/captures/${captureId}/ean`, { body: { ean: EAN13 } });
    const bag = (w.json(await w.call('GET', `/admin/visits/${visitId}/captures`)).items as { photos: unknown[]; ean: string }[])[0];
    expect(bag?.photos).toHaveLength(1);
    expect([...w.table.items.values()].filter((i) => String(i.pk).startsWith('AUDIT#')).length).toBe(before);
  });
});

function record(overrides: Partial<Bean> = {}): BeanRecord {
  const bean: Bean = {
    bean_id: BEAN_ID,
    vocabulary_version: 1,
    verified: false,
    barcode: EAN13,
    open_food_facts_match: false,
    picked_attributes: {},
    operator_attributes: {},
    ...overrides,
  };
  return { bean, status: 'unverified', createdAt: '2026-12-01T10:00:00.000Z' };
}

/** Read-only caches with what a test puts in; every call is recorded. */
function caches(options: { bean?: BeanRecord; off?: OpenFoodFactsCacheEntry }): BarcodeCaches & { calls: string[] } {
  const calls: string[] = [];
  return {
    calls,
    getBeanByBarcode: (barcode: string) => {
      calls.push(`bean:${barcode}`);
      return Promise.resolve(options.bean);
    },
    getOpenFoodFactsCache: (barcode: string) => {
      calls.push(`off:${barcode}`);
      return Promise.resolve(options.off);
    },
  };
}

describe('GET /admin/barcodes/{barcode}', () => {
  const lookup = async (c: BarcodeCaches, code: string): Promise<{ status: number; body: Record<string, unknown> }> => {
    const w = world({ caches: c });
    const result = await w.call('GET', `/admin/barcodes/${code}`);
    return { status: result.statusCode ?? 0, body: result.body === undefined ? {} : w.json(result) };
  };

  it('a bean with the code: the catalogue, with the name of its Open Food Facts group', async () => {
    const c = caches({ bean: record({ open_food_facts_match: true, open_food_facts: { name: 'Espresso Classico', brand: 'Roastery' } }) });
    const { status, body } = await lookup(c, EAN13);
    expect(status).toBe(200);
    expect(AdminBarcodeLookupSchema.parse(body)).toEqual({ known: true, source: 'catalogue', name: 'Espresso Classico' });
    // The bean wins: the Open Food Facts cache is not read.
    expect(c.calls).toEqual([`bean:${EAN13}`]);
  });

  it('a bean with no name known: known and the source, no name', async () => {
    const { body } = await lookup(caches({ bean: record() }), EAN13);
    expect(body).toEqual({ known: true, source: 'catalogue' });
  });

  it('a curated bean: the curated source and its name', async () => {
    const curated = { name: 'Finca La Esperanza', maker_id: BEAN_ID, maker: 'Roaster', revision: 1 };
    const { body } = await lookup(caches({ bean: record({ curated }) }), EAN13);
    expect(body).toEqual({ known: true, source: 'curated', name: 'Finca La Esperanza' });
  });

  it('no bean but a cached Open Food Facts hit: that source and its name', async () => {
    const c = caches({ off: { kind: 'hit', product: { name: 'Kaffee Crema', brand: 'Brand' } } });
    const { body } = await lookup(c, EAN13);
    expect(body).toEqual({ known: true, source: 'open_food_facts', name: 'Kaffee Crema' });
    expect(c.calls).toEqual([`bean:${EAN13}`, `off:${EAN13}`]);
  });

  it.each([
    ['nothing anywhere', {}],
    ['a cached miss', { off: { kind: 'miss' } as const }],
  ])('%s: not known, with no source and no name', async (_name, options) => {
    const { status, body } = await lookup(caches(options), EAN13);
    expect(status).toBe(200);
    expect(body).toEqual({ known: false });
  });

  it('a cached hit with no name (brand or image only) is known, with the source and no name', async () => {
    const { body } = await lookup(caches({ off: { kind: 'hit', product: { brand: 'Brand' } } }), EAN13);
    expect(body).toEqual({ known: true, source: 'open_food_facts' });
  });

  it('looks a UPC-A code up by its EAN-13 form, and a 14-digit code with a leading 0 by the EAN-13 inside it', async () => {
    const upc = caches({});
    await lookup(upc, UPC_A);
    expect(upc.calls).toEqual([`bean:${UPC_A_STORED}`, `off:${UPC_A_STORED}`]);
    const gtin = caches({});
    await lookup(gtin, GTIN14_OF_EAN13);
    expect(gtin.calls).toEqual([`bean:${EAN13}`, `off:${EAN13}`]);
  });

  it('answers a code the caches cannot hold (EAN-8, another 14-digit code) as unknown without asking them', async () => {
    for (const code of [EAN8, GTIN14]) {
      const c = caches({ bean: record() });
      const { status, body } = await lookup(c, code);
      expect(status).toBe(200);
      expect(body).toEqual({ known: false });
      expect(c.calls).toEqual([]);
    }
  });

  it('a rejected bean is as good as none', async () => {
    const rejected: BeanRecord = { ...record(), status: 'rejected' };
    const { body } = await lookup(caches({ bean: rejected }), EAN13);
    expect(body).toEqual({ known: false });
  });

  it.each([
    ['a wrong check digit', '4006381333932'],
    ['a length GS1 does not define', '40063813339'],
    ['letters', 'abcdefgh'],
    ['too short', '1234567'],
    ['too long', '123456789012345'],
    ['an injected key', 'BEAN%23x'],
  ])('answers 400 for %s and asks nothing', async (_name, code) => {
    const c = caches({ bean: record() });
    expect((await lookup(c, code)).status).toBe(400);
    expect(c.calls).toEqual([]);
  });

  it('answers 400 for a query or a body', async () => {
    const w = world({ caches: caches({}) });
    expect((await w.call('GET', `/admin/barcodes/${EAN13}`, { query: 'x=1' })).statusCode).toBe(400);
    expect((await w.call('GET', `/admin/barcodes/${EAN13}`, { body: {} })).statusCode).toBe(400);
  });

  it('refuses an app token with 403 and asks nothing (the app routes and their authorizer are unchanged)', async () => {
    const c = caches({ bean: record() });
    const w = world({ caches: c });
    const result = await w.call('GET', `/admin/barcodes/${EAN13}`, { claims: APP_CLAIMS });
    expect(result.statusCode).toBe(403);
    expect(c.calls).toEqual([]);
  });

  it('is cache-only: no outbound fetch, no write to the table, no S3 call, nothing in the answer but the contract fields', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(() => {
      throw new Error('the barcode lookup must not fetch');
    });
    try {
      const c = caches({ off: { kind: 'hit', product: { name: 'Kaffee Crema', image_id: BEAN_ID } } });
      const w = world({ caches: c });
      const result = await w.call('GET', `/admin/barcodes/${EAN13}`);
      expect(result.statusCode).toBe(200);
      expect(Object.keys(w.json(result)).sort()).toEqual(['known', 'name', 'source']);
      expect(fetchSpy).not.toHaveBeenCalled();
      expect(w.table.items.size).toBe(0);
      expect(w.bucket.sent).toEqual([]);
      // The only methods the router can reach are the two reads: a write method of the app's repository is not even there.
      expect(Object.keys(c).sort()).toEqual(['calls', 'getBeanByBarcode', 'getOpenFoodFactsCache']);
      expect(w.logs.map((entry) => JSON.stringify(entry)).join()).not.toContain(EAN13);
    } finally {
      fetchSpy.mockRestore();
    }
  });
});
