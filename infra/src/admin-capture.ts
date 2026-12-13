// The operator shop capture side of a stage (ADR 0088 and its addenda 2 and 3; M11-T10,
// M11-T29): one Lambda function `cupmark-<stage>-admin-capture` with its own role, behind
// the operator authorizer of the admin API and nowhere else. It is a function of its own,
// so the admin read role never gets a photo bucket permission (ADR 0048 point 2).
//
// What its role may do, and nothing more:
// - the table: items of visits, bags, photos and their audit records;
// - `uploads/operator/*`: PutObject (the presigned POST target is signed with the role)
//   and GetObject (read the raw upload, check it, strip it), DeleteObject and
//   DeleteObjectVersion (the backend removes the raw upload with every version; the 1-day
//   lifecycle rule of `uploads/` is the backstop);
// - `operator-captures/*`: read, write and delete of objects and of versions (the stripped
//   copies; ADR 0088 point 7);
// - `catalogue/*`: PutObject, DeleteObject and DeleteObjectVersion (the fallback picture,
//   addendum 2 points 3 and 5); no read, no list;
// - `s3:ListBucketVersions` on the photo bucket for those three prefixes only.
// The delete actions are outside the guardrail boundary of ADR 0016 until the owner has
// approved the change (ADR 0088 Open item 2): scripts/aws/cupmark-boundary-policy.json.
//
// The app's functions get no permission on `operator-captures/`, and an explicit Deny on
// `uploads/operator/*` (api.ts), so a raw operator upload is never within their reach
// although their ADR 0016 grant on `uploads/*` is unchanged.

import { Duration, Stack } from 'aws-cdk-lib';
import * as apigwv2 from 'aws-cdk-lib/aws-apigatewayv2';
import type { HttpUserPoolAuthorizer } from 'aws-cdk-lib/aws-apigatewayv2-authorizers';
import { HttpLambdaIntegration } from 'aws-cdk-lib/aws-apigatewayv2-integrations';
import * as iam from 'aws-cdk-lib/aws-iam';
import type * as lambda from 'aws-cdk-lib/aws-lambda';
import { Construct } from 'constructs';
import { CupmarkCaptureAnalysis, analysisSwitchParameter } from './analysis.ts';
import { OVERPASS_HOST_CONTEXT_KEY, STAGE_SETTINGS } from './config.ts';
import type { StageName } from './config.ts';
import { OPERATOR_CAPTURE_PREFIX, OPERATOR_UPLOAD_PREFIX } from './data.ts';
import type { CupmarkData } from './data.ts';
import { cupmarkFunction } from './functions.ts';

/** The fallback picture copies (ADR 0088 addendum 2 point 3); the prefix of the other catalogue images. */
export const CAPTURE_PICTURE_PREFIX = 'catalogue/';

/** Actions on the table: the capture items and their audit records, no scan, no other index. */
export const CAPTURE_TABLE_ACTIONS = [
  'dynamodb:DeleteItem',
  'dynamodb:GetItem',
  'dynamodb:PutItem',
  'dynamodb:Query',
  'dynamodb:UpdateItem',
] as const;

/**
 * The nearby shops switch (ADR 0088 addendum 5 point 5, M11-T33/T34): a standard parameter the
 * lead sets by hand; the lookup is on only while it is exactly `on`, and off when missing. CDK
 * never creates it, so a deploy never turns it on. Dev on, prod off until the owner decides.
 */
export function nearbyShopsSwitchParameter(stage: StageName): string {
  return `/cupmark/${stage}/nearby-shops-enabled`;
}

