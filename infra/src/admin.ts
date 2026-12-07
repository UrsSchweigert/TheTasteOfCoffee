// The admin side of a stage (ADR 0048 point 2, ADR 0051, ADR 0060 addendum; M4-T38):
// a user pool of its own for the admins, one app client, and a separate HTTP API with
// its own JWT authorizer that accepts only that pool's tokens, in front of the admin
// read Lambda (M4-T36). The app's pool, API and functions are not touched: an app token
// has the wrong issuer and the wrong audience here, and an admin token has them wrong
// there. No CloudFront, bucket or CORS yet (M4-T39).
//
// Who is an admin: whoever exists in this pool. Sign-up is off, so only the owner or a
// deputy (who hold `cognito-idp:AdminCreateUser` on this pool; not granted to any
// Cupmark role) can add a user, and every user needs TOTP. The group `admins` lists the
// same people; the authorizer cannot check a group (an HTTP API JWT authorizer checks
// issuer, audience, expiry and scopes only), so the pool is the gate and the group is a
// second label that the backend may check (docs/05, Admin read routes).

import { CfnOutput, Duration, RemovalPolicy, Stack } from 'aws-cdk-lib';
import { AccessLogFormat } from 'aws-cdk-lib/aws-apigateway';
import * as apigwv2 from 'aws-cdk-lib/aws-apigatewayv2';
import { HttpUserPoolAuthorizer } from 'aws-cdk-lib/aws-apigatewayv2-authorizers';
import { HttpLambdaIntegration } from 'aws-cdk-lib/aws-apigatewayv2-integrations';
import * as cognito from 'aws-cdk-lib/aws-cognito';
import * as iam from 'aws-cdk-lib/aws-iam';
import type * as lambda from 'aws-cdk-lib/aws-lambda';
import * as logs from 'aws-cdk-lib/aws-logs';
import { Construct } from 'constructs';
import { NAME_PREFIX, REGION } from './config.ts';
import type { StageName } from './config.ts';
import type { CupmarkData } from './data.ts';
import { REVIEW_QUEUE_INDEX } from './data.ts';
import { cupmarkFunction, LOG_RETENTION } from './functions.ts';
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

/**
 * Where the hosted sign-in sends the admin page back to. A placeholder that no page
 * serves: the page's address is known only when M4-T39 creates its hosting, which
 * replaces these two values.
 */
export const ADMIN_CALLBACK_URL = 'https://localhost/admin/callback';
export const ADMIN_SIGN_OUT_URL = 'https://localhost/admin/';

/** Exactly the DynamoDB actions of backend/src/repository/admin-repository.ts (reads only). */
export const ADMIN_READ_TABLE_ACTIONS = ['dynamodb:GetItem', 'dynamodb:Query'] as const;
export const ADMIN_READ_INDEX_ACTIONS = ['dynamodb:Query'] as const;

/**
 * The GET routes of contracts/admin.openapi.yaml 0.4.0 that backend/src/admin/read-api.ts
 * serves. The admin test fails if one is missing from the contract; the contract's other
 * operations (writes, M4-T37; brands, roasters, curated and contributors, M7 and M8) get
 * their routes with their own tasks.
 */
export const ADMIN_READ_ROUTES: readonly string[] = [
  '/admin/placements',
  '/admin/placement_counters',
  '/admin/feedback',
  '/admin/subscriptions/{lookup_id}',
  '/admin/data_requests/{lookup_id}',
  '/admin/rebuild_status',
  '/admin/audit',
  '/admin/proposals',
  '/admin/moderated_beans',
  '/admin/thresholds',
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

/** Access log line: no source IP, no user agent, no query string, no token. */
export const ADMIN_ACCESS_LOG_FORMAT = JSON.stringify({
  requestId: '$context.requestId',
  requestTime: '$context.requestTime',
  routeKey: '$context.routeKey',
  status: '$context.status',
  responseLatency: '$context.responseLatency',
  integrationStatus: '$context.integrationStatus',
  authorizerError: '$context.authorizer.error',
});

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
  public readonly httpApi: apigwv2.HttpApi;
  public readonly stage: apigwv2.HttpStage;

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

    this.client = this.userPool.addClient('Client', {
      userPoolClientName: `${NAME_PREFIX}${stage}-operator-web`,
      // A page cannot keep a secret; PKCE protects the authorization code (ADR 0048).
      generateSecret: false,
      authFlows: { userPassword: false, userSrp: false, custom: false, adminUserPassword: false, user: false },
      oAuth: {
        flows: { authorizationCodeGrant: true, implicitCodeGrant: false, clientCredentials: false },
        scopes: [cognito.OAuthScope.OPENID],
        callbackUrls: [ADMIN_CALLBACK_URL],
        logoutUrls: [ADMIN_SIGN_OUT_URL],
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
      },
      statements: [
        new iam.PolicyStatement({ sid: 'Table', actions: [...ADMIN_READ_TABLE_ACTIONS], resources: [tableArn] }),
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
    });

    const accessLogs = new logs.LogGroup(this, 'AccessLogs', {
      logGroupName: `/cupmark/${stage}/admin-api-access`,
      retention: LOG_RETENTION,
      removalPolicy: RemovalPolicy.DESTROY,
    });
    this.stage = new apigwv2.HttpStage(this, 'DefaultStage', {
      httpApi: this.httpApi,
      stageName: '$default',
      autoDeploy: true,
      throttle: { rateLimit: limits.throttleRate, burstLimit: limits.throttleBurst },
      accessLogSettings: {
        destination: new apigwv2.LogGroupLogDestination(accessLogs),
        format: AccessLogFormat.custom(ADMIN_ACCESS_LOG_FORMAT),
      },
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
    void Stack.of(this);
  }
}
