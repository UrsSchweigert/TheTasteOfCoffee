// The daily Awin scan (ADR 0121 points 1 and 4, ADR 0122). One Lambda reads the offers switch,
// then the Awin token, asks Awin for the running offers and replaces the one deal list item; then
// it reads the feed key and the product feed, keeps the bag list and copies the bags' pictures. An
// EventBridge Scheduler schedule in the stage's jobs group starts it once a day; same shape as
// the daily Highlight job (src/highlight-daily.ts). Its errors alarm comes from the operational
// alarms, which cover every function of the stage (src/alarms.ts).
//
// The three parameters are set by hand and only named here: the stack creates none. No other
// role may read the token or the feed key.

import { Aws, Duration, Stack } from 'aws-cdk-lib';
import * as iam from 'aws-cdk-lib/aws-iam';
import type * as lambda from 'aws-cdk-lib/aws-lambda';
import * as scheduler from 'aws-cdk-lib/aws-scheduler';
import { Construct } from 'constructs';
import {
  AWIN_SCAN_MEMORY_MB,
  AWIN_SCAN_SCHEDULE,
  AWIN_SCAN_TIMEOUT_SECONDS,
  NAME_PREFIX,
  NIGHTLY_FLEXIBLE_WINDOW_MINUTES,
  NIGHTLY_MAX_RETRY_ATTEMPTS,
  NIGHTLY_SCHEDULE_TIMEZONE,
} from './config.ts';
import type { StageName, StageSettings } from './config.ts';
import { DEAL_PICTURE_PREFIX } from './data.ts';
import type { CupmarkData } from './data.ts';
import { jobsGroupName } from './export.ts';
import { cupmarkFunction, functionName } from './functions.ts';

/** The reads of the removals and the last bags, and the whole-item writes of the two lists. No delete. */
export const AWIN_SCAN_TABLE_ACTIONS = ['dynamodb:GetItem', 'dynamodb:PutItem'] as const;
/** The copies of the bag pictures: written and deleted, never read or listed. */
export const AWIN_SCAN_PICTURE_ACTIONS = ['s3:PutObject', 's3:DeleteObject'] as const;
/** The partition of the deal list (backend/src/repository/keys.ts). IAM cannot limit by sort key. */
export const AWIN_DEAL_LEADING_KEYS = ['AWIN_DEALS'] as const;

/** The offers switch: a standard parameter set by hand; offers are on only while it is exactly `on`. */
export function offersSwitchParameter(stage: StageName): string {
  return `/cupmark/${stage}/offers-enabled`;
}

/** The Awin API token: a SecureString with the AWS-managed `aws/ssm` key, set by hand. */
export function awinTokenParameter(stage: StageName): string {
  return `/cupmark/${stage}/awin-api-token`;
}

/** The product feed key (ADR 0122 point 9): a SecureString like the token, set by hand. */
export function awinFeedKeyParameter(stage: StageName): string {
  return `/cupmark/${stage}/awin-feed-key`;
}

export function awinScanScheduleName(stage: StageName): string {
  return `${NAME_PREFIX}${stage}-awin-scan`;
}

export interface CupmarkAwinScanProps {
  readonly stage: StageName;
  readonly data: CupmarkData;
  readonly jobsGroup: scheduler.CfnScheduleGroup;
  readonly settings: StageSettings;
}

export class CupmarkAwinScan extends Construct {
  public readonly function: lambda.Function;
  public readonly schedulerRole: iam.Role;
  public readonly schedule: scheduler.CfnSchedule;

  public constructor(scope: Construct, id: string, props: CupmarkAwinScanProps) {
    super(scope, id);
    const { stage, data, settings } = props;
    const fnName = functionName(stage, 'awin-scan');
    const parameterArn = (name: string): string =>
      // formatArn adds the slash; the parameter name starts with one.
      Stack.of(this).formatArn({ service: 'ssm', resource: 'parameter', resourceName: name.slice(1) });

    this.function = cupmarkFunction(this, {
      stage,
      part: 'awin-scan',
      id: 'AwinScan',
      description: 'Daily Awin scan for the deals list (ADR 0121)',
      memorySize: AWIN_SCAN_MEMORY_MB,
      timeout: Duration.seconds(AWIN_SCAN_TIMEOUT_SECONDS),
      retryAttempts: 0,
      environment: {
        TABLE_NAME: data.table.tableName,
        OFFERS_SWITCH_PARAMETER: offersSwitchParameter(stage),
        AWIN_TOKEN_PARAMETER: awinTokenParameter(stage),
        AWIN_PUBLISHER_ID: settings.awin.publisherId,
        AWIN_MERCHANTS: JSON.stringify(settings.awin.merchants),
        AWIN_FEED_KEY_PARAMETER: awinFeedKeyParameter(stage),
        AWIN_FEED_ID: settings.awin.feedId,
        AWIN_PICTURE_HOSTS: JSON.stringify(settings.awin.pictureHosts),
        PHOTO_BUCKET: data.photoBucket.bucketName,
      },
      statements: [
        new iam.PolicyStatement({
          sid: 'Parameters',
          actions: ['ssm:GetParameter'],
          resources: [offersSwitchParameter(stage), awinTokenParameter(stage), awinFeedKeyParameter(stage)].map(parameterArn),
        }),
        new iam.PolicyStatement({
          sid: 'DealList',
          actions: [...AWIN_SCAN_TABLE_ACTIONS],
          resources: [data.table.tableArn],
          conditions: { 'ForAllValues:StringLike': { 'dynamodb:LeadingKeys': [...AWIN_DEAL_LEADING_KEYS] } },
        }),
        new iam.PolicyStatement({
          sid: 'DealPictures',
          actions: [...AWIN_SCAN_PICTURE_ACTIONS],
          resources: [data.photoBucket.arnForObjects(`${DEAL_PICTURE_PREFIX}*`)],
        }),
      ],
    });

    const roleName = `${NAME_PREFIX}${stage}-awin-scheduler`;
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
              sid: 'InvokeAwinScanFunction',
              actions: ['lambda:InvokeFunction'],
              resources: [this.function.functionArn],
            }),
          ],
        }),
      },
    });

    this.schedule = new scheduler.CfnSchedule(this, 'Schedule', {
      name: awinScanScheduleName(stage),
      description: 'Daily Awin scan (04:30 UTC)',
      groupName: jobsGroupName(stage),
      state: settings.awin.scanScheduleEnabled ? 'ENABLED' : 'DISABLED',
      scheduleExpression: AWIN_SCAN_SCHEDULE,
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
  }
}
