// The admin side of a stage (ADR 0048 point 2, ADR 0051, ADR 0060 addendum; M4-T38):
// a user pool of its own for the admins, one app client, and a separate HTTP API with
// its own JWT authorizer that accepts only that pool's tokens, in front of the admin
// read Lambda (M4-T36). The app's pool, API and functions are not touched: an app token
// has the wrong issuer and the wrong audience here, and an admin token has them wrong
// there. The page's hosting is in admin-site.ts (M4-T39); CORS names that origin only; no access log: API Gateway log
// delivery needs account-wide CloudWatch Logs permissions (ADR 0048 addendum).
//
// Who is an admin: whoever exists in this pool. Sign-up is off, so only the owner or a
// deputy (who hold `cognito-idp:AdminCreateUser` on this pool; not granted to any
// Cupmark role) can add a user, and every user needs TOTP. The group `admins` lists the
// same people; the authorizer cannot check a group (an HTTP API JWT authorizer checks
// issuer, audience, expiry and scopes only), so the pool is the gate and the group is a
// second label that the backend may check (docs/05, Admin read routes).

import { CfnOutput, Duration, RemovalPolicy } from 'aws-cdk-lib';
import * as apigwv2 from 'aws-cdk-lib/aws-apigatewayv2';
import { HttpUserPoolAuthorizer } from 'aws-cdk-lib/aws-apigatewayv2-authorizers';
import { HttpLambdaIntegration } from 'aws-cdk-lib/aws-apigatewayv2-integrations';
import * as cognito from 'aws-cdk-lib/aws-cognito';
import * as iam from 'aws-cdk-lib/aws-iam';
import type * as lambda from 'aws-cdk-lib/aws-lambda';
import * as s3 from 'aws-cdk-lib/aws-s3';
import { Construct } from 'constructs';
import { NAME_PREFIX, REGION } from './config.ts';
import type { StageName } from './config.ts';
import type { CupmarkData } from './data.ts';
import { CONTRIBUTION_PHOTO_PREFIX, LABEL_PHOTO_PREFIX, REVIEW_QUEUE_INDEX } from './data.ts';
import { cupmarkFunction } from './functions.ts';
import { CupmarkAdminCapture } from './admin-capture.ts';
import { CATALOGUE_IMAGE_PREFIX } from './api.ts';
import { CupmarkAdminTutorials, TUTORIAL_PHOTO_PREFIX } from './tutorials.ts';
import { CupmarkAdminHighlight } from './admin-highlight.ts';
import { CupmarkAdminWrite } from './admin-write.ts';
import { CupmarkAdminSite } from './admin-site.ts';
import {
  SHELF_STATS_LEADING_KEYS,
  SHELF_STATS_READ_ACTIONS,
  SHELF_STATS_SWITCH_ENV,
  shelfStatsSwitchParameter,
  shelfStatsSwitchReadStatement,
} from './shelf-stats.ts';
import { ACCESS_TOKEN_VALIDITY, ID_TOKEN_VALIDITY } from './identity.ts';

/** Physical name of the admin pool: `cupmark-<stage>-operator` (ADR 0048). */
export function operatorPoolName(stage: StageName): string {
  return `${NAME_PREFIX}${stage}-operator`;
}

/** Hosted sign-in domain prefix of the admin pool: the same name, a Cognito prefix domain, no custom domain. */
export function operatorDomainPrefix(stage: StageName): string {
  return operatorPoolName(stage);
}

/** The group that lists the admins (ADR 0060 addendum). */
export const ADMIN_GROUP_NAME = 'admins';

