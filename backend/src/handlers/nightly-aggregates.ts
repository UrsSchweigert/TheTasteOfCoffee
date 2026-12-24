// The nightly aggregates job (ADR 0035 points 6 to 8 and 13, M3-T8): Scan the
// table, rebuild every aggregate and ranking item from nothing, write the
// result. Entry point `handler` of `cupmark-<stage>-nightly-aggregates`
// (bundled to dist/nightly-aggregates/index.mjs, export `handler`).
//
// Fail closed: a failure in the scan, the rebuild or the write makes the
// handler throw, so the invocation is reported as failed (the alarms are
// infra, M3-T9). A scan or rebuild failure happens before any write, so
// nothing partial is written. The handler reads nothing from the event except
// the literal `dry_run: true`: it takes no user or bean selection.
//
// The wall clock is read exactly once (the run time passed to the core). The
// duration and the share of the timeout come from the Lambda context's
// remaining time, so no second clock read exists.
//
// One log line per run, fixed keys, numbers and fixed words only: no user id,
// bean id, error message or other text. No custom metrics (they bill per metric).
//
// After the log line, a run that is not a dry run writes one audit record
// (M4-T35, ADR 0048 point 3): the outcome, and for a success the plausibility
// counts per reason id and a few totals. Numbers only. A failed audit write
// neither fails the run nor changes what it wrote.
import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { SSMClient } from '@aws-sdk/client-ssm';
import { DynamoDBDocumentClient } from '@aws-sdk/lib-dynamodb';
import { utcDay } from '../aggregation/age.ts';
import type { AggregateItem, RankingItem, RebuildResult, TopItem } from '../aggregation/rebuild/types.ts';
import { NIGHTLY_RULE_VERSION, createAudit } from '../audit/writer.ts';
import type { Audit } from '../audit/writer.ts';
import { SHARING_SWITCH_PARAMETER_ENV, SHELF_STATS_SWITCH_PARAMETER_ENV, shelfStatsSwitchReading, sharingSwitchReading } from '../coffeedb/switch.ts';
import type { SwitchReading } from '../coffeedb/switch.ts';
import { REASON_IDS } from '../generated/aggregation.ts';
import { AggregateRepository, AuditRepository } from '../repository/index.ts';
import { DEFAULT_SCAN_SEGMENTS, MAX_SCAN_SEGMENTS } from '../repository/scan.ts';
import type { ExistingAggregates, ScanAndRebuild, WriteReport } from '../repository/index.ts';
import type { ShelfPass } from '../repository/scan.ts';
import { ShelfStatsRun, ShelfStatsStore } from '../shelf-stats/store.ts';
import type { ShelfStatsWriteReport } from '../shelf-stats/store.ts';

/**
 * Attempts of the SDK client per request, the first included. The Scan is the
 * big read of the night and the table is on demand: a throttled page is
 * retried by the client (the SDK default of 3 is too few for a whole-table
 * Scan). A page that still fails fails the run (ADR 0035 point 7).
 */
export const SDK_MAX_ATTEMPTS = 10;

/** Environment variable with the table name (the same name as ENV.tableName of the API; not imported, since src/api/config.ts pulls the SSM client into this bundle). */
const TABLE_NAME_VARIABLE = 'TABLE_NAME';

/** Environment variable with the number of parallel Scan segments (infra/src/config.ts NIGHTLY_SCAN_SEGMENTS). */
const SEGMENTS_VARIABLE = 'SCAN_SEGMENTS';

/** The segment count from the environment: a whole number from 1 to MAX_SCAN_SEGMENTS, else the default. */
export function segmentsFromEnvironment(value: string | undefined): number {
  const n = value !== undefined && /^[0-9]{1,2}$/.test(value) ? Number(value) : Number.NaN;
  return Number.isInteger(n) && n >= 1 && n <= MAX_SCAN_SEGMENTS ? n : DEFAULT_SCAN_SEGMENTS;
}

/** The SDK client of the job, with the retry attempts for throttled Scan pages. */
export function newDynamoClient(): DynamoDBClient {
  return new DynamoDBClient({ maxAttempts: SDK_MAX_ATTEMPTS });
}

/** What the job needs from the aggregate repository (the real `AggregateRepository` fits). */
export interface NightlyStore {
  /** Reads the table and rebuilds as pages arrive (M19-T23); `runTimeMs` is the run's clock read. */
  /** `sharing`: the sharing switch is on, so who counts is decided from the entitlement at `runTimeMs` (ADR 0102). */
  scanAndRebuild(runTimeMs: number, sharing: boolean, shelfPass?: ShelfPass): Promise<ScanAndRebuild>;
  replaceAggregates(
    next: { readonly aggregates: readonly AggregateItem[]; readonly rankings: readonly RankingItem[]; readonly tops: readonly TopItem[] },
    existing: ExistingAggregates,
    runDay: string,
  ): Promise<WriteReport>;
  /** Writes the coffee directory rows of these beans (ADR 0118 point 5). */
  addToCoffeeDirectory(beanIds: readonly string[]): Promise<void>;
}

