// M4-T38: the admin pool, its authorizer, the admin read function and the admin API.
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { Template } from 'aws-cdk-lib/assertions';
import { describe, expect, it } from 'vitest';
import {
  ADMIN_GROUP_NAME,
  ADMIN_LIMITS,
  ADMIN_READ_ROUTES,
  OPERATOR_OUTPUTS,
} from '../src/admin.ts';
import { CAPTURE_ROUTES } from '../src/admin-capture.ts';
import { HIGHLIGHT_ADMIN_ROUTES } from '../src/admin-highlight.ts';
import { ADMIN_WRITE_PHOTO_ROUTES, ADMIN_WRITE_ROUTES } from '../src/admin-write.ts';
import { TUTORIALS_ADMIN_ROUTES } from '../src/tutorials.ts';
import { STAGES } from '../src/config.ts';
import type { StageName } from '../src/config.ts';
import { FORBIDDEN_FOR_TEST } from './admin-forbidden.ts';
import { checkApp, formatViolations } from '../src/guards.ts';
import { testApp } from './helpers.ts';

type Json = Record<string, unknown>;
interface Resource {
  Type: string;
  Properties: Json;
  DeletionPolicy?: string;
  UpdateReplacePolicy?: string;
}
interface Statement {
  Sid?: string;
  Effect: string;
  Action: string | string[];
  Resource: unknown;
}

const requireFromBackend = createRequire(new URL('../../backend/package.json', import.meta.url));
const yaml = requireFromBackend('yaml') as { parse: (text: string) => unknown };

function templateJson(stage: StageName): { Resources: Record<string, Resource>; Outputs: Record<string, { Value: unknown }> } {
  const { stages } = testApp({ context: { stage } });
  const s = stages[0];
  if (s === undefined) throw new Error(`stage ${stage} missing`);
  return Template.fromStack(s.core).toJSON() as ReturnType<typeof templateJson>;
}

const list = <T>(v: T | T[] | undefined): T[] => (v === undefined ? [] : Array.isArray(v) ? v : [v]);

const SHELF_STATS_ROUTE = '/admin/shelf_stats';

describe('the admin routes and the contract', () => {
  it('are exactly the 22 GET routes (the deals of ADR 0121; the contributor, submission and unverified bean reads of ADR 0069; the coffee list of 0.19.0 and the curated makers and entries; the coach ratings of 0.18.0; the ten of admin API 0.4.0, the draft photo preview of 0.9.0 and the shelf statistics of 0.13.0; the coach sessions of 0.15.0 left in 0.17.0), and the handler serves all of them', () => {
    const file = fileURLToPath(new URL('../../contracts/admin.openapi.yaml', import.meta.url));
    const doc = yaml.parse(readFileSync(file, 'utf8')) as { paths: Record<string, Record<string, unknown>> };
    expect(ADMIN_READ_ROUTES).toHaveLength(22);
    for (const path of ['/admin/contributions', '/admin/unverified_beans', '/admin/contributors', '/admin/contributors/{contributor_code}']) expect(ADMIN_READ_ROUTES).toContain(path);
    for (const path of ['/admin/coffees', '/admin/curated_makers', '/admin/curated_entries']) expect(ADMIN_READ_ROUTES).toContain(path);
    expect(ADMIN_READ_ROUTES).not.toContain('/admin/coach_sessions');
    expect(ADMIN_READ_ROUTES).toContain('/admin/photos/{photo_id}');
    expect(ADMIN_READ_ROUTES).toContain(SHELF_STATS_ROUTE);
    for (const path of ADMIN_READ_ROUTES) expect(doc.paths[path]?.get, `GET ${path}`).toBeDefined();
    expect(new Set(ADMIN_READ_ROUTES).size).toBe(22);
    // The routing table of the Lambda names the same paths.
    const source = readFileSync(fileURLToPath(new URL('../../backend/src/admin/read-api.ts', import.meta.url)), 'utf8');
    for (const path of ADMIN_READ_ROUTES) {
      expect(source, path).toContain(path.replace(/\{(lookup_id|photo_id|contributor_code)\}/, '').replace(/\/$/, ''));
    }
  });
});

