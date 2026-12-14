// The tutorials Lambda (M10-T15, M10-T17; ADR 0092 point 8; the infra task M10-T18 deploys it as
// `cupmark-<stage>-tutorials-read`): a small read-only function for the two app routes of the tutorials.
// Its role reads the tutorial items and `tutorial/*` in the photo bucket, and the one switch parameter; it
// writes nothing and reads no caller identity (the token only limits the rate, ADR 0092 point 7).
// TABLE_NAME names the table, TUTORIALS_SWITCH_PARAMETER the switch (`/cupmark/<stage>/tutorials-enabled`: off unless the
// value is exactly `on`; without it GET /tutorials answers `available: false`). Without a usable PHOTO_BUCKET the picture
// route answers 404. A missing table name fails every request with 500.
import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { S3Client } from '@aws-sdk/client-s3';
import { SSMClient } from '@aws-sdk/client-ssm';
import { DynamoDBDocumentClient } from '@aws-sdk/lib-dynamodb';
import type { APIGatewayProxyEventV2WithJWTAuthorizer, APIGatewayProxyStructuredResultV2 } from 'aws-lambda';
import { empty } from '../api/http.ts';
import { createTutorialsReadApi } from '../api/tutorials.ts';
import { TUTORIALS_SWITCH_PARAMETER_ENV, tutorialsSwitch } from '../coffeedb/switch.ts';
import { s3TutorialPictureReader } from '../images/tutorial-photo-store.ts';
import { TutorialStore } from '../repository/tutorial-store.ts';

/** The same variable name as the API's (src/api/config.ts, not imported: that file pulls more of the SDK into this bundle). */
const TABLE_NAME_VARIABLE = 'TABLE_NAME';

let api: ((event: APIGatewayProxyEventV2WithJWTAuthorizer) => Promise<APIGatewayProxyStructuredResultV2>) | undefined;

function build(): typeof api {
  const tableName = process.env[TABLE_NAME_VARIABLE] ?? '';
  if (tableName === '') return undefined;
  const client = DynamoDBDocumentClient.from(new DynamoDBClient({}));
  return createTutorialsReadApi({
    tutorials: {
      store: new TutorialStore({ client, tableName }),
      pictures: s3TutorialPictureReader(new S3Client({}), process.env.PHOTO_BUCKET),
      enabled: tutorialsSwitch({ parameterName: process.env[TUTORIALS_SWITCH_PARAMETER_ENV], client: new SSMClient({}) }),
    },
    log: (entry) => {
      console.log(JSON.stringify(entry));
    },
  });
}

export async function handler(event: APIGatewayProxyEventV2WithJWTAuthorizer): Promise<APIGatewayProxyStructuredResultV2> {
  api ??= build();
  if (api === undefined) {
    console.log(JSON.stringify({ operation: 'configuration', status: 500, error: 'TableNameMissing' }));
    return empty(500);
  }
  return api(event);
}
