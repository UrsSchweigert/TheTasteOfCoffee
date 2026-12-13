// The admin tutorials Lambda (M10-T14, M10-T16; ADR 0092 point 8; ADR 0048 point 2: one Lambda per route group, its own
// execution role). Serves the routes of src/admin/tutorial-api.ts behind the operator authorizer. It reads and writes the one
// table and, for the photos, reaches the photo bucket through images/tutorial-photo-store.ts (PHOTO_BUCKET; without it the
// photo routes answer 500 and the text routes work). It holds no Cognito or Apple client and shares no handler with the app's
// API. TABLE_NAME names the table, OPERATOR_CLIENT_ID is the operator app client; without either, every request fails closed
// (500 and 403). The infra wiring and the role are a follow-up task (M10-T18).
import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { S3Client } from '@aws-sdk/client-s3';
import { DynamoDBDocumentClient } from '@aws-sdk/lib-dynamodb';
import type { APIGatewayProxyEventV2WithJWTAuthorizer, APIGatewayProxyStructuredResultV2 } from 'aws-lambda';
import { empty } from '../api/http.ts';
import { OPERATOR_CLIENT_ENV } from '../admin/operator.ts';
import { createAdminTutorialApi } from '../admin/tutorial-api.ts';
import { s3TutorialPhotoStore } from '../images/tutorial-photo-store.ts';
import { TutorialStore } from '../repository/tutorial-store.ts';

/** The same variable name as the API's (src/api/config.ts, not imported: that file pulls the SSM client into this bundle). */
const TABLE_NAME_VARIABLE = 'TABLE_NAME';

let api: ((event: APIGatewayProxyEventV2WithJWTAuthorizer) => Promise<APIGatewayProxyStructuredResultV2>) | undefined;

function build(): typeof api {
  const tableName = process.env[TABLE_NAME_VARIABLE] ?? '';
  if (tableName === '') return undefined;
  const client = DynamoDBDocumentClient.from(new DynamoDBClient({}));
  return createAdminTutorialApi({
    store: new TutorialStore({ client, tableName }),
    photos: s3TutorialPhotoStore(new S3Client({}), process.env.PHOTO_BUCKET),
    operatorClientId: process.env[OPERATOR_CLIENT_ENV],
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
