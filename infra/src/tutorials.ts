// The brew tutorials of a stage (ADR 0092 points 8 and 9; M10-T18), built dark.
//
// Two functions, each with its own role (ADR 0048 point 2):
// - `cupmark-<stage>-admin-tutorials`: the operator's routes on the admin API, behind the operator
//   authorizer only. Table: the tutorial items (get, put, update, delete, condition check: every
//   write is one TransactWriteItems with its audit record); no query, no scan. Photo bucket:
//   PutObject and GetObject on `uploads/operator/*` (the presigned POST target and the raw upload;
//   the 1-day lifecycle rule removes it) and on `tutorial/*` (the stripped copy). No delete, no list.
// - `cupmark-<stage>-tutorials-read`: `GET /tutorials` and `GET /tutorial_pictures/{picture_id}` on the
//   app API behind the app authorizer. Read only: GetItem on the table, GetObject on `tutorial/*`.
//
// The switch `/cupmark/<stage>/tutorials-enabled` is a standard (not secret) parameter, created OFF in
// every stage; the lead turns it on by hand (value exactly `on`). Both functions may read it
// (`ssm:GetParameter`, that one parameter), nothing else may. CloudFormation does not rewrite a
// value a human changed while the template's value is unchanged, so a later deploy leaves it alone.
//
// No bucket, no CloudFront, no `sharp`, no new prefix lifecycle rule: `tutorial/` has none (kept
// until replaced). Fixed-fee resources: none.

import { Duration, Stack } from 'aws-cdk-lib';
import * as apigwv2 from 'aws-cdk-lib/aws-apigatewayv2';
import type { HttpUserPoolAuthorizer } from 'aws-cdk-lib/aws-apigatewayv2-authorizers';
import { HttpLambdaIntegration } from 'aws-cdk-lib/aws-apigatewayv2-integrations';
import * as iam from 'aws-cdk-lib/aws-iam';
import type * as lambda from 'aws-cdk-lib/aws-lambda';
import * as ssm from 'aws-cdk-lib/aws-ssm';
import { Construct } from 'constructs';
import type { StageName } from './config.ts';
import { OPERATOR_UPLOAD_PREFIX } from './data.ts';
import type { CupmarkData } from './data.ts';
import { cupmarkFunction } from './functions.ts';

/** The stripped tutorial photos in the photo bucket (backend/src/images/tutorial-photo-store.ts). */
export const TUTORIAL_PHOTO_PREFIX = 'tutorial/';

/** The switch, read by name by backend/src/coffeedb/switch.ts `tutorialsSwitch`. */
export function tutorialsSwitchParameter(stage: StageName): string {
  return `/cupmark/${stage}/tutorials-enabled`;
}

/** The value CDK creates it with; the backend turns the tutorials on only for exactly `on`. */
export const TUTORIALS_SWITCH_OFF_VALUE = 'off';

/** Admin table actions: transactional writes of items and audit records; reads by key. */
export const ADMIN_TUTORIALS_TABLE_ACTIONS = [
  'dynamodb:ConditionCheckItem',
  'dynamodb:DeleteItem',
  'dynamodb:GetItem',
  'dynamodb:PutItem',
  'dynamodb:UpdateItem',
] as const;
/** The app's read function reads items by key and nothing else. */
export const TUTORIALS_READ_TABLE_ACTIONS = ['dynamodb:GetItem'] as const;

export interface TutorialsAdminRoute {
  readonly method: 'GET' | 'PUT' | 'POST' | 'DELETE';
  readonly path: string;
}

/** test/tutorials.test.ts fails if one is missing from contracts/admin.openapi.yaml, or one of its tutorial operations is missing here. */
export const TUTORIALS_ADMIN_ROUTES: readonly TutorialsAdminRoute[] = [
  { method: 'GET', path: '/admin/tutorials' },
  { method: 'GET', path: '/admin/tutorials/{method_id}' },
  { method: 'PUT', path: '/admin/tutorials/{method_id}/steps/{step_id}' },
  { method: 'DELETE', path: '/admin/tutorials/{method_id}/draft' },
  { method: 'POST', path: '/admin/tutorials/{method_id}/photos' },
  { method: 'POST', path: '/admin/tutorials/{method_id}/photos/{photo_id}/complete' },
  { method: 'DELETE', path: '/admin/tutorials/{method_id}/steps/{step_id}/photo' },
  { method: 'DELETE', path: '/admin/tutorials/{method_id}/hero_photo' },
  { method: 'POST', path: '/admin/tutorials/{method_id}/publication' },
  { method: 'POST', path: '/admin/tutorials/{method_id}/publication/dry_run' },
  // M10-T26a (admin 0.11.0): withdraw one published picture.
  { method: 'POST', path: '/admin/tutorials/{method_id}/pictures/{photo_id}/withdrawal' },
  { method: 'POST', path: '/admin/tutorials/{method_id}/pictures/{photo_id}/withdrawal/dry_run' },
];

