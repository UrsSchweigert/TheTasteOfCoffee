// The admin write function and its twenty-two POST routes: contract match, own role with exact actions and keys,
// the operator authorizer on every route, CORS for the page's origin, no fixed-fee resource.
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { Template } from 'aws-cdk-lib/assertions';
import { describe, expect, it } from 'vitest';
import { ADMIN_LIMITS } from '../src/admin.ts';
import { ADMIN_WRITE_BEAN_KEYS, ADMIN_WRITE_CHECK_KEYS, ADMIN_WRITE_CONTRIBUTION_KEYS, ADMIN_WRITE_CONTRIBUTOR_GET_KEYS, ADMIN_WRITE_CONTRIBUTOR_UPDATE_KEYS, ADMIN_WRITE_OWN_KEYS, ADMIN_WRITE_PHOTO_ROUTES, ADMIN_WRITE_ROUTES, ADMIN_WRITE_UPLOAD_KEYS } from '../src/admin-write.ts';
import { STAGES } from '../src/config.ts';
import type { StageName } from '../src/config.ts';
import { checkApp, formatViolations } from '../src/guards.ts';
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
  Condition?: Json;
}

const requireFromBackend = createRequire(new URL('../../backend/package.json', import.meta.url));
const yaml = requireFromBackend('yaml') as { parse: (text: string) => unknown };
const contract = yaml.parse(readFileSync(fileURLToPath(new URL('../../contracts/admin.openapi.yaml', import.meta.url)), 'utf8')) as {
  paths: Record<string, Record<string, unknown>>;
};

const FIXED_FEE_TYPES = /WAF|NatGateway|VPCEndpoint|RDS|OpenSearch|Elasticsearch|ElastiCache|KMS::Key|SecretsManager|ProvisionedConcurrency/i;

describe('the admin write routes and the contract', () => {
  it('are the thirteen actions with their dry runs, 26 POST routes, each in contracts/admin.openapi.yaml', () => {
    expect(ADMIN_WRITE_ROUTES).toHaveLength(26);
    expect(new Set(ADMIN_WRITE_ROUTES).size).toBe(26);
    for (const path of ['/admin/contributors', '/admin/contribution_rejections']) expect(ADMIN_WRITE_ROUTES).toEqual(expect.arrayContaining([path, `${path}/dry_run`]));
    for (const path of ADMIN_WRITE_ROUTES) expect(contract.paths[path]?.post, `POST ${path}`).toBeDefined();
  });

  it('names the write handler\'s own route table for each path', () => {
    const source = readFileSync(fileURLToPath(new URL('../../backend/src/admin/write-api.ts', import.meta.url)), 'utf8');
    for (const path of ADMIN_WRITE_ROUTES) expect(source, path).toContain(`'${path.replace(/\/dry_run$/, '')}'`);
  });

  it('adds the two package photo routes, without dry runs, as the photo handler names them', () => {
    const source = readFileSync(fileURLToPath(new URL('../../backend/src/admin/curated-photo-api.ts', import.meta.url)), 'utf8');
    expect(ADMIN_WRITE_PHOTO_ROUTES).toEqual(['/admin/curated_entries/{entry_id}/photos', '/admin/curated_entries/{entry_id}/photos/{photo_id}/complete']);
    for (const path of ADMIN_WRITE_PHOTO_ROUTES) {
      expect(contract.paths[path]?.post, `POST ${path}`).toBeDefined();
      expect(contract.paths[`${path}/dry_run`], path).toBeUndefined();
      expect(source, path).toContain(`path: '${path}'`);
    }
  });
});

