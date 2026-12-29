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
import { AUDIT_FAILURE_ALARM_PERIOD_SECONDS, AUDIT_FAILURE_FILTER_PATTERN, auditFailureMetric } from '../src/alarms.ts';
import { auditFailureLine } from '../../backend/src/audit/writer.ts';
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

  it('names every alarm cupmark-<stage>-, sends it to the one topic only, and counts 2 per function + 4 + 1 + 1 (the coach spend) + 1 (the audit write) + 1 (GET /go)', () => {
    expect(alarms).toHaveLength(names.length * 2 + 4 + 1 + 1 + 1 + 1);
    for (const a of alarms) {
      expect(a.AlarmName).toMatch(new RegExp(`^cupmark-${stage}-`));
      expect(a.AlarmActions).toEqual([{ Ref: topicId }]);
      expect(a.TreatMissingData).toBe('notBreaching');
    }
    expect(new Set(alarms.map((a) => a.AlarmName)).size).toBe(alarms.length);
  });

  describe('the failed audit write (M4-T40e)', () => {
    const filters = ofType(all, 'AWS::Logs::MetricFilter').filter((f) => String(f.Properties.FilterName).includes('audit-write-failed'));
    const metric = auditFailureMetric(stage);

    it('has one filter on each of the four functions that build an audit writer, each into the one metric', () => {
      const groups = Object.entries(all).filter(([, r]) => r.Type === 'AWS::Logs::LogGroup');
      const expectedParts = ['api', 'nightly-aggregates', 'admin-capture', 'admin-capture-worker'];
      expect(filters.map((f) => f.Properties.FilterName).sort()).toEqual(expectedParts.map((p) => `cupmark-${stage}-audit-write-failed-${p}`).sort());
      for (const part of expectedParts) {
        const group = groups.find(([, r]) => r.Properties.LogGroupName === `/aws/lambda/cupmark-${stage}-${part}`)?.[0];
        const filter = filters.find((f) => f.Properties.FilterName === `cupmark-${stage}-audit-write-failed-${part}`);
        expect(group, part).toBeDefined();
        expect(filter?.Properties.LogGroupName, part).toEqual({ Ref: group });
        expect(filter?.Properties.FilterPattern).toBe(AUDIT_FAILURE_FILTER_PATTERN);
      }
    });

    it('feeds exactly ONE custom metric, in the whole template (one billed metric), without dimensions', () => {
      const transformations = ofType(all, 'AWS::Logs::MetricFilter').flatMap((f) => f.Properties.MetricTransformations as Json[]);
      const distinct = new Set(transformations.map((t) => `${String(t.MetricNamespace)}/${String(t.MetricName)}`));
      // The coach's spend warning and the GET /go count are the other custom metrics; the audit adds exactly one.
      expect(distinct).toEqual(new Set([`Cupmark/${stage}/Coach/SpendWarning`, `Cupmark/${stage}/Offers/GoRequest`, `${metric.namespace}/${metric.name}`]));
      for (const f of filters) {
        expect(f.Properties.MetricTransformations).toEqual([{ MetricNamespace: metric.namespace, MetricName: metric.name, MetricValue: '1' }]);
      }
    });

    it('matches a real auditFailureLine, also behind the Lambda prefix, and not a normal line', () => {
      // CloudWatch plain-text terms: every quoted term must occur in the line.
      const terms = [...AUDIT_FAILURE_FILTER_PATTERN.matchAll(/"((?:\\.|[^"\\])*)"/g)].map((m) => (m[1] ?? '').replace(/\\"/g, '"'));
      expect(terms).toHaveLength(2);
      const matches = (line: string): boolean => terms.every((t) => line.includes(t));
      const failure = auditFailureLine('nightly_rebuild', new Error('boom'));
      expect(matches(failure)).toBe(true);
      expect(matches(`2026-12-20T03:00:00.000Z\t0b0c1d2e\tINFO\t${failure}`)).toBe(true);
      expect(matches(JSON.stringify({ operation: 'nightly-aggregates', status: 'FAILED', stage: 'configuration' }))).toBe(false);
      expect(matches(JSON.stringify({ operation: 'audit', status: 'OK' }))).toBe(false);
      expect(matches('START RequestId: 0b0c1d2e Version: $LATEST')).toBe(false);
      expect(matches(JSON.stringify({ spend_warning: true }))).toBe(false);
    });

    it('has one alarm: Sum >= 1, notBreaching, to the alerts topic, cupmark-<stage>- name', () => {
      const alarm = alarms.filter((a) => a.AlarmName === `cupmark-${stage}-audit-write-failed`);
      expect(alarm).toHaveLength(1);
      expect(alarm[0]).toMatchObject({
        Namespace: metric.namespace,
        MetricName: metric.name,
        Statistic: 'Sum',
        Period: AUDIT_FAILURE_ALARM_PERIOD_SECONDS,
        EvaluationPeriods: 1,
        Threshold: 1,
        ComparisonOperator: 'GreaterThanOrEqualToThreshold',
        TreatMissingData: 'notBreaching',
        AlarmActions: [{ Ref: topicId }],
      });
    });

    it('adds no resource type outside the guard list and nothing with a fixed fee', () => {
      expect(violations).toBe('');
      const types = new Set(Object.values(all).map((r) => r.Type));
      for (const forbidden of ['AWS::KMS::Key', 'AWS::SecretsManager::Secret', 'AWS::WAFv2::WebACL', 'AWS::EC2::NatGateway', 'AWS::RDS::DBInstance', 'AWS::OpenSearchService::Domain', 'AWS::ElastiCache::CacheCluster', 'AWS::CloudWatch::Dashboard']) {
        expect(types.has(forbidden), forbidden).toBe(false);
      }
    });

    it('has a per-stage namespace, so dev and prod never count each other', () => {
      expect(auditFailureMetric('dev').namespace).toBe('Cupmark/dev/Audit');
      expect(auditFailureMetric('prod').namespace).toBe('Cupmark/prod/Audit');
    });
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