describe.each(STAGES)('stage %s', (stage) => {
  const t = templateJson(stage);
  const all = Object.entries(t.Resources);
  const ofType = (type: string): [string, Resource][] => all.filter(([, r]) => r.Type === type);
  const named = (type: string, prop: string, name: string): [string, Resource] => {
    const hit = ofType(type).filter(([, r]) => r.Properties[prop] === name);
    expect(hit, `${type} ${name}`).toHaveLength(1);
    const first = hit[0];
    if (first === undefined) throw new Error('missing');
    return first;
  };
  const [poolId, pool] = named('AWS::Cognito::UserPool', 'UserPoolName', `cupmark-${stage}-operator`);
  const [appPoolId, appPool] = named('AWS::Cognito::UserPool', 'UserPoolName', `cupmark-${stage}-users`);
  const [clientId, client] = named('AWS::Cognito::UserPoolClient', 'ClientName', `cupmark-${stage}-operator-web`);
  const [apiId, api] = named('AWS::ApiGatewayV2::Api', 'Name', `cupmark-${stage}-admin-api`);
  const [appApiId] = named('AWS::ApiGatewayV2::Api', 'Name', `cupmark-${stage}-api`);
  const [fnId, fn] = named('AWS::Lambda::Function', 'FunctionName', `cupmark-${stage}-admin-read`);
  const authorizers = ofType('AWS::ApiGatewayV2::Authorizer').filter(([, a]) => (a.Properties.ApiId as Json).Ref === apiId);
  const routes = ofType('AWS::ApiGatewayV2::Route').filter(([, r]) => (r.Properties.ApiId as Json).Ref === apiId);

  describe('the operator pool', () => {
    it('is named cupmark-<stage>-operator, on the Lite plan (no Plus, no advanced security), tagged', () => {
      expect(pool.Properties.UserPoolTier).toBe('LITE');
      expect(pool.Properties.UserPoolAddOns).toBeUndefined();
      expect(pool.Properties.UserPoolTags).toEqual({ project: 'cupmark', stage });
    });

    it('has no sign-up: users are created by the owner or a deputy, and no invitation message is configured', () => {
      expect(pool.Properties.AdminCreateUserConfig).toEqual({ AllowAdminCreateUserOnly: true });
      expect(pool.Properties.AutoVerifiedAttributes).toEqual([]);
      expect(pool.Properties.AccountRecoverySetting).toEqual({ RecoveryMechanisms: [{ Name: 'admin_only', Priority: 1 }] });
      expect(pool.Properties.EmailConfiguration).toBeUndefined();
      expect(pool.Properties.SmsConfiguration).toBeUndefined();
    });

    it('requires TOTP and nothing else: no SMS second factor', () => {
      expect(pool.Properties.MfaConfiguration).toBe('ON');
      expect(pool.Properties.EnabledMfas).toEqual(['SOFTWARE_TOKEN_MFA']);
    });

    it('is RETAIN with deletion protection ACTIVE', () => {
      expect(pool.DeletionPolicy).toBe('Retain');
      expect(pool.UpdateReplacePolicy).toBe('Retain');
      expect(pool.Properties.DeletionProtection).toBe('ACTIVE');
    });

    it('has a hosted domain prefix cupmark-<stage>-operator and no custom domain', () => {
      const domains = ofType('AWS::Cognito::UserPoolDomain').filter(([, d]) => (d.Properties.UserPoolId as Json).Ref === poolId);
      expect(domains).toHaveLength(1);
      expect(domains[0]?.[1].Properties.Domain).toBe(`cupmark-${stage}-operator`);
      expect(domains[0]?.[1].Properties.CustomDomainConfig).toBeUndefined();
    });

    it('has the admins group, with no IAM role attached', () => {
      const groups = ofType('AWS::Cognito::UserPoolGroup');
      expect(groups).toHaveLength(1);
      expect(groups[0]?.[1].Properties.GroupName).toBe(ADMIN_GROUP_NAME);
      expect((groups[0]?.[1].Properties.UserPoolId as Json).Ref).toBe(poolId);
      expect(groups[0]?.[1].Properties.RoleArn).toBeUndefined();
    });

    it('leaves the app pool unchanged: still users, MFA off, Apple only', () => {
      expect(appPoolId).not.toBe(poolId);
      expect(appPool.Properties.MfaConfiguration).toBe('OFF');
      const appClients = ofType('AWS::Cognito::UserPoolClient').filter(([, c]) => (c.Properties.UserPoolId as Json).Ref === appPoolId);
      expect(appClients).toHaveLength(1);
      expect(appClients[0]?.[1].Properties.SupportedIdentityProviders).toEqual(['SignInWithApple']);
    });
  });

  describe('the operator client', () => {
    const props = (): Json => client.Properties;

    it('belongs to the operator pool, has no secret and uses the authorization code flow only (PKCE, no implicit flow)', () => {
      expect((props().UserPoolId as Json).Ref).toBe(poolId);
      expect(props().GenerateSecret).toBe(false);
      expect(props().AllowedOAuthFlowsUserPoolClient).toBe(true);
      expect(props().AllowedOAuthFlows).toEqual(['code']);
      expect(props().AllowedOAuthScopes).toEqual(['openid']);
    });

    it('allows no password, SRP or custom flow from the client, and only the pool\'s own sign-in', () => {
      expect(props().ExplicitAuthFlows).toEqual(['ALLOW_REFRESH_TOKEN_AUTH']);
      expect(props().SupportedIdentityProviders).toEqual(['COGNITO']);
    });

    it('issues 60-minute access tokens and a refresh token of at most a day', () => {
      expect(props().AccessTokenValidity).toBe(60);
      expect(props().IdTokenValidity).toBe(60);
      expect(props().TokenValidityUnits).toMatchObject({ AccessToken: 'minutes', IdToken: 'minutes' });
      expect(Number(props().RefreshTokenValidity)).toBeLessThanOrEqual(24 * 60);
      expect(props().EnableTokenRevocation).toBe(true);
      expect(props().PreventUserExistenceErrors).toBe('ENABLED');
    });
  });

  describe('the authorizer', () => {
    it('is the only authorizer of the admin API and is a JWT authorizer on the operator pool and client only', () => {
      expect(authorizers).toHaveLength(1);
      const props = authorizers[0]?.[1].Properties ?? {};
      expect(props.AuthorizerType).toBe('JWT');
      expect(props.IdentitySource).toEqual(['$request.header.Authorization']);
      const config = props.JwtConfiguration as { Audience: Json[]; Issuer: unknown };
      expect(config.Audience).toEqual([{ Ref: clientId }]);
      const issuer = JSON.stringify(config.Issuer);
      expect(issuer).toContain('cognito-idp.eu-central-1');
      expect(issuer).toContain(poolId);
      expect(issuer).not.toContain(appPoolId);
    });

    it('is not the app API\'s authorizer: that one keeps the app pool and the app client', () => {
      const appAuthorizers = ofType('AWS::ApiGatewayV2::Authorizer').filter(([, a]) => (a.Properties.ApiId as Json).Ref === appApiId);
      expect(appAuthorizers).toHaveLength(1);
      const issuer = JSON.stringify((appAuthorizers[0]?.[1].Properties.JwtConfiguration as Json).Issuer);
      expect(issuer).toContain(appPoolId);
      expect(issuer).not.toContain(poolId);
    });

    it('is attached to every admin route, none is open, and no admin route is on the app API', () => {
      expect(routes).toHaveLength(ADMIN_READ_ROUTES.length + CAPTURE_ROUTES.length + HIGHLIGHT_ADMIN_ROUTES.length + TUTORIALS_ADMIN_ROUTES.length + ADMIN_WRITE_ROUTES.length + ADMIN_WRITE_PHOTO_ROUTES.length);
      const authorizerId = authorizers[0]?.[0];
      for (const [, r] of routes) {
        expect(r.Properties.AuthorizationType, String(r.Properties.RouteKey)).toBe('JWT');
        expect((r.Properties.AuthorizerId as Json).Ref).toBe(authorizerId);
      }
      expect(routes.map(([, r]) => r.Properties.RouteKey).sort()).toEqual(
        [...ADMIN_READ_ROUTES.map((p) => `GET ${p}`), ...CAPTURE_ROUTES.map((r) => `${r.method} ${r.path}`), ...HIGHLIGHT_ADMIN_ROUTES.map((r) => `${r.method} ${r.path}`), ...TUTORIALS_ADMIN_ROUTES.map((r) => `${r.method} ${r.path}`), ...[...ADMIN_WRITE_ROUTES, ...ADMIN_WRITE_PHOTO_ROUTES].map((p) => `POST ${p}`)].sort(),
      );
      const appRoutes = ofType('AWS::ApiGatewayV2::Route').filter(([, r]) => (r.Properties.ApiId as Json).Ref === appApiId);
      for (const [, r] of appRoutes) expect(String(r.Properties.RouteKey)).not.toContain('/admin/');
    });
  });

  describe('the admin API', () => {
    it('is an HTTP API with its own $default stage, throttling and automatic deploys', () => {
      expect(api.Properties.ProtocolType).toBe('HTTP');
      // CORS names the page's origin only (admin-site.test.ts).
      expect((api.Properties.CorsConfiguration as Json).AllowOrigins).toHaveLength(1);
      const stages = ofType('AWS::ApiGatewayV2::Stage').filter(([, s]) => (s.Properties.ApiId as Json).Ref === apiId);
      expect(stages).toHaveLength(1);
      const props = stages[0]?.[1].Properties ?? {};
      expect(props.StageName).toBe('$default');
      expect(props.AutoDeploy).toBe(true);
      expect(props.DefaultRouteSettings).toEqual({
        ThrottlingRateLimit: ADMIN_LIMITS[stage].throttleRate,
        ThrottlingBurstLimit: ADMIN_LIMITS[stage].throttleBurst,
      });
    });

    it('has no access log settings and no extra log group: access logging needs account-wide log delivery permissions (ADR 0048 addendum)', () => {
      const stages = ofType('AWS::ApiGatewayV2::Stage').filter(([, s]) => (s.Properties.ApiId as Json).Ref === apiId);
      expect(stages[0]?.[1].Properties.AccessLogSettings).toBeUndefined();
      expect(ofType('AWS::Logs::LogGroup').map(([, g]) => g.Properties.LogGroupName)).not.toContain(`/cupmark/${stage}/admin-api-access`);
    });

    it('integrates only the admin read, capture, highlight, tutorials and write functions (test/admin-capture.test.ts)', () => {
      const integrations = ofType('AWS::ApiGatewayV2::Integration').filter(([, i]) => (i.Properties.ApiId as Json).Ref === apiId);
      expect(integrations).toHaveLength(5);
      expect(integrations.filter(([, i]) => JSON.stringify(i.Properties.IntegrationUri).includes(fnId))).toHaveLength(1);
    });

    it('exports the pool id, the client id, the domain and the API URL', () => {
      for (const name of Object.values(OPERATOR_OUTPUTS)) expect(t.Outputs[name], name).toBeDefined();
      expect(JSON.stringify(t.Outputs[OPERATOR_OUTPUTS.poolId]?.Value)).toContain(poolId);
      expect(JSON.stringify(t.Outputs[OPERATOR_OUTPUTS.clientId]?.Value)).toContain(clientId);
      expect(t.Outputs[OPERATOR_OUTPUTS.apiUrl]).toBeDefined();
    });
  });

  describe('the admin read function', () => {
    it('runs on Node 22 arm64 with a reserved concurrency cap, 14-day logs and the table and client id in its environment', () => {
      expect(fn.Properties.Runtime).toBe('nodejs22.x');
      expect(fn.Properties.Architectures).toEqual(['arm64']);
      expect(fn.Properties.ReservedConcurrentExecutions).toBe(ADMIN_LIMITS[stage].concurrency);
      const env = (fn.Properties.Environment as { Variables: Json }).Variables;
      expect(Object.keys(env).sort()).toEqual(['NODE_OPTIONS', 'OPERATOR_CLIENT_ID', 'PHOTO_BUCKET', 'SHELF_STATS_SWITCH_PARAMETER', 'TABLE_NAME']);
      expect(env.OPERATOR_CLIENT_ID).toEqual({ Ref: clientId });
      const group = ofType('AWS::Logs::LogGroup').find(([, g]) => g.Properties.LogGroupName === `/aws/lambda/cupmark-${stage}-admin-read`);
      expect(group?.[1].Properties.RetentionInDays).toBe(14);
    });

    it('runs from the admin-read bundle', () => {
      const code = fn.Properties.Code as { S3Key: string };
      expect(code.S3Key).toMatch(/\.zip$/);
    });

    it('has a role that may read the table and its gsi1, read tutorial photos and write its own logs, nothing else', () => {
      const role = ofType('AWS::IAM::Role').find(([, r]) => r.Properties.RoleName === `cupmark-${stage}-admin-read`)?.[1];
      expect(role).toBeDefined();
      const policies = role?.Properties.Policies as { PolicyDocument: { Statement: Statement[] } }[];
      const statements = policies.flatMap((p) => p.PolicyDocument.Statement);
      const byId = Object.fromEntries(statements.map((s) => [s.Sid ?? '', s]));
      expect(Object.keys(byId).sort()).toEqual(['CataloguePictures', 'FeedbackIndex', 'Logs', 'ReviewPhotos', 'ShelfStatsRead', 'ShelfStatsSwitch', 'Table', 'TutorialPhotos']);
      expect(list(byId.Table?.Action).sort()).toEqual(['dynamodb:BatchGetItem', 'dynamodb:GetItem', 'dynamodb:Query']);
      expect(list(byId.FeedbackIndex?.Action)).toEqual(['dynamodb:Query']);
      expect(JSON.stringify(byId.FeedbackIndex?.Resource)).toMatch(/\/index\/gsi1"/);
      expect(JSON.stringify(byId.Table?.Resource)).not.toContain('/index/');
      for (const s of statements) {
        expect(s.Effect).toBe('Allow');
        for (const action of list(s.Action)) expect(action, action).toMatch(/^(dynamodb:(BatchGetItem|GetItem|Query)|s3:GetObject|ssm:GetParameter|logs:(CreateLogStream|PutLogEvents))$/);
        for (const resource of list(s.Resource)) expect(JSON.stringify(resource)).not.toBe('"*"');
      }
      expect(role?.Properties.PermissionsBoundary).toBeDefined();
      expect(role?.Properties.ManagedPolicyArns).toBeUndefined();
    });

    it('reads tutorial, catalogue, contribution and label photos by one action (ADR 0069, ADR 0092 point 5, ADR 0118 point 11): no list, no write, no delete, no other prefix', () => {
      const role = ofType('AWS::IAM::Role').find(([, r]) => r.Properties.RoleName === `cupmark-${stage}-admin-read`)?.[1];
      const statements = (role?.Properties.Policies as { PolicyDocument: { Statement: Statement[] } }[]).flatMap((p) => p.PolicyDocument.Statement);
      const photos = statements.find((x) => x.Sid === 'TutorialPhotos');
      expect(photos?.Effect).toBe('Allow');
      expect(photos?.Action).toEqual('s3:GetObject');
      // Exactly the objects of `tutorial/` in the photo bucket: one resource, no list of prefixes, no bucket-level ARN.
      expect(photos?.Resource).toEqual({ 'Fn::Join': ['', [{ 'Fn::GetAtt': [expect.stringMatching(/^Data.*PhotoBucket/) as unknown as string, 'Arn'] }, '/tutorial/*']] });
      const pictures = statements.find((x) => x.Sid === 'CataloguePictures');
      expect(pictures?.Action).toEqual('s3:GetObject');
      expect(pictures?.Resource).toEqual({ 'Fn::Join': ['', [{ 'Fn::GetAtt': [expect.stringMatching(/^Data.*PhotoBucket/) as unknown as string, 'Arn'] }, '/catalogue/*']] });
      const review = statements.find((x) => x.Sid === 'ReviewPhotos');
      expect(review?.Action).toEqual('s3:GetObject');
      const bucketArn = { 'Fn::GetAtt': [expect.stringMatching(/^Data.*PhotoBucket/) as unknown as string, 'Arn'] };
      expect(review?.Resource).toEqual([{ 'Fn::Join': ['', [bucketArn, '/contributions/*']] }, { 'Fn::Join': ['', [bucketArn, '/labels/*']] }]);
      expect(statements.filter((x) => JSON.stringify(x).includes('s3:'))).toHaveLength(3);
      // The function knows the bucket, so the photo route can read it.
      const variables = (fn.Properties.Environment as { Variables: Json }).Variables;
      expect(JSON.stringify(variables.PHOTO_BUCKET)).toMatch(/PhotoBucket/);
    });

    it('has the shelf statistics route behind the operator authorizer only, with the app API and the notifications route unaffected (ADR 0086 point 2)', () => {
      const hit = routes.filter(([, r]) => r.Properties.RouteKey === `GET ${SHELF_STATS_ROUTE}`);
      expect(hit).toHaveLength(1);
      const route = hit[0]?.[1];
      expect(route?.Properties.AuthorizationType).toBe('JWT');
      expect((route?.Properties.AuthorizerId as Json).Ref).toBe(authorizers[0]?.[0]);
      const appRoutes = ofType('AWS::ApiGatewayV2::Route').filter(([, r]) => (r.Properties.ApiId as Json).Ref === appApiId);
      expect(appRoutes.filter(([, r]) => String(r.Properties.RouteKey).includes('shelf_stats'))).toEqual([]);
    });

    it('reads the shelf statistics switch and its items by the narrowest statements (ADR 0086 points 2 and 6): one parameter, Query and GetItem in one partition, no Scan', () => {
      const role = ofType('AWS::IAM::Role').find(([, r]) => r.Properties.RoleName === `cupmark-${stage}-admin-read`)?.[1];
      const statements = (role?.Properties.Policies as { PolicyDocument: { Statement: Statement[] } }[]).flatMap((p) => p.PolicyDocument.Statement);
      // One SSM read, of one parameter by its exact ARN: this switch.
      const ssm = statements.filter((x) => list(x.Action).some((a) => a.startsWith('ssm:')));
      expect(ssm.map((x) => x.Sid).sort()).toEqual(['ShelfStatsSwitch']);
      for (const s of ssm) {
        expect(s.Action).toBe('ssm:GetParameter');
        expect(JSON.stringify(s.Resource)).not.toContain('*');
      }
      expect(JSON.stringify(ssm.find((x) => x.Sid === 'ShelfStatsSwitch')?.Resource)).toContain(`parameter/cupmark/${stage}/shelf-stats-enabled`);
      const items = statements.find<Statement & { Condition?: unknown }>((x): x is Statement & { Condition?: unknown } => x.Sid === 'ShelfStatsRead');
      expect(list(items?.Action).sort()).toEqual(['dynamodb:GetItem', 'dynamodb:Query']);
      expect(items?.Condition).toEqual({ 'ForAllValues:StringLike': { 'dynamodb:LeadingKeys': ['ADMIN#SHELFSTATS*'] } });
      expect(JSON.stringify(statements)).not.toContain('dynamodb:Scan');
      expect(JSON.stringify(statements)).not.toMatch(/dynamodb:(Put|Update|Delete|BatchWrite)/);
      const variables = (fn.Properties.Environment as { Variables: Json }).Variables;
      expect(variables.SHELF_STATS_SWITCH_PARAMETER).toBe(`/cupmark/${stage}/shelf-stats-enabled`);
    });

    it('gets no write, scan, SSM, Cognito or Apple permission anywhere in the template, and no S3 beyond the four photo reads', () => {
      const text = JSON.stringify(
        ofType('AWS::IAM::Role')
          .filter(([, r]) => r.Properties.RoleName === `cupmark-${stage}-admin-read`)
          // The one SSM exception (ADR 0086 point 6) is pinned by its own tests above; nothing else in SSM may appear.
          .map(([, r]) => (r.Properties.Policies as { PolicyDocument: { Statement: Statement[] } }[]).map((p) => p.PolicyDocument.Statement.filter((x) => x.Sid !== 'ShelfStatsSwitch'))),
      );
      for (const bad of FORBIDDEN_FOR_TEST.filter((x) => x !== 's3:')) expect(text, bad).not.toContain(bad);
      for (const bad of ['s3:PutObject', 's3:DeleteObject', 's3:DeleteObjectVersion', 's3:ListBucket', 's3:ListBucketVersions', 's3:*', 's3:Get*']) expect(text, bad).not.toContain(bad);
      expect(text).not.toContain('uploads/operator');
    });
  });

  describe('the stack as a whole', () => {
    it('passes every guard (names, tags, no fixed-fee type, boundary, least privilege)', () => {
      expect(formatViolations(checkApp(testApp({ context: { stage } }).app))).toBe('');
    });

    it('holds no fixed-fee resource: no WAF, Route 53, other CloudFront types, KMS key, Secrets Manager, NAT, VPC endpoint or provisioned concurrency', () => {
      const types = new Set(all.map(([, r]) => r.Type));
      // CloudFront is allowed for the page's hosting only (M4-T39, admin-site.test.ts).
      expect([...types].filter((x) => x.startsWith('AWS::CloudFront')).sort()).toEqual([
        'AWS::CloudFront::Distribution',
        'AWS::CloudFront::OriginAccessControl',
        'AWS::CloudFront::ResponseHeadersPolicy',
      ]);
      for (const prefix of ['AWS::WAF', 'AWS::Route53', 'AWS::KMS', 'AWS::SecretsManager', 'AWS::EC2', 'AWS::RDS', 'AWS::ElastiCache', 'AWS::OpenSearch']) {
        expect([...types].filter((x) => x.startsWith(prefix)), prefix).toEqual([]);
      }
      expect(JSON.stringify(t.Resources)).not.toContain('ProvisionedConcurrencyConfig');
      expect(JSON.stringify(pool.Properties)).not.toContain('AdvancedSecurity');
    });

    it('names every admin resource with the cupmark- prefix and tags it project=cupmark', () => {
      for (const name of [pool.Properties.UserPoolName, client.Properties.ClientName, api.Properties.Name, fn.Properties.FunctionName]) {
        expect(String(name).startsWith('cupmark-')).toBe(true);
      }
      expect(pool.Properties.UserPoolTags).toMatchObject({ project: 'cupmark' });
      expect(api.Properties.Tags).toMatchObject({ project: 'cupmark' });
      expect(fn.Properties.Tags).toEqual(expect.arrayContaining([{ Key: 'project', Value: 'cupmark' }]));
    });

    it('never puts a user, a password or a secret into the template', () => {
      const text = JSON.stringify(t);
      expect(text).not.toMatch(/AWS::Cognito::UserPoolUser\b/);
      expect(text).not.toMatch(/"TemporaryPassword"|"ClientSecret"/);
    });
  });
});
