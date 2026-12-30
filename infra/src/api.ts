// The API of a stage (docs/05-system-design.md, Components): an API Gateway HTTP API
// with the built-in Cognito JWT authorizer and stage throttling, and the two Lambda
// functions behind it (`api` and `health`). Each function has its own role with only
// the permissions it uses, a reserved concurrency cap and a 14-day log group.
//
// The functions run outside any VPC, so the API function reaches its two outbound
// services over HTTPS through Lambda's own internet access: Open Food Facts
// (world.openfoodfacts.org, images.openfoodfacts.org) and, for the pick flow,
// CoffeeDB (www.coffeedb.pro; ADR 0067). No VPC, no NAT gateway, no fixed fee. The
// hosts are fixed in the backend's code; nothing here restricts egress.

import { Annotations, CfnOutput, Duration, Stack } from 'aws-cdk-lib';
import * as apigwv2 from 'aws-cdk-lib/aws-apigatewayv2';
import { HttpUserPoolAuthorizer } from 'aws-cdk-lib/aws-apigatewayv2-authorizers';
import { HttpLambdaIntegration } from 'aws-cdk-lib/aws-apigatewayv2-integrations';
import type * as cognito from 'aws-cdk-lib/aws-cognito';
import * as iam from 'aws-cdk-lib/aws-iam';
import type * as lambda from 'aws-cdk-lib/aws-lambda';
import { Construct } from 'constructs';
import { offersSwitchParameter } from './awin-scan.ts';
import { NAME_PREFIX, STAGE_SETTINGS, WRITE_RATE_LIMIT } from './config.ts';
import type { StageName } from './config.ts';
import type { CupmarkData } from './data.ts';
import { CONTRIBUTION_PHOTO_PREFIX, DEAL_PICTURE_PREFIX, DELETION_LOG_PREFIX, LABEL_PHOTO_PREFIX, OPERATOR_UPLOAD_PREFIX, REVIEW_QUEUE_INDEX, UPLOAD_PHOTO_PREFIX } from './data.ts';
import { COACH_LIMITS, COACH_SWITCH_ENV, coachFunction, coachSwitchParameter, createCoachSwitch } from './coach.ts';
import { cupmarkFunction } from './functions.ts';
import { APPLE_SIGN_IN, APP_BUNDLE_ID, applePrivateKeyParameter } from './identity.ts';
import { createShelfStatsSwitch } from './shelf-stats.ts';
import { SHARING_SWITCH_ENV, createSharingSwitch, sharingSwitchParameter, sharingSwitchReadStatement } from './sharing.ts';
import { createTutorialsSwitch, tutorialsReadFunction } from './tutorials.ts';
import { API_ROUTES, GO_ROUTE, NOTIFICATIONS_ROUTE, routeKey } from './routes.ts';
import type { RouteTarget } from './routes.ts';

const COACH_EXPLANATIONS_ROUTE = 'POST /coach/explanations';
const COACH_STATUS_ROUTE = 'GET /coach/status';
const COACH_SHOP_ROUTE = 'POST /coach/shop_explanations';
const COACH_BREW_ROUTE = 'POST /coach/brew_steps';

/** Prefix of every object the API may read and write in the photo bucket (ADR 0011). */
export const CATALOGUE_IMAGE_PREFIX = 'catalogue/';

/** Parameter Store SecureString with the cursor HMAC key (ADR 0013). */
export function cursorKeyParameter(stage: StageName): string {
  return `/cupmark/${stage}/cursor-key`;
}

/**
 * The CoffeeDB switch (ADR 0067 point 4): a standard parameter the owner sets by hand;
 * lookups are on only while it is exactly `on`. CDK never creates it, so a deploy never
 * turns the switch on or off (M7-T25).
 */
export function coffeeDbSwitchParameter(stage: StageName): string {
  return `/cupmark/${stage}/coffeedb-enabled`;
}

/**
 * The "New today" switch (ADR 0073, M7-T101): a standard parameter the lead sets by hand;
 * the daily coffees are on only while it is exactly `on`. CDK never creates it.
 */
export function coffeeDbDailySwitchParameter(stage: StageName): string {
  return `/cupmark/${stage}/coffeedb-daily-enabled`;
}

/**
 * The pictures switch (ADR 0072 addendum): a standard parameter the owner or lead sets by
 * hand; pictures are on only while it is exactly `on`. CDK never creates it (M7-T104).
 */
export function picturesSwitchParameter(stage: StageName): string {
  return `/cupmark/${stage}/pictures-enabled`;
}

