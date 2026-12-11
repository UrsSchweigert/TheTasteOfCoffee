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
  readonly store: HighlightJobOptions['store'];
  readonly now: Date;
  readonly log?: (line: object) => void;
}

/** One invocation: the event decides replace, and only on dev; the job does the rest. */
export async function runHighlightDaily(run: HighlightDailyRun): Promise<HighlightJobLogLine> {
  const log = run.log ?? ((line: object) => { console.log(JSON.stringify(line)); });
  const replace = isReplaceEvent(run.event);
  const stage = stageOfTableName(run.tableName);
  if (replace && stage !== 'dev') log({ operation: 'highlight-daily', outcome: 'replace-ignored', stage: stage ?? 'unknown' });
  return runHighlightJob({ store: run.store, now: run.now, replace: replace && stage === 'dev', log });
}

export async function handler(event?: unknown): Promise<HighlightJobLogLine> {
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
