// The coffees the listed shops sell (ADR 0127 point 2): one item, `AWIN_DEALS`
// / `OFFERS`, with the list as one gzip binary, replaced as a whole by the daily
// scan. No TTL: the readers treat a list older than 72 hours as empty. No user,
// name, brand, picture or price is in it.
import { gunzipSync, gzipSync } from 'node:zlib';
import { GetCommand, PutCommand } from '@aws-sdk/lib-dynamodb';
import type { DynamoDBDocumentClient } from '@aws-sdk/lib-dynamodb';
import { z } from 'zod';
import { MAX_OFFER_COFFEES } from '../awin/coffees.ts';
import type { OfferedCoffee } from '../awin/coffees.ts';
import { AwinDealLinkSchema, DealPlacementIdSchema } from '../generated/admin.ts';
import { OfferShopSchema, TimestampSchema } from '../generated/contract.ts';
import { InvalidValuesError } from './errors.ts';
import { awinOffersKey } from './keys.ts';

const ITEM_TYPE = 'awin_offers';
/** Room below DynamoDB's 400 KB item limit for the other attributes. */
export const MAX_PACKED_BYTES = 390_000;
const MAX_UNPACKED_BYTES = 16 * 1024 * 1024;
/** How long one Lambda instance answers from the list it read: the redirect needs no token. */
export const OFFER_CACHE_MS = 60_000;

export interface AwinOfferList {
  readonly scannedAt: Date;
  /** Lowest product id first. */
  readonly coffees: readonly OfferedCoffee[];
}

/** Barcode, product id, shop, link, deal id or null. */
const storedCoffees = z
  .array(z.tuple([z.string().regex(/^[0-9]{13}$/), z.string().regex(/^[0-9]{1,20}$/), OfferShopSchema, AwinDealLinkSchema, DealPlacementIdSchema.nullable()]))
  .max(MAX_OFFER_COFFEES);

const storedList = z.object({ type: z.literal(ITEM_TYPE), scanned_at: TimestampSchema, coffees: z.instanceof(Uint8Array) });

export class AwinOfferStore {
  readonly #client: DynamoDBDocumentClient;
  readonly #table: string;
  readonly #now: () => number;
  #cached: { readonly at: number; readonly list: AwinOfferList } | undefined;

  public constructor(options: { readonly client: DynamoDBDocumentClient; readonly tableName: string; readonly now?: () => number }) {
    this.#client = options.client;
    this.#table = options.tableName;
    this.#now = options.now ?? Date.now;
  }

  /**
   * Replaces the whole list. Links so long that the packed list would not fit
   * into one item cost the highest product ids. Answers what was stored.
   */
  public async write(list: AwinOfferList): Promise<{ readonly coffees: number; readonly bytes: number }> {
    const rows = storedCoffees.safeParse(list.coffees.map(({ barcode, productId, shop, link, dealId }) => [barcode, productId, shop, link, dealId ?? null]));
    if (!rows.success) throw new InvalidValuesError('invalid offer list');
    let kept = rows.data.length;
    let packed = gzipSync(JSON.stringify(rows.data));
    while (packed.byteLength > MAX_PACKED_BYTES) {
      kept = Math.floor(kept * 0.9);
      packed = gzipSync(JSON.stringify(rows.data.slice(0, kept)));
    }
    const item = { type: ITEM_TYPE, scanned_at: list.scannedAt.toISOString(), coffees: new Uint8Array(packed) };
    await this.#client.send(new PutCommand({ TableName: this.#table, Item: { ...awinOffersKey(), ...item } }));
    this.#cached = undefined;
    return { coffees: kept, bytes: packed.byteLength };
  }

  /**
   * The list of the last successful feed step; empty before the first one and
   * for an invalid item. Kept for 60 seconds, the empty answer too; a failed
   * read is not kept. The caller still checks the list's age and the switch.
   */
  public async read(): Promise<AwinOfferList> {
    const at = this.#now();
    if (this.#cached !== undefined && at - this.#cached.at < OFFER_CACHE_MS) return this.#cached.list;
    const list = await this.#load();
    this.#cached = { at, list };
    return list;
  }

  async #load(): Promise<AwinOfferList> {
    const none: AwinOfferList = { scannedAt: new Date(0), coffees: [] };
    // Not consistent: the list changes once a day and is the largest item a reader gets.
    const { Item: raw } = await this.#client.send(new GetCommand({ TableName: this.#table, Key: awinOffersKey() }));
    const item = storedList.safeParse(raw);
    if (!item.success) return none;
    let json: unknown;
    try {
      json = JSON.parse(gunzipSync(item.data.coffees, { maxOutputLength: MAX_UNPACKED_BYTES }).toString('utf8'));
    } catch {
      return none;
    }
    const rows = storedCoffees.safeParse(json);
    if (!rows.success) return none;
    return {
      scannedAt: new Date(item.data.scanned_at),
      coffees: rows.data.map(([barcode, productId, shop, link, dealId]) => ({ barcode, productId, shop, link, ...(dealId === null ? {} : { dealId }) })),
    };
  }
}