/**
 * The descriptions switch (ADR 0076): a standard parameter the owner or lead sets by hand;
 * the roaster's description is served only while it is exactly `on`. CDK never creates it
 * (M7-T117).
 */
export function descriptionsSwitchParameter(stage: StageName): string {
  return `/cupmark/${stage}/descriptions-enabled`;
}

/**
 * The capture pictures switch (ADR 0088 addendum 2 point 5, M11-T29): a standard parameter the
 * lead sets by hand; the fallback picture of a captured bag is served only while it is exactly
 * `on`, and off when missing. CDK never creates it, so a deploy never turns it on.
 */
export function capturePicturesSwitchParameter(stage: StageName): string {
  return `/cupmark/${stage}/capture-pictures-enabled`;
}

/**
 * The CoffeeDB API key (ADR 0053 point 4, as ADR 0013): a SecureString with the
 * AWS-managed `aws/ssm` key, which the owner creates by hand. CDK never creates it.
 */
export function coffeeDbKeyParameter(stage: StageName): string {
  return `/cupmark/${stage}/coffeedb-api-key`;
}

/**
 * Exactly the DynamoDB actions the repository (backend/src/repository/) uses.
 * Transactions need no action of their own: TransactWriteItems is authorised per
 * contained Put, Update, Delete and ConditionCheck. BatchWriteItem is account
 * deletion's (ADR 0017): it deletes the `USER#<sub>` partition in pages of 25.
 */
export const API_TABLE_ACTIONS = [
  // BatchGetItem: the curated revisions of a shelf entry's beans (M8-T8, curatedRevisions); missing until M7-T156: every shelf read and shelf write answered 500 (AccessDeniedException) from 2026-12-10.
  'dynamodb:BatchGetItem',
  'dynamodb:BatchWriteItem',
  'dynamodb:ConditionCheckItem',
  'dynamodb:DeleteItem',
  'dynamodb:GetItem',
  'dynamodb:PutItem',
  'dynamodb:Query',
  'dynamodb:UpdateItem',
] as const;
/** The picture function (ADR 0090) reads the way back and counts the daily cap in one transaction with the tombstone check: no put, no delete. */
export const PICTURES_TABLE_ACTIONS = ['dynamodb:ConditionCheckItem', 'dynamodb:UpdateItem'] as const;
/**
 * The picture function's reads (ADR 0093 points 2.3 and 14, M12-T58): GetItem only, and only on partitions it needs. The profile
 * is `USER#<sub>` / `PROFILE` (the entitlement of the caller, read on every picture request); the way back from a picture id is
 * `CDB#PICTURE#<id>` / `META`. IAM cannot limit by sort key, so the condition names the partitions: `USER#*` (the caller's own
 * partition, as far as IAM allows) and `CDB#PICTURE#*`. No Query, no Scan, no write here.
 */
export const PICTURES_READ_ACTIONS = ['dynamodb:GetItem'] as const;
export const PICTURES_READ_LEADING_KEYS = ['USER#*', 'CDB#PICTURE#*'] as const;
/** On the review-queue index only reads. */
export const API_INDEX_ACTIONS = ['dynamodb:Query'] as const;

/**
 * Account deletion (ADR 0017) and a contributor's withdrawal (ADR 0069 point 8) remove every version of the user's photos
 * under `labels/`, `uploads/` and `contributions/`, and nowhere else. These are the only photo prefixes the API may list
 * versions of or delete in.
 */
export const ACCOUNT_DELETION_PHOTO_PREFIXES = [LABEL_PHOTO_PREFIX, UPLOAD_PHOTO_PREFIX, CONTRIBUTION_PHOTO_PREFIX] as const;
/** The only Cognito action the API may call, on the stage pool only (ADR 0017). */
export const API_COGNITO_ACTIONS = ['cognito-idp:AdminDeleteUser'] as const;

/** The picture function (ADR 0090): memory in MB and timeout in seconds. API Gateway cuts an integration at 30 s. */
export const PICTURES_MEMORY_MB = 1024;
export const PICTURES_TIMEOUT_S = 20;

export interface StageLimits {
  /** HTTP API stage throttling: steady requests per second, and burst. */
  readonly throttleRate: number;
  readonly throttleBurst: number;
  /** Reserved concurrency caps (free; they bound the cost of a request flood). */
  readonly apiConcurrency: number;
  readonly healthConcurrency: number;
  /** The picture function (M7-T109, ADR 0090). */
  readonly picturesConcurrency: number;
  /** The tutorials read function (M10-T18, ADR 0092). */
  readonly tutorialsConcurrency: number;
}

