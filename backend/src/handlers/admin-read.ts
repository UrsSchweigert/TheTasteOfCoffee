// The admin read Lambda (M4-T36; ADR 0048 point 2: one Lambda per route group,
// its own execution role; the infra wiring is M4-T38). Serves the GET routes of
// src/admin/read-api.ts behind the operator authorizer. It shares no handler
// with the app's API and holds no SSM, Cognito or Apple client: it reads the one
// table and, for the review photos (M8-T10), the photo bucket through
// images/admin-photo-store.ts (PHOTO_BUCKET; without it the photo route is 404).
// TABLE_NAME names the table, OPERATOR_CLIENT_ID is the operator app client;
// without either, every request fails closed (500 and 403).
import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { DynamoDBDocumentClient } from '@aws-sdk/lib-dynamodb';
import type { APIGatewayProxyEventV2WithJWTAuthorizer, APIGatewayProxyStructuredResultV2 } from 'aws-lambda';
import { empty } from '../api/http.ts';
import { OPERATOR_CLIENT_ENV } from '../admin/operator.ts';
import { createAdminReadApi } from '../admin/read-api.ts';
import { adminPhotoStoreFromEnvironment } from '../images/admin-photo-store.ts';
import { AdminRepository } from '../repository/admin-repository.ts';
import { CuratedStore } from '../repository/curated-store.ts';
import { hasUploadedTutorialPhoto } from '../repository/tutorial-photo-read.ts';
import { listUnverifiedBeans } from '../repository/unverified-beans-read.ts';

/** The same variable name as the API's (src/api/config.ts, not imported: that file pulls the SSM client into this bundle). */
const TABLE_NAME_VARIABLE = 'TABLE_NAME';

let api: ((event: APIGatewayProxyEventV2WithJWTAuthorizer) => Promise<APIGatewayProxyStructuredResultV2>) | undefined;

function build(): typeof api {
  const tableName = process.env[TABLE_NAME_VARIABLE] ?? '';
  if (tableName === '') return undefined;
  const client = DynamoDBDocumentClient.from(new DynamoDBClient({}));
  const curated = new CuratedStore({ client, tableName });
  return createAdminReadApi({
    store: new AdminRepository({ client, tableName }),
    curated: {
      listMakers: (options) => curated.listMakers(options),
      listEntries: (options) => curated.listEntries(options),
      listContributions: (options) => curated.listContributions(options),
      findPhoto: (photoId) => curated.findPhoto(photoId),
      listUnverifiedBeans: (options) => listUnverifiedBeans(client, tableName, options),
    },
    photos: adminPhotoStoreFromEnvironment(process.env.PHOTO_BUCKET),
    // Tutorial photos of the operator, draft or published (M10-T16): a read of the upload item only.
    tutorials: { hasUploadedPhoto: (photoId) => hasUploadedTutorialPhoto(client, tableName, photoId) },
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
