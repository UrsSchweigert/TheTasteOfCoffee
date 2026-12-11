// The Highlight job (M7-T146; ADR 0095 point 3): `handler` in this file, invoked once
// a day shortly after 00:00 UTC by one EventBridge Scheduler rule (the schedule and
// the role are infra's; the role needs read, query, put and update on the one table
// and nothing else). It prepares the day's list per country (coffeedb/highlight.ts).
// TABLE_NAME names the table. The event is ignored: the day is the UTC day of the run.
// A failure is logged by name and thrown, so the scheduler's retry runs it again;
// a run twice is safe and writes nothing the second time.
import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { DynamoDBDocumentClient } from '@aws-sdk/lib-dynamodb';
import { runHighlightJob } from '../coffeedb/highlight.ts';
import type { HighlightJobLogLine } from '../coffeedb/highlight.ts';
import { CoffeeDbStore } from '../repository/coffeedb-store.ts';

const TABLE_NAME_VARIABLE = 'TABLE_NAME';

export async function handler(): Promise<HighlightJobLogLine> {
  const tableName = process.env[TABLE_NAME_VARIABLE] ?? '';
  try {
    if (tableName === '') throw new Error('TableNameMissing');
    const store = new CoffeeDbStore({ client: DynamoDBDocumentClient.from(new DynamoDBClient({})), tableName });
    return await runHighlightJob({ store, now: new Date() });
  } catch (error) {
    const name = error instanceof Error && /^[A-Za-z]{1,64}$/.test(error.name) ? error.name : 'Error';
    console.log(JSON.stringify({ operation: 'highlight-daily', outcome: 'failed', error: name }));
    throw error;
  }
}
