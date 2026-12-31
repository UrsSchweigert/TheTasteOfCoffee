// The bags of the deals (ADR 0122 point 9): one item, `AWIN_DEALS` / `BAGS`,
// replaced as a whole by the daily scan, after the deal list. No TTL: the
// readers treat a list older than 72 hours as empty. No user is in it.
import { GetCommand, PutCommand } from '@aws-sdk/lib-dynamodb';
import type { DynamoDBDocumentClient } from '@aws-sdk/lib-dynamodb';
import { z } from 'zod';
import { AwinDealLinkSchema, DealPlacementIdSchema } from '../generated/admin.ts';
import { DealBrandNameSchema, DealProductNameSchema, IdSchema, TimestampSchema } from '../generated/contract.ts';
import { InvalidValuesError } from './errors.ts';
import { awinBagsKey } from './keys.ts';

const ITEM_TYPE = 'awin_bags';

export interface AwinBag {
  /** `awinp_<product id>`. */
  readonly placementId: string;
  /** The deal the bag belongs to (`awin_<promotion id>`). */
  readonly dealId: string;
  readonly productName: string;
  readonly brand: string;
  /** The id of our copy of the picture. */
  readonly imageId: string;
  /** The merchant's picture address: an unchanged one keeps its copy. */
  readonly imageSource: string;
  readonly link: string;
  /** 13 digits (ADR 0124); absent when the feed had no usable one. */
  readonly barcode?: string;
}

export interface AwinBagList {
  readonly scannedAt: Date;
  /** By deal, oldest first, each deal's bags in shelf order. */
  readonly bags: readonly AwinBag[];
  /** Copies that are no longer listed and not yet known to be deleted. */
  readonly retiredImageIds: readonly string[];
}

const storedBag = z.strictObject({
  placement_id: z.string().regex(/^awinp_[0-9]{1,20}$/),
  deal_id: DealPlacementIdSchema,
  product_name: DealProductNameSchema,
  brand: DealBrandNameSchema,
  image_id: IdSchema,
  image_source: z.string().startsWith('https://').max(2000),
  link: AwinDealLinkSchema,
  // Optional: lists written before ADR 0124 have none.
  barcode: z.string().regex(/^[0-9]{13}$/).optional(),
});

const storedList = z.object({
  type: z.literal(ITEM_TYPE),
  scanned_at: TimestampSchema,
  bags: z.array(storedBag).max(36),
  retired_image_ids: z.array(IdSchema).max(1000),
});

export class AwinBagStore {
  readonly #client: DynamoDBDocumentClient;
  readonly #table: string;

  public constructor(options: { readonly client: DynamoDBDocumentClient; readonly tableName: string }) {
    this.#client = options.client;
    this.#table = options.tableName;
  }

  public async write(list: AwinBagList): Promise<void> {
    const item = storedList.safeParse({
      type: ITEM_TYPE,
      scanned_at: list.scannedAt.toISOString(),
      bags: list.bags.map((bag) => ({
        placement_id: bag.placementId,
        deal_id: bag.dealId,
        product_name: bag.productName,
        brand: bag.brand,
        image_id: bag.imageId,
        image_source: bag.imageSource,
        link: bag.link,
        ...(bag.barcode === undefined ? {} : { barcode: bag.barcode }),
      })),
      // The newest last; a list this long means deletes have failed for weeks.
      retired_image_ids: list.retiredImageIds.slice(-1000),
    });
    if (!item.success) throw new InvalidValuesError('invalid bag list');
    await this.#client.send(new PutCommand({ TableName: this.#table, Item: { ...awinBagsKey(), ...item.data } }));
  }

  /**
   * The list of the last successful feed step; empty before the first one. An
   * invalid item reads as empty too, so that the next run replaces it.
   */
  public async read(): Promise<AwinBagList> {
    const { Item: raw } = await this.#client.send(new GetCommand({ TableName: this.#table, Key: awinBagsKey(), ConsistentRead: true }));
    const parsed = storedList.safeParse(raw);
    if (!parsed.success) return { scannedAt: new Date(0), bags: [], retiredImageIds: [] };
    return {
      scannedAt: new Date(parsed.data.scanned_at),
      bags: parsed.data.bags.map((bag) => ({
        placementId: bag.placement_id,
        dealId: bag.deal_id,
        productName: bag.product_name,
        brand: bag.brand,
        imageId: bag.image_id,
        imageSource: bag.image_source,
        link: bag.link,
        ...(bag.barcode === undefined ? {} : { barcode: bag.barcode }),
      })),
      retiredImageIds: parsed.data.retired_image_ids,
    };
  }
}
