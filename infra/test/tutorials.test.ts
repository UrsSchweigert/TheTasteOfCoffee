// The brew tutorials infrastructure (ADR 0092, M10-T18): two functions with one role each, the admin
// routes behind the operator authorizer only, the two read routes behind the app authorizer, the switch
// parameter created off, and nothing with a fixed fee.
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { Template } from 'aws-cdk-lib/assertions';
import { describe, expect, it } from 'vitest';
import { ADMIN_LIMITS } from '../src/admin.ts';
import { STAGES } from '../src/config.ts';
import { checkApp, formatViolations } from '../src/guards.ts';
import {
  ADMIN_TUTORIALS_TABLE_ACTIONS,
  TUTORIALS_ADMIN_ROUTES,
  TUTORIALS_READ_TABLE_ACTIONS,
  TUTORIALS_SWITCH_OFF_VALUE,
  tutorialsSwitchParameter,
} from '../src/tutorials.ts';
import { STAGE_LIMITS } from '../src/api.ts';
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
}

const requireFromBackend = createRequire(new URL('../../backend/package.json', import.meta.url));
const yaml = requireFromBackend('yaml') as { parse: (text: string) => unknown };
const list = <T>(v: T | T[]): T[] => (Array.isArray(v) ? v : [v]);

describe('the tutorial routes and the contracts', () => {
  const admin = yaml.parse(readFileSync(fileURLToPath(new URL('../../contracts/admin.openapi.yaml', import.meta.url)), 'utf8')) as {
    paths: Record<string, Record<string, unknown>>;
  };
  it('serve every tutorial operation of the admin contract, and only those', () => {
    const wanted: string[] = [];
    for (const [path, ops] of Object.entries(admin.paths)) {
      if (!path.startsWith('/admin/tutorials')) continue;
      for (const method of Object.keys(ops)) wanted.push(`${method.toUpperCase()} ${path}`);
    }
    expect(wanted.sort()).toEqual(TUTORIALS_ADMIN_ROUTES.map((r) => `${r.method} ${r.path}`).sort());
  });
});

