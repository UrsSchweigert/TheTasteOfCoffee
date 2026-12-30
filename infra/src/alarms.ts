// Operational alarms (M19-T10). Present only while the stage flag `failureAlarms.enabled` is on:
// then, to the stage's alerts topic (src/nightly.ts), CloudWatch alarms watch
//   - each HTTP API (the app's and the admin one): 5xx responses, and 4xx responses, which is where
//     throttling (429) shows because an HTTP API has no 429 metric of its own;
//   - every Lambda function of the stage: `Errors` and `Throttles`, one alarm per function and metric,
//     found by walking the stack (a function added later is covered without editing this file);
//   - the capture analysis dead-letter queue: any message waiting;
//   - the coach's spend: the coach logs `spend_warning: true` once the month's spend reaches 80 percent of the global cap
//     (20 USD prod, 2 USD dev; backend/src/coach/limits.ts), a metric filter counts those lines and one alarm tells the topic.
//   - requests to the public redirect GET /go (ADR 0121): a metric filter counts the API function's log lines of that route
//     into one custom metric (about 0.30 USD a month in a month with a request, ESTIMATE), one alarm.
//   - a failed audit write (M4-T40e): the writer logs one line {operation: audit, status: FAILED}; one metric filter on the log group of each
//     function that builds the writer, all into ONE custom metric (about 0.30 USD a month, ESTIMATE; owner approved 2026-12-20), one alarm.
// A standard alarm is about 0.10 USD a month beyond the free 10 (ESTIMATE, docs/06); the coach's filter metric is a custom metric,
// billed (about 0.30 USD a month, ESTIMATE) only in the months it receives a data point, that is once the warning point is reached. Nothing here
// subscribes anyone: the owner does that by hand (invariant 8).

import { Token } from 'aws-cdk-lib';
import * as cloudwatch from 'aws-cdk-lib/aws-cloudwatch';
import type * as apigwv2 from 'aws-cdk-lib/aws-apigatewayv2';
import * as logs from 'aws-cdk-lib/aws-logs';
import * as lambda from 'aws-cdk-lib/aws-lambda';
import type * as sns from 'aws-cdk-lib/aws-sns';
import type * as sqs from 'aws-cdk-lib/aws-sqs';
import { Construct } from 'constructs';
import {
  API_4XX_ALARM_THRESHOLD,
  API_5XX_ALARM_THRESHOLD,
  DEAD_LETTER_ALARM_THRESHOLD,
  FUNCTION_ERRORS_ALARM_THRESHOLD,
  FUNCTION_THROTTLES_ALARM_THRESHOLD,
  GO_REQUESTS_ALARM_THRESHOLD,
  NAME_PREFIX,
  OPS_ALARM_PERIOD_SECONDS,
} from './config.ts';
import type { StageName } from './config.ts';

export interface CupmarkApiAlarmTarget {
  /** Part of the alarm name: `api` or `admin-api`. */
  readonly part: string;
  readonly httpApi: apigwv2.HttpApi;
  readonly stage: apigwv2.HttpStage;
}

export interface CupmarkOperationalAlarmsProps {
  readonly stage: StageName;
  readonly topic: sns.ITopic;
  /** The scope whose Lambda functions are all alarmed (the stage's stack). */
  readonly functionsScope: Construct;
  readonly apis: readonly CupmarkApiAlarmTarget[];
  readonly deadLetterQueue: sqs.IQueue;
  /** The coach function's log group: its `spend_warning` lines are counted. */
  readonly coachLogGroup: logs.ILogGroup;
  /** The API function's log group: its GET /go lines are counted. */
  readonly apiLogGroup: logs.ILogGroup;
  /**
   * The log groups of the functions whose handler builds an audit writer with `log` going to its own log group
   * (M4-T40e): one metric filter each, all into the one audit metric. `part` is the function's name part.
   */
  readonly auditLogGroups: readonly { readonly part: string; readonly logGroup: logs.ILogGroup }[];
}

/**
 * The metric of the coach's spend warning. A namespace of its own per stage: dev and prod share one AWS account and a custom
 * metric without a dimension would otherwise be counted from both (AWS/ is reserved).
 */
export function coachSpendMetric(stage: StageName): { readonly namespace: string; readonly name: string } {
  return { namespace: `Cupmark/${stage}/Coach`, name: 'SpendWarning' };
}
/**
 * A plain-text filter term, not a JSON selector: Lambda puts a timestamp, request id and level before the line, so a JSON
 * pattern may not match; the term is the exact text JSON.stringify makes of `spend_warning: true`.
 */