/** Exactly the DynamoDB actions of backend/src/repository/admin-repository.ts (reads only). */
export const ADMIN_READ_TABLE_ACTIONS = ['dynamodb:BatchGetItem', 'dynamodb:GetItem', 'dynamodb:Query'] as const;
export const ADMIN_READ_INDEX_ACTIONS = ['dynamodb:Query'] as const;
/**
 * The partition-key prefixes the admin read role may touch on the table (`dynamodb:LeadingKeys`, M19-T31; docs/05, IAM).
 * Derived from the key builders of the handler's read modules by test/admin-leading-keys.test.ts, which fails when this
 * list and the code disagree. The index statement has no such condition (the key is that of the index).
 */
export const ADMIN_READ_LEADING_KEYS: readonly string[] = [
  'ADMIN_COFFEES*',
  'AUDIT#*',
  'AUDIT_SUBJECT#*',
  'AWIN_DEALS*',
  'BARCODE#*',
  'BEAN#*',
  'CDB#COFFEE#*',
  'CONFIG#*',
  'CONTRIBUTION#*',
  'CONTRIBUTOR#*',
  'CURATED_ENTRIES*',
  'CURATED_MAKERS*',
  'DELETED#*',
  'EDITORIAL_LISTS*',
  'MODERATED_BEANS*',
  'PLACEMENT#*',
  'TUTORIAL_UPLOAD#*',
  'USER#*',
];
/** The one S3 action of the admin read role (docs/05): a read of one object, on `tutorial/*`, `catalogue/*`, `contributions/*` and `labels/*` only. */
export const ADMIN_READ_PHOTO_ACTIONS = ['s3:GetObject'] as const;

/**
 * The GET routes of contracts/admin.openapi.yaml (0.4.0, the tutorial photo preview of 0.9.0, the coffee list of 0.19.0) that backend/src/admin/read-api.ts
 * serves. The admin test fails if one is missing from the contract; the contract's other
 * operations (writes, M4-T37; brands, roasters, curated and contributors, M7 and M8) get
 * their routes with their own tasks.
 */
export const ADMIN_READ_ROUTES: readonly string[] = [
  '/admin/placements',
  '/admin/placement_counters',
  '/admin/feedback',
  // ADR 0117: the coach ratings, read through gsi1 like the feedback list.
  '/admin/coach_ratings',
  '/admin/subscriptions/{lookup_id}',
  '/admin/data_requests/{lookup_id}',
  '/admin/rebuild_status',
  '/admin/audit',
  '/admin/proposals',
  '/admin/moderated_beans',
  // ADR 0083 point j: every editorial list, drafts included.
  '/admin/lists',
  '/admin/thresholds',
  // The draft picture preview of the Tutorials page (ADR 0092 point 5, M10-T20): the function reads `tutorial/*` only.
  '/admin/photos/{photo_id}',
  // The operator-only shelf statistics (ADR 0086 point 2): read behind the stage switch, off by default.
  '/admin/shelf_stats',
  // ADR 0118: the list of all coffees and the curated makers and entries of the screen "Coffees".
  '/admin/coffees',
  '/admin/curated_makers',
  '/admin/curated_entries',
  // ADR 0069: the contributors' submissions, the label photos' review queue and the accounts with the contributor role.
  '/admin/contributions',
  '/admin/unverified_beans',
  '/admin/contributors',
  '/admin/contributors/{contributor_code}',
  // ADR 0121 point 5: the deals of the last Awin scan.
  '/admin/deals',
];

export interface AdminLimits {
  readonly throttleRate: number;
  readonly throttleBurst: number;
  readonly concurrency: number;
}

/** One to a few admins: far below the app's caps. The concurrency cap bounds a flood. */
export const ADMIN_LIMITS: Readonly<Record<StageName, AdminLimits>> = {
  dev: { throttleRate: 5, throttleBurst: 10, concurrency: 2 },
  prod: { throttleRate: 10, throttleBurst: 20, concurrency: 3 },
};

/** Stack output names with the ids the admin page and the deploy notes need. */
export const OPERATOR_OUTPUTS = {
  poolId: 'OperatorUserPoolId',
  clientId: 'OperatorClientId',
  domain: 'OperatorHostedDomain',
  apiUrl: 'AdminApiUrl',
} as const;

