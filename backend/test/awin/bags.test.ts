// The feed step as part of the scan: the real handler, stores and Parameter
// Store readers over an in-memory table, bucket and network.
import { inspect } from 'node:util';
import { gzipSync } from 'node:zlib';
import { DeleteObjectCommand, PutObjectCommand } from '@aws-sdk/client-s3';
import type { S3Client } from '@aws-sdk/client-s3';
import { GetParameterCommand } from '@aws-sdk/client-ssm';
import type { SSMClient } from '@aws-sdk/client-ssm';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { awinFeedStep } from '../../src/awin/bags.ts';
import { feedAddress, fetchFeed, MAX_FEED_BYTES } from '../../src/awin/download.ts';
import { FEED_COLUMNS } from '../../src/awin/product.ts';
import type { FeedRow } from '../../src/awin/product.ts';
import type { AwinScanRun } from '../../src/awin/scan.ts';
import { awinFeedKeyFromParameterStore } from '../../src/awin/token.ts';
import type { SwitchReading } from '../../src/coffeedb/switch.ts';
import { runAwinScanHandler } from '../../src/handlers/awin-scan.ts';
import { awinPictureStore } from '../../src/images/awin-picture-store.ts';
import type { Fetch } from '../../src/openfoodfacts/fetching.ts';
import { AwinBagStore } from '../../src/repository/awin-bag-store.ts';
import { AwinDealStore } from '../../src/repository/awin-deal-store.ts';
import { AwinOfferStore } from '../../src/repository/awin-offer-store.ts';
import { awinBagsKey, awinDealListKey, awinOffersKey } from '../../src/repository/keys.ts';
import { DealTable } from './deal-table.ts';
import { csv, FEED_ID, feedAnswer, jpeg, PICTURE_HOST, pictureAnswer, row } from './feed-fixtures.ts';
import { answer, item, MERCHANTS_SETTING, NOW, PUBLISHER_ID, TOKEN } from './fixtures.ts';

/** Marker: must appear in no log line and no error. */
const FEED_KEY = 'SYNTHETICFEEDKEY0123456789';
const KEY_PARAMETER = '/cupmark/dev/awin-feed-key';

interface World {
  /** The next feed answer; a function so that each run gets a new body. */
  feed: () => Response | Promise<Response>;
  picture: (address: string) => Response | Promise<Response>;
  feedKey: string | undefined;
}

