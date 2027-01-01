// The bags of the deals (ADR 0122 points 1, 3, 4 and 9), after the deals were
// written: feed key, feed, the offered coffees (ADR 0127 point 2), choice, picture copies, one write of the whole bag
// list, then the copies no longer listed are deleted. A failed step throws and
// keeps the last bag list, which the readers drop after 72 hours. Log lines
// hold fixed words, deal ids and counts: never the key, an address, a name or a
// link.
import type { AwinPictureStore } from '../images/awin-picture-store.ts';
import { newUlid } from '../ids/ulid.ts';
import type { Fetch } from '../openfoodfacts/fetching.ts';
import type { AwinBag, AwinBagStore } from '../repository/awin-bag-store.ts';
import type { AwinDealStore } from '../repository/awin-deal-store.ts';
import type { AwinOfferStore } from '../repository/awin-offer-store.ts';
import { offeredCoffees } from './coffees.ts';
import { parseFeedId, parsePictureHosts } from './config.ts';
import type { AwinMerchants } from './config.ts';
import { readCsv } from './csv.ts';
import type { AwinDeal } from './deal.ts';
import { fetchFeed, fetchPicture } from './download.ts';
import { AwinScanError } from './errors.ts';
import { FEED_COLUMNS, OPTIONAL_FEED_COLUMNS, productFromRow, sharedBarcodes } from './product.ts';
import { chooseBags, runningDeals } from './selection.ts';
import type { ChosenBag } from './selection.ts';

const PICTURE_CONCURRENCY = 6;

export interface AwinFeedInput {
  readonly deals: readonly AwinDeal[];
  readonly merchants: AwinMerchants;
  readonly publisherId: string;
  readonly now: Date;
}

export type AwinFeedStep = (input: AwinFeedInput) => Promise<void>;

export interface AwinFeedSettings {
  /** The raw stage settings. */
  readonly feedId: string | undefined;
  readonly pictureHosts: string | undefined;
  readonly feedKey: () => Promise<string | undefined>;
  readonly fetch: Fetch;
  readonly removals: Pick<AwinDealStore, 'readRemoved'>;
  readonly bags: Pick<AwinBagStore, 'read' | 'write'>;
  readonly offers: Pick<AwinOfferStore, 'write'>;
  readonly pictures: AwinPictureStore | undefined;
  readonly log: (line: object) => void;
  readonly newId?: () => string;
  readonly timeoutMs?: number;
}

/** A store's error is dropped: it may quote an item. */
async function stored<T>(work: Promise<T>): Promise<T> {
  try {
    return await work;
  } catch {
    throw new AwinScanError('store');
  }
}

async function deleteAll(pictures: AwinPictureStore, imageIds: readonly string[]): Promise<string[]> {
  const failed: string[] = [];
  for (const imageId of imageIds) {
    try {
      await pictures.delete(imageId);
    } catch {
      failed.push(imageId);
    }
  }
  return failed;
}