export interface CupmarkAdminProps {
  readonly stage: StageName;
  readonly data: CupmarkData;
}

export class CupmarkAdmin extends Construct {
  public readonly userPool: cognito.UserPool;
  public readonly domain: cognito.UserPoolDomain;
  public readonly client: cognito.UserPoolClient;
  public readonly group: cognito.CfnUserPoolGroup;
  public readonly readFunction: lambda.Function;
  /** The shop capture routes (ADR 0088, M11-T10). */
  public readonly capture: CupmarkAdminCapture;
  /** The tutorial routes (ADR 0092, M10-T18). */
  public readonly tutorials: CupmarkAdminTutorials;
  /** The Highlight pool routes (ADR 0095, M7-T146). */
  public readonly highlight: CupmarkAdminHighlight;
  /** The confirmed write routes (ADR 0048). */
  public readonly write: CupmarkAdminWrite;
  public readonly httpApi: apigwv2.HttpApi;
  public readonly stage: apigwv2.HttpStage;
  public readonly site: CupmarkAdminSite;

  public constructor(scope: Construct, id: string, props: CupmarkAdminProps) {
    super(scope, id);
    const { stage, data } = props;
    const limits = ADMIN_LIMITS[stage];

    this.userPool = new cognito.UserPool(this, 'UserPool', {
      userPoolName: operatorPoolName(stage),
      // The Lite plan: no advanced security (priced per user), no Plus.
      featurePlan: cognito.FeaturePlan.LITE,
      // Admin-created users only: no sign-up form, no invitation e-mail or SMS.
      selfSignUpEnabled: false,
      signInAliases: { username: true },
      autoVerify: { email: false, phone: false },
      accountRecovery: cognito.AccountRecovery.NONE,
      // TOTP required for everyone (ADR 0048 point 2); SMS is never enabled.
      mfa: cognito.Mfa.REQUIRED,
      mfaSecondFactor: { otp: true, sms: false },
      passwordPolicy: {
        minLength: 14,
        requireLowercase: true,
        requireUppercase: true,
        requireDigits: true,
        requireSymbols: true,
        tempPasswordValidity: Duration.days(1),
      },
      signInCaseSensitive: false,
      deletionProtection: true,
      removalPolicy: RemovalPolicy.RETAIN,
    });

    this.domain = this.userPool.addDomain('Domain', {
      cognitoDomain: { domainPrefix: operatorDomainPrefix(stage) },
    });

    this.group = new cognito.CfnUserPoolGroup(this, 'AdminsGroup', {
      userPoolId: this.userPool.userPoolId,
      groupName: ADMIN_GROUP_NAME,
      description: 'Cupmark admins (ADR 0060 addendum); changed only by the owner or a named deputy',
    });

    // The page's hosting (M4-T39). It does not depend on the API; the client's return
    // addresses and the API's CORS depend on it.
    this.site = new CupmarkAdminSite(this, 'Site', {
      stage,
      data,
      cognitoDomainPrefix: operatorDomainPrefix(stage),
    });

    this.client = this.userPool.addClient('Client', {
      userPoolClientName: `${NAME_PREFIX}${stage}-operator-web`,
      // A page cannot keep a secret; PKCE protects the authorization code (ADR 0048).
      generateSecret: false,
      authFlows: { userPassword: false, userSrp: false, custom: false, adminUserPassword: false, user: false },
      oAuth: {
        flows: { authorizationCodeGrant: true, implicitCodeGrant: false, clientCredentials: false },
        scopes: [cognito.OAuthScope.OPENID],
        callbackUrls: [this.site.siteUrl],
        logoutUrls: [this.site.siteUrl],
      },
      supportedIdentityProviders: [cognito.UserPoolClientIdentityProvider.COGNITO],
      accessTokenValidity: ACCESS_TOKEN_VALIDITY,
      idTokenValidity: ID_TOKEN_VALIDITY,
      refreshTokenValidity: Duration.hours(12),
      preventUserExistenceErrors: true,
      enableTokenRevocation: true,
    });

    const tableArn = data.table.tableArn;
    this.readFunction = cupmarkFunction(this, {
      stage,
      part: 'admin-read',
      id: 'AdminRead',
      description: 'Cupmark admin read routes (contracts/admin.openapi.yaml)',
      memorySize: 256,
      timeout: Duration.seconds(10),
      concurrency: limits.concurrency,
      environment: {
        TABLE_NAME: data.table.tableName,
        OPERATOR_CLIENT_ID: this.client.userPoolClientId,
        PHOTO_BUCKET: data.photoBucket.bucketName,
        [SHELF_STATS_SWITCH_ENV]: shelfStatsSwitchParameter(stage),
      },
      statements: [
        new iam.PolicyStatement({
          sid: 'Table',
          actions: [...ADMIN_READ_TABLE_ACTIONS],
          resources: [tableArn],
          // M19-T31: only the partitions this function reads (the other roles follow later, role by role).
          conditions: { 'ForAllValues:StringLike': { 'dynamodb:LeadingKeys': [...ADMIN_READ_LEADING_KEYS] } },
        }),
        // The operator previews a draft tutorial photo through GET /admin/photos/{photo_id} (ADR 0092 point 5): read one
        // object of the tutorial prefix. No list, no write, no delete.
        new iam.PolicyStatement({
          sid: 'TutorialPhotos',
          actions: [...ADMIN_READ_PHOTO_ACTIONS],
          resources: [data.photoBucket.arnForObjects(`${TUTORIAL_PHOTO_PREFIX}*`)],
        }),
        // The photos an admin reviews (GET /admin/photos/{photo_id}): a submission's and an unverified bean's label photos.
        new iam.PolicyStatement({
          sid: 'ReviewPhotos',
          actions: [...ADMIN_READ_PHOTO_ACTIONS],
          resources: [CONTRIBUTION_PHOTO_PREFIX, LABEL_PHOTO_PREFIX].map((p) => data.photoBucket.arnForObjects(`${p}*`)),
        }),
        // The pictures of the coffee list (ADR 0118 point 11): curated pictures, Open Food Facts copies and the capture fallback,
        // all of which every user of the app may fetch.
        new iam.PolicyStatement({
          sid: 'CataloguePictures',
          actions: [...ADMIN_READ_PHOTO_ACTIONS],
          resources: [data.photoBucket.arnForObjects(`${CATALOGUE_IMAGE_PREFIX}*`)],
        }),
        // ADR 0086: the statistics items of the one admin-only partition, read only (Query and GetItem, no Scan).
        new iam.PolicyStatement({
          sid: 'ShelfStatsRead',
          actions: [...SHELF_STATS_READ_ACTIONS],
          resources: [tableArn],
          conditions: { 'ForAllValues:StringLike': { 'dynamodb:LeadingKeys': [...SHELF_STATS_LEADING_KEYS] } },
        }),
        // The one SSM exception of this role: a read of the shelf statistics switch, by its exact ARN.
        shelfStatsSwitchReadStatement(this, stage),
        // The index is the review queue of every kind (feedback, unverified beans, contributions, photos); it is unconditional
        // because this role legitimately reads each of those partitions.
        new iam.PolicyStatement({
          sid: 'FeedbackIndex',
          actions: [...ADMIN_READ_INDEX_ACTIONS],
          resources: [`${tableArn}/index/${REVIEW_QUEUE_INDEX.indexName}`],
        }),
      ],
    });

    const authorizer = new HttpUserPoolAuthorizer('OperatorCognito', this.userPool, {
      authorizerName: `${NAME_PREFIX}${stage}-operator-cognito`,
      userPoolClients: [this.client],
      identitySource: ['$request.header.Authorization'],
    });

    this.httpApi = new apigwv2.HttpApi(this, 'HttpApi', {
      apiName: `${NAME_PREFIX}${stage}-admin-api`,
      description: `Cupmark ${stage} admin API (operator pool only)`,
      // The Lambda routes on `rawPath`, so the stage is `$default` as for the app's API.
      createDefaultStage: false,
      // CORS names exactly the page's origin (ADR 0048 point 5): no other origin, no wildcard.
      corsPreflight: {
        allowOrigins: [this.site.siteOrigin],
        allowMethods: [
          apigwv2.CorsHttpMethod.GET,
          apigwv2.CorsHttpMethod.POST,
          apigwv2.CorsHttpMethod.PUT,
          apigwv2.CorsHttpMethod.DELETE,
          apigwv2.CorsHttpMethod.OPTIONS,
        ],
        allowHeaders: ['authorization', 'content-type', 'accept'],
        maxAge: Duration.hours(1),
      },
    });

    this.stage = new apigwv2.HttpStage(this, 'DefaultStage', {
      httpApi: this.httpApi,
      stageName: '$default',
      autoDeploy: true,
      throttle: { rateLimit: limits.throttleRate, burstLimit: limits.throttleBurst },
    });

    const integration = new HttpLambdaIntegration('AdminReadIntegration', this.readFunction, {
      payloadFormatVersion: apigwv2.PayloadFormatVersion.VERSION_2_0,
    });
    for (const path of ADMIN_READ_ROUTES) {
      new apigwv2.HttpRoute(this, `Route GET ${path}`, {
        httpApi: this.httpApi,
        routeKey: apigwv2.HttpRouteKey.with(path, apigwv2.HttpMethod.GET),
        integration,
        authorizer,
      });
    }

    this.capture = new CupmarkAdminCapture(this, 'Capture', {
      stage,
      data,
      httpApi: this.httpApi,
      authorizer,
      operatorClientId: this.client.userPoolClientId,
      concurrency: limits.concurrency,
    });

    this.tutorials = new CupmarkAdminTutorials(this, 'Tutorials', {
      stage,
      data,
      httpApi: this.httpApi,
      authorizer,
      operatorClientId: this.client.userPoolClientId,
      concurrency: limits.concurrency,
    });

    this.highlight = new CupmarkAdminHighlight(this, 'Highlight', {
      stage,
      data,
      httpApi: this.httpApi,
      authorizer,
      operatorClientId: this.client.userPoolClientId,
      concurrency: limits.concurrency,
    });

    this.write = new CupmarkAdminWrite(this, 'Write', {
      stage,
      data,
      httpApi: this.httpApi,
      authorizer,
      operatorClientId: this.client.userPoolClientId,
      concurrency: limits.concurrency,
    });

    // The page uploads a photo straight to the photo bucket with a presigned POST (ADR 0088
    // point 4), which needs POST in a CORS rule for the page's origin: this one origin, this
    // one method, nothing else.
    data.photoBucket.addCorsRule({
      allowedOrigins: [this.site.siteOrigin],
      allowedMethods: [s3.HttpMethods.POST],
      maxAge: 3600,
    });

    const out = (name: string, value: string, description: string): void => {
      new CfnOutput(this, name, { value, description }).overrideLogicalId(name);
    };
    out(OPERATOR_OUTPUTS.poolId, this.userPool.userPoolId, 'Cognito user pool id of the admins');
    out(OPERATOR_OUTPUTS.clientId, this.client.userPoolClientId, 'Cognito client id of the admin page (also OPERATOR_CLIENT_ID)');
    out(
      OPERATOR_OUTPUTS.domain,
      `https://${operatorDomainPrefix(stage)}.auth.${REGION}.amazoncognito.com`,
      'Cognito hosted sign-in domain of the admins',
    );
    out(OPERATOR_OUTPUTS.apiUrl, this.httpApi.apiEndpoint, 'Admin HTTP API base URL ($default stage)');
  }
}