function setup(rows: readonly FeedRow[] = [row(1, 'Mille Soli'), row(2, 'Mille Soli')]) {
  const world: World = { feed: () => feedAnswer(csv(rows)), picture: () => pictureAnswer(), feedKey: FEED_KEY };
  const table = new DealTable();
  const calls: { url: string; init: RequestInit }[] = [];
  const lines: object[] = [];
  const objects = new Map<string, Uint8Array>();
  const deleted: string[] = [];
  const s3Faults = { put: false, delete: false };
  const fetch: Fetch = async (url, init) => {
    calls.push({ url, init });
    if (url.startsWith('https://api.awin.com/')) return answer([item({ title: 'Mille Soli Wochen' })]);
    return url.startsWith('https://productdata.awin.com/') ? world.feed() : world.picture(url);
  };
  const s3 = {
    send: (command: unknown) => {
      if (command instanceof PutObjectCommand) {
        if (s3Faults.put) return Promise.reject(new Error('no'));
        objects.set(String(command.input.Key), command.input.Body as Uint8Array);
      } else if (command instanceof DeleteObjectCommand) {
        if (s3Faults.delete) return Promise.reject(new Error('no'));
        deleted.push(String(command.input.Key));
        objects.delete(String(command.input.Key));
      } else return Promise.reject(new Error('unexpected command'));
      return Promise.resolve({});
    },
  } as unknown as Pick<S3Client, 'send'>;
  const parameterReads: string[] = [];
  const ssm = {
    send: (command: unknown) => {
      if (!(command instanceof GetParameterCommand)) return Promise.reject(new Error('unexpected command'));
      parameterReads.push(String(command.input.Name));
      if (world.feedKey === undefined) return Promise.reject(Object.assign(new Error('missing'), { name: 'ParameterNotFound' }));
      return Promise.resolve({ Parameter: { Type: 'SecureString', Value: world.feedKey } });
    },
  } as unknown as Pick<SSMClient, 'send'>;

  const deals = new AwinDealStore({ client: table.client, tableName: 'table' });
  const bags = new AwinBagStore({ client: table.client, tableName: 'table' });
  let ids = 0;
  const run = (overrides: Partial<AwinScanRun> = {}, feed: Partial<Parameters<typeof awinFeedStep>[0]> = {}) =>
    runAwinScanHandler({
      offersSwitch: () => Promise.resolve<SwitchReading>('on'),
      token: () => Promise.resolve(TOKEN),
      publisherId: PUBLISHER_ID,
      merchants: MERCHANTS_SETTING,
      fetch,
      store: deals,
      now: () => NOW,
      log: (line) => lines.push(line),
      feed: awinFeedStep({
        feedId: FEED_ID,
        pictureHosts: JSON.stringify([PICTURE_HOST]),
        feedKey: awinFeedKeyFromParameterStore(KEY_PARAMETER, ssm),
        fetch,
        removals: deals,
        bags,
        offers: new AwinOfferStore({ client: table.client, tableName: 'table' }),
        pictures: awinPictureStore('cupmark-test-photos', s3),
        log: (line) => lines.push(line),
        newId: () => `01J${String((ids += 1)).padStart(23, '0')}`,
        ...feed,
      }),
      ...overrides,
    });
  const pictureCalls = () => calls.filter((call) => call.url.startsWith(`https://${PICTURE_HOST}/`)).map((call) => call.url);
  const feedCalls = () => calls.filter((call) => call.url.startsWith('https://productdata.awin.com/'));
  const bagItem = () => table.get(awinBagsKey().pk, awinBagsKey().sk);
  const dealItem = () => table.get(awinDealListKey().pk, awinDealListKey().sk);
  return { world, table, calls, lines, objects, deleted, s3Faults, parameterReads, bags, run, pictureCalls, feedCalls, bagItem, dealItem };
}

/** Everything that was logged or thrown. */
async function output(made: ReturnType<typeof setup>, work: Promise<unknown>): Promise<string> {
  const thrown = await work.then(
    () => '',
    (error: unknown) => inspect(error, { depth: 10 }),
  );
  return `${JSON.stringify(made.lines)}${thrown}`;
}

const FORBIDDEN = [FEED_KEY, 'productdata.awin.com', 'apikey', 'SYNTHETIC-PRODUCT', 'cread.php', PICTURE_HOST, 'synthetic-product', TOKEN];
const expectClean = (text: string): void => {
  for (const secret of FORBIDDEN) expect(text).not.toContain(secret);
};

afterEach(() => vi.restoreAllMocks());