export const COACH_SPEND_FILTER_PATTERN = '"\\"spend_warning\\":true"';
/** One day: the alarm stays raised while the warning keeps coming and tells the topic once, not every 5 minutes. */
export const COACH_SPEND_ALARM_PERIOD_SECONDS = 86_400;

/** The metric of the requests to GET /go: one per stage, as the coach's. */
export function goRequestMetric(stage: StageName): { readonly namespace: string; readonly name: string } {
  return { namespace: `Cupmark/${stage}/Offers`, name: 'GoRequest' };
}
/** The API function's log line of the redirect names only the operation, the status and the request id. */
export const GO_REQUEST_FILTER_PATTERN = '"\\"operation\\":\\"goToPlacement\\""';

/**
 * The metric of a failed audit write (M4-T40e, ADR 0048 addendum): ONE custom metric for the stage, written by one filter per
 * function. Filters with the same namespace and name and no dimensions feed one metric, so it is billed once.
 */
export function auditFailureMetric(stage: StageName): { readonly namespace: string; readonly name: string } {
  return { namespace: `Cupmark/${stage}/Audit`, name: 'AuditWriteFailed' };
}
/**
 * Two plain-text terms, both needed (AND): the line is `{"operation":"audit","status":"FAILED",...}` from `auditFailureLine`
 * (backend/src/audit/writer.ts). Plain text, not a JSON selector, for the reason given at the coach pattern.
 */
export const AUDIT_FAILURE_FILTER_PATTERN = '"\\"operation\\":\\"audit\\"" "\\"status\\":\\"FAILED\\""';
/**
 * 5 minutes, not a day: a period over 1 hour is evaluated only about hourly and a day bucket clears at UTC midnight, but a lost audit
 * record should notify at once. Failures are rare, so one mail each is fine.
 */
export const AUDIT_FAILURE_ALARM_PERIOD_SECONDS = 300;

/** The functions of the Cupmark stage: the literal name of every `lambda.Function` under the scope that has a `cupmark-<stage>-` name. CDK's own helper functions have none. */
export function stageFunctionNames(scope: Construct, stage: StageName): string[] {
  const prefix = `${NAME_PREFIX}${stage}-`;
  return scope.node
    .findAll()
    .filter((c): c is lambda.Function => c instanceof lambda.Function)
    // `fn.functionName` is a reference token; the literal name is on the L1 resource.
    .map((f) => (f.node.defaultChild as lambda.CfnFunction).functionName)
    .filter((n): n is string => n !== undefined && !Token.isUnresolved(n) && n.startsWith(prefix));
}

export class CupmarkOperationalAlarms extends Construct {
  public readonly alarms: cloudwatch.CfnAlarm[] = [];

