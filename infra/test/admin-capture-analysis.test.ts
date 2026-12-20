// The capture analysis infrastructure (M11-T19; ADR 0088 points 9 to 13, addendum 2): the queue and
// its dead-letter queue with a receive limit, the worker with its own least-privilege role, the
// dark switch, and the EU-only settings. No model permission and no alarm here (M11-T11, M11-T14).
import { Template } from 'aws-cdk-lib/assertions';
import { describe, expect, it } from 'vitest';
import { analysisConfigFromEnv } from '../../backend/src/admin/analysis-environment.ts';
import {
  ANALYSIS_DLQ_RETENTION,
  ANALYSIS_MAX_RECEIVE_COUNT,
  ANALYSIS_SETTINGS,
  ANALYSIS_TABLE_ACTIONS,
  ANALYSIS_VISIBILITY_TIMEOUT_SECONDS,
  ANALYSIS_WORKER_CONCURRENCY,
  ANALYSIS_WORKER_TIMEOUT_SECONDS,
  analysisDeadLetterQueueName,
  analysisQueueName,
  analysisSwitchParameter,
  assertEuSettings,
} from '../src/analysis.ts';
import { STAGES } from '../src/config.ts';
import { testApp } from './helpers.ts';

type Json = Record<string, unknown>;
interface Resource {
  Type: string;
  Properties: Json;
}
interface Statement {
  Sid?: string;
  Effect: string;
  Action: string | string[];
  Resource: unknown;
  Condition?: unknown;
}
const list = <T>(v: T | T[]): T[] => (Array.isArray(v) ? v : [v]);

