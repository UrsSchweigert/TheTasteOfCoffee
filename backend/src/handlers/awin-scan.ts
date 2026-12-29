// The daily Awin scan (M12-T78; ADR 0121): `handler` in this file, invoked once
// a day by one EventBridge Scheduler rule. The schedule, the role and the
// environment are infra's (M12-T81). Environment:
// - TABLE_NAME: the one table (the role needs PutItem on it, nothing else).
// - OFFERS_SWITCH_PARAMETER: `/cupmark/<stage>/offers-enabled`.
// - AWIN_TOKEN_PARAMETER: `/cupmark/<stage>/awin-api-token` (SecureString).
// - AWIN_PUBLISHER_ID: the public publisher id; empty: no scan.
// - AWIN_MERCHANTS: JSON, see awin/config.ts.
// The event is not read. A failure is logged as a fixed word and thrown.
import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { SSMClient } from '@aws-sdk/client-ssm';
import { DynamoDBDocumentClient } from '@aws-sdk/lib-dynamodb';
import { AWIN_MERCHANTS_ENV, AWIN_PUBLISHER_ID_ENV } from '../awin/config.ts';
import { AwinScanError } from '../awin/errors.ts';
import { runAwinScan } from '../awin/scan.ts';
import type { AwinScanLogLine, AwinScanRun } from '../awin/scan.ts';
import { AWIN_TOKEN_PARAMETER_ENV, awinTokenFromParameterStore } from '../awin/token.ts';
import { OFFERS_SWITCH_PARAMETER_ENV, offersSwitchReading } from '../coffeedb/switch.ts';
import { AwinDealStore } from '../repository/awin-deal-store.ts';

const TABLE_NAME_VARIABLE = 'TABLE_NAME';

/** The run with its failure line: whatever goes wrong leaves as an AwinScanError, so nothing else reaches a log. */
export async function runAwinScanHandler(run: AwinScanRun): Promise<AwinScanLogLine> {
  try {
    return await runAwinScan(run);
  } catch (error) {
    const failure = error instanceof AwinScanError ? error : new AwinScanError('unexpected');
    run.log({ operation: 'awin-scan', outcome: 'failed', error: failure.reason });
    throw failure;
  }
}

export async function handler(): Promise<AwinScanLogLine> {
  const tableName = process.env[TABLE_NAME_VARIABLE] ?? '';
  const ssm = new SSMClient({});
  const store = new AwinDealStore({ client: DynamoDBDocumentClient.from(new DynamoDBClient({})), tableName });
  return runAwinScanHandler({
    offersSwitch: offersSwitchReading({ parameterName: process.env[OFFERS_SWITCH_PARAMETER_ENV], client: ssm }),
    token: awinTokenFromParameterStore(process.env[AWIN_TOKEN_PARAMETER_ENV], ssm),
    publisherId: process.env[AWIN_PUBLISHER_ID_ENV],
    merchants: process.env[AWIN_MERCHANTS_ENV],
    fetch: (input, init) => fetch(input, init),
    store,
    now: () => new Date(),
    log: (line) => {
      console.log(JSON.stringify(line));
    },
  });
}