describe.each(STAGES)('stage %s', (stage) => {
  const { app, stages } = testApp({ context: { stage } });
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
  const [adminApiId] = one('AWS::ApiGatewayV2::Api', 'Name', `cupmark-${stage}-admin-api`);
  const [appApiId] = one('AWS::ApiGatewayV2::Api', 'Name', `cupmark-${stage}-api`);
  const authorizerOf = (apiId: string): string => {
    const hit = ofType('AWS::ApiGatewayV2::Authorizer').filter(([, a]) => (a.Properties.ApiId as Json).Ref === apiId);
    expect(hit).toHaveLength(1);
    return String(hit[0]?.[0]);
  };
  const [photosId] = ofType('AWS::S3::Bucket').find(([, b]) => JSON.stringify(b.Properties.BucketName).includes(`"cupmark-${stage}-photos-"`)) ?? [];
  const objects = (prefix: string): unknown => ({ 'Fn::Join': ['', [{ 'Fn::GetAtt': [photosId, 'Arn'] }, `/${prefix}*`]] });
  const tableArn = { 'Fn::GetAtt': [ofType('AWS::DynamoDB::Table')[0]?.[0], 'Arn'] };
  const parameterArn = {
    'Fn::Join': ['', ['arn:aws:ssm:eu-central-1:', { Ref: 'AWS::AccountId' }, `:parameter${tutorialsSwitchParameter(stage)}`]],
  };

  const functions = [
    ['admin-tutorials', ADMIN_LIMITS[stage].concurrency],
    ['tutorials-read', STAGE_LIMITS[stage].tutorialsConcurrency],
  ] as const;

  describe.each(functions)('the %s function', (part, concurrency) => {
    const name = `cupmark-${stage}-${part}`;
    const [fnId, fn] = one('AWS::Lambda::Function', 'FunctionName', name);
    const [, role] = one('AWS::IAM::Role', 'RoleName', name);
    const [, logs] = one('AWS::Logs::LogGroup', 'LogGroupName', `/aws/lambda/${name}`);

    it('is arm64 on Node 22 outside any VPC, with a reserved concurrency cap, no provisioned concurrency and 14-day logs', () => {
      expect(fn.Properties.Runtime).toBe('nodejs22.x');
      expect(fn.Properties.Architectures).toEqual(['arm64']);
      expect(fn.Properties.VpcConfig).toBeUndefined();
      expect(fn.Properties.ReservedConcurrentExecutions).toBe(concurrency);
      expect(JSON.stringify(t.Resources)).not.toContain('ProvisionedConcurrency');
      expect(logs.Properties.RetentionInDays).toBe(14);
    });

    it('has its own role with the boundary; only tutorials-read names the switch parameter and can read exactly that one parameter', () => {
      expect(JSON.stringify(role.Properties.PermissionsBoundary)).toContain(':policy/CupmarkBoundary');
      const env = (fn.Properties.Environment as { Variables: Record<string, unknown> }).Variables;
      const reads = statements(role).filter((s) => list(s.Action).some((a) => a.startsWith('ssm:')));
      if (part === 'tutorials-read') {
        expect(env.TUTORIALS_SWITCH_PARAMETER).toBe(`/cupmark/${stage}/tutorials-enabled`);
        expect(reads).toEqual([{ Sid: 'TutorialsSwitch', Effect: 'Allow', Action: 'ssm:GetParameter', Resource: parameterArn }]);
      } else {
        expect(env.TUTORIALS_SWITCH_PARAMETER).toBeUndefined();
        expect(reads).toEqual([]);
      }
    });

    it('has no delete, no list and no wildcard resource on S3', () => {
      for (const s of statements(role)) {
        const actions = list(s.Action);
        if (!actions.some((a) => a.startsWith('s3:'))) continue;
        expect(actions.filter((a) => /delete|list/i.test(a)), String(s.Sid)).toEqual([]);
        expect(JSON.stringify(s.Resource)).not.toMatch(/"\*"|\/\*\*/);
        expect(s.Effect).toBe('Allow');
      }
      const everyAction = statements(role).flatMap((s) => list(s.Action));
      expect(everyAction.filter((a) => a.startsWith('s3:') && /delete|list/i.test(a))).toEqual([]);
    });

    it('is called by the API of its group only', () => {
      const perms = ofType('AWS::Lambda::Permission').filter(([, p]) => JSON.stringify(p.Properties.FunctionName).includes(fnId));
      expect(perms.length).toBeGreaterThan(0);
      const wantedApi = part === 'admin-tutorials' ? adminApiId : appApiId;
      for (const [, p] of perms) expect(JSON.stringify(p.Properties.SourceArn)).toContain(`{"Ref":"${wantedApi}"}`);
    });
  });

  describe('the admin function role', () => {
    const [, role] = one('AWS::IAM::Role', 'RoleName', `cupmark-${stage}-admin-tutorials`);
    it('has exactly the tutorial items, the upload target and the tutorial photos, and no SSM action', () => {
      const withoutLogs = statements(role).filter((s) => s.Sid !== 'Logs');
      expect(withoutLogs.map((s) => s.Sid)).toEqual(['Table', 'OperatorRawUploads', 'TutorialPhotos']);
      const [table, uploads, photos] = withoutLogs;
      expect(table?.Action).toEqual([...ADMIN_TUTORIALS_TABLE_ACTIONS]);
      expect(table?.Resource).toEqual(tableArn);
      expect(uploads).toMatchObject({ Effect: 'Allow', Action: ['s3:GetObject', 's3:PutObject'], Resource: objects('uploads/operator/') });
      expect(photos).toMatchObject({ Effect: 'Allow', Action: ['s3:GetObject', 's3:PutObject'], Resource: objects('tutorial/') });
      expect(statements(role).flatMap((s) => list(s.Action)).filter((a) => a.startsWith('ssm:'))).toEqual([]);
      for (const s of withoutLogs) expect(list(s.Action).filter((a) => /scan|batch|list/i.test(a))).toEqual([]);
    });
  });

  describe('the read function role', () => {
    const [, role] = one('AWS::IAM::Role', 'RoleName', `cupmark-${stage}-tutorials-read`);
    it('is read only: GetItem on the table, GetObject on tutorial/ and the one parameter', () => {
      const withoutLogs = statements(role).filter((s) => s.Sid !== 'Logs');
      expect(withoutLogs.map((s) => [s.Sid, s.Action])).toEqual([
        ['Table', [...TUTORIALS_READ_TABLE_ACTIONS][0]],
        ['TutorialsSwitch', 'ssm:GetParameter'],
        ['TutorialPhotos', 's3:GetObject'],
      ]);
      expect(withoutLogs[2]?.Resource).toEqual(objects('tutorial/'));
      expect(withoutLogs[0]?.Resource).toEqual(tableArn);
    });
  });

  describe('the routes', () => {
    const routes = ofType('AWS::ApiGatewayV2::Route');
    const onApi = (apiId: string): [string, Resource][] => routes.filter(([, r]) => (r.Properties.ApiId as Json).Ref === apiId);

    it('put every tutorial admin route on the admin API behind the operator authorizer, and none on the app API', () => {
      const adminAuthorizer = authorizerOf(adminApiId);
      for (const r of TUTORIALS_ADMIN_ROUTES) {
        const hit = onApi(adminApiId).filter(([, x]) => x.Properties.RouteKey === `${r.method} ${r.path}`);
        expect(hit, `${r.method} ${r.path}`).toHaveLength(1);
        expect(hit[0]?.[1].Properties.AuthorizationType).toBe('JWT');
        expect((hit[0]?.[1].Properties.AuthorizerId as Json).Ref).toBe(adminAuthorizer);
        expect(onApi(appApiId).some(([, x]) => x.Properties.RouteKey === `${r.method} ${r.path}`)).toBe(false);
      }
      expect(onApi(adminApiId).filter(([, x]) => String(x.Properties.RouteKey).includes('/admin/tutorials'))).toHaveLength(TUTORIALS_ADMIN_ROUTES.length);
    });

    it('put the two read routes on the app API behind the app authorizer, and none on the admin API', () => {
      const appAuthorizer = authorizerOf(appApiId);
      for (const key of ['GET /tutorials', 'GET /tutorial_pictures/{picture_id}']) {
        const hit = onApi(appApiId).filter(([, x]) => x.Properties.RouteKey === key);
        expect(hit, key).toHaveLength(1);
        expect(hit[0]?.[1].Properties.AuthorizationType).toBe('JWT');
        expect((hit[0]?.[1].Properties.AuthorizerId as Json).Ref).toBe(appAuthorizer);
        expect(onApi(adminApiId).some(([, x]) => x.Properties.RouteKey === key)).toBe(false);
      }
    });

    it('leave the unauthenticated routes as they were: health, the App Store notifications and the deal redirect only', () => {
      const open = routes.filter(([, r]) => r.Properties.AuthorizationType === 'NONE').map(([, r]) => r.Properties.RouteKey);
      expect(open.sort()).toEqual(['GET /go/{placement_id}', 'GET /health', 'POST /apple/notifications']);
    });
  });

  describe('the switch', () => {
    it('is one standard parameter named /cupmark/<stage>/tutorials-enabled, created off, never a SecureString', () => {
      const params = ofType('AWS::SSM::Parameter').filter(([, r]) => r.Properties.Name === `/cupmark/${stage}/tutorials-enabled`);
      expect(params).toHaveLength(1);
      expect(params[0]?.[1].Properties).toMatchObject({
        Name: `/cupmark/${stage}/tutorials-enabled`,
        Type: 'String',
        Tier: 'Standard',
        Value: TUTORIALS_SWITCH_OFF_VALUE,
      });
      expect(TUTORIALS_SWITCH_OFF_VALUE).toBe('off');
      expect(params[0]?.[1].Properties.Tags).toMatchObject({ project: 'cupmark', stage });
    });

    it('is readable by the tutorials-read role only', () => {
      for (const [, r] of ofType('AWS::IAM::Role')) {
        const mentions = JSON.stringify(r.Properties.Policies ?? []).includes('tutorials-enabled');
        const isTutorialRole = r.Properties.RoleName === `cupmark-${stage}-tutorials-read`;
        expect(mentions, String(r.Properties.RoleName)).toBe(isTutorialRole);
      }
    });
  });

  describe('the rest of the template', () => {
    it('has no NAT gateway, VPC, VPC endpoint, WAF, KMS key, Secrets Manager secret or other fixed-fee resource, and passes every guard', () => {
      for (const type of ['AWS::EC2::VPC', 'AWS::EC2::NatGateway', 'AWS::EC2::VPCEndpoint', 'AWS::SecretsManager::Secret', 'AWS::KMS::Key']) {
        expect(ofType(type), type).toEqual([]);
      }
      expect(all.filter(([, r]) => r.Type.startsWith('AWS::WAF'))).toEqual([]);
      expect(JSON.stringify(t.Resources)).not.toContain('ProvisionedConcurrency');
      expect(formatViolations(checkApp(app))).toBe('');
    });

    it('adds no bucket and no distribution, and leaves the photo bucket CORS as the one POST rule for the admin origin', () => {
      expect(ofType('AWS::S3::Bucket')).toHaveLength(6);
      expect(ofType('AWS::CloudFront::Distribution')).toHaveLength(2);
      const photos = all.find(([id]) => id === photosId)?.[1];
      const rules = (photos?.Properties.CorsConfiguration as { CorsRules: { AllowedMethods: string[]; AllowedOrigins: unknown[] }[] }).CorsRules;
      expect(rules).toHaveLength(1);
      expect(rules[0]?.AllowedMethods).toEqual(['POST']);
      expect(rules[0]?.AllowedOrigins).toHaveLength(1);
    });

    it('keeps every new resource named cupmark-<stage>- and tagged project=cupmark', () => {
      for (const [, r] of [...ofType('AWS::Lambda::Function'), ...ofType('AWS::IAM::Role')]) {
        if (!String(r.Properties.FunctionName ?? r.Properties.RoleName).includes('tutorials')) continue;
        expect(String(r.Properties.FunctionName ?? r.Properties.RoleName)).toMatch(new RegExp(`^cupmark-${stage}-`));
      }
      const tags = core.tags.tagValues();
      expect(tags.project).toBe('cupmark');
    });
  });
});
