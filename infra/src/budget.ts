// The monthly cost budget (M19-T11): one AWS Budget `cupmark-<stage>-monthly`, notifying the stage's
// alerts topic (src/nightly.ts) when the actual cost reaches 10, 25 and 50 USD. Present only while
// `failureAlarms.enabled` is on (the topic exists only then). Notification only: no budget action,
// no e-mail address in the template (the owner subscribes to the topic by hand, invariant 8).
// The first two budgets of an account are free; this one adds no fixed monthly fee (invariant 5).
// It looks at the cost tagged `project=cupmark` and `stage=<stage>` (cost allocation tags, which the
// owner must activate in the Billing console; M19-T12).

import { Aws } from 'aws-cdk-lib';
import * as budgets from 'aws-cdk-lib/aws-budgets';
import * as iam from 'aws-cdk-lib/aws-iam';
import type * as sns from 'aws-cdk-lib/aws-sns';
import { Construct } from 'constructs';
import { BUDGET_LIMIT_USD, BUDGET_NOTIFICATION_STEPS_USD, NAME_PREFIX, PROJECT_TAG_KEY, PROJECT_TAG_VALUE } from './config.ts';
import type { StageName } from './config.ts';

export function budgetName(stage: StageName): string {
  return `${NAME_PREFIX}${stage}-monthly`;
}

export interface CupmarkBudgetProps {
  readonly stage: StageName;
  readonly topic: sns.Topic;
}

export class CupmarkBudget extends Construct {
  public readonly budget: budgets.CfnBudget;

  public constructor(scope: Construct, id: string, props: CupmarkBudgetProps) {
    super(scope, id);
    const { stage, topic } = props;

    topic.addToResourcePolicy(
      new iam.PolicyStatement({
        sid: 'BudgetsOfThisAccountMayPublish',
        effect: iam.Effect.ALLOW,
        principals: [new iam.ServicePrincipal('budgets.amazonaws.com')],
        actions: ['sns:Publish'],
        resources: [topic.topicArn],
        conditions: {
          StringEquals: { 'aws:SourceAccount': Aws.ACCOUNT_ID },
          ArnLike: { 'aws:SourceArn': `arn:${Aws.PARTITION}:budgets::${Aws.ACCOUNT_ID}:budget/${budgetName(stage)}` },
        },
      }),
    );

    this.budget = new budgets.CfnBudget(this, 'Budget', {
      budget: {
        budgetName: budgetName(stage),
        budgetType: 'COST',
        timeUnit: 'MONTHLY',
        budgetLimit: { amount: BUDGET_LIMIT_USD, unit: 'USD' },
        // Both tags must match (`and`). The key form of a user tag in a budget filter is confirmed on the dev deploy (M19-T12).
        filterExpression: {
          and: [
            { tags: { key: PROJECT_TAG_KEY, values: [PROJECT_TAG_VALUE] } },
            { tags: { key: 'stage', values: [stage] } },
          ],
        },
      },
      notificationsWithSubscribers: BUDGET_NOTIFICATION_STEPS_USD.map((threshold) => ({
        notification: {
          notificationType: 'ACTUAL',
          comparisonOperator: 'GREATER_THAN',
          thresholdType: 'ABSOLUTE_VALUE',
          threshold,
        },
        subscribers: [{ subscriptionType: 'SNS', address: topic.topicArn }],
      })),
    });
  }
}
