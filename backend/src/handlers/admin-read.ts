// The admin read Lambda (M4-T36; ADR 0048 point 2: one Lambda per route group,
// its own execution role; the infra wiring is M4-T38). Serves the GET routes of
// src/admin/read-api.ts behind the operator authorizer. It shares no handler
// with the app's API and holds no S3, SSM, Cognito or Apple client: it only
// reads the one table. TABLE_NAME names it, OPERATOR_CLIENT_ID is the operator
// app client; without either, every request fails closed (500 and 403).
import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { DynamoDBDocumentClient } from '@aws-sdk/lib-dynamodb';
import type { APIGatewayProxyEventV2WithJWTAuthorizer, APIGatewayProxyStructuredResultV2 } from 'aws-lambda';
import { empty } from '../api/http.ts';
import { OPERATOR_CLIENT_ENV } from '../admin/operator.ts';
import { createAdminReadApi } from '../admin/read-api.ts';
import { AdminRepository } from '../repository/admin-repository.ts';

/** The same variable name as the API's (src/api/config.ts, not imported: that file pulls the SSM client into this bundle). */
const TABLE_NAME_VARIABLE = 'TABLE_NAME';

let api: ((event: APIGatewayProxyEventV2WithJWTAuthorizer) => Promise<APIGatewayProxyStructuredResultV2>) | undefined;

function build(): typeof api {
  const tableName = process.env[TABLE_NAME_VARIABLE] ?? '';
  if (tableName === '') return undefined;
  const client = DynamoDBDocumentClient.from(new DynamoDBClient({}));
  return createAdminReadApi({
    store: new AdminRepository({ client, tableName }),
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