/**
 * The operator shelf statistics pass (ADR 0086, built dark). `reading` is the stage switch, read once and never
 * throwing: `on` only for exactly `on`; anything else is off, and `unread` (a failed read) is off too but is logged
 * as such. While off nothing is computed and the stored set is deleted; while on the set is replaced. The write is
 * its own stage after the aggregates were written and recorded: its failure fails the invocation (the alarm) but
 * is never recorded as a failed aggregate rebuild.
 */
export interface NightlyShelfStats {
  readonly reading: () => Promise<SwitchReading>;
  readonly store: { apply(run: ShelfStatsRun, computedAt: string): Promise<ShelfStatsWriteReport> };
}

export interface NightlyDependencies {
  readonly store: NightlyStore;
  /** The run's single wall-clock read, epoch milliseconds. */
  readonly now: () => number;
  /** Receives the one JSON log line of the run. */
  readonly log: (line: string) => void;
  /** Called with the rebuilt set before the write (stage `rebuild`); replaceable for tests, which make it throw or measure. */
  readonly rebuild?: (result: RebuildResult) => RebuildResult;
  /**
   * The sharing switch (ADR 0102 point 8), read once per run. Absent, or `off`: the opt-in rule of before. `unread`
   * (the read failed for any reason but a missing parameter): the run fails before the scan and writes nothing, because
   * the old rule could count a subscriber who opted out. The reader never throws.
   */
  readonly sharingState?: () => Promise<SwitchReading>;
  /** The audit writer (M4-T35). Absent: no record. It never throws. */
  readonly audit?: Audit;
  /** The operator shelf statistics. Absent: no pass, nothing written or deleted. Never in a dry run. */
  readonly shelfStats?: NightlyShelfStats;
}

/** The part of the Lambda context the job uses. */
export interface NightlyContext {
  getRemainingTimeInMillis(): number;
}

/** The sharing switch could not be read: the run stops before the scan (last night's numbers stand). Fixed message, no values. */
export class SharingSwitchUnreadError extends Error {
  public constructor() {
    super('the sharing switch could not be read');
    this.name = 'SharingSwitchUnreadError';
  }
}

type Stage = 'scan' | 'rebuild' | 'write' | 'shelf_stats';

/** True only for the literal `{ "dry_run": true }`; nothing else in the event is read. */
function isDryRun(event: unknown): boolean {
  return typeof event === 'object' && event !== null && (event as { dry_run?: unknown }).dry_run === true;
}

const round3 = (value: number): number => Math.round(value * 1000) / 1000;

/** The error's class name when it is a plain identifier, else a fixed word. Never the message. */
function errorName(error: unknown): string {
  return error instanceof Error && /^[A-Za-z]{1,64}$/.test(error.name) ? error.name : 'Error';
}

