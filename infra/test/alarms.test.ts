// M19-T10 and M19-T11: the operational alarms and the monthly budget. Both exist only while
// `failureAlarms.enabled` is on; the default config (off for dev and prod) creates none.
import { App } from 'aws-cdk-lib';
import { Template } from 'aws-cdk-lib/assertions';
import { describe, expect, it } from 'vitest';
import {
  API_4XX_ALARM_THRESHOLD,
  API_5XX_ALARM_THRESHOLD,
  BUDGET_LIMIT_USD,
  BUDGET_NOTIFICATION_STEPS_USD,
  STAGES,
  STAGE_SETTINGS,
} from '../src/config.ts';
import type { StageName } from '../src/config.ts';
import { checkApp, formatViolations } from '../src/guards.ts';
import { CupmarkStage } from '../src/stage.ts';
import { readCdkJson } from './helpers.ts';

type Json = Record<string, unknown>;
interface Resource {
  readonly Type: string;
  readonly Properties: Json;
}

function build(stage: StageName, enabled: boolean): { all: Record<string, Resource>; violations: string } {
  const app = new App({ analyticsReporting: false, context: readCdkJson().context });
  const settings = { ...STAGE_SETTINGS[stage], failureAlarms: { enabled } };
  const cupmarkStage = new CupmarkStage(app, { stage, settings });
  const all = (Template.fromStack(cupmarkStage.core).toJSON() as { Resources: Record<string, Resource> }).Resources;
  return { all, violations: formatViolations(checkApp(app)) };
}

const ofType = (all: Record<string, Resource>, type: string): Resource[] => Object.values(all).filter((r) => r.Type === type);
const opsAlarms = (all: Record<string, Resource>): Resource[] =>
  Object.entries(all)
    .filter(([id, r]) => r.Type === 'AWS::CloudWatch::Alarm' && id.includes('OperationalAlarms'))
    .map(([, r]) => r);

describe('the default config', () => {
  it('turns no alarm and no budget on, in either stage', () => {
    for (const stage of STAGES) expect(STAGE_SETTINGS[stage].failureAlarms.enabled).toBe(false);
    for (const stage of STAGES) {
      const { all } = build(stage, false);
      expect(ofType(all, 'AWS::CloudWatch::Alarm')).toEqual([]);
      expect(ofType(all, 'AWS::Budgets::Budget')).toEqual([]);
      expect(ofType(all, 'AWS::SNS::Topic')).toEqual([]);
    }
  });
});