/**
 * docs/06 assumes 60 calls per active user a month: 10,000 users are about 0.25
 * requests per second on average. These caps leave ample room and bound a flood.
 */
export const STAGE_LIMITS: Readonly<Record<StageName, StageLimits>> = {
  dev: { throttleRate: 10, throttleBurst: 20, apiConcurrency: 5, healthConcurrency: 1, picturesConcurrency: 5, tutorialsConcurrency: 2 },
  prod: { throttleRate: 25, throttleBurst: 50, apiConcurrency: 10, healthConcurrency: 2, picturesConcurrency: 10, tutorialsConcurrency: 3 },
};

/**
 * The stack output with the API's base URL. Its logical id is pinned, because the deploy
 * workflow's smoke test and scripts/smoke/ read it by this key (M1-T7).
 */
export const API_URL_OUTPUT = 'ApiUrl';

/**
 * Open Food Facts settings of the API function (ADR 0019), from context. Both are
 * validated in app.ts with the backend's own rules; a missing one is left out of the
 * environment, and the backend then answers uncached lookups with 503 (contact) or uses
 * its default cap of 50.
 */
export interface OpenFoodFactsSettings {
  /** `OFF_CONTACT`: the operator mailbox for the User-Agent. */
  readonly contact?: string | undefined;
  /** `OFF_LOOKUP_CAP`: fetches per user and UTC day, as a decimal string. */
  readonly lookupCap?: string | undefined;
}

/**
 * Optional M4 settings of the API function, from context (validated in app.ts with the
 * backend's own rules). A missing one is left out of the environment and the backend
 * default applies. APPLE_ENVIRONMENTS is not here: it is fixed per stage (STAGE_SETTINGS).
 */
export interface BackendSettings {
  /** `SUBSCRIPTION_PRODUCTS`: `<apple product id>=<plan>,...` (default: placeholder ids). */
  readonly subscriptionProducts?: string | undefined;
  /** `PLACEMENT_DAILY_CAP`: placement events per user and UTC day, decimal string. */
  readonly placementDailyCap?: string | undefined;
  /** `FEEDBACK_DAILY_LIMIT`: feedback messages per user and UTC day, decimal string. */
  readonly feedbackDailyLimit?: string | undefined;
}

export interface CupmarkApiProps {
  readonly stage: StageName;
  readonly data: CupmarkData;
  readonly userPool: cognito.IUserPool;
  readonly appClient: cognito.IUserPoolClient;
  readonly openFoodFacts: OpenFoodFactsSettings;
  readonly backend?: BackendSettings;
}

/**
 * Route-level throttle of the unauthenticated App Store notifications route. It
 * overrides the stage default for that route only; Apple sends one call per
 * subscription event, so this is far above real traffic and well below the stage
 * default. Every other route, POST /subscription/transactions included, is covered by
 * the stage's default throttle (STAGE_LIMITS).
 */
export const NOTIFICATION_THROTTLE: Readonly<Record<StageName, { rate: number; burst: number }>> = {
  dev: { rate: 2, burst: 5 },
  prod: { rate: 5, burst: 10 },
};


/**
 * Route-level throttle of the public redirect of the deals, its only limit besides the function's
 * reserved concurrency (no WAF): a person taps a deal now and then.
 */
export const GO_THROTTLE: Readonly<Record<StageName, { rate: number; burst: number }>> = {
  dev: { rate: 2, burst: 5 },
  prod: { rate: 5, burst: 10 },
};

export class CupmarkApi extends Construct {
  public readonly httpApi: apigwv2.HttpApi;
  public readonly stage: apigwv2.HttpStage;
  public readonly apiFunction: lambda.Function;
  public readonly healthFunction: lambda.Function;
  /** The picture function: GET /catalogue_pictures/{image_id} only (M7-T109, ADR 0090). */
  public readonly picturesFunction: lambda.Function;
  /** The tutorials read function: GET /tutorials and GET /tutorial_pictures/{picture_id} only (M10-T18, ADR 0092). */
  public readonly tutorialsFunction: lambda.Function;
  /** The AI coach: POST /coach/explanations, GET /coach/status, POST /coach/shop_explanations and POST /coach/brew_steps only; the one function with the model permission (ADR 0078). */
  public readonly coachFunction: lambda.Function;

