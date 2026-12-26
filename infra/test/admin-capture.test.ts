// The operator shop capture infrastructure (M11-T10, M11-T29; ADR 0088 and addenda 2, 3):
// one function behind the operator authorizer only, with exactly the S3 and table permissions
// the ADR lists, the lifecycle of the two prefixes, and nothing for the app's functions.
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { Template } from 'aws-cdk-lib/assertions';
import { describe, expect, it } from 'vitest';
import { CAPTURE_ROUTES, CAPTURE_TABLE_ACTIONS, nearbyShopsSwitchParameter, overpassHostOf } from '../src/admin-capture.ts';
import { DEFAULT_OVERPASS_HOST } from '../src/config.ts';
import { ADMIN_LIMITS } from '../src/admin.ts';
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

const requireFromBackend = createRequire(new URL('../../backend/package.json', import.meta.url));
const yaml = requireFromBackend('yaml') as { parse: (text: string) => unknown };
const list = <T>(v: T | T[]): T[] => (Array.isArray(v) ? v : [v]);

describe('the capture routes and the contract', () => {
  const file = fileURLToPath(new URL('../../contracts/admin.openapi.yaml', import.meta.url));
  const doc = yaml.parse(readFileSync(file, 'utf8')) as { paths: Record<string, Record<string, unknown>> };

  it('are operations of the admin contract, and every capture, visit, barcode and capture picture operation of it is served', () => {
    for (const r of CAPTURE_ROUTES) expect(doc.paths[r.path]?.[r.method.toLowerCase()], `${r.method} ${r.path}`).toBeDefined();
    const wanted: string[] = [];
    // In the contract but not built yet: the decision on a proposal comes with M11-T9.
    for (const [path, ops] of Object.entries(doc.paths)) {
      if (!/^\/admin\/(visits|captures|barcodes|nearby_shops|runs|capture_proposals)|capture_picture/.test(path)) continue;
      if (path.startsWith('/admin/capture_proposals/')) continue;
      for (const method of Object.keys(ops)) wanted.push(`${method.toUpperCase()} ${path}`);
    }
    expect(wanted.sort()).toEqual(CAPTURE_ROUTES.map((r) => `${r.method} ${r.path}`).sort());
  });
});

