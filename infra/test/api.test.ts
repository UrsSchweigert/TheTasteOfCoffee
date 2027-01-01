// M1-T2: the HTTP API, its routes and authorizer, and the two Lambda functions with
// their roles and log groups. The route list is checked against contracts/openapi.yaml.
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { Template } from 'aws-cdk-lib/assertions';
import { describe, expect, it } from 'vitest';
import {
  ACCOUNT_DELETION_PHOTO_PREFIXES,
  API_COGNITO_ACTIONS,
  CATALOGUE_IMAGE_PREFIX,
  GO_THROTTLE,
  NOTIFICATION_THROTTLE,
  STAGE_LIMITS,
  coffeeDbKeyParameter,
  coffeeDbSwitchParameter,
  cursorKeyParameter,
} from '../src/api.ts';
import { ADMIN_READ_ROUTES } from '../src/admin.ts';
import { HIGHLIGHT_ADMIN_ROUTES } from '../src/admin-highlight.ts';
import { COACH_LIMITS } from '../src/coach.ts';
import { ADMIN_WRITE_PHOTO_ROUTES, ADMIN_WRITE_ROUTES } from '../src/admin-write.ts';
import { TUTORIALS_ADMIN_ROUTES } from '../src/tutorials.ts';
import { CAPTURE_ROUTES } from '../src/admin-capture.ts';
import { CONTRIBUTION_PHOTO_PREFIX, DELETION_LOG_PREFIX, LABEL_PHOTO_PREFIX, UPLOAD_PHOTO_PREFIX } from '../src/data.ts';
import { backendBundle } from '../src/functions.ts';
import { STAGES, STAGE_SETTINGS, WRITE_RATE_LIMIT } from '../src/config.ts';
import type { StageName } from '../src/config.ts';
import { API_ROUTES, UNAUTHENTICATED_ROUTES, routeKey } from '../src/routes.ts';
import { testApp } from './helpers.ts';

type Resource = { Type: string; Properties: Record<string, unknown> } & Record<string, unknown>;

// The contract's own YAML parser (backend devDependency `yaml`); infra adds no dependency.
const requireFromBackend = createRequire(new URL('../../backend/package.json', import.meta.url));
const yaml = requireFromBackend('yaml') as { parse: (text: string) => unknown };

interface ContractOperation {
  readonly key: string;
  readonly unauthenticated: boolean;
}

/** Every operation of contracts/openapi.yaml: `METHOD /path`, and whether it has `security: []`. */
/**
 * Contract-first operations that no handler serves yet (CLAUDE.md). Empty since M4-T17: every operation of the contract has a route. A new contract-only operation is listed here until its backend and infra tasks are done.
 */
// The curated and contributor operations are routed; what is still listed here waits for its handler.
const CONTRACT_ONLY: string[] = [
  // The offer for one coffee has no source (ADR 0121, parked).
  'GET /beans/{bean_id}/offers',
  // ADR 0127: the offer list waits for its handler and route (M12-T106).
  'GET /offers/coffees',
];

function contractOperations(): ContractOperation[] {
  const file = fileURLToPath(new URL('../../contracts/openapi.yaml', import.meta.url));
  const doc = yaml.parse(readFileSync(file, 'utf8')) as { paths: Record<string, Record<string, { security?: unknown[] }>> };
  const methods = ['get', 'put', 'post', 'delete', 'patch', 'head', 'options', 'trace'];
  return Object.entries(doc.paths)
    .flatMap(([path, item]) =>
      Object.entries(item)
        .filter(([method]) => methods.includes(method))
        .map(([method, op]) => ({
          key: `${method.toUpperCase()} ${path}`,
          unauthenticated: Array.isArray(op.security) && op.security.length === 0,
        })),
    )
    .filter((o) => !CONTRACT_ONLY.includes(o.key));
}

function templateOf(stage: StageName): Template {
  const { stages } = testApp({ context: { stage } });
  const s = stages[0];
  if (s === undefined) throw new Error(`stage ${stage} missing`);
  return Template.fromStack(s.core);
}

/** The app's resources: the admin construct's (`Admin...`, M4-T38) are tested in admin.test.ts. */
function resources(template: Template, type: string): [string, Resource][] {
  return (Object.entries(template.findResources(type)) as [string, Resource][]).filter(([id]) => !id.startsWith('Admin'));
}

function only(template: Template, type: string): [string, Resource] {
  const found = resources(template, type);
  expect(found, type).toHaveLength(1);
  const first = found[0];
  if (first === undefined) throw new Error(`no ${type}`);
  return first;
}

function byName(template: Template, type: string, nameProp: string, name: string): [string, Resource] {
  const hits = resources(template, type).filter(([, r]) => r.Properties[nameProp] === name);
  expect(hits, `${type} ${name}`).toHaveLength(1);
  const hit = hits[0];
  if (hit === undefined) throw new Error(`no ${type} ${name}`);
  return hit;
}

describe('the route list', () => {
  it('matches the operations of contracts/openapi.yaml exactly (method and path)', () => {
    const contract = contractOperations().map((o) => o.key).sort();
    const routes = API_ROUTES.map(routeKey).sort();
    expect(routes).toEqual(contract);
    expect(new Set(routes).size).toBe(routes.length);
  });

  it('leaves the authorizer off exactly the routes the contract marks `security: []`, and only listed ones', () => {
    const contractOpen = contractOperations().filter((o) => o.unauthenticated).map((o) => o.key).sort();
    const routesOpen = API_ROUTES.filter((r) => r.auth === 'none').map(routeKey).sort();
    expect(routesOpen).toEqual(contractOpen);
    expect(routesOpen).toEqual([...UNAUTHENTICATED_ROUTES].sort());
    // ADR 0007 (health), ADR 0049 (App Store notifications) and ADR 0121 (the deal redirect).
    expect(UNAUTHENTICATED_ROUTES).toEqual(['GET /health', 'POST /apple/notifications', 'GET /go/{placement_id}']);
  });

  it('sends GET /health to the health function, GET /catalogue_pictures/{image_id} to the picture function and the four coach routes to the coach function and everything else to the API function', () => {
    for (const r of API_ROUTES) expect(r.target, routeKey(r)).toBe(
        r.path === '/health'
          ? 'health'
          : r.path === '/catalogue_pictures/{image_id}'
            ? 'pictures'
            : r.path === '/tutorials' || r.path === '/tutorial_pictures/{picture_id}'
              ? 'tutorials'
              : r.path === '/coach/explanations' || r.path === '/coach/status' || r.path === '/coach/shop_explanations' || r.path === '/coach/brew_steps'
                ? 'coach'
                : 'api',
      );
  });
});