/** A bare host name (same rule as the backend's); anything else fails the synth. */
const HOST_NAME = /^(?=.{1,100}$)[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/;

/**
 * The Overpass host of a stage: the context `cupmark:overpassHost` if given, else the stage
 * setting. '' means none. An invalid value fails the synth (the backend would never use it).
 */
export function overpassHostOf(stage: StageName, context: unknown): string {
  const value = context ?? STAGE_SETTINGS[stage].overpassHost ?? '';
  if (typeof value !== 'string' || (value !== '' && !HOST_NAME.test(value))) {
    throw new Error(`Context "${OVERPASS_HOST_CONTEXT_KEY}" must be a bare lower-case host name, or empty for none`);
  }
  return value;
}

export interface CaptureRoute {
  readonly method: 'GET' | 'POST' | 'PUT' | 'DELETE';
  readonly path: string;
}

/**
 * The operations of contracts/admin.openapi.yaml that this function serves: the capture
 * routes (T3, T26 and the barcode lookup) and the fallback picture routes of addendum 2 (T21).
 * test/admin-capture.test.ts fails if one is missing from the contract.
 */
export const CAPTURE_ROUTES: readonly CaptureRoute[] = [
  { method: 'GET', path: '/admin/visits' },
  { method: 'POST', path: '/admin/visits' },
  { method: 'GET', path: '/admin/visits/{visit_id}/captures' },
  { method: 'POST', path: '/admin/visits/{visit_id}/captures' },
  { method: 'GET', path: '/admin/barcodes/{barcode}' },
  { method: 'GET', path: '/admin/nearby_shops' },
  { method: 'POST', path: '/admin/captures/{capture_id}/photos' },
  { method: 'POST', path: '/admin/captures/{capture_id}/photos/{photo_id}/complete' },
  { method: 'DELETE', path: '/admin/captures/{capture_id}/photos/{photo_id}' },
  { method: 'DELETE', path: '/admin/captures/{capture_id}' },
  { method: 'PUT', path: '/admin/captures/{capture_id}/ean' },
  { method: 'POST', path: '/admin/curated_entries/{entry_id}/capture_picture' },
  { method: 'DELETE', path: '/admin/curated_entries/{entry_id}/capture_picture' },
  { method: 'POST', path: '/admin/curated_entries/{entry_id}/capture_picture/dry_run' },
  // The analysis (ADR 0088 points 9 and 10, M11-T19): answered 404 by the function until the Parameter Store switch is on.
  { method: 'POST', path: '/admin/visits/{visit_id}/analysis/dry_run' },
  { method: 'POST', path: '/admin/visits/{visit_id}/analysis' },
  { method: 'GET', path: '/admin/runs/{run_id}' },
  { method: 'GET', path: '/admin/capture_proposals' },
];

/** Prefixes whose object versions this function may list and delete (ADR 0017's pattern). */
export const CAPTURE_VERSION_PREFIXES = [OPERATOR_UPLOAD_PREFIX, OPERATOR_CAPTURE_PREFIX, CAPTURE_PICTURE_PREFIX] as const;

export interface CupmarkAdminCaptureProps {
  readonly stage: StageName;
  readonly data: CupmarkData;
  readonly httpApi: apigwv2.HttpApi;
  readonly authorizer: HttpUserPoolAuthorizer;
  readonly operatorClientId: string;
  /** Reserved concurrency cap (no provisioned concurrency). */
  readonly concurrency: number;
}

export class CupmarkAdminCapture extends Construct {
  public readonly captureFunction: lambda.Function;
  /** The analysis queue, its dead-letter queue and the worker (M11-T19). */
  public readonly analysis: CupmarkCaptureAnalysis;

  public constructor(scope: Construct, id: string, props: CupmarkAdminCaptureProps) {
    super(scope, id);
    const { stage, data } = props;
    const photos = data.photoBucket;
    this.analysis = new CupmarkCaptureAnalysis(this, 'Analysis', { stage, data });

    this.captureFunction = cupmarkFunction(this, {
      stage,
      part: 'admin-capture',
      id: 'AdminCapture',
      description: 'Cupmark operator shop capture routes (contracts/admin.openapi.yaml, ADR 0088)',
      // Strips a JPEG of up to 8 MiB in memory.
      memorySize: 512,
      timeout: Duration.seconds(25),
      concurrency: props.concurrency,
      environment: {
        TABLE_NAME: data.table.tableName,
        OPERATOR_CLIENT_ID: props.operatorClientId,
        PHOTO_BUCKET: photos.bucketName,
        // ADR 0088 addendum 5 (M11-T33): the switch's name (a name only, never a value) and the Overpass host.
        NEARBY_SHOPS_PARAMETER: nearbyShopsSwitchParameter(stage),
        OVERPASS_HOST: overpassHostOf(stage, this.node.tryGetContext(OVERPASS_HOST_CONTEXT_KEY)),
        // The analysis (M11-T19): the queue to send one message per bag to, the switch's name and the stage settings.
        // No model permission and no model call in this function: the worker is the only one that reads bags.
        ANALYSIS_QUEUE_URL: this.analysis.queue.queueUrl,
        ANALYSIS_SWITCH_PARAMETER: analysisSwitchParameter(stage),
        ANALYSIS_SETTINGS: this.analysis.settingsJson,
      },
      statements: [
        new iam.PolicyStatement({
          sid: 'Table',
          actions: [...CAPTURE_TABLE_ACTIONS],
          resources: [data.table.tableArn],
        }),
        // The nearby shops switch: one read of one standard parameter, no other SSM action.
        new iam.PolicyStatement({
          sid: 'NearbyShopsSwitch',
          actions: ['ssm:GetParameter'],
          resources: [
            Stack.of(this).formatArn({
              service: 'ssm',
              resource: 'parameter',
              // formatArn adds the slash; the parameter name starts with one.
              resourceName: nearbyShopsSwitchParameter(stage).slice(1),
            }),
          ],
        }),
        // The analysis switch: one read of one standard parameter, no other SSM action.
        new iam.PolicyStatement({
          sid: 'AnalysisSwitch',
          actions: ['ssm:GetParameter'],
          resources: [Stack.of(this).formatArn({ service: 'ssm', resource: 'parameter', resourceName: analysisSwitchParameter(stage).slice(1) })],
        }),
        // The start route queues one message per bag: send to this queue only (no receive, no purge).
        new iam.PolicyStatement({ sid: 'QueueBags', actions: ['sqs:SendMessage'], resources: [this.analysis.queue.queueArn] }),
        // The presigned POST is signed with this role, and completion reads the raw upload.
        new iam.PolicyStatement({
          sid: 'OperatorRawUploads',
          // Delete and DeleteObjectVersion: completion and the delete routes remove the raw upload,
          // every version and delete marker (covered by the boundary's existing `uploads/*` delete).
          actions: ['s3:DeleteObject', 's3:DeleteObjectVersion', 's3:GetObject', 's3:PutObject'],
          resources: [photos.arnForObjects(`${OPERATOR_UPLOAD_PREFIX}*`)],
        }),
        new iam.PolicyStatement({
          sid: 'OperatorCaptures',
          actions: ['s3:GetObject', 's3:PutObject', 's3:DeleteObject', 's3:DeleteObjectVersion'],
          resources: [photos.arnForObjects(`${OPERATOR_CAPTURE_PREFIX}*`)],
        }),
        // The fallback picture copy (addendum 2): write, and remove with every version.
        new iam.PolicyStatement({
          sid: 'CapturePictureCopies',
          actions: ['s3:PutObject', 's3:DeleteObject', 's3:DeleteObjectVersion'],
          resources: [photos.arnForObjects(`${CAPTURE_PICTURE_PREFIX}*`)],
        }),
        // ListObjectVersions with the exact key as prefix, to find the version ids.
        new iam.PolicyStatement({
          sid: 'CaptureVersions',
          actions: ['s3:ListBucketVersions'],
          resources: [photos.bucketArn],
          conditions: { StringLike: { 's3:prefix': CAPTURE_VERSION_PREFIXES.map((p) => `${p}*`) } },
        }),
      ],
    });

    const integration = new HttpLambdaIntegration('AdminCaptureIntegration', this.captureFunction, {
      payloadFormatVersion: apigwv2.PayloadFormatVersion.VERSION_2_0,
    });
    for (const route of CAPTURE_ROUTES) {
      new apigwv2.HttpRoute(this, `Route ${route.method} ${route.path}`, {
        httpApi: props.httpApi,
        routeKey: apigwv2.HttpRouteKey.with(route.path, apigwv2.HttpMethod[route.method]),
        integration,
        authorizer: props.authorizer,
      });
    }
  }
}
