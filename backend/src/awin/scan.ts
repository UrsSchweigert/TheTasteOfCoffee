// One run of the daily Awin scan (ADR 0121 points 1 to 4): switch,
// settings, token, read, check, one write of the whole list, then the bags of
// the deals (bags.ts). A run that fails before that write writes nothing; a
// failed feed leaves the deals written and the last bags. Both throw. Log lines hold fixed words and counts only: never
// the token, a text, a code or an address.
import type { SwitchReading } from '../coffeedb/switch.ts';
import { DealDropReasonSchema } from '../generated/admin.ts';
import type { DealDropReason } from '../generated/admin.ts';
import type { Fetch } from '../openfoodfacts/fetching.ts';
import type { AwinDealStore } from '../repository/awin-deal-store.ts';
import { fetchPromotions } from './client.ts';
import { parseMerchants, parsePublisherId } from './config.ts';
import type { AwinFeedStep } from './bags.ts';
import { dealFromItem } from './deal.ts';
import type { AwinDeal, DealContext } from './deal.ts';
import { AwinScanError } from './errors.ts';

/** maxItems of Deals and AdminDealList. */
export const MAX_DEALS = 50;

export interface CheckedPromotions {
  /** By promotion id, lowest (oldest) first. */
  readonly deals: readonly AwinDeal[];
  readonly repaired: number;
  /** Only reasons that occurred, in the contract's order. */
  readonly dropped: readonly { readonly reason: DealDropReason; readonly count: number }[];
}

export function checkPromotions(items: readonly unknown[], context: DealContext): CheckedPromotions {
  const counts = new Map<DealDropReason, number>();
  const drop = (reason: DealDropReason, count = 1): void => {
    counts.set(reason, (counts.get(reason) ?? 0) + count);
  };
  const found = new Map<bigint, AwinDeal>();
  let repaired = 0;
  for (const item of items) {
    const check = dealFromItem(item, context);
    if (check.repaired) repaired += 1;
    if (check.kind === 'dropped') drop(check.reason);
    // The same offer twice (the pages moved while being read): one deal.
    else if (found.has(check.promotionId)) drop('bad_item');
    else found.set(check.promotionId, check.deal);
  }
  const sorted = [...found].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)).map(([, deal]) => deal);
  if (sorted.length > MAX_DEALS) drop('over_limit', sorted.length - MAX_DEALS);
  const dropped = DealDropReasonSchema.options.flatMap((reason) => {
    const count = counts.get(reason);
    return count === undefined ? [] : [{ reason, count }];
  });
  return { deals: sorted.slice(0, MAX_DEALS), repaired, dropped };
}

export type AwinScanLogLine =
  | { readonly operation: 'awin-scan'; readonly outcome: 'off' }
  | { readonly operation: 'awin-scan'; readonly outcome: 'not_configured'; readonly missing: 'publisher_id' | 'token' }
  | {
      readonly operation: 'awin-scan';
      readonly outcome: 'done';
      readonly published: number;
      readonly repaired: number;
      readonly dropped: Partial<Record<DealDropReason, number>>;
    };

export interface AwinScanRun {
  readonly offersSwitch: () => Promise<SwitchReading>;
  readonly token: () => Promise<string | undefined>;
  /** The raw stage settings; checked here, after the switch. */
  readonly publisherId: string | undefined;
  readonly merchants: string | undefined;
  readonly fetch: Fetch;
  readonly store: Pick<AwinDealStore, 'writeScan'>;
  readonly now: () => Date;
  readonly log: (line: object) => void;
  readonly timeoutMs?: number;
  /** The bags of the deals (ADR 0122), run after the deals were written. */
  readonly feed?: AwinFeedStep;
}

export async function runAwinScan(run: AwinScanRun): Promise<AwinScanLogLine> {
  const done = (line: AwinScanLogLine): AwinScanLogLine => {
    run.log(line);
    return line;
  };
  const reading = await run.offersSwitch();
  // Not known is not "off": nothing is read or written, and the run fails so that it is seen.
  if (reading === 'unread') throw new AwinScanError('switch_unread');
  if (reading === 'off') return done({ operation: 'awin-scan', outcome: 'off' });

  const publisherId = parsePublisherId(run.publisherId);
  if (publisherId === undefined) return done({ operation: 'awin-scan', outcome: 'not_configured', missing: 'publisher_id' });
  const merchants = parseMerchants(run.merchants);
  const token = await run.token();
  if (token === undefined) return done({ operation: 'awin-scan', outcome: 'not_configured', missing: 'token' });

  const at = run.now();
  const items = await fetchPromotions({ publisherId, token, fetch: run.fetch, ...(run.timeoutMs === undefined ? {} : { timeoutMs: run.timeoutMs }) });
  const checked = checkPromotions(items, { merchants, publisherId, now: at });
  try {
    await run.store.writeScan({ scannedAt: at, ...checked });
  } catch {
    // The store's error is dropped: it may quote the item.
    throw new AwinScanError('store');
  }
  const line = done({
    operation: 'awin-scan',
    outcome: 'done',
    published: checked.deals.length,
    repaired: checked.repaired,
    dropped: Object.fromEntries(checked.dropped.map(({ reason, count }) => [reason, count])),
  });
  // After the deals: whatever the feed does, they are already written.
  await run.feed?.({ deals: checked.deals, merchants, publisherId, now: at });
  return line;
}