export function createNightlyHandler(deps: NightlyDependencies): (event: unknown, context: NightlyContext) => Promise<void> {
  const afterScan = deps.rebuild ?? ((built: RebuildResult): RebuildResult => built);

  return async (event, context) => {
    const dryRun = isDryRun(event);
    const startRemainingMs = context.getRemainingTimeInMillis();
    const runTimeMs = deps.now();
    let stage: Stage = 'scan';
    let shelfRun: ShelfStatsRun | undefined;
    let statsReading: SwitchReading | undefined;

    /** One read of the remaining time gives both numbers, so they always agree. */
    const timing = (): { duration_ms: number; share_of_timeout: number } => {
      const duration = Math.max(0, startRemainingMs - context.getRemainingTimeInMillis());
      return { duration_ms: duration, share_of_timeout: startRemainingMs > 0 ? round3(duration / startRemainingMs) : 0 };
    };

    try {
      // The scan and the per-user part of the rebuild run together (stage `scan`): the brews are never all in memory.
      const reading = (await deps.sharingState?.()) ?? 'off';
      if (reading === 'unread') throw new SharingSwitchUnreadError();
      const sharing = reading === 'on';
      // The statistics pass rides on the same Scan. Nothing of it is written before the rebuild and its write succeeded.
      statsReading = deps.shelfStats === undefined || dryRun ? undefined : await deps.shelfStats.reading();
      shelfRun = statsReading === undefined ? undefined : new ShelfStatsRun(statsReading === 'on');
      const scan = await deps.store.scanAndRebuild(runTimeMs, sharing, shelfRun);
      stage = 'rebuild';
      const result = afterScan(scan.result);
      stage = 'write';
      const report = dryRun ? undefined : await deps.store.replaceAggregates(result, scan.existing, utcDay(runTimeMs));
      if (!dryRun) await deps.store.addToCoffeeDirectory(scan.unlistedBeanIds);

      const reasons = Object.fromEntries(REASON_IDS.map((id) => [id, result.counts.reasons[id]]));
      const timed = timing();
      deps.log(
        JSON.stringify({
          operation: 'nightly-aggregates',
          status: 'OK',
          dry_run: dryRun,
          sharing,
          ...timed,
          items_scanned: scan.itemsScanned,
          users_seen: result.counts.users_seen,
          brews_seen: result.counts.brews_seen,
          brews_counted: result.counts.brews_counted,
          brews_orphaned: result.counts.brews_orphaned,
          reasons,
          beans_with_aggregates: result.counts.beans_with_aggregates,
          beans_ranked: result.counts.beans_ranked,
          top_items: result.counts.top_items,
          top_skipped_tie: result.counts.top_skipped_tie,
          items_written: report?.written ?? 0,
          items_deleted: report?.deleted ?? 0,
          directory_added: dryRun ? 0 : scan.unlistedBeanIds.length,
          ...(deps.shelfStats === undefined
            ? {}
            : {
                shelf_stats: statsReading ?? 'not_run',
                shelf_stats_beans: statsReading === 'on' ? shelfRun?.items().length ?? 0 : 0,
              }),
        }),
      );
      if (!dryRun) {
        await deps.audit?.({
          actor: 'job',
          process: 'nightly_rebuild',
          decision: 'rebuild_completed',
          reason: 'none',
          version: NIGHTLY_RULE_VERSION,
          counts: {
            ...result.counts.reasons,
            brews_seen: result.counts.brews_seen,
            brews_counted: result.counts.brews_counted,
            beans_seen: scan.beansSeen,
            beans_with_aggregates: result.counts.beans_with_aggregates,
            beans_ranked: result.counts.beans_ranked,
            duration_s: Math.round(timed.duration_ms / 1000),
          },
          at: new Date(runTimeMs),
        });
      }
    } catch (error) {
      const timed = timing();
      deps.log(
        JSON.stringify({
          operation: 'nightly-aggregates',
          status: 'FAILED',
          dry_run: dryRun,
          stage,
          error: errorName(error),
          ...timed,
        }),
      );
      if (!dryRun) {
        await deps.audit?.({
          actor: 'job',
          process: 'nightly_rebuild',
          decision: 'rebuild_failed',
          reason: 'run_error',
          version: NIGHTLY_RULE_VERSION,
          counts: { duration_s: Math.round(timed.duration_ms / 1000) },
          at: new Date(runTimeMs),
        });
      }
      // The Lambda runtime also logs the error's own message and stack. So error
      // messages in the repository and arithmetic code must stay fixed text
      // without values (see src/repository/errors.ts).
      throw error;
    }

    // The statistics write: after the aggregates were written and recorded, in a stage of its own.
    if (shelfRun !== undefined && deps.shelfStats !== undefined) {
      stage = 'shelf_stats';
      try {
        const report = await deps.shelfStats.store.apply(shelfRun, new Date(runTimeMs).toISOString());
        deps.log(JSON.stringify({ operation: 'nightly-shelf-stats', status: 'OK', shelf_stats: statsReading, shelf_stats_written: report.written, shelf_stats_deleted: report.deleted, shelf_stats_unchanged: report.unchanged }));
      } catch (error) {
        deps.log(JSON.stringify({ operation: 'nightly-aggregates', status: 'FAILED', dry_run: dryRun, stage, error: errorName(error), shelf_stats: statsReading, ...timing() }));
        throw error;
      }
    }
  };
}

let configured: ((event: unknown, context: NightlyContext) => Promise<void>) | undefined;

export async function handler(event: unknown, context: NightlyContext): Promise<void> {
  if (configured === undefined) {
    const tableName = process.env[TABLE_NAME_VARIABLE] ?? '';
    if (tableName === '') {
      console.log(JSON.stringify({ operation: 'nightly-aggregates', status: 'FAILED', stage: 'configuration', error: 'TableNameMissing' }));
      throw new Error('TABLE_NAME is not set');
    }
    const client = DynamoDBDocumentClient.from(newDynamoClient());
    configured = createNightlyHandler({
      store: new AggregateRepository({ client, tableName, scanSegments: segmentsFromEnvironment(process.env[SEGMENTS_VARIABLE]) }),
      audit: createAudit({
        store: new AuditRepository({ client, tableName }),
        log: (line) => {
          console.log(line);
        },
      }),
      sharingState: sharingSwitchReading({ parameterName: process.env[SHARING_SWITCH_PARAMETER_ENV], client: new SSMClient({}) }),
      shelfStats: {
        reading: shelfStatsSwitchReading({ parameterName: process.env[SHELF_STATS_SWITCH_PARAMETER_ENV], client: new SSMClient({}) }),
        store: new ShelfStatsStore({ client, tableName }),
      },
      now: () => Date.now(),
      log: (line) => {
        console.log(line);
      },
    });
  }
  await configured(event, context);
}