describe.each(STAGES)('stage %s', (stage) => {
  const { stages } = testApp({ context: { stage } });
  const core = stages[0]?.core;
  if (core === undefined) throw new Error('stage missing');
  const template = Template.fromStack(core);
  const t = template.toJSON() as { Resources: Record<string, Resource> };
  const all = Object.entries(t.Resources);
  const ofType = (type: string): [string, Resource][] => all.filter(([, r]) => r.Type === type);
  const one = (type: string, prop: string, value: string): [string, Resource] => {
    const hit = ofType(type).filter(([, r]) => r.Properties[prop] === value);
    expect(hit, `${type} ${value}`).toHaveLength(1);
    const first = hit[0];
    if (first === undefined) throw new Error('missing');
    return first;
  };
  const name = `cupmark-${stage}-admin-capture`;
  const [fnId, fn] = one('AWS::Lambda::Function', 'FunctionName', name);
  const [, role] = one('AWS::IAM::Role', 'RoleName', name);
  const [adminApiId] = one('AWS::ApiGatewayV2::Api', 'Name', `cupmark-${stage}-admin-api`);
  const [appApiId] = one('AWS::ApiGatewayV2::Api', 'Name', `cupmark-${stage}-api`);
  const [photosId] = ofType('AWS::S3::Bucket').find(([, b]) => JSON.stringify(b.Properties.BucketName).includes(`"cupmark-${stage}-photos-"`)) ?? [];
  const statements = (r: Resource): Statement[] =>
    (r.Properties.Policies as { PolicyDocument: { Statement: Statement[] } }[]).flatMap((p) => p.PolicyDocument.Statement);
  const objects = (prefix: string): unknown => ({ 'Fn::Join': ['', [{ 'Fn::GetAtt': [photosId, 'Arn'] }, `/${prefix}*`]] });

  describe('the function', () => {
    it('is arm64 on Node 22 with a reserved concurrency cap, no provisioned concurrency and 14-day logs', () => {
      expect(fn.Properties.Runtime).toBe('nodejs22.x');
      expect(fn.Properties.Architectures).toEqual(['arm64']);
      expect(fn.Properties.ReservedConcurrentExecutions).toBe(ADMIN_LIMITS[stage].concurrency);
      expect(JSON.stringify(t.Resources)).not.toContain('ProvisionedConcurrencyConfig');
      expect(JSON.stringify(fn.Properties)).not.toContain('ProvisionedConcurrency');
      const group = ofType('AWS::Logs::LogGroup').find(([, g]) => g.Properties.LogGroupName === `/aws/lambda/${name}`);
      expect(group?.[1].Properties.RetentionInDays).toBe(14);
      expect(fn.Properties.Tags).toEqual(expect.arrayContaining([{ Key: 'project', Value: 'cupmark' }]));
    });

    it('gets the table, the operator client id, the photo bucket name and the names of the nearby shops switch and host (M11-T34), no secret', () => {
      const env = (fn.Properties.Environment as { Variables: Json }).Variables;
      expect(Object.keys(env).sort()).toEqual(['ANALYSIS_QUEUE_URL', 'ANALYSIS_SETTINGS', 'ANALYSIS_SWITCH_PARAMETER', 'NEARBY_SHOPS_PARAMETER', 'NODE_OPTIONS', 'OPERATOR_CLIENT_ID', 'OVERPASS_HOST', 'PHOTO_BUCKET', 'TABLE_NAME']);
      expect(env.PHOTO_BUCKET).toEqual({ Ref: photosId });
    });
  });

  describe('the role', () => {
    it('allows exactly: the table, raw operator uploads (get, put, delete, delete version), operator captures (get, put, delete, delete version), catalogue copies (put, delete, delete version) and the version listing of those three prefixes', () => {
      const byId = Object.fromEntries(statements(role).map((s) => [s.Sid ?? '', s]));
      expect(Object.keys(byId).sort()).toEqual([
        'AnalysisSwitch',
        'CapturePictureCopies',
        'CaptureVersions',
        'Logs',
        'NearbyShopsSwitch',
        'OperatorCaptures',
        'OperatorRawUploads',
        'QueueBags',
        'Table',
      ]);
      expect(byId.Table?.Action).toEqual([...CAPTURE_TABLE_ACTIONS]);
      expect(JSON.stringify(byId.Table?.Resource)).not.toContain('/index/');
      expect(byId.OperatorRawUploads).toMatchObject({
        Effect: 'Allow',
        Action: ['s3:DeleteObject', 's3:DeleteObjectVersion', 's3:GetObject', 's3:PutObject'],
        Resource: objects('uploads/operator/'),
      });
      expect(byId.OperatorCaptures).toMatchObject({
        Effect: 'Allow',
        Action: ['s3:DeleteObject', 's3:DeleteObjectVersion', 's3:GetObject', 's3:PutObject'],
        Resource: objects('operator-captures/'),
      });
      expect(byId.CapturePictureCopies).toMatchObject({
        Effect: 'Allow',
        Action: ['s3:DeleteObject', 's3:DeleteObjectVersion', 's3:PutObject'],
        Resource: objects('catalogue/'),
      });
      expect(byId.CaptureVersions).toMatchObject({
        Effect: 'Allow',
        Action: 's3:ListBucketVersions',
        Resource: { 'Fn::GetAtt': [photosId, 'Arn'] },
        Condition: { StringLike: { 's3:prefix': ['uploads/operator/*', 'operator-captures/*', 'catalogue/*'] } },
      });
    });

    it('has no grant on the rest of uploads/, no read of catalogue/, no Deny, no wildcard resource and no action wildcard', () => {
      for (const s of statements(role)) {
        expect(s.Effect).toBe('Allow');
        for (const a of list(s.Action)) expect(a, a).not.toContain('*');
        for (const r of list(s.Resource)) expect(JSON.stringify(r)).not.toBe('"*"');
      }
      const text = JSON.stringify(statements(role));
      expect(text).not.toContain('/uploads/*');
      // The one SSM read is the nearby shops switch (M11-T34), checked in its own test below.
      expect(JSON.stringify(statements(role).filter((s) => !['NearbyShopsSwitch', 'AnalysisSwitch', 'QueueBags'].includes(s.Sid ?? '')))).not.toMatch(/ssm:|cognito|bedrock|secretsmanager|kms:|sqs:|lambda:/);
    });

    it('has the permissions boundary and no managed policy', () => {
      expect(role.Properties.PermissionsBoundary).toBeDefined();
      expect(role.Properties.ManagedPolicyArns).toBeUndefined();
    });
  });

  describe('the routes', () => {
    const routes = ofType('AWS::ApiGatewayV2::Route').filter(([, r]) => JSON.stringify(r.Properties.Target ?? '').length > 0);
    const capture = routes.filter(([, r]) => CAPTURE_ROUTES.some((c) => r.Properties.RouteKey === `${c.method} ${c.path}`));

    it('are all on the admin API behind the operator authorizer, none on the app API and none without an authorizer', () => {
      expect(capture).toHaveLength(CAPTURE_ROUTES.length);
      const [authorizerId] = ofType('AWS::ApiGatewayV2::Authorizer').find(([, a]) => (a.Properties.ApiId as Json).Ref === adminApiId) ?? [];
      expect(authorizerId).toBeDefined();
      for (const [, r] of capture) {
        expect((r.Properties.ApiId as Json).Ref, String(r.Properties.RouteKey)).toBe(adminApiId);
        expect(r.Properties.AuthorizationType).toBe('JWT');
        expect((r.Properties.AuthorizerId as Json).Ref).toBe(authorizerId);
      }
      for (const [, r] of routes.filter(([, x]) => (x.Properties.ApiId as Json).Ref === appApiId)) {
        expect(String(r.Properties.RouteKey)).not.toMatch(/\/admin\/|operator/);
      }
    });

    it('are served by the capture function only', () => {
      const integrationIds = new Set(
        capture.map(([, r]) => JSON.stringify(r.Properties.Target)).map((x) => /Integration[A-Za-z0-9]+/.exec(x)?.[0]),
      );
      expect(integrationIds.size).toBe(1);
      const integration = ofType('AWS::ApiGatewayV2::Integration').filter(([, i]) => JSON.stringify(i.Properties.IntegrationUri).includes(fnId));
      expect(integration).toHaveLength(1);
    });
  });

  // ADR 0088 Open item 6 (nothing in prod without its own yes) is kept by the deploy step, not by the
  // template: the capture function, its routes and the bucket's CORS rule have the same shape in both
  // stages, as every other test of this app expects the stages to be equal. Nothing is deployed to prod
  // by M11-T10; the prod deploy needs the owner's own approval (M11-T17).
  describe('the photo bucket', () => {
    const photos = t.Resources[String(photosId)];
    if (photos === undefined) throw new Error('photo bucket missing');
    const rules = (photos.Properties.LifecycleConfiguration as { Rules: Record<string, unknown>[] }).Rules;

    it('expires operator captures after 90 days and their noncurrent versions 1 day later', () => {
      expect(rules.filter((r) => r.Prefix === 'operator-captures/')).toEqual([
        { Id: 'expire-operator-captures', Status: 'Enabled', Prefix: 'operator-captures/', ExpirationInDays: 90, NoncurrentVersionExpiration: { NoncurrentDays: 1 } },
      ]);
    });

    it('expires raw uploads, uploads/operator/ among them, after 1 day, noncurrent versions 1 day later', () => {
      const key = 'uploads/operator/00000000.jpg';
      const hit = rules.filter((r) => typeof r.Prefix === 'string' && key.startsWith(r.Prefix) && r.ExpirationInDays !== undefined);
      expect(hit).toEqual([
        { Id: 'expire-raw-uploads', Status: 'Enabled', Prefix: 'uploads/', ExpirationInDays: 1, NoncurrentVersionExpiration: { NoncurrentDays: 1 } },
      ]);
    });

    it('allows POST from the one origin of the admin page and nothing else', () => {
      const cors = (photos.Properties.CorsConfiguration as { CorsRules: Json[] }).CorsRules;
      expect(cors).toHaveLength(1);
      expect(cors[0]?.AllowedMethods).toEqual(['POST']);
      const [distributionId] = ofType('AWS::CloudFront::Distribution')[0] ?? [];
      expect(cors[0]?.AllowedOrigins).toEqual([{ 'Fn::Join': ['', ['https://', { 'Fn::GetAtt': [distributionId, 'DomainName'] }]] }]);
      expect(Object.keys(cors[0] ?? {}).sort()).toEqual(['AllowedMethods', 'AllowedOrigins', 'MaxAge']);
    });
  });

  describe('the app', () => {
    it('has no permission on operator-captures/ in any role but the capture role, and only the roles that take operator photos can read or write uploads/operator/', () => {
      for (const [, r] of ofType('AWS::IAM::Role')) {
        // The worker's own grants are pinned in admin-capture-analysis.test.ts.
        if (r.Properties.RoleName === name || r.Properties.RoleName === `${name}-worker`) continue;
        // The tutorials function stages operator photos the same way; its grants are pinned in tutorials.test.ts.
        if (r.Properties.RoleName === `cupmark-${stage}-admin-tutorials`) continue;
        // The package photo upload of the admin write function; its grants are pinned in admin-write.test.ts.
        const takesPackagePhotos = r.Properties.RoleName === `cupmark-${stage}-admin-write`;
        for (const s of statements(r)) {
          const text = JSON.stringify(s.Resource);
          expect(text, String(r.Properties.RoleName)).not.toContain('operator-captures');
          if (takesPackagePhotos) continue;
          if (text.includes('uploads/operator')) expect(s.Effect, String(r.Properties.RoleName)).toBe('Deny');
        }
      }
    });

    it('keeps the app pool and the app API routes: no capture route there', () => {
      const appRoutes = ofType('AWS::ApiGatewayV2::Route').filter(([, r]) => (r.Properties.ApiId as Json).Ref === appApiId);
      for (const [, r] of appRoutes) {
        for (const c of CAPTURE_ROUTES) expect(r.Properties.RouteKey).not.toBe(`${c.method} ${c.path}`);
      }
    });
  });

  describe('the fallback picture switch (M11-T29)', () => {
    it('is a name only: no parameter resource, read by the API role on exactly that parameter', () => {
      expect(ofType('AWS::SSM::Parameter').filter(([, r]) => ![`/cupmark/${stage}/tutorials-enabled`, `/cupmark/${stage}/sharing-enabled`, `/cupmark/${stage}/shelf-stats-enabled`, `/cupmark/${stage}/coach-enabled`].includes(String(r.Properties.Name)))).toEqual([]);
      const [, api] = one('AWS::IAM::Role', 'RoleName', `cupmark-${stage}-api`);
      const reads = statements(api).filter((s) => JSON.stringify(s.Resource).includes('capture-pictures-enabled'));
      expect(reads).toHaveLength(1);
      expect(reads[0]).toMatchObject({ Effect: 'Allow', Action: 'ssm:GetParameter' });
      expect(JSON.stringify(reads[0]?.Resource)).toContain(`:parameter/cupmark/${stage}/capture-pictures-enabled`);
      expect(JSON.stringify(reads[0]?.Resource)).not.toContain('*');
    });
  });

  describe('the nearby shops switch (M11-T34)', () => {
    it('gives the capture role ssm:GetParameter on exactly one standard parameter and nothing else of SSM', () => {
      const ssm = statements(role).filter((s) => JSON.stringify(s).includes('ssm:') && s.Sid === 'NearbyShopsSwitch');
      expect(ssm).toHaveLength(1);
      expect(ssm[0]).toMatchObject({ Sid: 'NearbyShopsSwitch', Effect: 'Allow', Action: 'ssm:GetParameter' });
      const resource = JSON.stringify(ssm[0]?.Resource);
      expect(resource).toContain(`:parameter/cupmark/${stage}/nearby-shops-enabled`);
      expect(resource).not.toContain('*');
      expect(nearbyShopsSwitchParameter(stage)).toBe(`/cupmark/${stage}/nearby-shops-enabled`);
    });

    it('no other role may read that parameter', () => {
      for (const [, r] of ofType('AWS::IAM::Role')) {
        if (r.Properties.RoleName === name) continue;
        expect(JSON.stringify(statements(r)), String(r.Properties.RoleName)).not.toContain('nearby-shops-enabled');
      }
    });

    it('names the parameter and the Overpass host in the environment, creates no parameter and keeps the function outside a VPC', () => {
      const env = ((fn.Properties.Environment as Json).Variables as Record<string, unknown>);
      expect(env.NEARBY_SHOPS_PARAMETER).toBe(`/cupmark/${stage}/nearby-shops-enabled`);
      expect(env.OVERPASS_HOST).toBe(DEFAULT_OVERPASS_HOST);
      expect(DEFAULT_OVERPASS_HOST).toBe('overpass.openstreetmap.fr');
      expect(JSON.stringify(t.Resources)).not.toContain('overpass-api.de');
      expect(ofType('AWS::SSM::Parameter').filter(([, r]) => ![`/cupmark/${stage}/tutorials-enabled`, `/cupmark/${stage}/sharing-enabled`, `/cupmark/${stage}/shelf-stats-enabled`, `/cupmark/${stage}/coach-enabled`].includes(String(r.Properties.Name)))).toEqual([]);
      expect(fn.Properties.VpcConfig).toBeUndefined();
      expect(ofType('AWS::EC2::VPC')).toEqual([]);
      expect(ofType('AWS::EC2::NatGateway')).toEqual([]);
    });

    it('takes the host from the context, or none, and refuses an invalid one at synth', () => {
      expect(overpassHostOf(stage, undefined)).toBe('overpass.openstreetmap.fr');
      expect(overpassHostOf(stage, 'overpass.example.eu')).toBe('overpass.example.eu');
      expect(overpassHostOf(stage, '')).toBe('');
      for (const bad of ['https://x.example', 'x.example/path', 'UPPER.example', 'localhost', 3]) {
        expect(() => overpassHostOf(stage, bad)).toThrow(/cupmark:overpassHost/);
      }
      const otherCore = testApp({ context: { stage, 'cupmark:overpassHost': 'ovp.dresel.systems' } }).stages[0]?.core;
      if (otherCore === undefined) throw new Error('stage missing');
      const resources = (Template.fromStack(otherCore).toJSON() as { Resources: Record<string, Resource> }).Resources;
      const otherFn = Object.values(resources).find((r) => r.Type === 'AWS::Lambda::Function' && r.Properties.FunctionName === name);
      const env = (otherFn?.Properties.Environment as { Variables: Json }).Variables;
      expect(env.OVERPASS_HOST).toBe('ovp.dresel.systems');
    });

    it('routes GET /admin/nearby_shops on the admin API behind the operator authorizer, and on no other API', () => {
      const hit = ofType('AWS::ApiGatewayV2::Route').filter(([, r]) => r.Properties.RouteKey === 'GET /admin/nearby_shops');
      expect(hit).toHaveLength(1);
      const [, r] = hit[0] ?? [];
      expect((r?.Properties.ApiId as Json).Ref).toBe(adminApiId);
      expect(r?.Properties.AuthorizationType).toBe('JWT');
    });
  });

  it('adds no fixed-fee or networking resource type', () => {
    const types = new Set(all.map(([, r]) => r.Type));
    for (const prefix of ['AWS::WAF', 'AWS::Route53', 'AWS::KMS', 'AWS::SecretsManager', 'AWS::EC2', 'AWS::RDS', 'AWS::ElastiCache', 'AWS::OpenSearch', 'AWS::Bedrock']) {
      expect([...types].filter((x) => x.startsWith(prefix)), prefix).toEqual([]);
    }
  });
});