describe.each(STAGES)('stage %s', (stage: StageName) => {
  const { stages, app } = testApp({ context: { stage } });
  const core = stages[0]?.core;
  if (core === undefined) throw new Error('stage missing');
  const t = Template.fromStack(core).toJSON() as { Resources: Record<string, Resource> };
  const all = Object.entries(t.Resources);
  const ofType = (type: string): [string, Resource][] => all.filter(([, r]) => r.Type === type);
  const named = (type: string, prop: string, name: string): [string, Resource] => {
    const hit = ofType(type).filter(([, r]) => r.Properties[prop] === name);
    expect(hit, `${type} ${name}`).toHaveLength(1);
    const first = hit[0];
    if (first === undefined) throw new Error('missing');
    return first;
  };
  const fnName = `cupmark-${stage}-admin-write`;
  const [fnId, fn] = named('AWS::Lambda::Function', 'FunctionName', fnName);
  const [, role] = named('AWS::IAM::Role', 'RoleName', fnName);
  const [apiId] = named('AWS::ApiGatewayV2::Api', 'Name', `cupmark-${stage}-admin-api`);
  const [, readRole] = named('AWS::IAM::Role', 'RoleName', `cupmark-${stage}-admin-read`);
  const statementsOf = (r: Resource): Statement[] =>
    (r.Properties.Policies as { PolicyDocument: { Statement: Statement[] } }[]).flatMap((p) => p.PolicyDocument.Statement);
  const actionsOf = (s: Statement): string[] => (Array.isArray(s.Action) ? s.Action : [s.Action]);
  const keysOf = (s: Statement | undefined): string[] =>
    ((s?.Condition?.['ForAllValues:StringLike'] as Json | undefined)?.['dynamodb:LeadingKeys'] as string[] | undefined) ?? [];
  const granted = statementsOf(role).filter((s) => s.Sid !== 'Logs');
  const isS3 = (s: Statement): boolean => actionsOf(s).some((a) => a.startsWith('s3:'));
  const own = granted.filter((s) => !isS3(s));
  const bucketObjects = granted.filter(isS3);
  const photoBucketId = ofType('AWS::S3::Bucket').find(([, r]) => JSON.stringify(r.Properties.BucketName).includes(`"cupmark-${stage}-photos-`))?.[0];

  it('passes the guards (names, tags, region, no fixed-fee resource)', () => {
    expect(formatViolations(checkApp(app))).toBe('');
  });

  it('is a function with the cupmark prefix, arm64, Node 22, a reserved concurrency cap and no provisioned concurrency', () => {
    expect(fn.Properties.Runtime).toBe('nodejs22.x');
    expect(fn.Properties.Architectures).toEqual(['arm64']);
    expect(fn.Properties.ReservedConcurrentExecutions).toBe(ADMIN_LIMITS[stage].concurrency);
    expect(Object.keys(t.Resources).filter((id) => /Alias|Version|ProvisionedConcurrency/.test(t.Resources[id]?.Type ?? ''))).toEqual([]);
    expect(JSON.stringify(t.Resources)).not.toContain('ProvisionedConcurrencyConfig');
  });

  it('has TABLE_NAME, OPERATOR_CLIENT_ID and the photo bucket under its two names in its environment: no parameter, nothing else', () => {
    const env = (fn.Properties.Environment as { Variables: Json }).Variables;
    expect(Object.keys(env).sort()).toEqual(['NODE_OPTIONS', 'OPERATOR_CLIENT_ID', 'PACKAGE_PHOTO_BUCKET', 'PHOTO_BUCKET', 'TABLE_NAME']);
    expect(photoBucketId).toBeDefined();
    expect(env.PACKAGE_PHOTO_BUCKET).toEqual({ Ref: photoBucketId });
    expect(env.PHOTO_BUCKET).toEqual({ Ref: photoBucketId });
  });

  const bucketArn = { 'Fn::GetAtt': [photoBucketId, 'Arn'] };
  const objects = (prefix: string) => ({ 'Fn::Join': ['', [bucketArn, `/${prefix}*`]] });
  const bySid = (sid: string): Statement | undefined => bucketObjects.find((s) => s.Sid === sid);

  it('has exactly these five bucket statements', () => {
    expect(bucketObjects.map((s) => s.Sid)).toEqual(['OperatorRawUploads', 'CataloguePictures', 'RefusedPictureCopy', 'ContributionPhotos', 'ContributionPhotoVersions']);
    expect(JSON.stringify(granted)).not.toMatch(/labels\/|s3:\*/);
  });

  it('reads and writes uploads/operator/ and writes catalogue/', () => {
    expect(bySid('OperatorRawUploads')).toEqual({ Sid: 'OperatorRawUploads', Effect: 'Allow', Action: ['s3:GetObject', 's3:PutObject'], Resource: objects('uploads/operator/') });
    expect(bySid('CataloguePictures')).toEqual({ Sid: 'CataloguePictures', Effect: 'Allow', Action: 's3:PutObject', Resource: objects('catalogue/') });
  });

  it('may only place a delete marker in catalogue/, never delete a version: the copy of a refused save', () => {
    expect(bySid('RefusedPictureCopy')).toEqual({ Sid: 'RefusedPictureCopy', Effect: 'Allow', Action: 's3:DeleteObject', Resource: objects('catalogue/') });
    for (const s of bucketObjects.filter((x) => actionsOf(x).includes('s3:DeleteObjectVersion'))) expect(JSON.stringify(s.Resource)).not.toContain('catalogue/');
  });

  it('reads a submission photo and deletes every version of it, under contributions/ only (ADR 0069 point 8)', () => {
    expect(bySid('ContributionPhotos')).toEqual({ Sid: 'ContributionPhotos', Effect: 'Allow', Action: ['s3:DeleteObject', 's3:DeleteObjectVersion', 's3:GetObject'], Resource: objects('contributions/') });
  });

  it('lists versions of the photo bucket under the contributions/ prefix only', () => {
    expect(bySid('ContributionPhotoVersions')).toEqual({ Sid: 'ContributionPhotoVersions', Effect: 'Allow', Action: 's3:ListBucketVersions', Resource: bucketArn, Condition: { StringLike: { 's3:prefix': ['contributions/*'] } } });
  });

  it('reads contributor accounts, updates their items, and reads, decides and empties submissions, each on its own keys', () => {
    const by = (sid: string): Statement | undefined => own.find((s) => s.Sid === sid);
    expect(by('ContributorGet')?.Action).toBe('dynamodb:GetItem');
    expect(keysOf(by('ContributorGet'))).toEqual(['CONTRIBUTOR#*', 'USER#*']);
    expect([...ADMIN_WRITE_CONTRIBUTOR_GET_KEYS]).toEqual(keysOf(by('ContributorGet')));
    expect(by('ContributorUpdate')?.Action).toBe('dynamodb:UpdateItem');
    expect(keysOf(by('ContributorUpdate'))).toEqual(['USER#*']);
    expect([...ADMIN_WRITE_CONTRIBUTOR_UPDATE_KEYS]).toEqual(['USER#*']);
    expect([by('Contributions')].flatMap((s) => (s === undefined ? [] : actionsOf(s)))).toEqual(['dynamodb:DeleteItem', 'dynamodb:GetItem', 'dynamodb:Query', 'dynamodb:UpdateItem']);
    expect(keysOf(by('Contributions'))).toEqual(['CONTRIBUTION#*']);
    expect([...ADMIN_WRITE_CONTRIBUTION_KEYS]).toEqual(['CONTRIBUTION#*']);
    expect(keysOf(by('TableWrite'))).toEqual(expect.arrayContaining(['AUDIT#*', 'AUDIT_SUBJECT#*']));
  });

  it('queries the review queue index and no other', () => {
    const statement = own.find((s) => s.Sid === 'ReviewQueueIndex');
    expect(statement?.Action).toBe('dynamodb:Query');
    expect(JSON.stringify(statement?.Resource)).toMatch(/\/index\/gsi1"/);
  });

  it('gets, puts and updates the upload records on their own keys only', () => {
    const statement = own.find((s) => s.Sid === 'CuratedUploads');
    expect(statement && actionsOf(statement)).toEqual(['dynamodb:GetItem', 'dynamodb:PutItem', 'dynamodb:UpdateItem']);
    expect(keysOf(statement)).toEqual(['CURATED_UPLOAD#*']);
    expect([...ADMIN_WRITE_UPLOAD_KEYS]).toEqual(keysOf(statement));
  });

  it('can expire the raw upload after a day by the bucket rule of uploads/, and the page may POST it from its own origin', () => {
    const bucket = t.Resources[String(photoBucketId)];
    const rules = (bucket?.Properties.LifecycleConfiguration as { Rules: Json[] }).Rules;
    expect(rules).toContainEqual(expect.objectContaining({ Prefix: 'uploads/', Status: 'Enabled', ExpirationInDays: 1, NoncurrentVersionExpiration: { NoncurrentDays: 1 } }));
    const cors = (bucket?.Properties.CorsConfiguration as { CorsRules: Json[] }).CorsRules;
    expect(cors.map((rule) => rule.AllowedMethods)).toEqual([['POST']]);
    const [, api] = named('AWS::ApiGatewayV2::Api', 'Name', `cupmark-${stage}-admin-api`);
    expect(cors[0]?.AllowedOrigins).toEqual((api.Properties.CorsConfiguration as Json).AllowOrigins);
  });

  it('has a log group with 14-day retention, as the read function, and no access log on the API', () => {
    const [, group] = named('AWS::Logs::LogGroup', 'LogGroupName', `/aws/lambda/${fnName}`);
    expect(group.Properties.RetentionInDays).toBe(14);
    const stageRes = ofType('AWS::ApiGatewayV2::Stage').filter(([, s]) => (s.Properties.ApiId as Json).Ref === apiId);
    for (const [, s] of stageRes) expect(s.Properties.AccessLogSettings).toBeUndefined();
  });

  it('has a role of the same name under the permissions boundary (the project=cupmark tag on all three resources is checked by the guards above)', () => {
    expect(role.Properties.RoleName).toBe(fnName);
    expect(role.Properties.PermissionsBoundary).toBeDefined();
  });

  it('has a role with exactly the item actions, each on the table ARN only and limited by LeadingKeys', () => {
    expect(own.map((s) => [s.Sid, actionsOf(s)])).toEqual([
      ['TableGet', ['dynamodb:GetItem']],
      ['TableWrite', ['dynamodb:DeleteItem', 'dynamodb:PutItem']],
      ['TableBeanPut', ['dynamodb:PutItem']],
      ['TableDirectoryPut', ['dynamodb:PutItem']],
      ['CuratedGet', ['dynamodb:GetItem']],
      ['CuratedQuery', ['dynamodb:Query']],
      ['CuratedPut', ['dynamodb:PutItem']],
      ['CuratedUpdate', ['dynamodb:UpdateItem']],
      ['TableCheck', ['dynamodb:ConditionCheckItem']],
      ['CuratedUploads', ['dynamodb:GetItem', 'dynamodb:PutItem', 'dynamodb:UpdateItem']],
      ['ContributorGet', ['dynamodb:GetItem']],
      ['ContributorUpdate', ['dynamodb:UpdateItem']],
      ['Contributions', ['dynamodb:DeleteItem', 'dynamodb:GetItem', 'dynamodb:Query', 'dynamodb:UpdateItem']],
      ['EditorialLists', ['dynamodb:GetItem', 'dynamodb:PutItem', 'dynamodb:Query']],
      ['AwinDeals', ['dynamodb:GetItem', 'dynamodb:PutItem']],
      ['ReviewQueueIndex', ['dynamodb:Query']],
    ]);
    for (const s of own) {
      expect(s.Effect).toBe('Allow');
      expect(JSON.stringify(s.Resource), s.Sid).toContain('GetAtt');
      if (s.Sid === 'ReviewQueueIndex') continue;
      expect(s.Resource, s.Sid).toEqual(own[0]?.Resource);
      expect(JSON.stringify(s.Resource), s.Sid).not.toContain('/index/');
    }
    const by = (sid: string): Statement | undefined => own.find((s) => s.Sid === sid);
    expect(keysOf(by('TableGet'))).toEqual(['ADMIN_CONFIRM#*', 'ADMIN_CLOSED#*', 'MODERATED_BEANS', 'CONFIG#PLACEMENTS', 'CONFIG#THRESHOLDS', 'AUDIT#*', 'AUDIT_SUBJECT#*', 'BEAN#*']);
    expect(keysOf(by('TableWrite'))).toEqual(['ADMIN_CONFIRM#*', 'ADMIN_CLOSED#*', 'MODERATED_BEANS', 'CONFIG#PLACEMENTS', 'CONFIG#THRESHOLDS', 'AUDIT#*', 'AUDIT_SUBJECT#*']);
    expect(keysOf(by('TableBeanPut'))).toEqual(['BEAN#*']);
    expect(keysOf(by('TableDirectoryPut'))).toEqual(['ADMIN_COFFEES']);
    expect(keysOf(by('TableCheck'))).toEqual(['BEAN#*', 'MODERATED_BEANS', 'CURATED_MAKERS']);
    expect(keysOf(by('CuratedGet'))).toEqual(['CURATED_MAKERS', 'CURATED_ENTRIES', 'BARCODE#*']);
    expect(keysOf(by('CuratedQuery'))).toEqual(['CURATED_ENTRIES']);
    expect(keysOf(by('CuratedPut'))).toEqual(['CURATED_MAKERS', 'CURATED_ENTRIES', 'BARCODE#*']);
    expect(keysOf(by('CuratedUpdate'))).toEqual(['CURATED_MAKERS', 'CURATED_ENTRIES', 'BEAN#*']);
    expect(keysOf(by('EditorialLists'))).toEqual(['EDITORIAL_LISTS']);
    expect([...ADMIN_WRITE_OWN_KEYS, ...ADMIN_WRITE_BEAN_KEYS]).toEqual(keysOf(by('TableGet')));
    expect([...ADMIN_WRITE_CHECK_KEYS]).toEqual(keysOf(by('TableCheck')));
  });

  it('never gives the write role Scan, a batch action, SSM, Cognito or anything else besides the bucket statements', () => {
    const actions = own.flatMap(actionsOf);
    for (const bad of ['dynamodb:Scan', 'dynamodb:BatchWriteItem', 'dynamodb:BatchGetItem', 'dynamodb:TransactWriteItems']) {
      expect(actions).not.toContain(bad);
    }
    expect(actions.every((a) => /^dynamodb:(GetItem|PutItem|DeleteItem|ConditionCheckItem|Query|UpdateItem)$/.test(a))).toBe(true);
    expect(JSON.stringify(role.Properties.Policies)).not.toContain('"*"');
    // The Put on a bean is its own statement: BEAN#* is not among the delete keys.
    expect(keysOf(own.find((s) => s.Sid === 'TableWrite'))).not.toContain('BEAN#*');
  });

  it('leaves the read function\'s role read-only and as narrow as before', () => {
    const actions = statementsOf(readRole).flatMap(actionsOf);
    expect(actions.filter((a) => a.startsWith('dynamodb:')).sort()).toEqual(['dynamodb:BatchGetItem', 'dynamodb:GetItem', 'dynamodb:GetItem', 'dynamodb:Query', 'dynamodb:Query', 'dynamodb:Query']);
    for (const bad of ['dynamodb:PutItem', 'dynamodb:DeleteItem', 'dynamodb:ConditionCheckItem', 'dynamodb:UpdateItem']) expect(actions).not.toContain(bad);
  });

  it('puts every write route behind the operator authorizer, and exactly the twenty-six POST routes of this function on the admin API', () => {
    const authorizers = ofType('AWS::ApiGatewayV2::Authorizer').filter(([, a]) => (a.Properties.ApiId as Json).Ref === apiId);
    expect(authorizers).toHaveLength(1);
    const posts = ofType('AWS::ApiGatewayV2::Route').filter(([, r]) => (r.Properties.ApiId as Json).Ref === apiId && String(r.Properties.RouteKey).startsWith('POST '));
    // The capture, tutorial and other routes are not these: the routes that reach this function's integration are.
    const mine = posts.filter(([, r]) => JSON.stringify(r.Properties.Target).includes(String(ofType('AWS::ApiGatewayV2::Integration').find(([, i]) => JSON.stringify(i.Properties.IntegrationUri).includes(fnId))?.[0])));
    expect(mine.map(([, r]) => r.Properties.RouteKey).sort()).toEqual([...ADMIN_WRITE_ROUTES, ...ADMIN_WRITE_PHOTO_ROUTES].map((p) => `POST ${p}`).sort());
    for (const [, r] of mine) {
      expect(r.Properties.AuthorizationType, String(r.Properties.RouteKey)).toBe('JWT');
      expect((r.Properties.AuthorizerId as Json).Ref).toBe(authorizers[0]?.[0]);
    }
    const integrations = ofType('AWS::ApiGatewayV2::Integration').filter(([, i]) => JSON.stringify(i.Properties.IntegrationUri).includes(fnId));
    expect(integrations).toHaveLength(1);
  });

  it('answers CORS for the one origin of the page and allows POST', () => {
    const [, api] = named('AWS::ApiGatewayV2::Api', 'Name', `cupmark-${stage}-admin-api`);
    const cors = api.Properties.CorsConfiguration as Json;
    expect(cors.AllowOrigins).toHaveLength(1);
    expect(JSON.stringify(cors.AllowOrigins)).not.toContain('*');
    expect(cors.AllowMethods).toContain('POST');
    expect(cors.AllowCredentials).toBeUndefined();
  });

  it('adds no fixed-fee resource type anywhere in the stage', () => {
    const bad = all.filter(([, r]) => FIXED_FEE_TYPES.test(r.Type)).map(([id, r]) => `${id} ${r.Type}`);
    expect(bad).toEqual([]);
  });
});
