// The Highlight job (M7-T146; ADR 0095 point 3): `handler` in this file, invoked once
// a day shortly after 00:00 UTC by one EventBridge Scheduler rule (the schedule and
// the role are infra's; the role needs read, query, put and update on the one table
// and nothing else). It prepares the day's list per country (coffeedb/highlight.ts).
// TABLE_NAME names the table. The day is the UTC day of the run.
// A failure is logged by name and thrown, so the scheduler's retry runs it again;
// a run twice is safe and writes nothing the second time.
//
// Manual replace (M7-T151, ADR 0095 addendum 2026-12-11): an invoke event of exactly
// `{"replace": true}` overwrites today's lists, but only on the dev stage. The stage
// is read from TABLE_NAME (`cupmark-<stage>-main`, the only stage name the function
// has). Any other event (the scheduler sends `{}`), an unknown shape, or replace on
// prod leaves the write-once behaviour; replace on prod is logged as ignored.
//
// Dev wipe (M7-T153, ADR 0095 addendum; M7-T160): an invoke event of exactly `{"wipe_phone_good": true}` deletes every flag a
// phone set as good (never an operator flag, never a poor one), logs `{operation, outcome: "done", wiped: <n>}` and then replaces
// today's lists in the same invoke (a replace, as `{"replace": true}`), so the day's lists match the flags left. The invoke returns
// the replace's line. On prod (or an unknown table) it is logged as `wipe-ignored` and nothing runs.
// The role has DeleteItem on the dev stage only (infra/src/highlight-daily.ts).
import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { DynamoDBDocumentClient } from '@aws-sdk/lib-dynamodb';
import { runHighlightJob } from '../coffeedb/highlight.ts';
import type { HighlightJobLogLine, HighlightJobOptions } from '../coffeedb/highlight.ts';
import { CoffeeDbStore } from '../repository/coffeedb-store.ts';

const TABLE_NAME_VARIABLE = 'TABLE_NAME';
const TABLE_NAME_PATTERN = /^cupmark-(dev|prod)-main$/;

/** True only for exactly `{"replace": true}`: no other key, no other value type. */
export function isReplaceEvent(event: unknown): boolean {
  if (typeof event !== 'object' || event === null || Array.isArray(event)) return false;
  const keys = Object.keys(event);
  return keys.length === 1 && keys[0] === 'replace' && (event as { replace?: unknown }).replace === true;
}

/** The stage of the table name, or undefined for any other name (fails closed: no replace). */
export function stageOfTableName(tableName: string): 'dev' | 'prod' | undefined {
  const match = TABLE_NAME_PATTERN.exec(tableName);
  if (match?.[1] === 'dev') return 'dev';
  if (match?.[1] === 'prod') return 'prod';
  return undefined;
}

export interface HighlightDailyRun {
  readonly event: unknown;
  readonly tableName: string;
  /** The job's store, and the dev wipe's delete of the phones' good flags (M7-T153). */
  readonly store: HighlightJobOptions['store'] & Pick<CoffeeDbStore, 'deletePhoneGoodFlags'>;
  readonly now: Date;
  readonly log?: (line: object) => void;
}

/** True only for exactly `{"wipe_phone_good": true}` (M7-T153): no other key, no other value type. */
export function isWipeEvent(event: unknown): boolean {
  if (typeof event !== 'object' || event === null || Array.isArray(event)) return false;
  const keys = Object.keys(event);
  return keys.length === 1 && keys[0] === 'wipe_phone_good' && (event as { wipe_phone_good?: unknown }).wipe_phone_good === true;
}

/** The one log line of the dev wipe: a count only, no id. */
export interface HighlightWipeLogLine {
  readonly operation: 'highlight-daily';
  readonly outcome: 'done' | 'wipe-ignored';
  readonly wiped: number;
}

/** One invocation: a wipe event (dev only) deletes the phones' good flags and replaces today's lists; otherwise the event decides replace (dev only) and the job does the rest. */
export async function runHighlightDaily(run: HighlightDailyRun): Promise<HighlightJobLogLine | HighlightWipeLogLine> {
  const log = run.log ?? ((line: object) => { console.log(JSON.stringify(line)); });
  const stage = stageOfTableName(run.tableName);
  if (isWipeEvent(run.event)) {
    if (stage !== 'dev') {
      const ignored: HighlightWipeLogLine = { operation: 'highlight-daily', outcome: 'wipe-ignored', wiped: 0 };
      log({ operation: 'highlight-daily', outcome: 'wipe-ignored', stage: stage ?? 'unknown' });
      return ignored;
    }
    const line: HighlightWipeLogLine = { operation: 'highlight-daily', outcome: 'done', wiped: await run.store.deletePhoneGoodFlags() };
    log(line);
    // The day's lists are rebuilt from the flags left, in this invoke (dev only, as the wipe itself).
    return runHighlightJob({ store: run.store, now: run.now, replace: true, log });
  }
  const replace = isReplaceEvent(run.event);
  if (replace && stage !== 'dev') log({ operation: 'highlight-daily', outcome: 'replace-ignored', stage: stage ?? 'unknown' });
  return runHighlightJob({ store: run.store, now: run.now, replace: replace && stage === 'dev', log });
}

export async function handler(event?: unknown): Promise<HighlightJobLogLine | HighlightWipeLogLine> {
  const tableName = process.env[TABLE_NAME_VARIABLE] ?? '';
  try {
    if (tableName === '') throw new Error('TableNameMissing');
    const store = new CoffeeDbStore({ client: DynamoDBDocumentClient.from(new DynamoDBClient({})), tableName });
    return await runHighlightDaily({ event, tableName, store, now: new Date() });
  } catch (error) {
    const name = error instanceof Error && /^[A-Za-z]{1,64}$/.test(error.name) ? error.name : 'Error';
    console.log(JSON.stringify({ operation: 'highlight-daily', outcome: 'failed', error: name }));
    throw error;
  }
}
