// The daily Awin scan (ADR 0121): `handler` in this file, invoked once
// a day by one EventBridge Scheduler rule. The schedule, the role and the
// environment are infra's. Environment:
// - TABLE_NAME: the one table (GetItem and PutItem on the deal key).
// - OFFERS_SWITCH_PARAMETER: `/cupmark/<stage>/offers-enabled`.
// - AWIN_TOKEN_PARAMETER: `/cupmark/<stage>/awin-api-token` (SecureString).
// - AWIN_PUBLISHER_ID: the public publisher id; empty: no scan.
// - AWIN_MERCHANTS: JSON, see awin/config.ts.
// - AWIN_FEED_KEY_PARAMETER: `/cupmark/<stage>/awin-feed-key` (SecureString); unset: no bags.
// - AWIN_FEED_ID: the merchant's product feed; empty: no bags.
// - AWIN_PICTURE_HOSTS: JSON, see awin/config.ts.
// - PHOTO_BUCKET: the bag pictures are kept under `deals/`.
// The event is not read. A failure is logged as a fixed word and thrown.
import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { S3Client } from '@aws-sdk/client-s3';
import { SSMClient } from '@aws-sdk/client-ssm';
import { DynamoDBDocumentClient } from '@aws-sdk/lib-dynamodb';
import { awinFeedStep } from '../awin/bags.ts';
import { AWIN_FEED_ID_ENV, AWIN_MERCHANTS_ENV, AWIN_PICTURE_HOSTS_ENV, AWIN_PUBLISHER_ID_ENV } from '../awin/config.ts';
import { AwinScanError } from '../awin/errors.ts';
import { runAwinScan } from '../awin/scan.ts';
import type { AwinScanLogLine, AwinScanRun } from '../awin/scan.ts';
import { AWIN_FEED_KEY_PARAMETER_ENV, AWIN_TOKEN_PARAMETER_ENV, awinFeedKeyFromParameterStore, awinTokenFromParameterStore } from '../awin/token.ts';
import { OFFERS_SWITCH_PARAMETER_ENV, offersSwitchReading } from '../coffeedb/switch.ts';
import { awinPictureStore } from '../images/awin-picture-store.ts';
import { AwinBagStore } from '../repository/awin-bag-store.ts';
import { AwinDealStore } from '../repository/awin-deal-store.ts';
import { AwinOfferStore } from '../repository/awin-offer-store.ts';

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
  const table = { client: DynamoDBDocumentClient.from(new DynamoDBClient({})), tableName };
  const store = new AwinDealStore(table);
  const request = (input: string, init: RequestInit): Promise<Response> => fetch(input, init);
  const log = (line: object): void => {
    console.log(JSON.stringify(line));
  };
  return runAwinScanHandler({
    offersSwitch: offersSwitchReading({ parameterName: process.env[OFFERS_SWITCH_PARAMETER_ENV], client: ssm }),
    token: awinTokenFromParameterStore(process.env[AWIN_TOKEN_PARAMETER_ENV], ssm),
    publisherId: process.env[AWIN_PUBLISHER_ID_ENV],
    merchants: process.env[AWIN_MERCHANTS_ENV],
    fetch: request,
    store,
    now: () => new Date(),
    log,
    feed: awinFeedStep({
      feedId: process.env[AWIN_FEED_ID_ENV],
      pictureHosts: process.env[AWIN_PICTURE_HOSTS_ENV],
      feedKey: awinFeedKeyFromParameterStore(process.env[AWIN_FEED_KEY_PARAMETER_ENV], ssm),
      fetch: request,
      removals: store,
      bags: new AwinBagStore(table),
      offers: new AwinOfferStore(table),
      pictures: awinPictureStore(process.env.PHOTO_BUCKET, new S3Client({})),
      log,
    }),
  });
}