describe.each(STAGES)('stage %s, failure alarms flag on', (stage) => {
  const { all, violations } = build(stage, true);
  const alarms = opsAlarms(all).map((r) => r.Properties);
  const topicId = Object.entries(all).find(([, r]) => r.Type === 'AWS::SNS::Topic')?.[0];
  const functions = ofType(all, 'AWS::Lambda::Function');
  const names = functions.map((f) => f.Properties.FunctionName).filter((n): n is string => typeof n === 'string');

  it('passes every guard', () => {
    expect(violations).toBe('');
  });

  it('has a literal cupmark-<stage>- name on every Lambda function of the template (so none escapes the loop)', () => {
    expect(names.length).toBeGreaterThan(5);
    expect(names).toHaveLength(functions.length);
    for (const n of names) expect(n).toMatch(new RegExp(`^cupmark-${stage}-`));
  });

  it('has one Errors and one Throttles alarm for every function, and nothing else for a function', () => {
    for (const name of names) {
      for (const metric of ['Errors', 'Throttles']) {
        const hits = alarms.filter((a) => a.MetricName === metric && JSON.stringify(a.Dimensions) === JSON.stringify([{ Name: 'FunctionName', Value: name }]));
        expect(hits, `${metric} alarm of ${name}`).toHaveLength(1);
        expect(hits[0]).toMatchObject({ Namespace: 'AWS/Lambda', Statistic: 'Sum', Period: 300, ComparisonOperator: 'GreaterThanOrEqualToThreshold', Threshold: 1 });
      }
    }
    expect(alarms.filter((a) => a.Namespace === 'AWS/Lambda')).toHaveLength(names.length * 2);
  });

  it('has a 5xx and a 4xx (throttling) alarm for the app API and the admin API, with thresholds from config.ts', () => {
    const api = alarms.filter((a) => a.Namespace === 'AWS/ApiGateway');
    expect(api).toHaveLength(4);
    expect(api.filter((a) => a.MetricName === '5xx').map((a) => a.Threshold)).toEqual([API_5XX_ALARM_THRESHOLD, API_5XX_ALARM_THRESHOLD]);
    expect(api.filter((a) => a.MetricName === '4xx').map((a) => a.Threshold)).toEqual([API_4XX_ALARM_THRESHOLD, API_4XX_ALARM_THRESHOLD]);
    for (const a of api) {
      expect(a.Period).toBe(300);
      expect(a.Dimensions).toEqual([
        { Name: 'ApiId', Value: { Ref: expect.stringMatching(/HttpApi/) as string } },
        { Name: 'Stage', Value: '$default' },
      ]);
    }
  });

  it('has one alarm for the analysis dead-letter queue, above 0', () => {
    const dlq = alarms.filter((a) => a.Namespace === 'AWS/SQS');
    expect(dlq).toHaveLength(1);
    expect(dlq[0]).toMatchObject({ MetricName: 'ApproximateNumberOfMessagesVisible', Statistic: 'Maximum', Threshold: 1, ComparisonOperator: 'GreaterThanOrEqualToThreshold' });
  });

  it('names every alarm cupmark-<stage>-, sends it to the one topic only, and counts 2 per function + 4 + 1 + 1 (the coach spend)', () => {
    expect(alarms).toHaveLength(names.length * 2 + 4 + 1 + 1);
    for (const a of alarms) {
      expect(a.AlarmName).toMatch(new RegExp(`^cupmark-${stage}-`));
      expect(a.AlarmActions).toEqual([{ Ref: topicId }]);
      expect(a.TreatMissingData).toBe('notBreaching');
    }
    expect(new Set(alarms.map((a) => a.AlarmName)).size).toBe(alarms.length);
  });

  it('has one budget cupmark-<stage>-monthly with the three steps, to the topic, no action, no e-mail', () => {
    const budgets = ofType(all, 'AWS::Budgets::Budget');
    expect(budgets).toHaveLength(1);
    const props = budgets[0]?.Properties as {
      Budget: { BudgetName: string; BudgetType: string; TimeUnit: string; BudgetLimit: { Amount: number; Unit: string } };
      NotificationsWithSubscribers: { Notification: { NotificationType: string; Threshold: number; ThresholdType: string }; Subscribers: unknown[] }[];
    };
    expect(props.Budget).toMatchObject({ BudgetName: `cupmark-${stage}-monthly`, BudgetType: 'COST', TimeUnit: 'MONTHLY', BudgetLimit: { Amount: BUDGET_LIMIT_USD, Unit: 'USD' } });
    expect(BUDGET_NOTIFICATION_STEPS_USD).toEqual([10, 25, 50]);
    expect(props.NotificationsWithSubscribers.map((n) => n.Notification.Threshold)).toEqual([10, 25, 50]);
    for (const n of props.NotificationsWithSubscribers) {
      expect(n.Notification).toMatchObject({ NotificationType: 'ACTUAL', ThresholdType: 'ABSOLUTE_VALUE' });
      expect(n.Subscribers).toEqual([{ SubscriptionType: 'SNS', Address: { Ref: topicId } }]);
    }
    const text = JSON.stringify(all);
    expect(text).not.toContain('@');
    expect(text).not.toMatch(/"SubscriptionType":"EMAIL"/);
    // No budget action: a budget action can stop services or change IAM.
    expect(ofType(all, 'AWS::Budgets::BudgetsAction')).toEqual([]);
  });

  it('lets only the budgets service of this account and this budget publish, next to CloudWatch', () => {
    const [policy] = ofType(all, 'AWS::SNS::TopicPolicy');
    const statements = (policy?.Properties as { PolicyDocument: { Statement: Record<string, unknown>[] } }).PolicyDocument.Statement;
    expect(statements.map((s) => s.Sid)).toEqual(['CloudWatchAlarmsOfThisAccountMayPublish', 'BudgetsOfThisAccountMayPublish']);
    expect(statements[1]).toEqual({
      Sid: 'BudgetsOfThisAccountMayPublish',
      Effect: 'Allow',
      Principal: { Service: 'budgets.amazonaws.com' },
      Action: 'sns:Publish',
      Resource: { Ref: topicId },
      Condition: {
        StringEquals: { 'aws:SourceAccount': { Ref: 'AWS::AccountId' } },
        ArnLike: {
          'aws:SourceArn': { 'Fn::Join': ['', ['arn:', { Ref: 'AWS::Partition' }, ':budgets::', { Ref: 'AWS::AccountId' }, `:budget/cupmark-${stage}-monthly`]] },
        },
      },
    });
  });
});
