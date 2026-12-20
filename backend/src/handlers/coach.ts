// The coach Lambda (M15-T7; ADR 0078 point 7; the infra task M15-T8 deploys it as
// `cupmark-<stage>-coach` with its own role, the only function allowed to invoke the model). It
// serves POST /coach/explanations, POST /coach/shop_explanations and GET /coach/status
// (src/coach/api.ts) and nothing else.
//
// Environment (set by infra, none of it a secret):
// - TABLE_NAME: the table. Missing: every request is 500.
// - COACH_CONFIG: the stage configuration as JSON (src/coach/config.ts). Missing or invalid: the
//   coach is off (POST answers not_available, GET /coach/status 500), and no model client exists.
// - COACH_SWITCH_PARAMETER: `/cupmark/<stage>/coach-enabled`, a standard parameter the owner sets by
//   hand; on only while its value is exactly `on`, read at most every 60 seconds.
// - COACH_REVIEW_SWITCH_PARAMETER: `/cupmark/<stage>/coach-review-enabled` (M15-T19), the same kind
//   of switch for the session records: while it is not exactly `on` no record is written, whatever
//   the person chose.
//
// The model client is pinned to the approved region and EU inference profile and makes one attempt
// per call. Nothing here logs a prompt, an answer or a user id.
import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { SSMClient } from '@aws-sdk/client-ssm';
import { DynamoDBDocumentClient } from '@aws-sdk/lib-dynamodb';
import type { APIGatewayProxyEventV2WithJWTAuthorizer, APIGatewayProxyStructuredResultV2 } from 'aws-lambda';
import { empty } from '../api/http.ts';
import { createCoachApi } from '../coach/api.ts';
import type { CoachDependencies } from '../coach/api.ts';
import { createCoachBedrockModelClient, newCoachBedrockClient } from '../coach/bedrock-client.ts';
import { coachConfigFromEnv } from '../coach/config.ts';
import { COACH_REVIEW_SWITCH_PARAMETER_ENV, COACH_SWITCH_PARAMETER_ENV, coachReviewSwitch, coachSwitch } from '../coffeedb/switch.ts';
import { CoachRepository } from '../repository/coach-repository.ts';
import { CoachReviewRepository } from '../repository/coach-review-repository.ts';
import { Repository } from '../repository/repository.ts';

/** The same variable name as the API's (src/api/config.ts, not imported: that file pulls more of the SDK into this bundle). */
const TABLE_NAME_VARIABLE = 'TABLE_NAME';

type Api = (event: APIGatewayProxyEventV2WithJWTAuthorizer) => Promise<APIGatewayProxyStructuredResultV2>;

let api: Api | undefined;

function build(): Api | undefined {
  const tableName = process.env[TABLE_NAME_VARIABLE] ?? '';
  if (tableName === '') return undefined;
  const client = DynamoDBDocumentClient.from(new DynamoDBClient({}));
  const config = coachConfigFromEnv();
  const ssm = new SSMClient({});
  const coach: CoachDependencies | undefined =
    config === undefined
      ? undefined
      : {
          config,
          enabled: coachSwitch({ parameterName: process.env[COACH_SWITCH_PARAMETER_ENV], client: ssm }),
          store: new CoachRepository({ client, tableName, config }),
          model: createCoachBedrockModelClient(newCoachBedrockClient(config), config),
          review: {
            enabled: coachReviewSwitch({ parameterName: process.env[COACH_REVIEW_SWITCH_PARAMETER_ENV], client: ssm }),
            records: new CoachReviewRepository({ client, tableName }),
          },
        };
  return createCoachApi({ coach, profiles: new Repository({ client, tableName }) });
}

export async function handler(event: APIGatewayProxyEventV2WithJWTAuthorizer): Promise<APIGatewayProxyStructuredResultV2> {
  api ??= build();
  if (api === undefined) {
    console.log(JSON.stringify({ operation: 'configuration', status: 500, error: 'TableNameMissing' }));
    return empty(500);
  }
  return api(event);
}
