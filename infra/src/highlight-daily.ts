// The daily Highlight list job (ADR 0095, M7-T146). One Lambda writes one prepared list per
// country for the UTC day; an EventBridge Scheduler schedule in the stage's jobs group starts
// it shortly after 00:00 UTC. Same shape as the nightly job (src/nightly.ts): no reserved
// concurrency, one Scheduler retry, no queue. With `failureAlarms.enabled` one alarm on
// Lambda errors publishes to the stage's alerts topic (made by the nightly construct).

import { Aws, Duration } from 'aws-cdk-lib';
import * as cloudwatch from 'aws-cdk-lib/aws-cloudwatch';
import * as iam from 'aws-cdk-lib/aws-iam';
import type * as lambda from 'aws-cdk-lib/aws-lambda';
import * as scheduler from 'aws-cdk-lib/aws-scheduler';
import type * as sns from 'aws-cdk-lib/aws-sns';
import { Construct } from 'constructs';
import {
  ERRORS_ALARM_PERIOD_SECONDS,
  HIGHLIGHT_DAILY_MEMORY_MB,
  HIGHLIGHT_DAILY_SCHEDULE,
  HIGHLIGHT_DAILY_TIMEOUT_SECONDS,
  NAME_PREFIX,
  NIGHTLY_FLEXIBLE_WINDOW_MINUTES,
  NIGHTLY_MAX_RETRY_ATTEMPTS,
  NIGHTLY_SCHEDULE_TIMEZONE,
} from './config.ts';
import type { StageName, StageSettings } from './config.ts';
import type { CupmarkData } from './data.ts';
import { jobsGroupName } from './export.ts';
import { cupmarkFunction, functionName } from './functions.ts';

/** Reads the flags and the catalogue way-back items, writes the day's lists. No delete, no scan, no batch. */
export const HIGHLIGHT_DAILY_TABLE_ACTIONS = [
  'dynamodb:GetItem',
  'dynamodb:PutItem',
  'dynamodb:Query',
  'dynamodb:UpdateItem',
] as const;
/**
 * The dev wipe of the phones' good flags (M7-T153): DeleteItem only, on the same table, granted on the dev stage only (the
 * prod role has no delete at all). The statement is `TableWipe`; the job never deletes anything else.
 */
export const HIGHLIGHT_DAILY_WIPE_ACTIONS = ['dynamodb:DeleteItem'] as const;
/**
 * The delete may touch only the Highlight's keys: the flags (`CDB#HIGHLIGHT`), the day's lists (`CDB#HIGHLIGHTLIST#<scope>#<date>`)
 * and the day's index (`CDB#HIGHLIGHTDAY#<date>`). Every one starts with `CDB#HIGHLIGHT`; no cache, pick or user key does.
 */
export const HIGHLIGHT_DAILY_WIPE_LEADING_KEYS = ['CDB#HIGHLIGHT*'] as const;

export function highlightDailyScheduleName(stage: StageName): string {
  return `${NAME_PREFIX}${stage}-highlight-daily`;
}

export interface CupmarkHighlightDailyProps {
  readonly stage: StageName;
  readonly data: CupmarkData;
  readonly jobsGroup: scheduler.CfnScheduleGroup;
  readonly settings: StageSettings;
  /** Present only when `failureAlarms.enabled`. */
  readonly alertsTopic: sns.Topic | undefined;
}

export class CupmarkHighlightDaily extends Construct {
  public readonly function: lambda.Function;
  public readonly schedulerRole: iam.Role;
  public readonly schedule: scheduler.CfnSchedule;
  public readonly errorsAlarm: cloudwatch.CfnAlarm | undefined;

  public constructor(scope: Construct, id: string, props: CupmarkHighlightDailyProps) {
    super(scope, id);
    const { stage, data, settings } = props;
    const fnName = functionName(stage, 'highlight-daily');

    this.function = cupmarkFunction(this, {
      stage,
      part: 'highlight-daily',
      id: 'HighlightDaily',
      description: 'Daily Highlight lists per country (ADR 0095)',
      memorySize: HIGHLIGHT_DAILY_MEMORY_MB,
      timeout: Duration.seconds(HIGHLIGHT_DAILY_TIMEOUT_SECONDS),
      retryAttempts: 0,
      environment: { TABLE_NAME: data.table.tableName },
      statements: [
        new iam.PolicyStatement({
          sid: 'Table',
          actions: [...HIGHLIGHT_DAILY_TABLE_ACTIONS],
          resources: [data.table.tableArn],
        }),
        ...(stage === 'dev'
          ? [
              new iam.PolicyStatement({
                sid: 'TableWipe',
                actions: [...HIGHLIGHT_DAILY_WIPE_ACTIONS],
                resources: [data.table.tableArn],
                conditions: { 'ForAllValues:StringLike': { 'dynamodb:LeadingKeys': [...HIGHLIGHT_DAILY_WIPE_LEADING_KEYS] } },
              }),
            ]
          : []),
      ],
    });

    const roleName = `${NAME_PREFIX}${stage}-highlight-scheduler`;
    this.schedulerRole = new iam.Role(this, 'SchedulerRole', {
      roleName,
      description: `Lets the Scheduler invoke ${fnName}`,
      assumedBy: new iam.ServicePrincipal('scheduler.amazonaws.com', {
        conditions: { StringEquals: { 'aws:SourceAccount': Aws.ACCOUNT_ID } },
      }),
      inlinePolicies: {
        [roleName]: new iam.PolicyDocument({
          statements: [
            new iam.PolicyStatement({
              sid: 'InvokeHighlightFunction',
              actions: ['lambda:InvokeFunction'],
              resources: [this.function.functionArn],
            }),
          ],
        }),
      },
    });

    this.schedule = new scheduler.CfnSchedule(this, 'Schedule', {
      name: highlightDailyScheduleName(stage),
      description: 'Daily Highlight lists (00:10 UTC)',
      groupName: jobsGroupName(stage),
      state: settings.nightlyScheduleEnabled ? 'ENABLED' : 'DISABLED',
      scheduleExpression: HIGHLIGHT_DAILY_SCHEDULE,
      scheduleExpressionTimezone: NIGHTLY_SCHEDULE_TIMEZONE,
      flexibleTimeWindow: { mode: 'FLEXIBLE', maximumWindowInMinutes: NIGHTLY_FLEXIBLE_WINDOW_MINUTES },
      target: {
        arn: this.function.functionArn,
        roleArn: this.schedulerRole.roleArn,
        input: '{}',
        retryPolicy: { maximumRetryAttempts: NIGHTLY_MAX_RETRY_ATTEMPTS },
      },
    });
    this.schedule.node.addDependency(props.jobsGroup);
    this.schedule.node.addDependency(this.schedulerRole);

    if (props.alertsTopic !== undefined) {
      this.errorsAlarm = new cloudwatch.CfnAlarm(this, 'ErrorsAlarm', {
        alarmName: `${NAME_PREFIX}${stage}-highlight-daily-errors`,
        alarmDescription: 'The daily Highlight list run failed (ADR 0095)',
        namespace: 'AWS/Lambda',
        metricName: 'Errors',
        dimensions: [{ name: 'FunctionName', value: fnName }],
        statistic: 'Sum',
        period: ERRORS_ALARM_PERIOD_SECONDS,
        evaluationPeriods: 1,
        threshold: 1,
        comparisonOperator: 'GreaterThanOrEqualToThreshold',
        treatMissingData: 'notBreaching',
        alarmActions: [props.alertsTopic.topicArn],
      });
    }
  }
}