  public constructor(scope: Construct, id: string, props: CupmarkApiProps) {
    super(scope, id);
    const { stage, data } = props;
    const limits = STAGE_LIMITS[stage];
    const stack = Stack.of(this);
    const backend = props.backend ?? {};

    const parameterArn = (name: string): string =>
      stack.formatArn({
        service: 'ssm',
        resource: 'parameter',
        // formatArn adds the slash; the parameter name starts with one.
        resourceName: name.slice(1),
      });
    const cursorKeyArn = parameterArn(cursorKeyParameter(stage));

    this.apiFunction = cupmarkFunction(this, {
      stage,
      part: 'api',
      id: 'Api',
      description: 'Cupmark API (contracts/openapi.yaml)',
      memorySize: 256,
      timeout: Duration.seconds(10),
      concurrency: limits.apiConcurrency,
      environment: {
        TABLE_NAME: data.table.tableName,
        CURSOR_KEY_PARAMETER: cursorKeyParameter(stage),
        // ADR 0067: the names only; the owner sets both values by hand.
        COFFEEDB_SWITCH_PARAMETER: coffeeDbSwitchParameter(stage),
        COFFEEDB_KEY_PARAMETER: coffeeDbKeyParameter(stage),
        // ADR 0073 (M7-T101): the name of the daily coffees switch; the lead sets the value.
        COFFEEDB_DAILY_SWITCH_PARAMETER: coffeeDbDailySwitchParameter(stage),
        // ADR 0072 addendum (M7-T93, M7-T104): the picture copy bucket and its switch name.
        PICTURES_BUCKET: data.picturesBucket.bucketName,
        PICTURES_SWITCH_PARAMETER: picturesSwitchParameter(stage),
        // ADR 0076 (M7-T117): the name of the roaster's description switch.
        DESCRIPTIONS_SWITCH_PARAMETER: descriptionsSwitchParameter(stage),
        // ADR 0102 point 8: the name of the sharing switch (created off below); the value is never in code.
        [SHARING_SWITCH_ENV]: sharingSwitchParameter(stage),
        // ADR 0117: POST /coach/ratings is closed unless the coach switch is on.
        [COACH_SWITCH_ENV]: coachSwitchParameter(stage),
        // ADR 0088 addendum 2 (M11-T29): the name of the capture pictures switch.
        CAPTURE_PICTURES_SWITCH_PARAMETER: capturePicturesSwitchParameter(stage),
        // The backend stores and serves catalogue images under `catalogue/` (ADR 0011),
        // signs label photo uploads to `uploads/` and writes stripped ones to `labels/`
        // (ADR 0016).
        PHOTO_BUCKET: data.photoBucket.bucketName,
        // Account deletion (ADR 0017): the log entry goes to this bucket, then the
        // Cognito user is deleted from this pool.
        DELETION_LOG_BUCKET: data.deletionLogBucket.bucketName,
        USER_POOL_ID: props.userPool.userPoolId,
        // ADR 0119: account deletion revokes Sign in with Apple. Ids and the key's parameter name, no secret.
        APPLE_TEAM_ID: APPLE_SIGN_IN.teamId,
        APPLE_KEY_ID: APPLE_SIGN_IN.keyId,
        APPLE_CLIENT_ID: APP_BUNDLE_ID,
        APPLE_KEY_PARAMETER: applePrivateKeyParameter(stage),
        // ADR 0046: the App Store environments the stage accepts (fixed per stage).
        APPLE_ENVIRONMENTS: STAGE_SETTINGS[stage].appleEnvironments,
        // Owner 2026-12-11 (ADR 0072 addendum): dev only; prod sets nothing, so the default 200 applies.
        ...(STAGE_SETTINGS[stage].pictureDailyCap === undefined ? {} : { PICTURE_DAILY_CAP: STAGE_SETTINGS[stage].pictureDailyCap }),
        // ADR 0095 addendum (M7-T156): the look reports' daily cap; the route is served by this function only (routes.ts).
        ...(STAGE_SETTINGS[stage].lookReportDailyCap === undefined ? {} : { LOOK_REPORT_DAILY_CAP: STAGE_SETTINGS[stage].lookReportDailyCap }),
        // ADR 0073 point 3.6 (M7-T156): the source calls a day of the job; only the API function reads CoffeeDB.
        ...(STAGE_SETTINGS[stage].dailyJobCallCap === undefined ? {} : { DAILY_JOB_CALL_CAP: STAGE_SETTINGS[stage].dailyJobCallCap }),
        // ADR 0093 point 14 (M12-T58): the shared CoffeeDB source calls per UTC hour; only this function runs the lookup.
        ...(STAGE_SETTINGS[stage].coffeeDbHourlyBudget === undefined ? {} : { COFFEEDB_HOURLY_BUDGET: String(STAGE_SETTINGS[stage].coffeeDbHourlyBudget) }),
        // ADR 0121: the offers switch (set by hand), the shop hosts /go may lead to, and the daily counter cap.
        OFFERS_SWITCH_PARAMETER: offersSwitchParameter(stage),
        AWIN_MERCHANTS: JSON.stringify(STAGE_SETTINGS[stage].awin.merchants),
        GO_DAILY_CAP: STAGE_SETTINGS[stage].awin.goDailyCap,
        // M19-T28: the per-user write rate limit; the backend counts only when ENABLED is exactly `true`.
        WRITE_RATE_LIMIT_ENABLED: String(WRITE_RATE_LIMIT[stage].enabled),
        WRITE_RATE_LIMIT_PER_MINUTE: String(WRITE_RATE_LIMIT[stage].perMinute),
        // ADR 0103 (M19-T77): where the API writes a brew; `v1` until the migration steps turn `v2` on. Reads always use both layouts.
        BREW_KEY_LAYOUT: STAGE_SETTINGS[stage].brewKeyLayout ?? 'v1',
        ...(backend.subscriptionProducts === undefined ? {} : { SUBSCRIPTION_PRODUCTS: backend.subscriptionProducts }),
        ...(backend.placementDailyCap === undefined ? {} : { PLACEMENT_DAILY_CAP: backend.placementDailyCap }),
        ...(backend.feedbackDailyLimit === undefined ? {} : { FEEDBACK_DAILY_LIMIT: backend.feedbackDailyLimit }),
        // ADR 0019: from context, kept out of the repository; only when given.
        ...(props.openFoodFacts.contact === undefined ? {} : { OFF_CONTACT: props.openFoodFacts.contact }),
        ...(props.openFoodFacts.lookupCap === undefined ? {} : { OFF_LOOKUP_CAP: props.openFoodFacts.lookupCap }),
      },
      statements: [
        new iam.PolicyStatement({
          sid: 'Table',
          actions: [...API_TABLE_ACTIONS],
          resources: [data.table.tableArn],
        }),
        new iam.PolicyStatement({
          sid: 'ReviewQueueIndex',
          actions: [...API_INDEX_ACTIONS],
          resources: [`${data.table.tableArn}/index/${REVIEW_QUEUE_INDEX.indexName}`],
        }),
        new iam.PolicyStatement({
          sid: 'CursorKey',
          actions: ['ssm:GetParameter'],
          resources: [cursorKeyArn],
        }),
        // ADR 0067: the switch and the key, exactly these two. Decryption of the key uses
        // the AWS-managed `aws/ssm` key, which needs no grant (as for the cursor key).
        new iam.PolicyStatement({
          sid: 'CoffeeDbParameters',
          actions: ['ssm:GetParameter'],
          resources: [parameterArn(coffeeDbSwitchParameter(stage)), parameterArn(coffeeDbKeyParameter(stage))],
        }),
        new iam.PolicyStatement({
          sid: 'CoffeeDbDailySwitch',
          actions: ['ssm:GetParameter'],
          resources: [parameterArn(coffeeDbDailySwitchParameter(stage))],
        }),
        new iam.PolicyStatement({
          sid: 'PicturesSwitch',
          actions: ['ssm:GetParameter'],
          resources: [parameterArn(picturesSwitchParameter(stage))],
        }),
        new iam.PolicyStatement({
          sid: 'DescriptionsSwitch',
          actions: ['ssm:GetParameter'],
          resources: [parameterArn(descriptionsSwitchParameter(stage))],
        }),
        sharingSwitchReadStatement(this, stage),
        // ADR 0121: the offers switch. The deal list and the counters are in the table statement above.
        new iam.PolicyStatement({
          sid: 'OffersSwitch',
          actions: ['ssm:GetParameter'],
          resources: [parameterArn(offersSwitchParameter(stage))],
        }),
        // ADR 0117: the coach switch, a read of exactly this parameter (the rating route).
        new iam.PolicyStatement({
          sid: 'CoachSwitch',
          actions: ['ssm:GetParameter'],
          resources: [parameterArn(coachSwitchParameter(stage))],
        }),
        new iam.PolicyStatement({
          sid: 'CapturePicturesSwitch',
          actions: ['ssm:GetParameter'],
          resources: [parameterArn(capturePicturesSwitchParameter(stage))],
        }),
        // Read and write the copies, nothing else: no list, no delete (the lifecycle expires them).
        new iam.PolicyStatement({
          sid: 'CataloguePictures',
          actions: ['s3:GetObject', 's3:PutObject'],
          resources: [data.picturesBucket.arnForObjects('*')],
        }),
        new iam.PolicyStatement({
          sid: 'CatalogueImages',
          actions: ['s3:GetObject', 's3:PutObject'],
          resources: [data.photoBucket.arnForObjects(`${CATALOGUE_IMAGE_PREFIX}*`)],
        }),
        // ADR 0016. PutObject authorises the presigned POST the API signs; GetObject lets
        // the completion call read the raw upload. No delete: a lifecycle rule removes it.
        new iam.PolicyStatement({
          sid: 'LabelPhotoUploads',
          actions: ['s3:GetObject', 's3:PutObject'],
          resources: [data.photoBucket.arnForObjects(`${UPLOAD_PHOTO_PREFIX}*`)],
        }),
        // ADR 0088 point 4: raw operator shop photos wait under `uploads/operator/` for about
        // two days. The grants on `uploads/*` above (and the account deletion below) cannot
        // exclude a prefix, so an explicit Deny takes it away from this role (M11-T10).
        new iam.PolicyStatement({
          sid: 'DenyOperatorRawUploads',
          effect: iam.Effect.DENY,
          actions: ['s3:DeleteObject', 's3:DeleteObjectVersion', 's3:GetObject', 's3:PutObject'],
          resources: [data.photoBucket.arnForObjects(`${OPERATOR_UPLOAD_PREFIX}*`)],
        }),
        // The stripped photo. Write only: the operator's tooling reads it, not the API.
        new iam.PolicyStatement({
          sid: 'LabelPhotos',
          actions: ['s3:PutObject'],
          resources: [data.photoBucket.arnForObjects(`${LABEL_PHOTO_PREFIX}*`)],
        }),
        // The stripped photo of a contributor's submission (ADR 0069 point 6). Write only, as for label photos.
        new iam.PolicyStatement({
          sid: 'ContributionPhotos',
          actions: ['s3:PutObject'],
          resources: [data.photoBucket.arnForObjects(`${CONTRIBUTION_PHOTO_PREFIX}*`)],
        }),
        // ADR 0122 point 3: the stored copy of a bag's picture, read only; the scan function writes them.
        new iam.PolicyStatement({
          sid: 'DealPictures',
          actions: ['s3:GetObject'],
          resources: [data.photoBucket.arnForObjects(`${DEAL_PICTURE_PREFIX}*`)],
        }),
        // Account deletion (ADR 0017). Every version and delete marker of the user's
        // photos goes, so only these prefixes; catalogue/ and verified/ are not the
        // user's data.
        new iam.PolicyStatement({
          sid: 'AccountDeletionPhotos',
          actions: ['s3:DeleteObject', 's3:DeleteObjectVersion'],
          resources: ACCOUNT_DELETION_PHOTO_PREFIXES.map((p) => data.photoBucket.arnForObjects(`${p}*`)),
        }),
        // ListObjectVersions with the exact key as prefix, to find the version ids.
        new iam.PolicyStatement({
          sid: 'AccountDeletionPhotoVersions',
          actions: ['s3:ListBucketVersions'],
          resources: [data.photoBucket.bucketArn],
          conditions: { StringLike: { 's3:prefix': ACCOUNT_DELETION_PHOTO_PREFIXES.map((p) => `${p}*`) } },
        }),
        // Write only: reading the log is for the operator's restore procedure (M5).
        new iam.PolicyStatement({
          sid: 'DeletionLog',
          actions: ['s3:PutObject'],
          resources: [data.deletionLogBucket.arnForObjects(`${DELETION_LOG_PREFIX}*`)],
        }),
        // ADR 0119: the Apple `.p8` key, read at account deletion only; decrypted with the
        // AWS-managed `aws/ssm` key, which needs no grant.
        new iam.PolicyStatement({
          sid: 'AccountDeletionAppleKey',
          actions: ['ssm:GetParameter'],
          resources: [parameterArn(applePrivateKeyParameter(stage))],
        }),
        new iam.PolicyStatement({
          sid: 'AccountDeletionUser',
          actions: [...API_COGNITO_ACTIONS],
          resources: [props.userPool.userPoolArn],
        }),
      ],
    });

    // M7-T109, ADR 0090: the picture tile work has its own function so that a CoffeeDB picture of any
    // realistic size (up to 200 megapixels, 50 MiB) gets its tile with sharp, while the API function stays
    // at 256 MB. It costs only on a cache miss (a copy is kept a day). 1024 MB: a 100-megapixel decode
    // measured 130 to 380 MB, and the CPU share follows the memory. 20 s: the fetch has 8 s, the rest is the
    // tile and the keep. Its role has what the picture route reads and writes and nothing else.
    this.picturesFunction = cupmarkFunction(this, {
      stage,
      part: 'pictures',
      id: 'Pictures',
      description: 'Cupmark picture tiles of CoffeeDB pictures (ADR 0072, ADR 0090)',
      memorySize: PICTURES_MEMORY_MB,
      timeout: Duration.seconds(PICTURES_TIMEOUT_S),
      concurrency: limits.picturesConcurrency,
      environment: {
        TABLE_NAME: data.table.tableName,
        PICTURES_BUCKET: data.picturesBucket.bucketName,
        PICTURES_SWITCH_PARAMETER: picturesSwitchParameter(stage),
        ...(STAGE_SETTINGS[stage].pictureDailyCap === undefined ? {} : { PICTURE_DAILY_CAP: STAGE_SETTINGS[stage].pictureDailyCap }),
      },
      statements: [
        new iam.PolicyStatement({
          sid: 'Table',
          actions: [...PICTURES_TABLE_ACTIONS],
          resources: [data.table.tableArn],
        }),
        new iam.PolicyStatement({
          sid: 'TableRead',
          actions: [...PICTURES_READ_ACTIONS],
          resources: [data.table.tableArn],
          conditions: { 'ForAllValues:StringLike': { 'dynamodb:LeadingKeys': [...PICTURES_READ_LEADING_KEYS] } },
        }),
        new iam.PolicyStatement({
          sid: 'PicturesSwitch',
          actions: ['ssm:GetParameter'],
          resources: [parameterArn(picturesSwitchParameter(stage))],
        }),
        new iam.PolicyStatement({
          sid: 'CataloguePictures',
          actions: ['s3:GetObject', 's3:PutObject'],
          resources: [data.picturesBucket.arnForObjects('*')],
        }),
      ],
    });

    this.tutorialsFunction = tutorialsReadFunction(this, { stage, data, concurrency: limits.tutorialsConcurrency });
    // The switch is created off in every stage; both tutorial functions may read it (tutorials.ts).
    createTutorialsSwitch(this, stage);
    // The sharing switch (ADR 0102): created off in every stage; the API function and the nightly rebuild read it (sharing.ts).
    createSharingSwitch(this, stage);
    // The shelf statistics switch (ADR 0086): created off in every stage; the nightly job and the admin read function read it (shelf-stats.ts).
    createShelfStatsSwitch(this, stage);
    // The coach switch (ADR 0078): created off in every stage; the coach function reads it (coach.ts).
    createCoachSwitch(this, stage);
    this.coachFunction = coachFunction(this, { stage, data });

    this.healthFunction = cupmarkFunction(this, {
      stage,
      part: 'health',
      id: 'Health',
      description: 'Cupmark health check (ADR 0007)',
      memorySize: 128,
      timeout: Duration.seconds(3),
      concurrency: limits.healthConcurrency,
      environment: {},
      statements: [],
    });

    const authorizer = new HttpUserPoolAuthorizer('Cognito', props.userPool, {
      authorizerName: `${NAME_PREFIX}${stage}-cognito`,
      userPoolClients: [props.appClient],
      identitySource: ['$request.header.Authorization'],
    });

    this.httpApi = new apigwv2.HttpApi(this, 'HttpApi', {
      apiName: `${NAME_PREFIX}${stage}-api`,
      description: `Cupmark ${stage} API`,
      // The API Lambda routes on `rawPath`, so the stage must be `$default` (ADR 0013).
      createDefaultStage: false,
    });
    this.stage = new apigwv2.HttpStage(this, 'DefaultStage', {
      httpApi: this.httpApi,
      stageName: '$default',
      autoDeploy: true,
      throttle: { rateLimit: limits.throttleRate, burstLimit: limits.throttleBurst },
    });

    // Route-level throttle for the one route without a token (an escape hatch: the
    // HttpStage construct only sets the stage default).
    const cfnStage = this.stage.node.defaultChild as apigwv2.CfnStage;
    cfnStage.routeSettings = {
      [NOTIFICATIONS_ROUTE]: {
        ThrottlingRateLimit: NOTIFICATION_THROTTLE[stage].rate,
        ThrottlingBurstLimit: NOTIFICATION_THROTTLE[stage].burst,
      },
      [GO_ROUTE]: { ThrottlingRateLimit: GO_THROTTLE[stage].rate, ThrottlingBurstLimit: GO_THROTTLE[stage].burst },
      // The coach routes: a low throttle of their own (each answer costs money; a person is held to one request in 10 seconds anyway).
      [COACH_EXPLANATIONS_ROUTE]: { ThrottlingRateLimit: COACH_LIMITS[stage].routeRate, ThrottlingBurstLimit: COACH_LIMITS[stage].routeBurst },
      [COACH_STATUS_ROUTE]: { ThrottlingRateLimit: COACH_LIMITS[stage].routeRate, ThrottlingBurstLimit: COACH_LIMITS[stage].routeBurst },
      [COACH_SHOP_ROUTE]: { ThrottlingRateLimit: COACH_LIMITS[stage].routeRate, ThrottlingBurstLimit: COACH_LIMITS[stage].routeBurst },
      [COACH_BREW_ROUTE]: { ThrottlingRateLimit: COACH_LIMITS[stage].routeRate, ThrottlingBurstLimit: COACH_LIMITS[stage].routeBurst },
    };

    const integrations: Record<RouteTarget, HttpLambdaIntegration> = {
      // One invoke permission for the whole API, not one per route: a function's resource policy holds at most 20 KB,
      // which about 50 route statements fill. The source is still this API and nothing else.
      api: new HttpLambdaIntegration('ApiIntegration', this.apiFunction, {
        payloadFormatVersion: apigwv2.PayloadFormatVersion.VERSION_2_0,
        scopePermissionToRoute: false,
      }),
      pictures: new HttpLambdaIntegration('PicturesIntegration', this.picturesFunction, {
        payloadFormatVersion: apigwv2.PayloadFormatVersion.VERSION_2_0,
      }),
      tutorials: new HttpLambdaIntegration('TutorialsIntegration', this.tutorialsFunction, {
        payloadFormatVersion: apigwv2.PayloadFormatVersion.VERSION_2_0,
      }),
      coach: new HttpLambdaIntegration('CoachIntegration', this.coachFunction, {
        payloadFormatVersion: apigwv2.PayloadFormatVersion.VERSION_2_0,
      }),
      health: new HttpLambdaIntegration('HealthIntegration', this.healthFunction, {
        payloadFormatVersion: apigwv2.PayloadFormatVersion.VERSION_2_0,
      }),
    };

    const routeResources: apigwv2.HttpRoute[] = [];
    let notificationsRoute: apigwv2.HttpRoute | undefined;
    for (const route of API_ROUTES) {
      const created = new apigwv2.HttpRoute(this, `Route ${routeKey(route)}`, {
        httpApi: this.httpApi,
        routeKey: apigwv2.HttpRouteKey.with(route.path, apigwv2.HttpMethod[route.method]),
        integration: integrations[route.target],
        authorizer: route.auth === 'jwt' ? authorizer : new apigwv2.HttpNoneAuthorizer(),
      });
      if (routeKey(route) === NOTIFICATIONS_ROUTE) notificationsRoute = created;
      if (route.target === 'coach' || routeKey(route) === GO_ROUTE) routeResources.push(created);
    }
    // RouteSettings name a route by key: the route must exist before the stage settings.
    if (notificationsRoute === undefined) throw new Error(`${NOTIFICATIONS_ROUTE} must be a route`);
    cfnStage.addResourceDependency(notificationsRoute.node.defaultChild as apigwv2.CfnRoute);
    for (const created of routeResources) cfnStage.addResourceDependency(created.node.defaultChild as apigwv2.CfnRoute);

    const apiUrl = new CfnOutput(this, 'ApiUrl', { value: this.httpApi.apiEndpoint, description: 'HTTP API base URL ($default stage)' });
    apiUrl.overrideLogicalId(API_URL_OUTPUT);

    if (props.openFoodFacts.contact === undefined) {
      Annotations.of(this).addWarningV2(
        'cupmark:offContactMissing',
        'Not for deploy: no -c cupmark:offContact, so the API function has no OFF_CONTACT and uncached Open Food Facts lookups answer 503. Deploys run through the deploy workflow (ADR 0019).',
      );
    }
  }
}
