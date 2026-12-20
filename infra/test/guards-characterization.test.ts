// M19-T42: pins the full list of guard findings (order and text) for a set of
// deliberately bad apps and for the real stages, so that splitting checkStack in
// src/guards.ts cannot change what it reports. The expected texts (test/guard-findings/*.txt) were taken before the split.
import { Duration, RemovalPolicy, Tags } from 'aws-cdk-lib';
import * as dynamodb from 'aws-cdk-lib/aws-dynamodb';
import * as ec2 from 'aws-cdk-lib/aws-ec2';
import * as iam from 'aws-cdk-lib/aws-iam';
import * as kms from 'aws-cdk-lib/aws-kms';
import * as s3 from 'aws-cdk-lib/aws-s3';
import * as secretsmanager from 'aws-cdk-lib/aws-secretsmanager';
import * as sqs from 'aws-cdk-lib/aws-sqs';
import { describe, expect, it } from 'vitest';
import { checkApp, formatViolations } from '../src/guards.ts';
import { githubOidcViolationsAfter, testApp, violationsAfter } from './helpers.ts';

describe('guard findings are pinned (M19-T42)', () => {
  it('real stages: dev and prod report nothing', () => {
    const dev = checkApp(testApp({ context: { stage: 'dev' } }).app);
    const prod = checkApp(testApp({ context: { stage: 'prod' } }).app);
    expect(formatViolations(dev)).toBe('');
    expect(formatViolations(prod)).toBe('');
  });

  it('a dev stage with many bad resources reports the same findings in the same order', async () => {
    const v = violationsAfter((stack) => {
      new s3.Bucket(stack, 'BadBucket', { bucketName: 'someone-elses', removalPolicy: RemovalPolicy.DESTROY });
      new dynamodb.Table(stack, 'BadTable', {
        tableName: 'other-table',
        partitionKey: { name: 'pk', type: dynamodb.AttributeType.STRING },
        billingMode: dynamodb.BillingMode.PROVISIONED,
        readCapacity: 1,
        writeCapacity: 1,
        removalPolicy: RemovalPolicy.DESTROY,
      });
      new kms.Key(stack, 'Key');
      new secretsmanager.Secret(stack, 'Secret');
      new ec2.Vpc(stack, 'Vpc', { natGateways: 1 });
      new sqs.Queue(stack, 'Queue', { queueName: 'unprefixed', visibilityTimeout: Duration.seconds(5) });
      const role = new iam.Role(stack, 'Role', { assumedBy: new iam.ServicePrincipal('lambda.amazonaws.com') });
      role.addToPolicy(new iam.PolicyStatement({ actions: ['*'], resources: ['*'] }));
      s3.Bucket.fromBucketName(stack, 'Imported', 'foreign-bucket');
      Tags.of(stack).add('project', 'other');
    });
    expect(v.length).toBeGreaterThan(5);
    await expect(formatViolations(v)).toMatchFileSnapshot('./guard-findings/dev-bad.txt');
  });

  it('a GitHub OIDC stack with a bad role reports the same findings', async () => {
    const v = githubOidcViolationsAfter((stack) => {
      new iam.Role(stack, 'Extra', { assumedBy: new iam.AnyPrincipal(), roleName: 'NotCupmark' });
      new s3.Bucket(stack, 'Extra2', { bucketName: 'nope' });
    });
    expect(v.length).toBeGreaterThan(0);
    await expect(formatViolations(v)).toMatchFileSnapshot('./guard-findings/oidc-bad.txt');
  });

  it('the GitHub OIDC stack in import mode reports the same findings', async () => {
    const v = githubOidcViolationsAfter(() => undefined, { importMode: true, providerMode: 'reference' });
    await expect(formatViolations(v)).toMatchFileSnapshot('./guard-findings/oidc-import.txt');
  });
});
