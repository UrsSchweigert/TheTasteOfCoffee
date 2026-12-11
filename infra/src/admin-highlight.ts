// The Highlight pool routes of the admin API (ADR 0095, M7-T146): one Lambda
// `cupmark-<stage>-admin-highlight` with its own role, behind the operator authorizer and
// nowhere else. It reads and writes the flag items of the one table; no bucket, no
// parameter, no index.

import { Duration } from 'aws-cdk-lib';
import * as apigwv2 from 'aws-cdk-lib/aws-apigatewayv2';
import type { HttpUserPoolAuthorizer } from 'aws-cdk-lib/aws-apigatewayv2-authorizers';
import { HttpLambdaIntegration } from 'aws-cdk-lib/aws-apigatewayv2-integrations';
import * as iam from 'aws-cdk-lib/aws-iam';
import type * as lambda from 'aws-cdk-lib/aws-lambda';
import { Construct } from 'constructs';
import type { StageName } from './config.ts';
import type { CupmarkData } from './data.ts';
import { cupmarkFunction } from './functions.ts';

/** Flags `CDB#HIGHLIGHT` / `COFFEE#<id>`: list (query), read the coffee's name (get), set (put, update). */
export const ADMIN_HIGHLIGHT_TABLE_ACTIONS = ['dynamodb:GetItem', 'dynamodb:PutItem', 'dynamodb:Query', 'dynamodb:UpdateItem'] as const;

export interface HighlightAdminRoute {
  readonly method: 'GET' | 'PUT';
  readonly path: string;
}

/** test/admin-highlight.test.ts fails if one is missing from contracts/admin.openapi.yaml. */
export const HIGHLIGHT_ADMIN_ROUTES: readonly HighlightAdminRoute[] = [
  { method: 'GET', path: '/admin/highlight_pool' },
  { method: 'PUT', path: '/admin/highlight_pool/{coffee_id}' },
];

export interface CupmarkAdminHighlightProps {
  readonly stage: StageName;
  readonly data: CupmarkData;
  readonly httpApi: apigwv2.HttpApi;
  readonly authorizer: HttpUserPoolAuthorizer;
  readonly operatorClientId: string;
  readonly concurrency: number;
}

export class CupmarkAdminHighlight extends Construct {
  public readonly highlightFunction: lambda.Function;

  public constructor(scope: Construct, id: string, props: CupmarkAdminHighlightProps) {
    super(scope, id);
    this.highlightFunction = cupmarkFunction(this, {
      stage: props.stage,
      part: 'admin-highlight',
      id: 'AdminHighlight',
      description: 'Cupmark admin Highlight pool routes (ADR 0095)',
      memorySize: 256,
      timeout: Duration.seconds(10),
      concurrency: props.concurrency,
      environment: {
        TABLE_NAME: props.data.table.tableName,
        OPERATOR_CLIENT_ID: props.operatorClientId,
      },
      statements: [
        new iam.PolicyStatement({
          sid: 'Table',
          actions: [...ADMIN_HIGHLIGHT_TABLE_ACTIONS],
          resources: [props.data.table.tableArn],
        }),
      ],
    });
    const integration = new HttpLambdaIntegration('AdminHighlightIntegration', this.highlightFunction, {
      payloadFormatVersion: apigwv2.PayloadFormatVersion.VERSION_2_0,
    });
    for (const route of HIGHLIGHT_ADMIN_ROUTES) {
      new apigwv2.HttpRoute(this, `Route ${route.method} ${route.path}`, {
        httpApi: props.httpApi,
        routeKey: apigwv2.HttpRouteKey.with(route.path, apigwv2.HttpMethod[route.method]),
        integration,
        authorizer: props.authorizer,
      });
    }
  }
}
