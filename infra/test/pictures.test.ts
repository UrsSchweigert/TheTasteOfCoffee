/* eslint-disable @typescript-eslint/no-unsafe-member-access, @typescript-eslint/no-unsafe-return, @typescript-eslint/no-unnecessary-condition */
// M7-T104 (ADR 0072 addendum, option A2): the picture copy bucket, its route, and what the
// API function may do with it and with the pictures switch.
import { existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Template } from 'aws-cdk-lib/assertions';
import { describe, expect, it } from 'vitest';
import { picturesSwitchParameter } from '../src/api.ts';
import { STAGES, STAGE_SETTINGS } from '../src/config.ts';
import type { StageName } from '../src/config.ts';
import { PICTURES_EXPIRE_AFTER_DAYS, picturesBucketName } from '../src/data.ts';
import { testApp } from './helpers.ts';

type Json = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

function templateOf(stage: StageName): Json {
  const s = testApp({ context: { stage } }).stages[0];
  if (s === undefined) throw new Error(`stage ${stage} missing`);
  return Template.fromStack(s.core).toJSON();
}

describe.each(STAGES)('stage %s', (stage) => {
  const template = templateOf(stage);
  const resources = Object.entries(template.Resources as Record<string, Json>);
  const ofType = (type: string): [string, Json][] => resources.filter(([, r]) => r.Type === type);
  const [bucketId, bucket] = ofType('AWS::S3::Bucket').find(([, r]) => r.Properties.BucketName === `cupmark-catalogue-pictures-${stage}`) ?? [];
  const apiRole = ofType('AWS::IAM::Role').find(([, r]) => r.Properties.RoleName === `cupmark-${stage}-api`)?.[1];
  const statements = (apiRole?.Properties.Policies[0].PolicyDocument.Statement ?? []) as Json[];

  it('names the bucket cupmark-catalogue-pictures-<stage> and tags it project=cupmark', () => {
    expect(bucket).toBeDefined();
    expect(picturesBucketName(stage)).toBe(`cupmark-catalogue-pictures-${stage}`);
    expect(bucket?.Properties.Tags).toEqual(expect.arrayContaining([{ Key: 'project', Value: 'cupmark' }]));
  });

  it('blocks all public access, encrypts with S3-managed keys and is retained', () => {
    expect(bucket?.Properties.PublicAccessBlockConfiguration).toEqual({
      BlockPublicAcls: true,
      BlockPublicPolicy: true,
      IgnorePublicAcls: true,
      RestrictPublicBuckets: true,
    });
    expect(bucket?.Properties.BucketEncryption.ServerSideEncryptionConfiguration).toEqual([
      { ServerSideEncryptionByDefault: { SSEAlgorithm: 'AES256' } },
    ]);
    expect(bucket?.DeletionPolicy).toBe('Retain');
    expect(bucket?.UpdateReplacePolicy).toBe('Retain');
    expect(JSON.stringify(bucket)).not.toContain('aws:kms');
  });

  it('denies every request without TLS through its bucket policy', () => {
    const policy = ofType('AWS::S3::BucketPolicy').find(([, r]) => JSON.stringify(r.Properties.Bucket) === JSON.stringify({ Ref: bucketId }))?.[1];
    const deny = (policy?.Properties.PolicyDocument.Statement as Json[]).find((st) => st.Condition?.Bool?.['aws:SecureTransport'] === 'false');
    expect(deny?.Effect).toBe('Deny');
    expect(deny?.Principal).toEqual({ AWS: '*' });
  });

  it('expires objects after 1 day, and their old versions and markers with them', () => {
    expect(PICTURES_EXPIRE_AFTER_DAYS).toBe(1);
    const rules = bucket?.Properties.LifecycleConfiguration.Rules as Json[];
    const rule = rules.find((r) => r.Id === 'expire-pictures');
    expect(rule).toMatchObject({ Status: 'Enabled', ExpirationInDays: 1, NoncurrentVersionExpiration: { NoncurrentDays: 1 } });
    expect(rule?.Prefix).toBeUndefined();
    expect(rules.some((r) => r.ExpiredObjectDeleteMarker === true)).toBe(true);
    // Nothing keeps a copy longer: no transition, no rule with a longer expiry.
    for (const r of rules) {
      expect(r.Transitions).toBeUndefined();
      expect(r.ExpirationInDays ?? 1).toBeLessThanOrEqual(1);
    }
  });

  it('gives the API function and the picture function the bucket name and the switch parameter name, and no other function', () => {
    for (const [, fn] of ofType('AWS::Lambda::Function')) {
      const variables = (fn.Properties.Environment?.Variables ?? {}) as Json;
      if (fn.Properties.FunctionName === `cupmark-${stage}-api` || fn.Properties.FunctionName === `cupmark-${stage}-pictures`) {
        expect(variables.PICTURES_BUCKET).toEqual({ Ref: bucketId });
        expect(variables.PICTURES_SWITCH_PARAMETER).toBe(`/cupmark/${stage}/pictures-enabled`);
      } else {
        expect(variables).not.toHaveProperty('PICTURES_BUCKET');
        expect(variables).not.toHaveProperty('PICTURES_SWITCH_PARAMETER');
      }
    }
    expect(picturesSwitchParameter(stage)).toBe(`/cupmark/${stage}/pictures-enabled`);
  });

  it('lets the API role read and write the copies and nothing more on that bucket', () => {
    const touching = statements.filter((st) => JSON.stringify(st.Resource).includes(String(bucketId)));
    expect(touching).toHaveLength(1);
    expect(touching[0]).toMatchObject({ Sid: 'CataloguePictures', Effect: 'Allow', Action: ['s3:GetObject', 's3:PutObject'] });
    expect(touching[0]?.Resource).toEqual({ 'Fn::Join': ['', [{ 'Fn::GetAtt': [bucketId, 'Arn'] }, '/*']] });
    for (const [id, r] of ofType('AWS::IAM::Role')) {
      if (id === undefined || r.Properties.RoleName === `cupmark-${stage}-api` || r.Properties.RoleName === `cupmark-${stage}-pictures`) continue;
      expect(JSON.stringify(r.Properties.Policies), String(r.Properties.RoleName)).not.toContain(String(bucketId));
    }
  });

  it('lets the API role read exactly the one switch parameter, GetParameter only, never create it', () => {
    const reads = statements.filter((st) => JSON.stringify(st.Resource).includes('/pictures-enabled'));
    expect(reads).toHaveLength(1);
    expect(reads[0]).toMatchObject({ Sid: 'PicturesSwitch', Effect: 'Allow', Action: 'ssm:GetParameter' });
    expect(JSON.stringify(reads[0]?.Resource)).not.toContain('*');
    expect(ofType('AWS::SSM::Parameter').filter(([, r]) => ![`/cupmark/${stage}/tutorials-enabled`, `/cupmark/${stage}/sharing-enabled`, `/cupmark/${stage}/shelf-stats-enabled`, `/cupmark/${stage}/coach-enabled`, `/cupmark/${stage}/coach-review-enabled`].includes(String(r.Properties.Name)))).toEqual([]);
    expect(JSON.stringify(template)).not.toMatch(/resolve:ssm/);
  });

  it('serves GET /catalogue_pictures/{image_id} from the picture function behind the JWT authorizer', () => {
    const route = ofType('AWS::ApiGatewayV2::Route').find(([, r]) => r.Properties.RouteKey === 'GET /catalogue_pictures/{image_id}')?.[1];
    expect(route?.Properties.AuthorizationType).toBe('JWT');
    expect(route?.Properties.AuthorizerId).toBeDefined();
  });

  describe('the picture function (M7-T109, ADR 0090)', () => {
    const [fnId, fn] = ofType('AWS::Lambda::Function').find(([, r]) => r.Properties.FunctionName === `cupmark-${stage}-pictures`) ?? [];
    const role = ofType('AWS::IAM::Role').find(([, r]) => r.Properties.RoleName === `cupmark-${stage}-pictures`)?.[1];
    const picStatements = (role?.Properties.Policies[0].PolicyDocument.Statement ?? []) as Json[];

    it("is its own function on arm64, 1024 MB, 20 s (inside API Gateway's 30 s), with a concurrency cap, tagged project=cupmark", () => {
      expect(fn?.Properties).toMatchObject({ Runtime: 'nodejs22.x', Architectures: ['arm64'], MemorySize: 1024, Timeout: 20, Handler: 'index.handler' });
      expect(fn?.Properties.ReservedConcurrentExecutions).toBeGreaterThan(0);
      expect(fn?.Properties.Tags).toEqual(expect.arrayContaining([{ Key: 'project', Value: 'cupmark' }]));
    });

    it('gets the table, the bucket, the switch name and (dev only) the daily cap, and nothing else', () => {
      expect(Object.keys((fn?.Properties.Environment.Variables ?? {}) as Json).sort()).toEqual(['NODE_OPTIONS', 'PICTURES_BUCKET', 'PICTURES_SWITCH_PARAMETER', ...(stage === 'dev' ? ['PICTURE_DAILY_CAP'] : []), 'TABLE_NAME']);
    });

    it('may only read the way back, count the cap, read the switch and read and write the copies: no put, no delete, no query, no other parameter or bucket', () => {
      expect(picStatements.map((st) => st.Sid).sort()).toEqual(['CataloguePictures', 'Logs', 'PicturesSwitch', 'Table', 'TableRead']);
      expect(picStatements.find((st) => st.Sid === 'Table')?.Action).toEqual(['dynamodb:ConditionCheckItem', 'dynamodb:UpdateItem']);
      // M12-T58: the profile read (entitlement) is GetItem only, on the main table only, limited to partitions by LeadingKeys.
      const read = picStatements.find((st) => st.Sid === 'TableRead');
      expect(read?.Effect).toBe('Allow');
      expect(read?.Action).toBe('dynamodb:GetItem');
      expect(JSON.stringify(read?.Resource)).toContain('Table');
      expect(JSON.stringify(read?.Resource)).not.toContain('index');
      expect(read?.Condition).toEqual({ 'ForAllValues:StringLike': { 'dynamodb:LeadingKeys': ['USER#*', 'CDB#PICTURE#*'] } });
      for (const st of picStatements) expect(JSON.stringify(st.Action)).not.toMatch(/Query|Scan|PutItem|DeleteItem|BatchWrite/);
      expect(picStatements.find((st) => st.Sid === 'CataloguePictures')?.Action).toEqual(['s3:GetObject', 's3:PutObject']);
      expect(picStatements.find((st) => st.Sid === 'PicturesSwitch')?.Action).toBe('ssm:GetParameter');
      expect(JSON.stringify(picStatements)).not.toMatch(/Delete/);
      expect(fnId).toBeDefined();
    });

    it("is the bundle with sharp's node_modules (the Linux arm64 binaries), not the API bundle", () => {
      expect(JSON.stringify(fn?.Properties.Code)).toContain('cdk-cupmark-assets-');
      const dist = join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'backend', 'dist', 'pictures');
      expect(existsSync(join(dist, 'index.mjs'))).toBe(true);
      expect(existsSync(join(dist, 'node_modules', '@img', 'sharp-linux-arm64', 'lib'))).toBe(true);
      expect(existsSync(join(dist, 'node_modules', '@img', 'sharp-libvips-linux-arm64', 'lib'))).toBe(true);
      expect(existsSync(join(dist, 'node_modules', 'sharp', 'package.json'))).toBe(true);
    });
  });

  it('adds no fixed-fee resource', () => {
    const forbidden = /^AWS::(EC2::(NatGateway|VPC|VPCEndpoint)|WAFv2::|KMS::|SecretsManager::|RDS::|OpenSearch|Elasticsearch::|ElastiCache::|CloudFront::(?!Distribution$|OriginAccessControl$|ResponseHeadersPolicy$)|Route53::)/;
    expect(resources.filter(([, r]) => forbidden.test(r.Type as string)).map(([, r]) => r.Type)).toEqual([]);
    expect(JSON.stringify(template)).not.toContain('ProvisionedConcurrency');
  });
});

describe('the hourly CoffeeDB budget (ADR 0093 point 14, M12-T58)', () => {
  it.each(STAGES)('is 800 in %s, an integer the backend accepts, and reaches the API function only', (stage) => {
    expect(STAGE_SETTINGS[stage].coffeeDbHourlyBudget).toBe(800);
    expect(Number.isInteger(STAGE_SETTINGS[stage].coffeeDbHourlyBudget)).toBe(true);
    expect(STAGE_SETTINGS[stage].coffeeDbHourlyBudget).toBeGreaterThanOrEqual(1);
    expect(STAGE_SETTINGS[stage].coffeeDbHourlyBudget).toBeLessThanOrEqual(9000);
    const t = templateOf(stage);
    for (const r of Object.values(t.Resources as Record<string, Json>)) {
      if (r.Type !== 'AWS::Lambda::Function') continue;
      const v = (r.Properties.Environment?.Variables ?? {}) as Json;
      if (r.Properties.FunctionName === `cupmark-${stage}-api`) expect(v.COFFEEDB_HOURLY_BUDGET).toBe('800');
      else expect(v).not.toHaveProperty('COFFEEDB_HOURLY_BUDGET');
    }
  });
});
