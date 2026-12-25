// The admin write Lambda (M4-T37; ADR 0048 point 2: one Lambda per route group, its
// own execution role). Serves the POST routes of src/admin/write-api.ts behind the
// operator authorizer. It holds no SSM, Cognito or Apple client and shares no
// handler with the app's API: it reads and writes the one table and, to delete the
// photos of a decided submission (M8-T10), reaches the photo bucket through
// images/admin-photo-store.ts (PHOTO_BUCKET; without it such a write is not made).
// It also serves the package photo upload of a curated entry (ADR 0118 point 13,
// src/admin/curated-photo-api.ts), whose bucket is PACKAGE_PHOTO_BUCKET. TABLE_NAME
// names it, OPERATOR_CLIENT_ID is the operator app client; without either, every
// request fails closed (500 and 403). The infra wiring and the role are a follow-up
// task (see the backend README, "Admin write Lambda").
import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { DynamoDBDocumentClient } from '@aws-sdk/lib-dynamodb';
import type { APIGatewayProxyEventV2WithJWTAuthorizer, APIGatewayProxyStructuredResultV2 } from 'aws-lambda';
import { empty } from '../api/http.ts';
import { createCuratedPhotoApi, isCuratedPhotoRequest } from '../admin/curated-photo-api.ts';
import { OPERATOR_CLIENT_ENV } from '../admin/operator.ts';
import { createAdminWriteApi } from '../admin/write-api.ts';
import { adminPhotoStoreFromEnvironment } from '../images/admin-photo-store.ts';
import { curatedPhotoStoreFromEnvironment, PACKAGE_PHOTO_BUCKET_ENV } from '../images/curated-photo-store.ts';
import { AdminWriteRepository } from '../repository/admin-write-repository.ts';
import { CuratedPhotoRepository } from '../repository/curated-photo-repository.ts';

/** The same variable name as the API's (src/api/config.ts, not imported: that file pulls the SSM client into this bundle). */
const TABLE_NAME_VARIABLE = 'TABLE_NAME';

let api: ((event: APIGatewayProxyEventV2WithJWTAuthorizer) => Promise<APIGatewayProxyStructuredResultV2>) | undefined;

function build(): typeof api {
  const tableName = process.env[TABLE_NAME_VARIABLE] ?? '';
  if (tableName === '') return undefined;
  const client = DynamoDBDocumentClient.from(new DynamoDBClient({}));
  const photoStore = adminPhotoStoreFromEnvironment(process.env.PHOTO_BUCKET);
  const operatorClientId = process.env[OPERATOR_CLIENT_ENV];
  const log = (entry: object): void => {
    console.log(JSON.stringify(entry));
  };
  const writes = createAdminWriteApi({ store: new AdminWriteRepository({ client, tableName, photos: photoStore, pictures: photoStore }), operatorClientId, log });
  const packagePhotos = createCuratedPhotoApi({
    records: new CuratedPhotoRepository({ client, tableName }),
    photos: curatedPhotoStoreFromEnvironment(process.env[PACKAGE_PHOTO_BUCKET_ENV]),
    operatorClientId,
    log,
  });
  return (event) => (isCuratedPhotoRequest(event) ? packagePhotos(event) : writes(event));
}

export async function handler(event: APIGatewayProxyEventV2WithJWTAuthorizer): Promise<APIGatewayProxyStructuredResultV2> {
  api ??= build();
  if (api === undefined) {
    console.log(JSON.stringify({ operation: 'configuration', status: 500, error: 'TableNameMissing' }));
    return empty(500);
  }
  return api(event);
}