describe('the feed step', () => {
  it('writes the bag list after the deal list, with stripped picture copies', async () => {
    const made = setup();
    const spies = [vi.spyOn(console, 'log'), vi.spyOn(console, 'error'), vi.spyOn(console, 'warn')];
    const text = await output(made, made.run());
    expect(made.table.writes).toEqual([awinDealListKey(), awinOffersKey(), awinBagsKey()]);
    expect(made.bagItem()).toMatchObject({
      type: 'awin_bags',
      scanned_at: NOW.toISOString(),
      retired_image_ids: [],
      bags: [
        { placement_id: 'awinp_1', deal_id: 'awin_1000001', brand: 'Mille Soli', product_name: 'SYNTHETIC-PRODUCT 1' },
        { placement_id: 'awinp_2', deal_id: 'awin_1000001' },
      ],
    });
    expect([...made.objects.keys()].sort()).toEqual(['deals/01J00000000000000000000001.jpg', 'deals/01J00000000000000000000002.jpg']);
    for (const bytes of made.objects.values()) expect(Buffer.from(bytes).includes('SYNTHETIC-COMMENT')).toBe(false);
    expect(made.lines.at(-1)).toEqual({
      operation: 'awin-bags',
      outcome: 'done',
      rows: 2,
      candidates: 2,
      bags: 2,
      bags_per_deal: { awin_1000001: 2 },
      pictures_copied: 2,
      pictures_failed: 0,
      pictures_deleted: 0,
    });
    for (const spy of spies) expect(spy).not.toHaveBeenCalled();
    expectClean(text);
    expect(made.feedCalls().map((call) => [call.url, call.init.redirect, call.init.method])).toEqual([[feedAddress(FEED_KEY, FEED_ID), 'manual', 'GET']]);
  });

  it('a failed offer list still writes the bags, then fails the run', async () => {
    const made = setup();
    const text = await output(made, made.run({}, { offers: { write: () => Promise.reject(new Error('SYNTHETIC-PRODUCT store message')) } }));
    expect((await made.bags.read()).bags).toHaveLength(2);
    expect(made.lines).toContainEqual({ operation: 'awin-offers', outcome: 'failed' });
    expect(made.lines.at(-1)).toEqual({ operation: 'awin-scan', outcome: 'failed', error: 'offer_store' });
    expectClean(text);
  });

  it('asks the feed for ean and stores it on the bags that have a valid one', async () => {
    const made = setup([row(1, 'Mille Soli', { ean: '400000000015' }), row(2, 'Mille Soli', { ean: '4000000000014' })]);
    expect(feedAddress(FEED_KEY, FEED_ID)).toContain(',ean/format/');
    const text = await output(made, made.run());
    const stored = (await made.bags.read()).bags;
    expect(stored.map((bag) => [bag.placementId, bag.barcode])).toEqual([['awinp_1', '0400000000015'], ['awinp_2', undefined]]);
    expect(made.bagItem()).toMatchObject({ bags: [{ barcode: '0400000000015' }, { placement_id: 'awinp_2' }] });
    expect(text).not.toContain('400000000015');
  });

  it('drops a barcode that two products of the feed share, also one that is not shown', async () => {
    const made = setup([
      row(1, 'Mille Soli', { ean: '400000000015' }),
      row(2, 'Mille Soli', { ean: '0400000000015' }),
      row(3, 'Mille Soli', { ean: '4000000000013' }),
      row(4, 'Mille Soli', { ean: '04000000000013', in_stock: '0' }),
      row(5, 'Mille Soli', { ean: '40000000000020' }),
      row(6, 'Mille Soli', { ean: '4000000000020' }),
      row(6, 'Mille Soli', { ean: '4000000000020' }),
    ]);
    await made.run();
    const stored = new Map((await made.bags.read()).bags.map((bag) => [bag.placementId, bag.barcode]));
    expect([...stored.keys()].sort()).toEqual(['awinp_1', 'awinp_2', 'awinp_3', 'awinp_5', 'awinp_6']);
    expect(Object.fromEntries(stored)).toEqual({ awinp_6: '4000000000020' });
  });

  it('a feed without the ean column still lists its bags, without barcodes', async () => {
    const made = setup();
    made.world.feed = () => feedAnswer(csv([row(1, 'Mille Soli', { ean: '4000000000013' })], FEED_COLUMNS.filter((column) => column !== 'ean')));
    await made.run();
    const stored = (await made.bags.read()).bags;
    expect(stored.map((bag) => bag.placementId)).toEqual(['awinp_1']);
    expect(stored[0]).not.toHaveProperty('barcode');
  });

  it('takes a published bag of pads off at the next scan and deletes its picture copy', async () => {
    const made = setup();
    await made.run();
    made.world.feed = () => feedAnswer(csv([row(1, 'Mille Soli'), row(2, 'Mille Soli', { product_name: 'SYNTHETIC-PRODUCT 2 18 Pads' })]));
    await made.run();
    expect((await made.bags.read()).bags.map((bag) => bag.placementId)).toEqual(['awinp_1']);
    expect([...made.objects.keys()]).toEqual(['deals/01J00000000000000000000001.jpg']);
    expect(made.deleted).toEqual(['deals/01J00000000000000000000002.jpg']);
  });

  it('leaves a removed deal without bags and copies nothing', async () => {
    const made = setup();
    made.table.put({ pk: 'AWIN_DEALS', sk: 'REMOVED', type: 'awin_removed_deals', placement_ids: ['awin_1000001'] });
    await made.run();
    expect(made.bagItem()).toMatchObject({ bags: [] });
    expect(made.pictureCalls()).toEqual([]);
  });

  it('does not download an unchanged address again and deletes the unlisted copies', async () => {
    const made = setup();
    await made.run();
    const before = made.pictureCalls().length;
    await made.run();
    expect(made.pictureCalls()).toHaveLength(before);
    expect(made.deleted).toEqual([]);

    made.world.feed = () => feedAnswer(csv([row(1, 'Mille Soli'), row(3, 'Mille Soli')]));
    await made.run();
    expect(made.pictureCalls().slice(before)).toEqual([`https://${PICTURE_HOST}/synthetic-3.jpg`]);
    expect(made.deleted).toEqual(['deals/01J00000000000000000000002.jpg']);
    expect([...made.objects.keys()].sort()).toEqual(['deals/01J00000000000000000000001.jpg', 'deals/01J00000000000000000000003.jpg']);
    expect(made.bagItem()).toMatchObject({ retired_image_ids: [] });
  });

  it('keeps a copy it could not delete for the next run', async () => {
    const made = setup();
    await made.run();
    made.world.feed = () => feedAnswer(csv([row(1, 'Mille Soli')]));
    made.s3Faults.delete = true;
    await expect(made.run()).rejects.toThrow('picture_delete');
    expect(made.bagItem()).toMatchObject({ retired_image_ids: ['01J00000000000000000000002'] });
    made.s3Faults.delete = false;
    await made.run();
    expect(made.deleted).toEqual(['deals/01J00000000000000000000002.jpg']);
    expect(made.bagItem()).toMatchObject({ retired_image_ids: [] });
  });

  it.each<[string, () => Response | Promise<Response>]>([
    ['a redirect', () => new Response(null, { status: 302, headers: { location: 'https://elsewhere.test/a.jpg' } })],
    ['another status', () => pictureAnswer(jpeg(), 'image/jpeg', 404)],
    ['another type', () => pictureAnswer(jpeg(), 'image/png')],
    ['bytes that are no JPEG', () => pictureAnswer(Uint8Array.of(1, 2, 3))],
    ['more than 500 KB', () => pictureAnswer(new Uint8Array(500 * 1024 + 1))],
    ['no answer', () => Promise.reject(new Error(`could not reach ${PICTURE_HOST}`))],
  ])('leaves out the bag of a picture with %s', async (_name, picture) => {
    const made = setup();
    made.world.picture = (address) => (address.endsWith('-1.jpg') ? picture() : pictureAnswer());
    const text = await output(made, made.run());
    expect(made.bagItem()).toMatchObject({ bags: [{ placement_id: 'awinp_2' }] });
    expect(made.objects.size).toBe(1);
    expect(made.pictureCalls()).toHaveLength(2);
    expect(made.lines.at(-1)).toMatchObject({ outcome: 'done', pictures_failed: 1 });
    expectClean(text);
  });

  it('keeps the last list and fails when a copy cannot be stored', async () => {
    const made = setup();
    await made.run();
    const last = made.bagItem();
    made.world.feed = () => feedAnswer(csv([row(3, 'Mille Soli')]));
    made.s3Faults.put = true;
    await expect(made.run()).rejects.toThrow('picture_store');
    expect(made.bagItem()).toEqual(last);
  });

  it.each<[string, Partial<Parameters<typeof awinFeedStep>[0]>, string | undefined, string]>([
    ['no feed key parameter', {}, undefined, 'feed_key'],
    ['no parameter named', { feedKey: awinFeedKeyFromParameterStore(undefined, { send: () => Promise.reject(new Error('not read')) }) }, FEED_KEY, 'feed_key'],
    ['no feed id', { feedId: '' }, FEED_KEY, 'feed_id'],
  ])('with %s: deals, no bags, one line', async (_name, feed, feedKey, missing) => {
    const made = setup();
    made.world.feedKey = feedKey;
    await made.run({}, feed);
    expect(made.lines.filter((line) => 'operation' in line && line.operation === 'awin-bags')).toEqual([{ operation: 'awin-bags', outcome: 'not_configured', missing }]);
    expect(made.table.writes).toEqual([awinDealListKey()]);
    expect(made.feedCalls()).toEqual([]);
    if (missing === 'feed_id') expect(made.parameterReads).toEqual([]);
  });

  it('switch off: no parameter read and no call', async () => {
    const made = setup();
    await made.run({ offersSwitch: () => Promise.resolve<SwitchReading>('off') });
    expect(made.parameterReads).toEqual([]);
    expect(made.calls).toEqual([]);
    expect(made.table.writes).toEqual([]);
  });

  const failing: [string, string, () => Response | Promise<Response>][] = [
    ['a redirect', 'feed_redirect', () => new Response(null, { status: 302, headers: { location: `https://elsewhere.test/${FEED_KEY}` } })],
    ['another status', 'feed_status', () => new Response('no', { status: 403 })],
    ['a network error that quotes the address', 'feed_network', () => Promise.reject(new Error(`connect ${feedAddress(FEED_KEY, FEED_ID)}`))],
    ['more than 5 MB packed', 'feed_too_large', () => new Response(new Uint8Array(5 * 1024 * 1024 + 1))],
    ['more than 30 MB unpacked', 'feed_too_large', () => new Response(new Uint8Array(gzipSync(new Uint8Array(MAX_FEED_BYTES + 1))))],
    ['a body that is not gzip', 'feed_body', () => new Response('aw_product_id,SYNTHETIC-PRODUCT')],
    ['a broken gzip', 'feed_body', () => new Response(Uint8Array.of(0x1f, 0x8b, 1, 2, 3))],
    ['a missing column', 'feed_columns', () => feedAnswer('aw_product_id,product_name\n1,SYNTHETIC-PRODUCT')],
  ];
  it.each(failing)('%s: the deals are written, the last bags stay and the run fails', async (_name, reason, feed) => {
    const made = setup();
    await made.run();
    const last = made.bagItem();
    made.calls.length = 0;
    made.lines.length = 0;
    made.table.writes.length = 0;
    made.world.feed = feed;
    const text = await output(made, made.run());
    expect(made.lines.at(-1)).toEqual({ operation: 'awin-scan', outcome: 'failed', error: reason });
    expect(made.table.writes).toEqual([awinDealListKey()]);
    expect(made.bagItem()).toEqual(last);
    expect(made.deleted).toEqual([]);
    // One request for the feed and none that follows a redirect.
    expect(made.calls.map((call) => new URL(call.url).host)).toEqual(['api.awin.com', 'productdata.awin.com']);
    expectClean(text);
  });

  it('a feed that does not answer in time fails with a fixed word', async () => {
    await expect(fetchFeed({ feedKey: FEED_KEY, feedId: FEED_ID, fetch: () => new Promise<Response>(() => undefined), timeoutMs: 5 })).rejects.toThrow('feed_timeout');
  });

  it('takes a feed that fetch has unpacked already', async () => {
    const response = new Response('a,b', { headers: { 'content-encoding': 'gzip' } });
    await expect(fetchFeed({ feedKey: FEED_KEY, feedId: FEED_ID, fetch: () => Promise.resolve(response) })).resolves.toBe('a,b');
  });

  it.each([
    ['feed_key_invalid', 'has/a/slash/in/it'],
    ['feed_key_invalid', 'short'],
  ])('%s: the key "%s" goes into no address and no error', async (reason, feedKey) => {
    const made = setup();
    made.world.feedKey = feedKey;
    const text = await output(made, made.run());
    expect(text).toContain(reason);
    expect(text).not.toContain(feedKey);
    expect(made.feedCalls()).toEqual([]);
  });

  it('replaces a bag item it cannot read', async () => {
    const made = setup();
    made.table.put({ ...awinBagsKey(), type: 'awin_bags', bags: 'broken' });
    await made.run();
    await expect(made.bags.read()).resolves.toMatchObject({ scannedAt: NOW, bags: [{ placementId: 'awinp_1' }, { placementId: 'awinp_2' }] });
  });
});