/** The switch parameter: standard tier, created off in every stage (never a SecureString: it is not a secret). */
export function createTutorialsSwitch(scope: Construct, stage: StageName): ssm.StringParameter {
  return new ssm.StringParameter(scope, 'TutorialsSwitch', {
    parameterName: tutorialsSwitchParameter(stage),
    stringValue: TUTORIALS_SWITCH_OFF_VALUE,
    tier: ssm.ParameterTier.STANDARD,
    description: 'Cupmark brew tutorials switch (ADR 0092 point 9): the server serves them only while the value is exactly "on"',
  });
}

function switchReadStatement(scope: Construct, stage: StageName): iam.PolicyStatement {
  return new iam.PolicyStatement({
    sid: 'TutorialsSwitch',
    actions: ['ssm:GetParameter'],
    resources: [
      Stack.of(scope).formatArn({
        service: 'ssm',
        resource: 'parameter',
        // formatArn adds the slash; the parameter name starts with one.
        resourceName: tutorialsSwitchParameter(stage).slice(1),
      }),
    ],
  });
}

export interface CupmarkAdminTutorialsProps {
  readonly stage: StageName;
  readonly data: CupmarkData;
  readonly httpApi: apigwv2.HttpApi;
  readonly authorizer: HttpUserPoolAuthorizer;
  readonly operatorClientId: string;
  readonly concurrency: number;
}

export class CupmarkAdminTutorials extends Construct {
  public readonly tutorialsFunction: lambda.Function;

  public constructor(scope: Construct, id: string, props: CupmarkAdminTutorialsProps) {
    super(scope, id);
    const { stage, data } = props;
    const photos = data.photoBucket;
    this.tutorialsFunction = cupmarkFunction(this, {
      stage,
      part: 'admin-tutorials',
      id: 'AdminTutorials',
      description: 'Cupmark operator tutorial routes (contracts/admin.openapi.yaml, ADR 0092)',
      // Strips a JPEG of up to 8 MiB in memory.
      memorySize: 512,
      timeout: Duration.seconds(25),
      concurrency: props.concurrency,
      environment: {
        TABLE_NAME: data.table.tableName,
        OPERATOR_CLIENT_ID: props.operatorClientId,
        PHOTO_BUCKET: photos.bucketName,
        TUTORIALS_SWITCH_PARAMETER: tutorialsSwitchParameter(stage),
      },
      statements: [
        new iam.PolicyStatement({ sid: 'Table', actions: [...ADMIN_TUTORIALS_TABLE_ACTIONS], resources: [data.table.tableArn] }),
        switchReadStatement(this, stage),
        // The presigned POST is signed with this role; completion reads the raw upload. The 1-day lifecycle rule removes it.
        new iam.PolicyStatement({
          sid: 'OperatorRawUploads',
          actions: ['s3:GetObject', 's3:PutObject'],
          resources: [photos.arnForObjects(`${OPERATOR_UPLOAD_PREFIX}*`)],
        }),
        new iam.PolicyStatement({
          sid: 'TutorialPhotos',
          actions: ['s3:GetObject', 's3:PutObject'],
          resources: [photos.arnForObjects(`${TUTORIAL_PHOTO_PREFIX}*`)],
        }),
      ],
    });

    const integration = new HttpLambdaIntegration('AdminTutorialsIntegration', this.tutorialsFunction, {
      payloadFormatVersion: apigwv2.PayloadFormatVersion.VERSION_2_0,
    });
    for (const route of TUTORIALS_ADMIN_ROUTES) {
      new apigwv2.HttpRoute(this, `Route ${route.method} ${route.path}`, {
        httpApi: props.httpApi,
        routeKey: apigwv2.HttpRouteKey.with(route.path, apigwv2.HttpMethod[route.method]),
        integration,
        authorizer: props.authorizer,
      });
    }
  }
}

export interface TutorialsReadProps {
  readonly stage: StageName;
  readonly data: CupmarkData;
  readonly concurrency: number;
}

/** The app's read-only function; the routes are wired in api.ts from API_ROUTES (target `tutorials`). */
export function tutorialsReadFunction(scope: Construct, props: TutorialsReadProps): lambda.Function {
  const { stage, data } = props;
  return cupmarkFunction(scope, {
    stage,
    part: 'tutorials-read',
    id: 'TutorialsRead',
    description: 'Cupmark brew tutorials, read only (GET /tutorials, GET /tutorial_pictures/{picture_id}, ADR 0092)',
    memorySize: 256,
    timeout: Duration.seconds(10),
    concurrency: props.concurrency,
    environment: {
      TABLE_NAME: data.table.tableName,
      PHOTO_BUCKET: data.photoBucket.bucketName,
      TUTORIALS_SWITCH_PARAMETER: tutorialsSwitchParameter(stage),
    },
    statements: [
      new iam.PolicyStatement({ sid: 'Table', actions: [...TUTORIALS_READ_TABLE_ACTIONS], resources: [data.table.tableArn] }),
      switchReadStatement(scope, stage),
      new iam.PolicyStatement({
        sid: 'TutorialPhotos',
        actions: ['s3:GetObject'],
        resources: [data.photoBucket.arnForObjects(`${TUTORIAL_PHOTO_PREFIX}*`)],
      }),
    ],
  });
}
