// The admin capture Lambda (M11-T5, M11-T26; ADR 0088; ADR 0048 point 2: one Lambda
// per route group, its own execution role). Serves the visit, bag, photo and barcode
// routes of src/admin/capture-api.ts behind the operator authorizer. It shares no
// handler with the app's API and calls no other service than the one table and the
// one photo bucket. TABLE_NAME names the table, PHOTO_BUCKET the photo bucket
// (`cupmark-<stage>-photos-<account>`; without a valid name the photo routes answer
// 500 and the rest work), OPERATOR_CLIENT_ID the operator app client; without
// TABLE_NAME or the client id every request fails closed (500 and 403). The infra
// wiring and the role are M11-T10; the nearby shops route (M11-T33) also reads NEARBY_SHOPS_PARAMETER (one SSM parameter) and OVERPASS_HOST; the barcode lookup reads only and needs nothing more.
import { S3Client } from '@aws-sdk/client-s3';
import { GetParameterCommand, SSMClient } from '@aws-sdk/client-ssm';
import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { DynamoDBDocumentClient } from '@aws-sdk/lib-dynamodb';
import type { APIGatewayProxyEventV2WithJWTAuthorizer, APIGatewayProxyStructuredResultV2 } from 'aws-lambda';
import { empty } from '../api/http.ts';
import { OPERATOR_CLIENT_ENV } from '../admin/operator.ts';
import { createAdminCaptureApi } from '../admin/capture-api.ts';
import { createNearbyShops, NEARBY_SWITCH_PARAMETER_ENV, onceSwitch, OVERPASS_HOST_ENV } from '../admin/nearby-shops.ts';
import { s3CapturePhotoStore } from '../images/capture-photo-store.ts';
import { CaptureRepository } from '../repository/capture-repository.ts';
import { Repository } from '../repository/repository.ts';

/** The same variable names as the API's (src/api/config.ts, not imported: that file pulls the SSM client into this bundle). */
const TABLE_NAME_VARIABLE = 'TABLE_NAME';
const PHOTO_BUCKET_VARIABLE = 'PHOTO_BUCKET';

let api: ((event: APIGatewayProxyEventV2WithJWTAuthorizer) => Promise<APIGatewayProxyStructuredResultV2>) | undefined;

function build(): typeof api {
  const tableName = process.env[TABLE_NAME_VARIABLE] ?? '';
  if (tableName === '') return undefined;
  const client = DynamoDBDocumentClient.from(new DynamoDBClient({}));
  const ssm = new SSMClient({});
  return createAdminCaptureApi({
    store: new CaptureRepository({ client, tableName }),
    photos: s3CapturePhotoStore(new S3Client({}), process.env[PHOTO_BUCKET_VARIABLE]),
    barcodes: new Repository({ client, tableName }),
    // The nearby shops lookup (M11-T33): switch read once per container, off when missing.
    nearby: createNearbyShops({
      enabled: onceSwitch(process.env[NEARBY_SWITCH_PARAMETER_ENV], async (name) => (await ssm.send(new GetParameterCommand({ Name: name }))).Parameter?.Value),
      fetch: (url, init) => fetch(url, init),
      host: process.env[OVERPASS_HOST_ENV],
    }),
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