  public constructor(scope: Construct, id: string, props: CupmarkOperationalAlarmsProps) {
    super(scope, id);
    const { stage, topic } = props;
    const prefix = `${NAME_PREFIX}${stage}-`;

    for (const api of props.apis) {
      const dimensions = [
        { name: 'ApiId', value: api.httpApi.apiId },
        { name: 'Stage', value: api.stage.stageName },
      ];
      this.add(topic, `${api.part}-5xx`, `${prefix}${api.part}-5xx`, {
        description: `The ${api.part} answered ${String(API_5XX_ALARM_THRESHOLD)} or more 5xx in 5 minutes (M19-T10)`,
        namespace: 'AWS/ApiGateway',
        metricName: '5xx',
        dimensions,
        threshold: API_5XX_ALARM_THRESHOLD,
      });
      this.add(topic, `${api.part}-4xx`, `${prefix}${api.part}-4xx-throttling`, {
        description: `The ${api.part} answered ${String(API_4XX_ALARM_THRESHOLD)} or more 4xx in 5 minutes; throttled (429) requests count here (M19-T10)`,
        namespace: 'AWS/ApiGateway',
        metricName: '4xx',
        dimensions,
        threshold: API_4XX_ALARM_THRESHOLD,
      });
    }

    for (const fnName of stageFunctionNames(props.functionsScope, stage)) {
      const part = fnName.slice(prefix.length);
      const dimensions = [{ name: 'FunctionName', value: fnName }];
      this.add(topic, `${part}-errors`, `${prefix}fn-${part}-errors`, {
        description: `${fnName} had errors (M19-T10)`,
        namespace: 'AWS/Lambda',
        metricName: 'Errors',
        dimensions,
        threshold: FUNCTION_ERRORS_ALARM_THRESHOLD,
      });
      this.add(topic, `${part}-throttles`, `${prefix}fn-${part}-throttles`, {
        description: `${fnName} was throttled (M19-T10)`,
        namespace: 'AWS/Lambda',
        metricName: 'Throttles',
        dimensions,
        threshold: FUNCTION_THROTTLES_ALARM_THRESHOLD,
      });
    }

    this.add(topic, 'analysis-dlq', `${prefix}capture-analysis-dlq-depth`, {
      description: 'A message waits in the capture analysis dead-letter queue (M19-T10)',
      namespace: 'AWS/SQS',
      metricName: 'ApproximateNumberOfMessagesVisible',
      dimensions: [{ name: 'QueueName', value: props.deadLetterQueue.queueName }],
      // The deepest the queue was in 5 minutes: a Sum of a gauge would add up the samples.
      statistic: 'Maximum',
      threshold: DEAD_LETTER_ALARM_THRESHOLD + 1,
    });

    const metric = coachSpendMetric(stage);
    new logs.CfnMetricFilter(this, 'CoachSpendFilter', {
      filterName: `${prefix}coach-spend-warning`,
      logGroupName: props.coachLogGroup.logGroupName,
      // The request's log line carries spend_warning: true from 80 percent of the cap; it holds no user, prompt or answer.
      filterPattern: COACH_SPEND_FILTER_PATTERN,
      metricTransformations: [{ metricNamespace: metric.namespace, metricName: metric.name, metricValue: '1' }],
    });
    this.add(topic, 'coach-spend', `${prefix}coach-spend-80-percent`, {
      description: 'The coach spend of the month reached 80 percent of its global cap (ADR 0078 addendum section 2)',
      namespace: metric.namespace,
      metricName: metric.name,
      dimensions: [],
      threshold: 1,
      period: COACH_SPEND_ALARM_PERIOD_SECONDS,
    });

    const goMetric = goRequestMetric(stage);
    new logs.CfnMetricFilter(this, 'GoRequestFilter', {
      filterName: `${prefix}go-requests`,
      logGroupName: props.apiLogGroup.logGroupName,
      filterPattern: GO_REQUEST_FILTER_PATTERN,
      metricTransformations: [{ metricNamespace: goMetric.namespace, metricName: goMetric.name, metricValue: '1' }],
    });
    this.add(topic, 'go-requests', `${prefix}go-requests`, {
      description: `GET /go had ${String(GO_REQUESTS_ALARM_THRESHOLD)} or more requests in 5 minutes (ADR 0121)`,
      namespace: goMetric.namespace,
      metricName: goMetric.name,
      dimensions: [],
      threshold: GO_REQUESTS_ALARM_THRESHOLD,
    });

    const auditMetric = auditFailureMetric(stage);
    for (const { part, logGroup } of props.auditLogGroups) {
      new logs.CfnMetricFilter(this, `AuditFailureFilter-${part}`, {
        filterName: `${prefix}audit-write-failed-${part}`,
        logGroupName: logGroup.logGroupName,
        filterPattern: AUDIT_FAILURE_FILTER_PATTERN,
        metricTransformations: [{ metricNamespace: auditMetric.namespace, metricName: auditMetric.name, metricValue: '1' }],
      });
    }
    this.add(topic, 'audit-write-failed', `${prefix}audit-write-failed`, {
      description: 'An audit record could not be written (ADR 0048 addendum, M4-T40e); the action itself went through, the record is missing',
      namespace: auditMetric.namespace,
      metricName: auditMetric.name,
      dimensions: [],
      threshold: 1,
      period: AUDIT_FAILURE_ALARM_PERIOD_SECONDS,
    });
  }

  private add(
    topic: sns.ITopic,
    id: string,
    alarmName: string,
    spec: { description: string; namespace: string; metricName: string; dimensions: { name: string; value: string }[]; threshold: number; statistic?: string; period?: number },
  ): void {
    this.alarms.push(
      new cloudwatch.CfnAlarm(this, `Alarm-${id}`, {
        alarmName,
        alarmDescription: spec.description,
        namespace: spec.namespace,
        metricName: spec.metricName,
        dimensions: spec.dimensions,
        statistic: spec.statistic ?? 'Sum',
        period: spec.period ?? OPS_ALARM_PERIOD_SECONDS,
        evaluationPeriods: 1,
        threshold: spec.threshold,
        comparisonOperator: 'GreaterThanOrEqualToThreshold',
        treatMissingData: 'notBreaching',
        alarmActions: [topic.topicArn],
      }),
    );
  }
}