describe.each(STAGES)('stage %s', (stage) => {
  const { stages } = testApp({ context: { stage } });
  const core = stages[0]?.core;
  if (core === undefined) throw new Error('stage missing');
  const t = Template.fromStack(core).toJSON() as { Resources: Record<string, Resource> };
  const all = Object.entries(t.Resources);
  const ofType = (type: string): [string, Resource][] => all.filter(([, r]) => r.Type === type);
  const one = (type: string, prop: string, value: string): [string, Resource] => {
    const hit = ofType(type).filter(([, r]) => r.Properties[prop] === value);
    expect(hit, `${type} ${value}`).toHaveLength(1);
    const first = hit[0];
    if (first === undefined) throw new Error('missing');
    return first;
  };
  const statements = (r: Resource): Statement[] =>
    (r.Properties.Policies as { PolicyDocument: { Statement: Statement[] } }[]).flatMap((p) => p.PolicyDocument.Statement);
  const [queueId, queue] = one('AWS::SQS::Queue', 'QueueName', analysisQueueName(stage));
  const [dlqId, dlq] = one('AWS::SQS::Queue', 'QueueName', analysisDeadLetterQueueName(stage));
  const workerName = `cupmark-${stage}-admin-capture-worker`;
  const [workerId, worker] = one('AWS::Lambda::Function', 'FunctionName', workerName);
  const [, workerRole] = one('AWS::IAM::Role', 'RoleName', workerName);
  const [, captureRole] = one('AWS::IAM::Role', 'RoleName', `cupmark-${stage}-admin-capture`);
  const [, captureFn] = one('AWS::Lambda::Function', 'FunctionName', `cupmark-${stage}-admin-capture`);
  const [photosId] = ofType('AWS::S3::Bucket').find(([, b]) => JSON.stringify(b.Properties.BucketName).includes(`"cupmark-${stage}-photos-"`)) ?? [];
  const objects = (prefix: string): unknown => ({ 'Fn::Join': ['', [{ 'Fn::GetAtt': [photosId, 'Arn'] }, `/${prefix}*`]] });

  describe('the queues', () => {
    it('are named with the prefix and the stage, standard (not FIFO), encrypted with the SQS-managed key (no customer key)', () => {
      expect(queue.Properties.QueueName).toBe(`cupmark-${stage}-capture-analysis`);
      expect(dlq.Properties.QueueName).toBe(`cupmark-${stage}-capture-analysis-dlq`);
      for (const q of [queue, dlq]) {
        expect(q.Properties.FifoQueue).toBeUndefined();
        expect(q.Properties.SqsManagedSseEnabled).toBe(true);
        expect(q.Properties.KmsMasterKeyId).toBeUndefined();
      }
      expect(ofType('AWS::KMS::Key')).toEqual([]);
    });

    it('park a bag after a small receive limit, so redeliveries cannot pile up', () => {
      expect(queue.Properties.RedrivePolicy).toEqual({ deadLetterTargetArn: { 'Fn::GetAtt': [dlqId, 'Arn'] }, maxReceiveCount: ANALYSIS_MAX_RECEIVE_COUNT });
      expect(ANALYSIS_MAX_RECEIVE_COUNT).toBeLessThanOrEqual(5);
      expect(ANALYSIS_MAX_RECEIVE_COUNT).toBeGreaterThanOrEqual(2);
      expect(dlq.Properties.RedrivePolicy).toBeUndefined();
    });

    it('wait at least six worker timeouts before a message is offered again, and keep a parked message longest', () => {
      expect(queue.Properties.VisibilityTimeout).toBe(ANALYSIS_VISIBILITY_TIMEOUT_SECONDS);
      expect(ANALYSIS_VISIBILITY_TIMEOUT_SECONDS).toBeGreaterThanOrEqual(6 * ANALYSIS_WORKER_TIMEOUT_SECONDS);
      expect(queue.Properties.MessageRetentionPeriod).toBe(86_400);
      expect(dlq.Properties.MessageRetentionPeriod).toBe(ANALYSIS_DLQ_RETENTION.toSeconds());
      expect(dlq.Properties.MessageRetentionPeriod as number).toBeGreaterThan(queue.Properties.MessageRetentionPeriod as number);
    });

    it('have a TLS-only queue policy each, and no other queue policy', () => {
      const policies = ofType('AWS::SQS::QueuePolicy');
      expect(policies).toHaveLength(2);
      for (const [, p] of policies) {
        const doc = p.Properties.PolicyDocument as { Statement: { Effect: string; Condition: unknown; Principal: unknown; Action: string }[] };
        expect(doc.Statement).toHaveLength(1);
        expect(doc.Statement[0]).toMatchObject({ Effect: 'Deny', Principal: { AWS: '*' }, Action: 'sqs:*', Condition: { Bool: { 'aws:SecureTransport': 'false' } } });
      }
      expect((policies.map(([, p]) => (p.Properties.Queues as { Ref: string }[])[0]?.Ref)).sort()).toEqual([queueId, dlqId].sort());
    });
  });

  describe('the worker', () => {
    it('is arm64 on Node 22 with a small reserved concurrency, no provisioned concurrency, 14-day logs and the project tag', () => {
      expect(worker.Properties.Runtime).toBe('nodejs22.x');
      expect(worker.Properties.Architectures).toEqual(['arm64']);
      expect(worker.Properties.ReservedConcurrentExecutions).toBe(ANALYSIS_WORKER_CONCURRENCY);
      expect(ANALYSIS_WORKER_CONCURRENCY).toBeLessThanOrEqual(3);
      expect(worker.Properties.Timeout).toBe(ANALYSIS_WORKER_TIMEOUT_SECONDS);
      expect(JSON.stringify(t.Resources)).not.toContain('ProvisionedConcurrency');
      const group = ofType('AWS::Logs::LogGroup').find(([, g]) => g.Properties.LogGroupName === `/aws/lambda/${workerName}`);
      expect(group?.[1].Properties.RetentionInDays).toBe(14);
      expect(worker.Properties.Tags).toEqual(expect.arrayContaining([{ Key: 'project', Value: 'cupmark' }]));
      expect(worker.Properties.VpcConfig).toBeUndefined();
    });

    it('has no route: no API integration points at it', () => {
      for (const [, i] of ofType('AWS::ApiGatewayV2::Integration')) expect(JSON.stringify(i.Properties.IntegrationUri)).not.toContain(workerId);
      expect(ofType('AWS::Lambda::Permission').filter(([, p]) => JSON.stringify(p.Properties.FunctionName).includes(workerId))).toEqual([]);
    });

    it('reads one message per bag from the main queue only, and reports failed bags one by one', () => {
      const mappings = ofType('AWS::Lambda::EventSourceMapping');
      expect(mappings).toHaveLength(1);
      expect(mappings[0]?.[1].Properties).toMatchObject({
        FunctionName: { Ref: workerId },
        EventSourceArn: { 'Fn::GetAtt': [queueId, 'Arn'] },
        BatchSize: 1,
        FunctionResponseTypes: ['ReportBatchItemFailures'],
        ScalingConfig: { MaximumConcurrency: ANALYSIS_WORKER_CONCURRENCY },
      });
      expect(JSON.stringify(mappings)).not.toContain('ProvisionedPollerConfig');
    });

    it('allows exactly: the table, the switch, bag photos (get, delete), the raw upload removal, the version listing and the queue', () => {
      const byId = Object.fromEntries(statements(workerRole).map((s) => [s.Sid ?? '', s]));
      expect(Object.keys(byId).sort()).toEqual(['AnalysisSwitch', 'CaptureBagPhotos', 'ConsumeQueue', 'Logs', 'PhotoVersions', 'RawUploadsRemoval', 'Table']);
      expect(byId.Table?.Action).toEqual([...ANALYSIS_TABLE_ACTIONS]);
      expect(JSON.stringify(byId.Table?.Resource)).not.toContain('/index/');
      expect(byId.CaptureBagPhotos).toMatchObject({ Effect: 'Allow', Action: ['s3:DeleteObject', 's3:DeleteObjectVersion', 's3:GetObject'], Resource: objects('operator-captures/') });
      // No write, no read of the raw upload: the photo store only removes it with its versions.
      expect(byId.RawUploadsRemoval).toMatchObject({ Effect: 'Allow', Action: ['s3:DeleteObject', 's3:DeleteObjectVersion'], Resource: objects('uploads/operator/') });
      expect(byId.PhotoVersions).toMatchObject({
        Effect: 'Allow',
        Action: 's3:ListBucketVersions',
        Resource: { 'Fn::GetAtt': [photosId, 'Arn'] },
        Condition: { StringLike: { 's3:prefix': ['uploads/operator/*', 'operator-captures/*'] } },
      });
      expect(byId.ConsumeQueue).toMatchObject({
        Effect: 'Allow',
        Action: ['sqs:DeleteMessage', 'sqs:GetQueueAttributes', 'sqs:ReceiveMessage'],
        Resource: { 'Fn::GetAtt': [queueId, 'Arn'] },
      });
      expect(byId.AnalysisSwitch).toMatchObject({ Effect: 'Allow', Action: 'ssm:GetParameter' });
      expect(JSON.stringify(byId.AnalysisSwitch?.Resource)).toContain(`:parameter/cupmark/${stage}/capture-analysis-enabled`);
    });

    it('has no wildcard, no Deny, no write to the photo bucket, no catalogue access, no model permission and nothing for the dead-letter queue', () => {
      for (const s of statements(workerRole)) {
        expect(s.Effect).toBe('Allow');
        for (const a of list(s.Action)) expect(a, a).not.toContain('*');
        for (const r of list(s.Resource)) expect(JSON.stringify(r)).not.toBe('"*"');
      }
      const text = JSON.stringify(statements(workerRole));
      expect(text).not.toMatch(/s3:PutObject|bedrock|secretsmanager|kms:|cognito|lambda:|sns:/);
      expect(text).not.toContain('catalogue/');
      expect(text).not.toContain('/uploads/*');
      expect(text).not.toContain(dlqId);
      expect(workerRole.Properties.PermissionsBoundary).toBeDefined();
      expect(workerRole.Properties.ManagedPolicyArns).toBeUndefined();
    });
  });

  describe('the capture function (starts runs)', () => {
    it('may only send to the main queue, and its environment names the queue, the switch and the settings', () => {
      const send = statements(captureRole).filter((s) => JSON.stringify(s.Action).includes('sqs:'));
      expect(send).toEqual([{ Sid: 'QueueBags', Effect: 'Allow', Action: 'sqs:SendMessage', Resource: { 'Fn::GetAtt': [queueId, 'Arn'] } }]);
      const env = (captureFn.Properties.Environment as { Variables: Json }).Variables;
      expect(env.ANALYSIS_QUEUE_URL).toEqual({ Ref: queueId });
      expect(env.ANALYSIS_SWITCH_PARAMETER).toBe(analysisSwitchParameter(stage));
      expect(typeof env.ANALYSIS_SETTINGS).toBe('string');
    });

    it('has no model permission', () => {
      expect(JSON.stringify(statements(captureRole))).not.toContain('bedrock');
    });

    it('serves the four analysis routes on the admin API behind the operator authorizer', () => {
      const [adminApiId] = one('AWS::ApiGatewayV2::Api', 'Name', `cupmark-${stage}-admin-api`);
      for (const key of ['POST /admin/visits/{visit_id}/analysis/dry_run', 'POST /admin/visits/{visit_id}/analysis', 'GET /admin/runs/{run_id}', 'GET /admin/capture_proposals']) {
        const hit = ofType('AWS::ApiGatewayV2::Route').filter(([, r]) => r.Properties.RouteKey === key);
        expect(hit, key).toHaveLength(1);
        const props = hit[0]?.[1].Properties;
        expect((props?.ApiId as Json).Ref).toBe(adminApiId);
        expect(props?.AuthorizationType).toBe('JWT');
      }
    });
  });

  describe('the switch', () => {
    it('is a name only: no parameter resource, so a deploy never turns it on; read by the worker and the capture function only', () => {
      expect(ofType('AWS::SSM::Parameter').filter(([, r]) => ![`/cupmark/${stage}/tutorials-enabled`, `/cupmark/${stage}/sharing-enabled`, `/cupmark/${stage}/shelf-stats-enabled`, `/cupmark/${stage}/coach-enabled`, `/cupmark/${stage}/coach-review-enabled`].includes(String(r.Properties.Name)))).toEqual([]);
      expect(analysisSwitchParameter(stage)).toBe(`/cupmark/${stage}/capture-analysis-enabled`);
      for (const [, r] of ofType('AWS::IAM::Role')) {
        const mentions = JSON.stringify(statements(r)).includes('capture-analysis-enabled');
        expect(mentions, String(r.Properties.RoleName)).toBe(r.Properties.RoleName === workerName || r.Properties.RoleName === `cupmark-${stage}-admin-capture`);
      }
    });
  });

  describe('the settings (invariant 6)', () => {
    const env = (worker.Properties.Environment as { Variables: Record<string, string> }).Variables;

    it('are the same JSON in both functions, and the backend accepts them as EU-only: region eu-central-1, an eu. profile', () => {
      const captureEnv = (captureFn.Properties.Environment as { Variables: Record<string, string> }).Variables;
      expect(env.ANALYSIS_SETTINGS).toBe(captureEnv.ANALYSIS_SETTINGS);
      const config = analysisConfigFromEnv({ ANALYSIS_SETTINGS: env.ANALYSIS_SETTINGS });
      expect(config).toMatchObject({ region: 'eu-central-1', monthlyCapMicro: 1_500_000_000, photoCap: 100, warnPercent: 80 });
      expect(config?.modelId.startsWith('eu.')).toBe(true);
      expect(JSON.stringify(env)).not.toMatch(/global\.|us\.anthropic|us-east|us-west|ap-/);
    });

    it('refuse at synth a region other than eu-central-1 and a global or other-geography profile', () => {
      const base = ANALYSIS_SETTINGS[stage];
      expect(assertEuSettings(base)).toBe(base);
      for (const bad of [{ region: 'eu-west-1' }, { region: 'us-east-1' }, { modelId: 'global.anthropic.claude-haiku-5-5' }, { modelId: 'us.anthropic.claude-haiku-5-5' }, { modelId: 'arn:aws:bedrock:eu-central-1::foundation-model/x' }]) {
        expect(() => assertEuSettings({ ...base, ...bad })).toThrow(/analysis model/);
      }
    });

    it('keep the stages apart: each stage has its own table, queue and parameter', () => {
      for (const other of STAGES.filter((s) => s !== stage)) expect(JSON.stringify(t.Resources)).not.toContain(`cupmark-${other}-`);
    });
  });

  it('adds only pay-per-request resources: two queues, their policies and one mapping; no alarm, no fixed-fee or networking type', () => {
    expect(ofType('AWS::SQS::Queue')).toHaveLength(2);
    const types = new Set(all.map(([, r]) => r.Type));
    for (const prefix of ['AWS::WAF', 'AWS::EC2', 'AWS::KMS', 'AWS::SecretsManager', 'AWS::RDS', 'AWS::ElastiCache', 'AWS::OpenSearch', 'AWS::Bedrock', 'AWS::MSK', 'AWS::AmazonMQ']) {
      expect([...types].filter((x) => x.startsWith(prefix)), prefix).toEqual([]);
    }
  });
});
