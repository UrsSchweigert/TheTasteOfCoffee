// The list of the daily Awin scan (ADR 0121 point 4): one item,
// `AWIN_DEALS` / `LIST`, replaced as a whole by each successful run, so a run
// is all or nothing. No TTL: the readers treat a list older than 72 hours as
// empty. No user is in it. The removals are another item (keys.ts), which this
// store only reads: the admin write repository writes them.
import { GetCommand, PutCommand } from '@aws-sdk/lib-dynamodb';
import type { DynamoDBDocumentClient } from '@aws-sdk/lib-dynamodb';
import { z } from 'zod';
import type { AwinDeal } from '../awin/deal.ts';
import {
  AwinCodeSchema,
  AwinDealLinkSchema,
  DealDropReasonSchema,
  DealPlacementIdSchema,
  DealShopNameSchema,
  DealShortTextSchema,
  DealTitleSchema,
} from '../generated/admin.ts';
import type { DealDropReason } from '../generated/admin.ts';
import { CalendarDateSchema, TimestampSchema } from '../generated/contract.ts';
import { CorruptItemError, InvalidValuesError } from './errors.ts';
import { awinDealListKey, awinRemovedDealsKey } from './keys.ts';

const ITEM_TYPE = 'awin_deals';
export const AWIN_REMOVED_ITEM_TYPE = 'awin_removed_deals';

export interface AwinDealScan {
  readonly scannedAt: Date;
  readonly deals: readonly AwinDeal[];
  readonly repaired: number;
  readonly dropped: readonly { readonly reason: DealDropReason; readonly count: number }[];
}

const count = z.int().min(0).max(1000);

const storedDeal = z.strictObject({
  placement_id: DealPlacementIdSchema,
  offer_kind: z.enum(['coupon_code', 'partner_link']),
  code: AwinCodeSchema.optional(),
  shop_name: DealShopNameSchema,
  title: DealTitleSchema,
  short_text: DealShortTextSchema,
  link: AwinDealLinkSchema,
  starts_at: TimestampSchema,
  ends_at: TimestampSchema,
  valid_until: CalendarDateSchema,
});

const storedScan = z.object({
  type: z.literal(ITEM_TYPE),
  scanned_at: TimestampSchema,
  repaired: count,
  dropped: z.array(z.strictObject({ drop_reason: DealDropReasonSchema, count })).max(DealDropReasonSchema.options.length),
  deals: z.array(storedDeal).max(50),
});

/** `AWIN_DEALS` / `REMOVED`: the placement ids Mokiva Team removed. The admin page is its writer. */
const removedDeals = z.object({
  type: z.literal(AWIN_REMOVED_ITEM_TYPE),
  placement_ids: z.array(DealPlacementIdSchema),
  revision: z.int().min(1).optional(),
});

export interface AwinRemovals {
  readonly ids: ReadonlySet<string>;
  /** Counts the writes of the item: null before the first one, 0 for an item without a count. A write is conditional on it. */
  readonly revision: number | null;
}

export class AwinDealStore {
  readonly #client: DynamoDBDocumentClient;
  readonly #table: string;

  public constructor(options: { readonly client: DynamoDBDocumentClient; readonly tableName: string }) {
    this.#client = options.client;
    this.#table = options.tableName;
  }

  /** Replaces the whole list; an empty one empties it. */
  public async writeScan(scan: AwinDealScan): Promise<void> {
    const item = storedScan.safeParse({
      type: ITEM_TYPE,
      scanned_at: scan.scannedAt.toISOString(),
      repaired: scan.repaired,
      dropped: scan.dropped.map(({ reason, count: dropped }) => ({ drop_reason: reason, count: dropped })),
      deals: scan.deals.map((deal) => ({
        placement_id: deal.placementId,
        offer_kind: deal.offerKind,
        ...(deal.code === undefined ? {} : { code: deal.code }),
        shop_name: deal.shopName,
        title: deal.title,
        short_text: deal.shortText,
        link: deal.link,
        starts_at: deal.startsAt,
        ends_at: deal.endsAt,
        valid_until: deal.validUntil,
      })),
    });
    if (!item.success) throw new InvalidValuesError('invalid deal list');
    await this.#client.send(new PutCommand({ TableName: this.#table, Item: { ...awinDealListKey(), ...item.data } }));
  }

  /** The removed deals; empty before the first removal. */
  public async readRemoved(): Promise<ReadonlySet<string>> {
    return (await this.readRemovals()).ids;
  }

  /** The removed deals with the revision of their item. */
  public async readRemovals(): Promise<AwinRemovals> {
    const { Item: raw } = await this.#client.send(new GetCommand({ TableName: this.#table, Key: awinRemovedDealsKey(), ConsistentRead: true }));
    if (raw === undefined) return { ids: new Set(), revision: null };
    const parsed = removedDeals.safeParse(raw);
    if (!parsed.success) throw new CorruptItemError('stored removed deals are invalid');
    return { ids: new Set(parsed.data.placement_ids), revision: parsed.data.revision ?? 0 };
  }

  /** The list of the last successful run, or undefined before the first one. Age and removals are the caller's to apply. */
  public async readScan(): Promise<AwinDealScan | undefined> {
    const { Item: raw } = await this.#client.send(new GetCommand({ TableName: this.#table, Key: awinDealListKey(), ConsistentRead: true }));
    if (raw === undefined) return undefined;
    const parsed = storedScan.safeParse(raw);
    if (!parsed.success) throw new CorruptItemError('stored deal list is invalid');
    return {
      scannedAt: new Date(parsed.data.scanned_at),
      repaired: parsed.data.repaired,
      dropped: parsed.data.dropped.map((entry) => ({ reason: entry.drop_reason, count: entry.count })),
      deals: parsed.data.deals.map((deal) => ({
        placementId: deal.placement_id,
        offerKind: deal.offer_kind,
        ...(deal.code === undefined ? {} : { code: deal.code }),
        shopName: deal.shop_name,
        title: deal.title,
        shortText: deal.short_text,
        link: deal.link,
        startsAt: deal.starts_at,
        endsAt: deal.ends_at,
        validUntil: deal.valid_until,
      })),
    };
  }
}