describe('backend bundles', () => {
  it('fails with a clear message when the backend was not built', () => {
    expect(() => backendBundle('api', '/nonexistent/backend/dist')).toThrow(/Run `npm ci && npm run build` in backend\//);
  });
});

describe.each(STAGES)('stage %s', (stage) => {
  const template = templateOf(stage);
  const [poolId] = only(template, 'AWS::Cognito::UserPool');
  const [clientId] = only(template, 'AWS::Cognito::UserPoolClient');
  const [apiId, api] = only(template, 'AWS::ApiGatewayV2::Api');
  const [authorizerId, authorizer] = only(template, 'AWS::ApiGatewayV2::Authorizer');
  const [apiFnId, apiFn] = byName(template, 'AWS::Lambda::Function', 'FunctionName', `cupmark-${stage}-api`);
  const [tutorialsFnId, tutorialsFn] = byName(template, 'AWS::Lambda::Function', 'FunctionName', `cupmark-${stage}-tutorials-read`);
  const [coachFnId] = byName(template, 'AWS::Lambda::Function', 'FunctionName', `cupmark-${stage}-coach`);
  const [healthFnId, healthFn] = byName(template, 'AWS::Lambda::Function', 'FunctionName', `cupmark-${stage}-health`);
  const [picturesFnId, picturesFn] = byName(template, 'AWS::Lambda::Function', 'FunctionName', `cupmark-${stage}-pictures`);
  const [tableId] = only(template, 'AWS::DynamoDB::Table');
  const bucketId = (part: string): string | undefined =>
    resources(template, 'AWS::S3::Bucket')
      .filter(([, r]) => JSON.stringify(r.Properties.BucketName).includes(`"cupmark-${stage}-${part}-"`))
      .map(([id]) => id)[0];
  const photoBucketId = bucketId('photos');
  const deletionLogBucketId = bucketId('deletion-log');
  const picturesBucketId = resources(template, 'AWS::S3::Bucket')
    .filter(([, r]) => r.Properties.BucketName === `cupmark-catalogue-pictures-${stage}`)
    .map(([id]) => id)[0];
  const photoObjects = (prefix: string) => ({ 'Fn::Join': ['', [{ 'Fn::GetAtt': [photoBucketId, 'Arn'] }, `/${prefix}*`]] });
  const logObjects = (prefix: string) => ({ 'Fn::Join': ['', [{ 'Fn::GetAtt': [deletionLogBucketId, 'Arn'] }, `/${prefix}*`]] });
  /** The exact account-deletion statements of the API role (ADR 0017). */
  const accountDeletionStatements = () => [
    {
      Sid: 'AccountDeletionPhotos',
      Effect: 'Allow',
      Action: ['s3:DeleteObject', 's3:DeleteObjectVersion'],
      Resource: [photoObjects('contributions/'), photoObjects('labels/'), photoObjects('uploads/')],
    },
    {
      Sid: 'AccountDeletionPhotoVersions',
      Effect: 'Allow',
      Action: 's3:ListBucketVersions',
      Resource: { 'Fn::GetAtt': [photoBucketId, 'Arn'] },
      Condition: { StringLike: { 's3:prefix': ['labels/*', 'uploads/*', 'contributions/*'] } },
    },
    { Sid: 'DeletionLog', Effect: 'Allow', Action: 's3:PutObject', Resource: logObjects('entries/') },
    {
      Sid: 'AccountDeletionAppleKey',
      Effect: 'Allow',
      Action: 'ssm:GetParameter',
      Resource: { 'Fn::Join': ['', ['arn:aws:ssm:eu-central-1:', { Ref: 'AWS::AccountId' }, `:parameter/cupmark/${stage}/apple-sign-in-key`]] },
    },
    { Sid: 'AccountDeletionUser', Effect: 'Allow', Action: 'cognito-idp:AdminDeleteUser', Resource: { 'Fn::GetAtt': [poolId, 'Arn'] } },
  ];

  describe('the HTTP API', () => {
    it(`is an HTTP API named cupmark-${stage}-api`, () => {
      expect(api.Properties.Name).toBe(`cupmark-${stage}-api`);
      expect(api.Properties.ProtocolType).toBe('HTTP');
      expect(api.Properties.CorsConfiguration).toBeUndefined();
    });

    it('has only the $default stage, auto-deployed and throttled', () => {
      const [, s] = only(template, 'AWS::ApiGatewayV2::Stage');
      expect(s.Properties.StageName).toBe('$default');
      expect(s.Properties.AutoDeploy).toBe(true);
      expect(s.Properties.ApiId).toEqual({ Ref: apiId });
      expect(s.Properties.DefaultRouteSettings).toEqual({
        ThrottlingRateLimit: STAGE_LIMITS[stage].throttleRate,
        ThrottlingBurstLimit: STAGE_LIMITS[stage].throttleBurst,
      });
    });

    it('throttles the notifications route on its own, and leaves POST /subscription/transactions on the stage default', () => {
      const [, s] = only(template, 'AWS::ApiGatewayV2::Stage');
      expect(s.Properties.RouteSettings).toEqual({
        'GET /go/{placement_id}': { ThrottlingRateLimit: GO_THROTTLE[stage].rate, ThrottlingBurstLimit: GO_THROTTLE[stage].burst },
        'POST /apple/notifications': {
          ThrottlingRateLimit: NOTIFICATION_THROTTLE[stage].rate,
          ThrottlingBurstLimit: NOTIFICATION_THROTTLE[stage].burst,
        },
        // The three coach routes have a low throttle of their own (coach.test.ts).
        'POST /coach/explanations': { ThrottlingRateLimit: COACH_LIMITS[stage].routeRate, ThrottlingBurstLimit: COACH_LIMITS[stage].routeBurst },
        'GET /coach/status': { ThrottlingRateLimit: COACH_LIMITS[stage].routeRate, ThrottlingBurstLimit: COACH_LIMITS[stage].routeBurst },
        'POST /coach/shop_explanations': { ThrottlingRateLimit: COACH_LIMITS[stage].routeRate, ThrottlingBurstLimit: COACH_LIMITS[stage].routeBurst },
        'POST /coach/brew_steps': { ThrottlingRateLimit: COACH_LIMITS[stage].routeRate, ThrottlingBurstLimit: COACH_LIMITS[stage].routeBurst },
      });
      expect(NOTIFICATION_THROTTLE[stage].rate).toBeLessThan(STAGE_LIMITS[stage].throttleRate);
      // No override for the transactions route: the stage default (above) applies to it.
      expect(Object.keys(s.Properties.RouteSettings as object)).not.toContain('POST /subscription/transactions');
    });

    it('creates the stage after the notifications route its RouteSettings name', () => {
      const [, s] = only(template, 'AWS::ApiGatewayV2::Stage');
      const [routeId] = resources(template, 'AWS::ApiGatewayV2::Route').find(
        ([, r]) => r.Properties.RouteKey === 'POST /apple/notifications',
      ) ?? [undefined];
      expect(routeId).toBeDefined();
      expect(s.DependsOn as string[]).toContain(routeId);
    });

    it('has a JWT authorizer for the stage pool and app client', () => {
      expect(authorizer.Properties).toEqual({
        ApiId: { Ref: apiId },
        AuthorizerType: 'JWT',
        Name: `cupmark-${stage}-cognito`,
        IdentitySource: ['$request.header.Authorization'],
        JwtConfiguration: {
          Audience: [{ Ref: clientId }],
          Issuer: { 'Fn::Join': ['', ['https://cognito-idp.eu-central-1.amazonaws.com/', { Ref: poolId }]] },
        },
      });
    });

    it('has exactly one route per contract operation', () => {
      const keys = resources(template, 'AWS::ApiGatewayV2::Route').map(([, r]) => r.Properties.RouteKey as string).sort();
      expect(keys).toEqual(contractOperations().map((o) => o.key).sort());
    });

    it('attaches the JWT authorizer to every route except the unauthenticated ones', () => {
      for (const [, route] of resources(template, 'AWS::ApiGatewayV2::Route')) {
        const key = route.Properties.RouteKey as string;
        expect(route.Properties.ApiId, key).toEqual({ Ref: apiId });
        if (UNAUTHENTICATED_ROUTES.includes(key)) {
          expect(route.Properties.AuthorizationType, key).toBe('NONE');
          expect(route.Properties.AuthorizerId, key).toBeUndefined();
        } else {
          expect(route.Properties.AuthorizationType, key).toBe('JWT');
          expect(route.Properties.AuthorizerId, key).toEqual({ Ref: authorizerId });
        }
      }
    });

    it('integrates every route with the right function, payload format 2.0', () => {
      const integrations = Object.fromEntries(resources(template, 'AWS::ApiGatewayV2::Integration'));
      for (const [, route] of resources(template, 'AWS::ApiGatewayV2::Route')) {
        const key = route.Properties.RouteKey as string;
        const target = JSON.stringify(route.Properties.Target);
        const integrationId = Object.keys(integrations).find((id) => target.includes(`"${id}"`));
        const integration = integrationId === undefined ? undefined : integrations[integrationId];
        expect(integration?.Properties, key).toMatchObject({
          IntegrationType: 'AWS_PROXY',
          PayloadFormatVersion: '2.0',
          IntegrationUri: {
            'Fn::GetAtt': [
              key === 'GET /health'
                ? healthFnId
                : key === 'GET /catalogue_pictures/{image_id}'
                  ? picturesFnId
                  : key === 'GET /tutorials' || key === 'GET /tutorial_pictures/{picture_id}'
                    ? tutorialsFnId
                    : key === 'POST /coach/explanations' || key === 'GET /coach/status' || key === 'POST /coach/shop_explanations' || key === 'POST /coach/brew_steps'
                      ? coachFnId
                      : apiFnId,
              'Arn',
            ],
          },
        });
      }
    });

    it('lets API Gateway invoke each function only from this API', () => {
      const permissions = resources(template, 'AWS::Lambda::Permission');
      // The API function has one permission for all its routes (its resource policy holds 20 KB at most); the others one per route.
      const perRoute = API_ROUTES.filter((r) => r.target !== 'api').length;
      expect(permissions).toHaveLength(perRoute + 1);
      const onApiFn = permissions.filter(([, p]) => JSON.stringify(p.Properties.FunctionName).includes(`"${apiFnId}"`));
      expect(onApiFn).toHaveLength(1);
      expect(JSON.stringify(onApiFn[0]?.[1].Properties.SourceArn)).toMatch(/\/\*\/\*"\]\]\}$/);
      for (const [, p] of permissions) {
        expect(p.Properties.Principal).toBe('apigateway.amazonaws.com');
        expect(p.Properties.Action).toBe('lambda:InvokeFunction');
        expect(JSON.stringify(p.Properties.SourceArn)).toContain(`{"Ref":"${apiId}"}`);
      }
    });
  });

  describe.each([
    ['api', 256, 10, () => STAGE_LIMITS[stage].apiConcurrency],
    ['health', 128, 3, () => STAGE_LIMITS[stage].healthConcurrency],
    ['pictures', 1024, 20, () => STAGE_LIMITS[stage].picturesConcurrency],
    ['tutorials-read', 256, 10, () => STAGE_LIMITS[stage].tutorialsConcurrency],
  ] as const)('the %s function', (part, memory, timeout, concurrency) => {
    const [, fn] =
      part === 'api' ? [apiFnId, apiFn] : part === 'pictures' ? [picturesFnId, picturesFn] : part === 'tutorials-read' ? [tutorialsFnId, tutorialsFn] : [healthFnId, healthFn];
    const name = `cupmark-${stage}-${part}`;
    const [logGroupId, logGroup] = byName(template, 'AWS::Logs::LogGroup', 'LogGroupName', `/aws/lambda/${name}`);
    const [roleId, role] = byName(template, 'AWS::IAM::Role', 'RoleName', name);

    it('runs Node 22 on arm64 from the backend bundle, outside any VPC', () => {
      expect(fn.Properties).toMatchObject({
        Runtime: 'nodejs22.x',
        Architectures: ['arm64'],
        Handler: 'index.handler',
        MemorySize: memory,
        Timeout: timeout,
      });
      expect(fn.Properties.VpcConfig).toBeUndefined();
      expect(JSON.stringify(fn.Properties.Code)).toContain('cdk-cupmark-assets-');
    });

    it('has a reserved concurrency cap', () => {
      expect(fn.Properties.ReservedConcurrentExecutions).toBe(concurrency());
    });

    it('logs to its own log group, kept 14 days', () => {
      expect(logGroup.Properties.RetentionInDays).toBe(14);
      expect(fn.Properties.LoggingConfig).toEqual({ LogGroup: { Ref: logGroupId } });
    });

    it('has its own role, with the boundary and no managed policies', () => {
      expect(fn.Properties.Role).toEqual({ 'Fn::GetAtt': [roleId, 'Arn'] });
      expect(role.Properties.ManagedPolicyArns).toBeUndefined();
      expect(role.Properties.AssumeRolePolicyDocument).toEqual({
        Statement: [{ Action: 'sts:AssumeRole', Effect: 'Allow', Principal: { Service: 'lambda.amazonaws.com' } }],
        Version: '2012-10-17',
      });
      expect(JSON.stringify(role.Properties.PermissionsBoundary)).toContain(':policy/CupmarkBoundary');
    });

    // The actions of the role are compared with the SDK commands of the handler in test/iam-from-code.test.ts (M19-T30).
    it('has one inline policy and no separate policy resource', () => {
      expect((role.Properties.Policies as { PolicyName: string }[]).map((p) => p.PolicyName)).toEqual([name]);
      expect(resources(template, 'AWS::IAM::Policy')).toEqual([]);
    });
  });

  interface Stmt { Sid?: string; Effect?: string; Action: string | string[]; Resource: unknown; Condition?: unknown }
  const statementsOf = (r: Resource): Stmt[] =>
    (r.Properties.Policies as { PolicyDocument: { Statement: Stmt[] } }[]).flatMap((p) => p.PolicyDocument.Statement);
  const actionsOf = (st: Stmt): string[] => (Array.isArray(st.Action) ? st.Action : [st.Action]);
  const resourcesOf = (st: Stmt): unknown[] => (Array.isArray(st.Resource) ? st.Resource : [st.Resource]);
  const [, apiRole] = byName(template, 'AWS::IAM::Role', 'RoleName', `cupmark-${stage}-api`);
  const allowsOf = (r: Resource): Stmt[] => statementsOf(r).filter((st) => st.Effect !== 'Deny');

  it('lets the API role touch the photo bucket only under catalogue/, uploads/, labels/, contributions/ and, to read, deals/ (ADR 0016, ADR 0017, ADR 0069, ADR 0122)', () => {
    const s3 = allowsOf(apiRole)
      .filter((st) => actionsOf(st).some((a) => a.startsWith('s3:')))
      .map((st) => ({ actions: st.Action, resource: st.Resource, condition: st.Condition }));
    expect(s3).toEqual([
      // ADR 0072 addendum: the picture copies, read and write, no list and no delete.
      { actions: ['s3:GetObject', 's3:PutObject'], resource: { 'Fn::Join': ['', [{ 'Fn::GetAtt': [picturesBucketId, 'Arn'] }, '/*']] }, condition: undefined },
      { actions: ['s3:GetObject', 's3:PutObject'], resource: photoObjects(CATALOGUE_IMAGE_PREFIX), condition: undefined },
      { actions: ['s3:GetObject', 's3:PutObject'], resource: photoObjects(UPLOAD_PHOTO_PREFIX), condition: undefined },
      { actions: 's3:PutObject', resource: photoObjects(LABEL_PHOTO_PREFIX), condition: undefined },
      // ADR 0069: the stripped photo of a contributor's submission, write only.
      { actions: 's3:PutObject', resource: photoObjects(CONTRIBUTION_PHOTO_PREFIX), condition: undefined },
      // ADR 0122: the stored copies of the deal bags' pictures, read only.
      { actions: 's3:GetObject', resource: photoObjects('deals/'), condition: undefined },
      {
        actions: ['s3:DeleteObject', 's3:DeleteObjectVersion'],
        resource: [photoObjects(CONTRIBUTION_PHOTO_PREFIX), photoObjects(LABEL_PHOTO_PREFIX), photoObjects(UPLOAD_PHOTO_PREFIX)],
        condition: undefined,
      },
      {
        actions: 's3:ListBucketVersions',
        resource: { 'Fn::GetAtt': [photoBucketId, 'Arn'] },
        condition: { StringLike: { 's3:prefix': ['labels/*', 'uploads/*', 'contributions/*'] } },
      },
      { actions: 's3:PutObject', resource: logObjects(DELETION_LOG_PREFIX), condition: undefined },
    ]);
    expect([CATALOGUE_IMAGE_PREFIX, UPLOAD_PHOTO_PREFIX, LABEL_PHOTO_PREFIX]).toEqual(['catalogue/', 'uploads/', 'labels/']);
    expect([...ACCOUNT_DELETION_PHOTO_PREFIXES]).toEqual(['labels/', 'uploads/', 'contributions/']);
    expect(CONTRIBUTION_PHOTO_PREFIX).toBe('contributions/');
    expect(DELETION_LOG_PREFIX).toBe('entries/');
  });

  it('denies the API role every object action on uploads/operator/: the raw operator shop uploads are out of its reach (ADR 0088 point 4)', () => {
    const denies = statementsOf(apiRole).filter((st) => st.Effect === 'Deny');
    expect(denies).toEqual([
      {
        Sid: 'DenyOperatorRawUploads',
        Effect: 'Deny',
        Action: ['s3:DeleteObject', 's3:DeleteObjectVersion', 's3:GetObject', 's3:PutObject'],
        Resource: photoObjects('uploads/operator/'),
      },
    ]);
  });

  it('has exactly the account-deletion statements on the API role (ADR 0017)', () => {
    const sids = new Set(accountDeletionStatements().map((st) => st.Sid));
    expect(statementsOf(apiRole).filter((st) => st.Sid !== undefined && sids.has(st.Sid))).toEqual(accountDeletionStatements());
    expect([...API_COGNITO_ACTIONS]).toEqual(['cognito-idp:AdminDeleteUser']);
  });

  it('allows S3 deletes and version listing only under labels/, uploads/ and contributions/ of the photo bucket, and the scan deletes under deals/', () => {
    const allowed = [photoObjects('labels/'), photoObjects('uploads/'), photoObjects('contributions/')].map((r) => JSON.stringify(r));
    for (const [, r] of resources(template, 'AWS::IAM::Role')) {
      for (const st of allowsOf(r)) {
        if (String(r.Properties.RoleName) === `cupmark-${stage}-admin-capture`) continue; // test/admin-capture.test.ts
        const deletes = actionsOf(st).filter((a) => /^s3:.*delete/i.test(a));
        if (String(r.Properties.RoleName) === `cupmark-${stage}-awin-scan` && deletes.length > 0) {
          // ADR 0122: the copies of the bags no longer listed; no delete of a version.
          expect(deletes).toEqual(['s3:DeleteObject']);
          expect(resourcesOf(st)).toEqual([photoObjects('deals/')]);
        } else if (deletes.length > 0) {
          expect(String(r.Properties.RoleName)).toBe(`cupmark-${stage}-api`);
          expect(resourcesOf(st).map((x) => JSON.stringify(x)).sort()).toEqual([...allowed].sort());
        }
        const lists = actionsOf(st).filter((a) => /^s3:List/i.test(a));
        if (lists.length > 0) {
          expect(lists).toEqual(['s3:ListBucketVersions']);
          expect(st.Resource).toEqual({ 'Fn::GetAtt': [photoBucketId, 'Arn'] });
          expect(st.Condition).toEqual({ StringLike: { 's3:prefix': ['labels/*', 'uploads/*', 'contributions/*'] } });
        }
      }
    }
  });

  it('never lets the API role read, list or delete the deletion log, only put entries', () => {
    expect(deletionLogBucketId).toBeDefined();
    const onLog = statementsOf(apiRole).filter((st) =>
      resourcesOf(st).some((x) => JSON.stringify(x).includes(`"${String(deletionLogBucketId)}"`)),
    );
    expect(onLog.map((st) => ({ actions: st.Action, resource: st.Resource }))).toEqual([
      { actions: 's3:PutObject', resource: logObjects('entries/') },
    ]);
    // No role at all reads the log: that is the operator's restore procedure (M5).
    for (const [, r] of resources(template, 'AWS::IAM::Role')) {
      for (const st of statementsOf(r)) {
        if (!resourcesOf(st).some((x) => JSON.stringify(x).includes(`"${String(deletionLogBucketId)}"`))) continue;
        expect(actionsOf(st).filter((a) => /^s3:(Get|List|Delete)/i.test(a)), String(r.Properties.RoleName)).toEqual([]);
      }
    }
  });

  it('gives no role any delete action except the Apple provider sync, account deletion and the dev wipe of the Highlight', () => {
    const expected: Record<string, string[]> = {
      [`cupmark-${stage}-api`]: ['cognito-idp:AdminDeleteUser', 'dynamodb:DeleteItem', 's3:DeleteObject', 's3:DeleteObjectVersion'],
      [`cupmark-${stage}-apple-idp`]: ['cognito-idp:DeleteIdentityProvider'],
      [`cupmark-${stage}-health`]: [],
      [`cupmark-${stage}-pictures`]: [],
      // ADR 0092 (M10-T18): read only (the admin tutorial role is in the admin construct, admin-tutorials.test.ts).
      [`cupmark-${stage}-tutorials-read`]: [],
      [`cupmark-${stage}-export-scheduler`]: [],
      [`cupmark-${stage}-awin-scan`]: ['s3:DeleteObject'],
      [`cupmark-${stage}-awin-scheduler`]: [],
      [`cupmark-${stage}-nightly-aggregates`]: ['dynamodb:DeleteItem'],
      [`cupmark-${stage}-nightly-scheduler`]: [],
      // The dev wipe of the phones' good flags (M7-T153): DeleteItem on dev only.
      [`cupmark-${stage}-highlight-daily`]: stage === 'dev' ? ['dynamodb:DeleteItem'] : [],
      [`cupmark-${stage}-highlight-scheduler`]: [],
      [`cupmark-${stage}-admin-highlight`]: [],
      // The confirmed writes: one transaction deletes the spent confirmation (and a stale one) on the confirmation, closed and moderation keys.
      [`cupmark-${stage}-admin-write`]: ['dynamodb:DeleteItem'],
      // ADR 0078: the coach puts and updates items; it deletes nothing (records are deleted by the API function).
      [`cupmark-${stage}-coach`]: [],
    };
    for (const [, r] of resources(template, 'AWS::IAM::Role')) {
      const deletes = statementsOf(r).flatMap(actionsOf).filter((a) => /delete/i.test(a));
      expect([...new Set(deletes)].sort(), String(r.Properties.RoleName)).toEqual(expected[String(r.Properties.RoleName)]);
    }
  });

  it('gives the API function the table, the cursor key and CoffeeDB parameter names, the buckets and the pool id, and nothing secret', () => {
    expect(photoBucketId).toBeDefined();
    expect(deletionLogBucketId).toBeDefined();
    expect(apiFn.Properties.Environment).toEqual({
      Variables: {
        TABLE_NAME: { Ref: tableId },
        CURSOR_KEY_PARAMETER: cursorKeyParameter(stage),
        COFFEEDB_SWITCH_PARAMETER: `/cupmark/${stage}/coffeedb-enabled`,
        COFFEEDB_KEY_PARAMETER: `/cupmark/${stage}/coffeedb-api-key`,
        COFFEEDB_DAILY_SWITCH_PARAMETER: `/cupmark/${stage}/coffeedb-daily-enabled`,
        PICTURES_BUCKET: { Ref: picturesBucketId },
        PICTURES_SWITCH_PARAMETER: `/cupmark/${stage}/pictures-enabled`,
        DESCRIPTIONS_SWITCH_PARAMETER: `/cupmark/${stage}/descriptions-enabled`,
        SHARING_SWITCH_PARAMETER: `/cupmark/${stage}/sharing-enabled`,
        COACH_SWITCH_PARAMETER: `/cupmark/${stage}/coach-enabled`,
        CAPTURE_PICTURES_SWITCH_PARAMETER: `/cupmark/${stage}/capture-pictures-enabled`,
        OFFERS_SWITCH_PARAMETER: `/cupmark/${stage}/offers-enabled`,
        AWIN_MERCHANTS: stage === 'prod' ? '[]' : '[{"id":16916,"hosts":["www.roastmarket.de"]}]',
        GO_DAILY_CAP: '1000',
        PHOTO_BUCKET: { Ref: photoBucketId },
        DELETION_LOG_BUCKET: { Ref: deletionLogBucketId },
        USER_POOL_ID: { Ref: poolId },
        APPLE_TEAM_ID: '2F695PTZC6',
        APPLE_KEY_ID: '3WKKAZFM6M',
        APPLE_CLIENT_ID: 'app.cupmark.Cupmark',
        APPLE_KEY_PARAMETER: `/cupmark/${stage}/apple-sign-in-key`,
        APPLE_ENVIRONMENTS: stage === 'prod' ? 'Sandbox,Production' : 'Sandbox',
        ...(stage === 'prod' ? {} : { PICTURE_DAILY_CAP: '1000', LOOK_REPORT_DAILY_CAP: '1000', DAILY_JOB_CALL_CAP: '40' }),
        // M19-T28: the write rate limit is off by default in both stages (no counter write, no cost).
        COFFEEDB_HOURLY_BUDGET: '800',
        WRITE_RATE_LIMIT_ENABLED: 'false',
        WRITE_RATE_LIMIT_PER_MINUTE: '120',
        BREW_KEY_LAYOUT: stage === 'prod' ? 'v1' : 'v2',
        // The owner's App Store products (M4-T30), committed in cdk.json.
        SUBSCRIPTION_PRODUCTS: 'cupmpark_explore_yearly=explore_annual,cupmpark_explore_monthly=explore_monthly',
        NODE_OPTIONS: '--enable-source-maps',
      },
    });
    expect(cursorKeyParameter(stage)).toBe(`/cupmark/${stage}/cursor-key`);
  });

  it('keeps the write rate limit off in both stages (M19-T28) with a limit the backend accepts', () => {
    for (const stage of ['dev', 'prod'] as const) {
      expect(WRITE_RATE_LIMIT[stage].enabled).toBe(false);
      expect(Number.isInteger(WRITE_RATE_LIMIT[stage].perMinute) && WRITE_RATE_LIMIT[stage].perMinute >= 1 && WRITE_RATE_LIMIT[stage].perMinute <= 10_000).toBe(true);
    }
    const variables = (apiFn.Properties.Environment as { Variables: Record<string, unknown> }).Variables;
    expect(variables).toHaveProperty('WRITE_RATE_LIMIT_ENABLED', 'false');
  });

  it('writes brews in layout v2 on dev and v1 on prod until the owner migrates prod (ADR 0103)', () => {
    expect(STAGE_SETTINGS.dev.brewKeyLayout).toBe('v2');
    expect(STAGE_SETTINGS.prod.brewKeyLayout).toBe('v1');
    const variables = (apiFn.Properties.Environment as { Variables: Record<string, unknown> }).Variables;
    expect(variables).toHaveProperty('BREW_KEY_LAYOUT', STAGE_SETTINGS[stage].brewKeyLayout);
  });

  it('sets the subscription products from cdk.json and leaves the other optional M4 variables unset', () => {
    const variables = (apiFn.Properties.Environment as { Variables: Record<string, unknown> }).Variables;
    // cdk.json carries the owner's real product ids (M4-T30); the placement cap and the feedback limit are not set.
    expect(variables).toHaveProperty('SUBSCRIPTION_PRODUCTS', 'cupmpark_explore_yearly=explore_annual,cupmpark_explore_monthly=explore_monthly');
    expect(variables).not.toHaveProperty('PLACEMENT_DAILY_CAP');
    expect(variables).not.toHaveProperty('FEEDBACK_DAILY_LIMIT');
    const { stages } = testApp({
      context: {
        stage,
        'cupmark:subscriptionProducts': 'app.explore.year=explore_annual,app.explore.month=explore_monthly',
        'cupmark:placementDailyCap': '50',
        'cupmark:feedbackDailyLimit': 5,
      },
    });
    const s = stages[0];
    if (s === undefined) throw new Error('stage missing');
    const fn = resources(Template.fromStack(s.core), 'AWS::Lambda::Function')
      .map(([, r]) => r)
      .find((r) => r.Properties.FunctionName === `cupmark-${stage}-api`);
    if (fn === undefined) throw new Error('api function missing');
    expect((fn.Properties.Environment as { Variables: Record<string, unknown> }).Variables).toMatchObject({
      SUBSCRIPTION_PRODUCTS: 'app.explore.year=explore_annual,app.explore.month=explore_monthly',
      PLACEMENT_DAILY_CAP: '50',
      FEEDBACK_DAILY_LIMIT: '5',
    });
  });

  it('rejects invalid M4 context values', () => {
    for (const bad of [
      { 'cupmark:subscriptionProducts': 'x=Gold Plan' },
      { 'cupmark:subscriptionProducts': 'a=explore_annual,a=explore_monthly' },
      { 'cupmark:placementDailyCap': '10001' },
      { 'cupmark:feedbackDailyLimit': '1001' },
      { 'cupmark:feedbackDailyLimit': '-1' },
    ]) {
      expect(() => testApp({ context: { stage, ...bad } }), JSON.stringify(bad)).toThrow(/Context "cupmark:/);
    }
  });

  it('lets only the API and apple-idp roles name the Apple key, each with GetParameter on that exact parameter (ADR 0119)', () => {
    const arn = { 'Fn::Join': ['', ['arn:aws:ssm:eu-central-1:', { Ref: 'AWS::AccountId' }, `:parameter/cupmark/${stage}/apple-sign-in-key`]] };
    const named: unknown[] = [];
    // Every role of the stage, the admin construct's included.
    for (const [, role] of Object.entries(template.findResources('AWS::IAM::Role')) as [string, Resource][]) {
      const policies = (role.Properties.Policies ?? []) as { PolicyDocument: { Statement: { Sid?: string; Action: unknown; Resource: unknown }[] } }[];
      for (const st of policies.flatMap((p) => p.PolicyDocument.Statement)) {
        if (!JSON.stringify(st.Resource).includes('apple-sign-in-key')) continue;
        expect(st.Action).toBe('ssm:GetParameter');
        expect(st.Resource).toEqual(arn);
        named.push(role.Properties.RoleName);
      }
    }
    expect(named.sort()).toEqual([`cupmark-${stage}-api`, `cupmark-${stage}-apple-idp`]);
    // No policy outside the roles names it either.
    expect(JSON.stringify(template.findResources('AWS::IAM::Policy'))).not.toContain('apple-sign-in-key');
    for (const [, fn] of resources(template, 'AWS::Lambda::Function')) {
      const variables = (fn.Properties.Environment as { Variables?: Record<string, unknown> } | undefined)?.Variables ?? {};
      if (fn.Properties.FunctionName !== `cupmark-${stage}-api`) expect(variables).not.toHaveProperty('APPLE_KEY_PARAMETER');
    }
  });

  it('gives the health function no data access and no configuration', () => {
    expect(healthFn.Properties.Environment).toEqual({ Variables: { NODE_OPTIONS: '--enable-source-maps' } });
  });

  it('gives the bucket names and the pool id only to the API function, not to health or apple-idp', () => {
    const [, appleFn] = byName(template, 'AWS::Lambda::Function', 'FunctionName', `cupmark-${stage}-apple-idp`);
    for (const fn of [healthFn, appleFn]) {
      const variables = (fn.Properties.Environment as { Variables?: Record<string, unknown> } | undefined)?.Variables ?? {};
      for (const name of ['PHOTO_BUCKET', 'DELETION_LOG_BUCKET', 'USER_POOL_ID']) expect(variables).not.toHaveProperty(name);
    }
  });

  it.each([
    ['photos', 'PHOTO_BUCKET'],
    ['deletion-log', 'DELETION_LOG_BUCKET'],
  ])('names the %s bucket so the backend accepts it (%s pattern, no `--`, at most 63 characters)', (part) => {
    // The backend's check of bucket names (M1-T4c). The name is
    // Fn::Join of a literal prefix and AWS::AccountId; resolve it with a realistic id.
    const accepted = /^cupmark-[a-z0-9][a-z0-9-]{0,53}[a-z0-9]$/;
    const bucket = resources(template, 'AWS::S3::Bucket').find(([id]) => id === bucketId(part));
    const join = bucket?.[1].Properties.BucketName as { 'Fn::Join': [string, unknown[]] };
    const [separator, parts] = join['Fn::Join'];
    for (const account of ['123456789012', '000000000001', '999999999999']) {
      const name = parts
        .map((p) => {
          if (typeof p === 'string') return p;
          expect(p).toEqual({ Ref: 'AWS::AccountId' });
          return account;
        })
        .join(separator);
      expect(name).toBe(`cupmark-${stage}-${part}-${account}`);
      expect(name).toMatch(accepted);
      expect(name).not.toContain('--');
      expect(name.length).toBeLessThanOrEqual(63);
    }
  });

  describe('the CoffeeDB lookup (M7-T25, ADR 0067)', () => {
    const PICK_FLOW = [
      'GET /roaster_countries',
      'GET /roasters',
      'GET /roasters/{roaster_id}/coffees',
      'GET /catalogue_coffees/{catalogue_coffee_id}',
    ];
    const coffeeDbParameters = [coffeeDbSwitchParameter(stage), coffeeDbKeyParameter(stage)];
    const json = JSON.stringify(template.toJSON());

    it('wires the four pick-flow routes to the API function behind the JWT authorizer', () => {
      const routes = resources(template, 'AWS::ApiGatewayV2::Route').filter(([, r]) => PICK_FLOW.includes(r.Properties.RouteKey as string));
      expect(routes.map(([, r]) => r.Properties.RouteKey).sort()).toEqual([...PICK_FLOW].sort());
      const [apiIntegrationId] =
        resources(template, 'AWS::ApiGatewayV2::Integration').find(
          ([, i]) => JSON.stringify(i.Properties.IntegrationUri) === JSON.stringify({ 'Fn::GetAtt': [apiFnId, 'Arn'] }),
        ) ?? [undefined];
      expect(apiIntegrationId).toBeDefined();
      for (const [, r] of routes) {
        expect(r.Properties.AuthorizationType).toBe('JWT');
        expect(r.Properties.AuthorizerId).toEqual({ Ref: authorizerId });
        expect(r.Properties.Target).toEqual({ 'Fn::Join': ['', ['integrations/', { Ref: apiIntegrationId }]] });
      }
      // POST /beans and the bean reads carry the catalogue coffee on routes that were already there.
      const keys = resources(template, 'AWS::ApiGatewayV2::Route').map(([, r]) => r.Properties.RouteKey);
      for (const key of ['POST /beans', 'GET /beans/{bean_id}', 'GET /barcodes/{barcode}']) expect(keys).toContain(key);
    });

    it('names exactly the two parameters of ADR 0067', () => {
      expect(coffeeDbParameters).toEqual([`/cupmark/${stage}/coffeedb-enabled`, `/cupmark/${stage}/coffeedb-api-key`]);
    });

    it('lets only the API role read the two parameters, with GetParameter alone', () => {
      for (const [, r] of resources(template, 'AWS::IAM::Role')) {
        for (const st of statementsOf(r)) {
          const text = JSON.stringify(st.Resource);
          if (!text.includes('coffeedb') || st.Sid === 'CoffeeDbDailySwitch') continue;
          expect(String(r.Properties.RoleName)).toBe(`cupmark-${stage}-api`);
          expect(st.Sid).toBe('CoffeeDbParameters');
          expect(st.Action).toBe('ssm:GetParameter');
        }
      }
      const reads = statementsOf(apiRole).filter((st) => JSON.stringify(st.Resource).includes('coffeedb') && st.Sid !== 'CoffeeDbDailySwitch');
      expect(reads).toHaveLength(1);
      const read = reads[0];
      if (read === undefined) throw new Error('no CoffeeDB statement');
      const names = resourcesOf(read).map((x) => {
        const join = (x as { 'Fn::Join': [string, unknown[]] })['Fn::Join'][1];
        return String(join[join.length - 1]).replace(/^:parameter/, '');
      });
      expect(names.sort()).toEqual([...coffeeDbParameters].sort());
      // No wildcard and no other SSM action anywhere in the stage.
      for (const [, r] of resources(template, 'AWS::IAM::Role')) {
        for (const st of statementsOf(r)) {
          const ssm = actionsOf(st).filter((a) => a.startsWith('ssm:'));
          if (ssm.length === 0) continue;
          expect(ssm, String(r.Properties.RoleName)).toEqual(['ssm:GetParameter']);
          expect(JSON.stringify(st.Resource), String(r.Properties.RoleName)).not.toContain('*');
        }
      }
    });

    it('grants no KMS action: the key is decrypted with the AWS-managed aws/ssm key, as the cursor key', () => {
      for (const [, r] of resources(template, 'AWS::IAM::Role')) {
        expect(statementsOf(r).flatMap(actionsOf).filter((a) => a.startsWith('kms:')), String(r.Properties.RoleName)).toEqual([]);
      }
    });

    it('gives the parameter names only to the API function', () => {
      for (const [, fn] of resources(template, 'AWS::Lambda::Function')) {
        if (fn.Properties.FunctionName === `cupmark-${stage}-api`) continue;
        const variables = (fn.Properties.Environment as { Variables?: Record<string, unknown> } | undefined)?.Variables ?? {};
        expect(variables).not.toHaveProperty('COFFEEDB_SWITCH_PARAMETER');
        expect(variables).not.toHaveProperty('COFFEEDB_KEY_PARAMETER');
        expect(variables).not.toHaveProperty('COFFEEDB_DAILY_SWITCH_PARAMETER');
        expect(JSON.stringify(variables)).not.toContain('coffeedb');
      }
    });

    it('creates neither CoffeeDB parameter, so a deploy never turns the switch on or off (the one parameter is the tutorials switch, M10-T18)', () => {
      expect(resources(template, 'AWS::SSM::Parameter').map(([, r]) => r.Properties.Name)).toEqual([`/cupmark/${stage}/tutorials-enabled`, `/cupmark/${stage}/sharing-enabled`, `/cupmark/${stage}/shelf-stats-enabled`, `/cupmark/${stage}/coach-enabled`]);
      const parameters = (template.toJSON() as { Parameters?: Record<string, unknown> }).Parameters ?? {};
      expect(JSON.stringify(parameters)).not.toContain('coffeedb');
      // Not created, not resolved at deploy: the names appear only in the API function's
      // environment and the API role's policy.
      expect(json).not.toMatch(/resolve:ssm/);
      const mentions = Object.entries(template.toJSON().Resources as Record<string, Resource>)
        .filter(([, r]) => JSON.stringify(r).includes('coffeedb'))
        .map(([, r]) => r.Type)
        .sort();
      expect(mentions).toEqual(['AWS::IAM::Role', 'AWS::Lambda::Function']);
    });

    it('adds no function, schedule, table, bucket, parameter or other resource besides the routes and their invoke permissions', () => {
      const counts: Record<string, number> = {};
      for (const r of Object.values(template.toJSON().Resources as Record<string, { Type: string }>)) counts[r.Type] = (counts[r.Type] ?? 0) + 1;
      expect(counts).toEqual({
        'AWS::DynamoDB::Table': 1,
        'AWS::S3::Bucket': 6,
        'AWS::S3::BucketPolicy': 6,
        // The admin page's hosting (M4-T39).
        // ... and the companion site's (M18-T2): a second distribution, origin access control and headers policy.
        'AWS::CloudFront::Distribution': 2,
        'AWS::CloudFront::OriginAccessControl': 2,
        'AWS::CloudFront::ResponseHeadersPolicy': 2,
        // Plus the admins' pool, group, client, API, function and logs (M4-T38, admin.test.ts).
        'AWS::Cognito::UserPool': 2,
        'AWS::Cognito::UserPoolDomain': 2,
        'AWS::Cognito::UserPoolClient': 2,
        'AWS::Cognito::UserPoolGroup': 1,
        'AWS::Logs::LogGroup': 15,
        'AWS::IAM::Role': 19,
        'AWS::Lambda::Function': 15,
        // The tutorials, sharing, shelf statistics and coach switches, created off (M10-T18, ADR 0102, ADR 0086, ADR 0078).
        'AWS::SSM::Parameter': 4,
        'Custom::CupmarkAppleIdentityProvider': 1,
        'AWS::ApiGatewayV2::Api': 2,
        'AWS::ApiGatewayV2::Authorizer': 2,
        'AWS::ApiGatewayV2::Stage': 2,
        // The pick-flow routes use the existing API integration; the capture function adds one (M11-T10).
        'AWS::ApiGatewayV2::Integration': 10,
        'AWS::ApiGatewayV2::Route': API_ROUTES.length + ADMIN_READ_ROUTES.length + CAPTURE_ROUTES.length + HIGHLIGHT_ADMIN_ROUTES.length + TUTORIALS_ADMIN_ROUTES.length + ADMIN_WRITE_ROUTES.length + ADMIN_WRITE_PHOTO_ROUTES.length,
        'AWS::Lambda::Permission': API_ROUTES.filter((r) => r.target !== 'api').length + 1 + ADMIN_READ_ROUTES.length + CAPTURE_ROUTES.length + HIGHLIGHT_ADMIN_ROUTES.length + TUTORIALS_ADMIN_ROUTES.length + ADMIN_WRITE_ROUTES.length + ADMIN_WRITE_PHOTO_ROUTES.length,
        'AWS::Scheduler::ScheduleGroup': 1,
        'AWS::Scheduler::Schedule': 4,
        'AWS::Lambda::EventInvokeConfig': 3,
        // The capture analysis queue, its dead-letter queue, their TLS-only policies and the worker's queue source (M11-T19).
        'AWS::SQS::Queue': 2,
        'AWS::SQS::QueuePolicy': 2,
        'AWS::Lambda::EventSourceMapping': 1,
      });
      expect(API_ROUTES).toHaveLength(63);
    });

    it('runs the lookup outside any VPC (no NAT gateway; the outbound host is documented only)', () => {
      expect(apiFn.Properties.VpcConfig).toBeUndefined();
      for (const type of ['AWS::EC2::VPC', 'AWS::EC2::NatGateway', 'AWS::EC2::VPCEndpoint', 'AWS::SecretsManager::Secret', 'AWS::KMS::Key']) {
        expect(resources(template, type), type).toEqual([]);
      }
    });
  });

  it('outputs the API URL, the pool and client ids, without exports', () => {
    const outputs = (template.toJSON() as { Outputs: Record<string, { Value: unknown; Export?: unknown }> }).Outputs;
    const values = Object.values(outputs).map((o) => o.Value);
    expect(values).toEqual(
      expect.arrayContaining([
        { 'Fn::GetAtt': [apiId, 'ApiEndpoint'] },
        { Ref: poolId },
        { Ref: clientId },
        `https://cupmark-${stage}.auth.eu-central-1.amazoncognito.com`,
      ]),
    );
    expect(Object.values(outputs).every((o) => o.Export === undefined)).toBe(true);
  });
});
