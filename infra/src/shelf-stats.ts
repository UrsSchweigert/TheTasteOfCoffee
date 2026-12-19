// The shelf statistics switch (ADR 0086 point 6): one standard parameter, created `off` in every
// stage. While it is not exactly `on` the nightly job computes nothing and deletes the stored
// statistics items, and the admin route answers "not enabled". Only the nightly job and the
// admin read function may read it, each by its exact ARN with `ssm:GetParameter`. Turning it on
// is a human act, after the lawyer check and the owner's go; a deploy never rewrites a value
// changed by hand because the template value does not change.

import { Stack } from 'aws-cdk-lib';
import * as iam from 'aws-cdk-lib/aws-iam';
import * as ssm from 'aws-cdk-lib/aws-ssm';
import type { Construct } from 'constructs';
import type { StageName } from './config.ts';

export const SHELF_STATS_SWITCH_OFF_VALUE = 'off';
/** The environment variable that holds the parameter's name (never its value). */
export const SHELF_STATS_SWITCH_ENV = 'SHELF_STATS_SWITCH_PARAMETER';

/**
 * The partition key of the statistics items: one fixed admin-only partition, one item per coffee
 * under the sort key `BEAN#<bean_id>`. No user id, no shelf entry id. The admin read function
 * pages through it with Query (it has no Scan); the nightly job finds the items with the Scan it
 * already has. No app route has a statement for this prefix.
 */
export const SHELF_STATS_PARTITION = 'ADMIN#SHELFSTATS';
/** The `dynamodb:LeadingKeys` pattern for the statistics partition. */
export const SHELF_STATS_LEADING_KEYS = [`${SHELF_STATS_PARTITION}*`] as const;
/** What the admin read function may do with the statistics items: read, nothing else. */
export const SHELF_STATS_READ_ACTIONS = ['dynamodb:GetItem', 'dynamodb:Query'] as const;
/** What the nightly job may do with them: replace the set (write) or remove it (switch off). */
export const SHELF_STATS_WRITE_ACTIONS = ['dynamodb:BatchWriteItem', 'dynamodb:DeleteItem', 'dynamodb:PutItem'] as const;

export function shelfStatsSwitchParameter(stage: StageName): string {
  return `/cupmark/${stage}/shelf-stats-enabled`;
}

/** The switch parameter: standard tier, created off in every stage (never a SecureString: it is not a secret). */
export function createShelfStatsSwitch(scope: Construct, stage: StageName): ssm.StringParameter {
  return new ssm.StringParameter(scope, 'ShelfStatsSwitch', {
    parameterName: shelfStatsSwitchParameter(stage),
    stringValue: SHELF_STATS_SWITCH_OFF_VALUE,
    tier: ssm.ParameterTier.STANDARD,
    description: 'Cupmark shelf statistics switch (ADR 0086 point 6): the operator statistics run only while the value is exactly "on"',
  });
}

/** One read of this one parameter, no other SSM action. */
export function shelfStatsSwitchReadStatement(scope: Construct, stage: StageName): iam.PolicyStatement {
  return new iam.PolicyStatement({
    sid: 'ShelfStatsSwitch',
    actions: ['ssm:GetParameter'],
    resources: [
      Stack.of(scope).formatArn({
        service: 'ssm',
        resource: 'parameter',
        resourceName: shelfStatsSwitchParameter(stage).slice(1),
      }),
    ],
  });
}
