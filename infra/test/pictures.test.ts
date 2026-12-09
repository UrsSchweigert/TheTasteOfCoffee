/* eslint-disable @typescript-eslint/no-unsafe-member-access, @typescript-eslint/no-unsafe-return, @typescript-eslint/no-unnecessary-condition */
// M7-T104 (ADR 0072 addendum, option A2): the picture copy bucket, its route, and what the
// API function may do with it and with the pictures switch.
import { Template } from 'aws-cdk-lib/assertions';
import { describe, expect, it } from 'vitest';
import { picturesSwitchParameter } from '../src/api.ts';
import { STAGES } from '../src/config.ts';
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

  it('gives the API function the bucket name and the switch parameter name, and no other function', () => {
    for (const [, fn] of ofType('AWS::Lambda::Function')) {
      const variables = (fn.Properties.Environment?.Variables ?? {}) as Json;
      if (fn.Properties.FunctionName === `cupmark-${stage}-api`) {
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
      if (id === undefined || r.Properties.RoleName === `cupmark-${stage}-api`) continue;
      expect(JSON.stringify(r.Properties.Policies), String(r.Properties.RoleName)).not.toContain(String(bucketId));
    }
  });

  it('lets the API role read exactly the one switch parameter, GetParameter only, never create it', () => {
    const reads = statements.filter((st) => JSON.stringify(st.Resource).includes('/pictures-enabled'));
    expect(reads).toHaveLength(1);
    expect(reads[0]).toMatchObject({ Sid: 'PicturesSwitch', Effect: 'Allow', Action: 'ssm:GetParameter' });
    expect(JSON.stringify(reads[0]?.Resource)).not.toContain('*');
    expect(ofType('AWS::SSM::Parameter')).toEqual([]);
    expect(JSON.stringify(template)).not.toMatch(/resolve:ssm/);
  });

  it('serves GET /catalogue_pictures/{image_id} from the API function behind the JWT authorizer', () => {
    const route = ofType('AWS::ApiGatewayV2::Route').find(([, r]) => r.Properties.RouteKey === 'GET /catalogue_pictures/{image_id}')?.[1];
    expect(route?.Properties.AuthorizationType).toBe('JWT');
    expect(route?.Properties.AuthorizerId).toBeDefined();
  });

  it('adds no fixed-fee resource', () => {
    const forbidden = /^AWS::(EC2::(NatGateway|VPC|VPCEndpoint)|WAFv2::|KMS::|SecretsManager::|RDS::|OpenSearch|Elasticsearch::|ElastiCache::|CloudFront::(?!Distribution$|OriginAccessControl$|ResponseHeadersPolicy$)|Route53::)/;
    expect(resources.filter(([, r]) => forbidden.test(r.Type as string)).map(([, r]) => r.Type)).toEqual([]);
    expect(JSON.stringify(template)).not.toContain('ProvisionedConcurrency');
  });
});