export function awinFeedStep(settings: AwinFeedSettings): AwinFeedStep {
  return async ({ deals, merchants, publisherId, now }) => {
    const notConfigured = (missing: 'feed_id' | 'feed_key'): void => {
      settings.log({ operation: 'awin-bags', outcome: 'not_configured', missing });
    };
    const feedId = parseFeedId(settings.feedId);
    if (feedId === undefined) {
      notConfigured('feed_id');
      return;
    }
    const feedKey = await settings.feedKey();
    if (feedKey === undefined) {
      notConfigured('feed_key');
      return;
    }
    const pictureHosts = parsePictureHosts(settings.pictureHosts);
    const { pictures } = settings;
    if (pictures === undefined) throw new AwinScanError('photo_bucket');

    const removed = await stored(settings.removals.readRemoved());
    const text = await fetchFeed({ feedKey, feedId, fetch: settings.fetch, ...(settings.timeoutMs === undefined ? {} : { timeoutMs: settings.timeoutMs }) });
    const rows = readCsv(text, FEED_COLUMNS, OPTIONAL_FEED_COLUMNS);
    const products = rows.flatMap((row) => productFromRow(row, { merchants, pictureHosts, publisherId }) ?? []);
    const shared = sharedBarcodes(rows);
    const running = runningDeals(deals, removed, merchants, now);
    // Before the pictures: a run that stops at a copy has still replaced the list.
    // A failed list does not stop the bags; the run fails after them.
    let offersFailed = false;
    try {
      const offered = await settings.offers.write({ scannedAt: now, coffees: offeredCoffees(running, products, shared) });
      settings.log({ operation: 'awin-offers', outcome: 'done', coffees: offered.coffees, bytes: offered.bytes });
    } catch {
      offersFailed = true;
      settings.log({ operation: 'awin-offers', outcome: 'failed' });
    }
    const chosen = chooseBags(running, products);

    const previous = await stored(settings.bags.read());
    // An unchanged address keeps its copy.
    const copies = new Map(previous.bags.map((bag) => [bag.imageSource, bag.imageId]));
    const uploaded: string[] = [];
    const results = new Array<AwinBag | undefined>(chosen.length);
    let pictureFailures = 0;
    const copying = { failed: false };

    const copy = async ({ dealId, product }: ChosenBag): Promise<AwinBag | undefined> => {
      let imageId = copies.get(product.imageSource);
      if (imageId === undefined) {
        const jpeg = await fetchPicture(product.imageSource, settings.fetch);
        if (jpeg === undefined) {
          pictureFailures += 1;
          return undefined;
        }
        imageId = (settings.newId ?? newUlid)();
        uploaded.push(imageId);
        await pictures.put(imageId, jpeg);
      }
      const { placementId, productName, brand, imageSource, link } = product;
      const barcode = product.barcode === undefined || shared.has(product.barcode) ? undefined : product.barcode;
      return { placementId, dealId, productName, brand, imageId, imageSource, link, ...(barcode === undefined ? {} : { barcode }) };
    };

    let next = 0;
    const worker = async (): Promise<void> => {
      while (next < chosen.length && !copying.failed) {
        const index = next;
        next += 1;
        const bag = chosen[index];
        if (bag === undefined) continue;
        try {
          results[index] = await copy(bag);
        } catch {
          // A copy that cannot be written is a fault of ours, not of one picture.
          copying.failed = true;
        }
      }
    };
    await Promise.all(Array.from({ length: PICTURE_CONCURRENCY }, worker));
    if (copying.failed) {
      await deleteAll(pictures, uploaded);
      throw new AwinScanError('picture_store');
    }

    const bags = results.filter((bag) => bag !== undefined);
    const listed = new Set(bags.map((bag) => bag.imageId));
    const retired = [...new Set([...previous.bags.map((bag) => bag.imageId), ...previous.retiredImageIds])].filter((imageId) => !listed.has(imageId));
    // The list first, with the copies still to delete, so that a run that stops here deletes them next time.
    try {
      await settings.bags.write({ scannedAt: now, bags, retiredImageIds: retired });
    } catch {
      await deleteAll(pictures, uploaded);
      throw new AwinScanError('store');
    }
    const kept = await deleteAll(pictures, retired);
    if (retired.length > 0) await stored(settings.bags.write({ scannedAt: now, bags, retiredImageIds: kept }));

    const perDeal: Record<string, number> = {};
    for (const bag of bags) perDeal[bag.dealId] = (perDeal[bag.dealId] ?? 0) + 1;
    settings.log({
      operation: 'awin-bags',
      outcome: 'done',
      rows: rows.length,
      candidates: products.length,
      bags: bags.length,
      bags_per_deal: perDeal,
      pictures_copied: uploaded.length,
      pictures_failed: pictureFailures,
      pictures_deleted: retired.length - kept.length,
    });
    if (kept.length > 0) throw new AwinScanError('picture_delete');
    if (offersFailed) throw new AwinScanError('offer_store');
  };
}
