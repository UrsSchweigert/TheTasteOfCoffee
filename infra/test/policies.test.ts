// The guardrail policies in scripts/aws/ (ADR 0002) against what the stack needs.
// CupmarkBoundary caps every role the stack creates, so each action a role is granted
// must also be allowed by the boundary on that resource, or it fails at run time with
// AccessDenied. CupmarkCfnExecution must let CloudFormation read the Lambda code from
// the Cupmark bootstrap's asset bucket. The owner applies these files with
// scripts/aws/apply-guardrails.sh; this test only reads them.
import { readFileSync } from 'node:fs';
import { Template } from 'aws-cdk-lib/assertions';
import { describe, expect, it } from 'vitest';
import { REGION, STAGES } from '../src/config.ts';
import { REVIEW_QUEUE_INDEX } from '../src/data.ts';
import { FAKE_ACCOUNT, testApp } from './helpers.ts';

interface Statement {
  readonly Sid?: string;
  readonly Effect: 'Allow' | 'Deny';
  readonly Action?: string | string[];
  readonly NotAction?: string | string[];
  readonly Resource?: string | string[];
  readonly NotResource?: string | string[];
  readonly Condition?: Record<string, Record<string, string>>;
}

/** Condition-key values of a request, besides `aws:RequestedRegion` (for example `aws:RequestTag/project`). */
type RequestContext = Readonly<Record<string, string>>;

/** The value for a condition key the request does not carry at all (a resource without the tag). */
const NO_TAG = '(no tag)';

/** A policy file with its `${ACCOUNT}` and `${REGION}` placeholders filled in, as the script does. */
function policy(file: string): Statement[] {
  const text = readFileSync(new URL(`../../scripts/aws/${file}`, import.meta.url), 'utf8')
    .replaceAll('${ACCOUNT}', FAKE_ACCOUNT)
    .replaceAll('${REGION}', REGION);
  return (JSON.parse(text) as { Statement: Statement[] }).Statement;
}

const list = (v: string | string[] | undefined): string[] => (v === undefined ? [] : Array.isArray(v) ? v : [v]);

/** IAM wildcard match (`*` and `?`), case-insensitive for actions. */
function matches(pattern: string, value: string, ignoreCase = false): boolean {
  const re = new RegExp(`^${pattern.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\?/g, '.')}$`, ignoreCase ? 'i' : '');
  return re.test(value);
}

/**
 * Whether a statement's condition holds for a request with the given condition-key values.
 * Only `StringEquals`, `StringNotEquals` and `Null` are understood (`NO_TAG` stands for a missing tag). A key the request does not
 * carry, or any other operator, throws: silently treating the statement as not applying
 * would hide a Deny (for example a tag condition), so the test must name the value.
 */
function conditionHolds(s: Statement, context: RequestContext): boolean {
  return Object.entries(s.Condition ?? {}).every(([operator, keys]) =>
    Object.entries(keys).every(([key, value]) => {
      const actual = context[key];
      if (actual === undefined) throw new Error(`${s.Sid ?? 'statement'}: the request names no value for condition key ${key}`);
      // `Null: false` holds when the key is present, `Null: true` when it is absent.
      if (operator === 'Null') return (actual !== NO_TAG) === (value === 'false');
      if (operator === 'StringEquals') return value === actual;
      if (operator === 'StringNotEquals') return value !== actual;
      throw new Error(`${s.Sid ?? 'statement'}: condition operator ${operator} is not understood by this test`);
    }),
  );
}

/**
 * Whether `s` applies to `action` on `resource`: the action (or NotAction) and the
 * resource (or NotResource: every resource that does not match) first, then the condition,
 * so a statement about other actions never needs its condition keys.
 */
function hit(s: Statement, action: string, resource: string, context: RequestContext): boolean {
  if (s.Resource !== undefined && s.NotResource !== undefined) throw new Error(`${s.Sid ?? 'statement'}: both Resource and NotResource`);
  if (s.Action !== undefined && s.NotAction !== undefined) throw new Error(`${s.Sid ?? 'statement'}: both Action and NotAction`);
  const actionMatches =
    s.Action !== undefined
      ? list(s.Action).some((a) => matches(a, action, true))
      : !list(s.NotAction).some((a) => matches(a, action, true));
  const resourceMatches =
    s.NotResource !== undefined
      ? !list(s.NotResource).some((r) => matches(r, resource))
      : list(s.Resource).some((r) => matches(r, resource));
  return actionMatches && resourceMatches && conditionHolds(s, context);
}

/** The Deny statements of a policy that apply to `action` on `resource` in `region`. */
function denies(
  statements: readonly Statement[],
  action: string,
  resource: string,
  region: string = REGION,
  context: RequestContext = {},
): string[] {
  const ctx = { ...context, 'aws:RequestedRegion': region };
  return statements.filter((s) => s.Effect === 'Deny' && hit(s, action, resource, ctx)).map((s) => s.Sid ?? 'statement');
}

/**
 * Whether a policy allows `action` on `resource` in `region`, eu-central-1 by default (an
 * explicit Deny wins). `context` carries any other condition-key values the request has.
 */
function allows(
  statements: readonly Statement[],
  action: string,
  resource: string,
  region: string = REGION,
  context: RequestContext = {},
): boolean {
  const ctx = { ...context, 'aws:RequestedRegion': region };
  if (denies(statements, action, resource, region, context).length > 0) return false;
  return statements.some((s) => s.Effect === 'Allow' && hit(s, action, resource, ctx));
}

type Json = Record<string, unknown>;

/** A concrete ARN for a policy resource of the template, as it will be at deploy time. */
function arnOf(value: unknown, resources: Record<string, { Type: string; Properties: Json }>): string {
  if (typeof value === 'string') return value;
  const v = value as Json;
  if (typeof v.Ref === 'string') {
    if (v.Ref === 'AWS::AccountId') return FAKE_ACCOUNT;
    if (v.Ref === 'AWS::Region') return REGION;
    if (v.Ref === 'AWS::Partition') return 'aws';
  }
  if (Array.isArray(v['Fn::Join'])) {
    const [sep, parts] = v['Fn::Join'] as [string, unknown[]];
    return parts.map((p) => arnOf(p, resources)).join(sep);
  }
  if (Array.isArray(v['Fn::GetAtt'])) {
    const [id, att] = v['Fn::GetAtt'] as [string, string];
    const r = resources[id];
    if (r === undefined || att !== 'Arn') throw new Error(`cannot resolve ${JSON.stringify(value)}`);
    const prefix = `${REGION}:${FAKE_ACCOUNT}`;
    switch (r.Type) {
      case 'AWS::DynamoDB::Table':
        return `arn:aws:dynamodb:${prefix}:table/${String(r.Properties.TableName)}`;
      case 'AWS::S3::Bucket':
        return `arn:aws:s3:::${arnOf(r.Properties.BucketName, resources)}`;
      case 'AWS::Lambda::Function':
        return `arn:aws:lambda:${prefix}:function:${String(r.Properties.FunctionName)}`;
      case 'AWS::Logs::LogGroup':
        return `arn:aws:logs:${prefix}:log-group:${String(r.Properties.LogGroupName)}:*`;
      case 'AWS::SQS::Queue':
        return `arn:aws:sqs:${prefix}:${String(r.Properties.QueueName)}`;
      case 'AWS::Cognito::UserPool':
        return `arn:aws:cognito-idp:${prefix}:userpool/${REGION}_Example1`;
      default:
        throw new Error(`no ARN rule for ${r.Type}`);
    }
  }
  throw new Error(`cannot resolve ${JSON.stringify(value)}`);
}

const boundary = policy('cupmark-boundary-policy.json');
// The CloudFormation execution role has two managed policies (ADR 0094 addendum 4): IAM
// evaluates them together, so the checks below run against both as one statement list.
const EXECUTION_FILES = ['cupmark-cfn-execution-policy.json', 'cupmark-cfn-execution-extra-policy.json'] as const;
const executionMain = policy(EXECUTION_FILES[0]);
const executionExtra = policy(EXECUTION_FILES[1]);
const execution = [...executionMain, ...executionExtra];
const executionText = (file: string): string => readFileSync(new URL(`../../scripts/aws/${file}`, import.meta.url), 'utf8');

describe.each(STAGES)('stage %s', (stage) => {
  const { stages } = testApp({ context: { stage } });
  const core = stages[0]?.core;
  if (core === undefined) throw new Error(`stage ${stage} missing`);
  const template = Template.fromStack(core).toJSON() as { Resources: Record<string, { Type: string; Properties: Json }> };
  const roles = Object.values(template.Resources).filter((r) => r.Type === 'AWS::IAM::Role');

  it('has roles to check', () => {
    expect(roles.map((r) => r.Properties.RoleName).sort()).toEqual(
      [`cupmark-${stage}-admin-capture`, `cupmark-${stage}-admin-capture-worker`, `cupmark-${stage}-admin-highlight`, `cupmark-${stage}-admin-read`, `cupmark-${stage}-admin-tutorials`, `cupmark-${stage}-admin-write`, `cupmark-${stage}-api`, `cupmark-${stage}-apple-idp`, `cupmark-${stage}-awin-scan`, `cupmark-${stage}-awin-scheduler`, `cupmark-${stage}-coach`, `cupmark-${stage}-export-scheduler`, `cupmark-${stage}-health`, `cupmark-${stage}-highlight-daily`, `cupmark-${stage}-highlight-scheduler`, `cupmark-${stage}-nightly-aggregates`, `cupmark-${stage}-nightly-scheduler`, `cupmark-${stage}-pictures`, `cupmark-${stage}-tutorials-read`].sort(),
    );
  });

  it.each(roles.map((r) => [String(r.Properties.RoleName), r] as const))(
    'CupmarkBoundary allows everything %s is granted',
    (_name, role) => {
      const missing: string[] = [];
      const docs = (role.Properties.Policies as { PolicyDocument: { Statement: Statement[] } }[]).map((p) => p.PolicyDocument);
      for (const s of docs.flatMap((d) => d.Statement)) {
        for (const action of list(s.Action)) {
          for (const resource of list(s.Resource).map((r) => arnOf(r, template.Resources))) {
            if (!allows(boundary, action, resource)) missing.push(`${action} on ${resource}`);
          }
        }
      }
      expect(missing).toEqual([]);
    },
  );

  it('CupmarkCfnExecution lets CloudFormation create and configure every bucket of the stack, unchanged by ADR 0017', () => {
    const buckets = Object.values(template.Resources).filter((r) => r.Type === 'AWS::S3::Bucket');
    // Photos, backups, deletion log, picture copies, the admin page's files (M4-T39) and the companion site's (M18-T2).
    expect(buckets).toHaveLength(6);
    for (const b of buckets) {
      const arn = `arn:aws:s3:::${arnOf(b.Properties.BucketName, template.Resources)}`;
      for (const action of [
        's3:CreateBucket',
        's3:PutBucketPolicy',
        's3:PutBucketVersioning',
        's3:PutLifecycleConfiguration',
        's3:PutBucketPublicAccessBlock',
        's3:PutEncryptionConfiguration',
        's3:PutBucketOwnershipControls',
        's3:PutBucketTagging',
      ]) {
        expect(allows(execution, action, arn), `${action} on ${arn}`).toBe(true);
      }
    }
  });

  it('CupmarkCfnExecution lets CloudFormation read the Lambda code from the Cupmark asset bucket', () => {
    const functions = Object.values(template.Resources).filter((r) => r.Type === 'AWS::Lambda::Function');
    expect(functions).toHaveLength(15);
    for (const fn of functions) {
      const code = fn.Properties.Code as { S3Bucket: { 'Fn::Sub': string }; S3Key: string };
      const bucket = code.S3Bucket['Fn::Sub'].replace('${AWS::AccountId}', FAKE_ACCOUNT);
      expect(allows(execution, 's3:GetObject', `arn:aws:s3:::${bucket}/${code.S3Key}`)).toBe(true);
    }
    // ... and nothing else in that bucket, nor any other bootstrap's.
    expect(allows(execution, 's3:PutObject', `arn:aws:s3:::cdk-cupmark-assets-${FAKE_ACCOUNT}-${REGION}/x.zip`)).toBe(false);
    expect(allows(execution, 's3:GetObject', `arn:aws:s3:::cdk-hnb659fds-assets-${FAKE_ACCOUNT}-${REGION}/x.zip`)).toBe(false);
  });
});

describe('CupmarkCfnExecution and the bootstrap version parameter', () => {
  const ssmAllows = execution.filter((s) => s.Effect === 'Allow' && list(s.Action).some((a) => /^ssm:/i.test(a)));
  const version = `arn:aws:ssm:${REGION}:${FAKE_ACCOUNT}:parameter/cdk-bootstrap/cupmark/version`;

  it('has exactly one statement for it: two read actions on one parameter of the cupmark qualifier', () => {
    const own = execution.filter((s) => s.Sid === 'CupmarkBootstrapVersionParameter');
    expect(own).toEqual([
      {
        Sid: 'CupmarkBootstrapVersionParameter',
        Effect: 'Allow',
        Action: ['ssm:GetParameter', 'ssm:GetParameters'],
        Resource: version,
      },
    ]);
  });

  it('lets CloudFormation resolve BootstrapVersion of the cupmark qualifier and no other qualifier', () => {
    expect(allows(execution, 'ssm:GetParameters', version)).toBe(true);
    expect(allows(execution, 'ssm:GetParameter', version)).toBe(true);
    const other = (q: string) => `arn:aws:ssm:${REGION}:${FAKE_ACCOUNT}:parameter/cdk-bootstrap/${q}/version`;
    expect(allows(execution, 'ssm:GetParameters', other('hnb659fds'))).toBe(false);
    expect(allows(execution, 'ssm:GetParameters', other('cupmarkx'))).toBe(false);
    expect(allows(execution, 'ssm:GetParameters', `${version}/x`)).toBe(false);
    expect(allows(execution, 'ssm:GetParameters', version.replace(REGION, 'eu-west-1'))).toBe(false);
    for (const action of ['ssm:PutParameter', 'ssm:DeleteParameter', 'ssm:GetParametersByPath']) {
      expect(allows(execution, action, version), action).toBe(false);
    }
  });

  it('names no bootstrap qualifier but cupmark under /cdk-bootstrap/', () => {
    expect(executionText(EXECUTION_FILES[1]).match(/cdk-bootstrap\/[^/"]*/g)).toEqual(['cdk-bootstrap/cupmark']);
    expect(executionText(EXECUTION_FILES[0])).not.toMatch(/cdk-bootstrap/);
  });

  it('keeps ssm access to /cupmark/* and that one parameter, and a wildcard resource only for the region-scoped services', () => {
    const resources = ssmAllows.flatMap((s) => list(s.Resource)).filter((r) => r.startsWith('arn:aws:ssm:'));
    expect(resources.sort()).toEqual([`arn:aws:ssm:${REGION}:${FAKE_ACCOUNT}:parameter/cupmark/*`, version].sort());
    const starResource = execution.filter((s) => s.Effect === 'Allow' && list(s.Resource).includes('*'));
    // The other wildcard resources: CloudFront create actions, which take no resource ARN (tag-checked by a Deny),
    // and acm:ListCertificates in us-east-1 only (ADR 0094 addendum 4).
    expect(starResource.map((s) => s.Sid)).toEqual(['ServicesThatCannotBeNameScoped', 'CupmarkCloudFrontCreate', 'CupmarkSiteCertificateList']);
    expect(list(starResource[0]?.Action)).toEqual(['apigateway:*', 'cognito-idp:*', 'cognito-identity:*']);
  });
});

describe('CupmarkCfnExecution and IAM role tagging', () => {
  const role = (name: string) => `arn:aws:iam::${FAKE_ACCOUNT}:role/${name}`;

  it('allows TagRole and UntagRole on cupmark-* roles without a boundary condition, and on no other role', () => {
    for (const action of ['iam:TagRole', 'iam:UntagRole']) {
      expect(allows(execution, action, role('cupmark-dev-api')), action).toBe(true);
      expect(allows(execution, action, role('other-dev-api')), action).toBe(false);
      expect(allows(execution, action, role('Cupmark-dev-api')), action).toBe(false);
      expect(allows(execution, action, role('otherproject-x')), action).toBe(false);
    }
    const tagging = execution.filter((s) => list(s.Action).some((a) => /^iam:(Un)?TagRole$/.test(a)));
    expect(tagging.map((s) => s.Sid)).toEqual(['CupmarkIamOther']);
    expect(tagging[0]?.Condition).toBeUndefined();
  });

  it('keeps exactly the other role-writing actions under the CupmarkBoundary condition', () => {
    const bounded = execution.find((s) => s.Sid === 'CupmarkIamRolesWithBoundary');
    expect(list(bounded?.Action)).toEqual([
      'iam:CreateRole',
      'iam:PutRolePolicy',
      'iam:AttachRolePolicy',
      'iam:DetachRolePolicy',
      'iam:DeleteRolePolicy',
      'iam:UpdateAssumeRolePolicy',
    ]);
    expect(bounded?.Resource).toBe(role('cupmark-*'));
    expect(bounded?.Condition).toEqual({
      StringEquals: { 'iam:PermissionsBoundary': `arn:aws:iam::${FAKE_ACCOUNT}:policy/CupmarkBoundary` },
    });
  });

  it('grants no iam:* action', () => {
    const iamActions = execution.filter((s) => s.Effect === 'Allow').flatMap((s) => list(s.Action)).filter((a) => /^iam:/i.test(a));
    expect(iamActions.filter((a) => a.includes('*'))).toEqual([]);
  });
});

describe('the boundary stays narrow', () => {
  it('allows the Cognito identity-provider actions and AdminDeleteUser only, and only on user pools in eu-central-1', () => {
    const pool = `arn:aws:cognito-idp:${REGION}:${FAKE_ACCOUNT}:userpool/${REGION}_Example1`;
    expect(allows(boundary, 'cognito-idp:UpdateIdentityProvider', pool)).toBe(true);
    expect(allows(boundary, 'cognito-idp:AdminDeleteUser', pool)).toBe(true);
    expect(allows(boundary, 'cognito-idp:DeleteUserPool', pool)).toBe(false);
    expect(allows(boundary, 'cognito-idp:AdminCreateUser', pool)).toBe(false);
    expect(allows(boundary, 'cognito-idp:AdminDisableUser', pool)).toBe(false);
    expect(allows(boundary, 'cognito-idp:ListUsers', pool)).toBe(false);
    expect(allows(boundary, 'cognito-idp:UpdateIdentityProvider', pool.replace(REGION, 'eu-west-1'))).toBe(false);
    expect(allows(boundary, 'cognito-idp:AdminDeleteUser', pool.replace(REGION, 'eu-west-1'))).toBe(false);
  });

  it('allows object and version deletes only under labels/, uploads/, contributions/, operator-captures/ and catalogue/ of Cupmark photo buckets, and object deletes only under deals/ (ADR 0017, ADR 0069, ADR 0088, ADR 0122)', () => {
    for (const stage of STAGES) {
      const photos = `arn:aws:s3:::cupmark-${stage}-photos-${FAKE_ACCOUNT}`;
      for (const action of ['s3:DeleteObject', 's3:DeleteObjectVersion']) {
        expect(allows(boundary, action, `${photos}/labels/x.jpg`), `${action} ${stage} labels`).toBe(true);
        expect(allows(boundary, action, `${photos}/uploads/x.jpg`), `${action} ${stage} uploads`).toBe(true);
        // ADR 0069 point 8: a contributor's submission photos.
        expect(allows(boundary, action, `${photos}/contributions/x.jpg`), `${action} ${stage} contributions`).toBe(true);
        // ADR 0088 Open item 2 and addendum 2 Open (c): the operator's captures and the fallback picture copies.
        expect(allows(boundary, action, `${photos}/operator-captures/v/c/p.jpg`), `${action} ${stage} operator-captures`).toBe(true);
        expect(allows(boundary, action, `${photos}/catalogue/x.jpg`), `${action} ${stage} catalogue`).toBe(true);
        // ADR 0122: the scan's picture copies, current objects only, never a version.
        expect(allows(boundary, action, `${photos}/deals/x.jpg`), `${action} ${stage} deals`).toBe(action === 's3:DeleteObject');
        expect(allows(boundary, action, `${photos.replace('photos', 'backups')}/operator-captures/x.jpg`), `${action} ${stage} backups`).toBe(false);
        for (const prefix of ['verified/', 'entries/', '']) {
          expect(allows(boundary, action, `${photos}/${prefix}x.jpg`), `${action} ${stage} ${prefix}`).toBe(false);
        }
      }
    }
  });

  it('allows AbortMultipartUpload and PutObjectAcl only under exports/ of a Cupmark backup bucket (M3-T11)', () => {
    for (const stage of STAGES) {
      const backups = `arn:aws:s3:::cupmark-${stage}-backups-${FAKE_ACCOUNT}`;
      for (const action of ['s3:AbortMultipartUpload', 's3:PutObjectAcl']) {
        expect(allows(boundary, action, `${backups}/exports/x`), action).toBe(true);
        for (const other of [`${backups}/x`, `${backups}/entries/x`, `arn:aws:s3:::cupmark-${stage}-photos-${FAKE_ACCOUNT}/exports/x`, `arn:aws:s3:::cupmark-${stage}-deletion-log-${FAKE_ACCOUNT}/exports/x`, 'arn:aws:s3:::otherproject-backups-1/exports/x']) {
          expect(allows(boundary, action, other), `${action} ${other}`).toBe(false);
        }
      }
    }
  });

  it('allows dynamodb:Scan only on the table ARN of a Cupmark table, never on an index or a stream (M3-T9)', () => {
    const statements = boundary.filter((s) => list(s.Action).includes('dynamodb:Scan'));
    expect(statements).toHaveLength(1);
    expect(statements[0]).toMatchObject({ Sid: 'NightlyAggregatesScan', Effect: 'Allow', Action: 'dynamodb:Scan' });
    for (const stage of STAGES) {
      const table = `arn:aws:dynamodb:${REGION}:${FAKE_ACCOUNT}:table/cupmark-${stage}-main`;
      expect(allows(boundary, 'dynamodb:Scan', table)).toBe(true);
      for (const other of [
        `${table}/index/gsi1`,
        `${table}/stream/2026-01-01T00:00:00.000`,
        `arn:aws:dynamodb:${REGION}:${FAKE_ACCOUNT}:table/otherproject-main`,
        `arn:aws:dynamodb:${REGION}:${FAKE_ACCOUNT}:table/other`,
        `arn:aws:dynamodb:eu-west-1:${FAKE_ACCOUNT}:table/cupmark-${stage}-main`,
        `arn:aws:dynamodb:${REGION}:999999999999:table/cupmark-${stage}-main`,
      ]) {
        expect(allows(boundary, 'dynamodb:Scan', other), other).toBe(false);
      }
    }
  });

  it('keeps the Scan pattern off index ARNs: IAM `*` spans `/`, so no index name may end in -main', () => {
    expect(REVIEW_QUEUE_INDEX.indexName).toBe('gsi1');
    expect(REVIEW_QUEUE_INDEX.indexName.endsWith('-main')).toBe(false);
  });

  it('allows lambda:InvokeFunction only on Cupmark functions of this account and region (M3-T9)', () => {
    const statements = boundary.filter((s) => list(s.Action).includes('lambda:InvokeFunction'));
    expect(statements).toHaveLength(1);
    expect(statements[0]).toMatchObject({ Sid: 'NightlySchedulerInvokesCupmarkFunctions', Effect: 'Allow', Action: 'lambda:InvokeFunction' });
    for (const stage of STAGES) {
      expect(allows(boundary, 'lambda:InvokeFunction', `arn:aws:lambda:${REGION}:${FAKE_ACCOUNT}:function:cupmark-${stage}-nightly-aggregates`)).toBe(true);
    }
    for (const other of [
      `arn:aws:lambda:${REGION}:${FAKE_ACCOUNT}:function:otherproject-site`,
      `arn:aws:lambda:eu-west-1:${FAKE_ACCOUNT}:function:cupmark-dev-api`,
      `arn:aws:lambda:${REGION}:999999999999:function:cupmark-dev-api`,
    ]) {
      expect(allows(boundary, 'lambda:InvokeFunction', other), other).toBe(false);
    }
    expect(allows(boundary, 'lambda:UpdateFunctionCode', `arn:aws:lambda:${REGION}:${FAKE_ACCOUNT}:function:cupmark-dev-api`)).toBe(false);
  });

  it.each(['backups', 'deletion-log'])('allows no delete and no version listing in the %s bucket', (part) => {
    for (const stage of STAGES) {
      const bucket = `arn:aws:s3:::cupmark-${stage}-${part}-${FAKE_ACCOUNT}`;
      for (const prefix of ['labels/', 'uploads/', 'entries/', '']) {
        for (const action of ['s3:DeleteObject', 's3:DeleteObjectVersion']) {
          expect(allows(boundary, action, `${bucket}/${prefix}x`), `${action} ${bucket}/${prefix}x`).toBe(false);
        }
      }
      expect(allows(boundary, 's3:ListBucketVersions', bucket)).toBe(false);
    }
  });

  it('allows version listing only on Cupmark photo buckets, and no bucket-level delete or reconfiguration', () => {
    const photos = `arn:aws:s3:::cupmark-dev-photos-${FAKE_ACCOUNT}`;
    expect(allows(boundary, 's3:ListBucketVersions', photos)).toBe(true);
    expect(allows(boundary, 's3:ListBucketVersions', 'arn:aws:s3:::otherproject-site')).toBe(false);
    for (const action of ['s3:DeleteObject', 's3:DeleteObjectVersion']) {
      expect(allows(boundary, action, 'arn:aws:s3:::otherproject-photos-x/labels/x.jpg')).toBe(false);
      expect(allows(boundary, action, `arn:aws:s3:::cdk-cupmark-assets-${FAKE_ACCOUNT}-${REGION}/x.zip`)).toBe(false);
    }
    for (const action of ['s3:DeleteBucket', 's3:DeleteBucketPolicy', 's3:PutLifecycleConfiguration', 's3:PutBucketVersioning']) {
      expect(allows(boundary, action, photos), action).toBe(false);
    }
  });

  it('allows ConditionCheckItem only on Cupmark tables', () => {
    const table = (name: string) => `arn:aws:dynamodb:${REGION}:${FAKE_ACCOUNT}:table/${name}`;
    expect(allows(boundary, 'dynamodb:ConditionCheckItem', table('cupmark-dev-main'))).toBe(true);
    expect(allows(boundary, 'dynamodb:ConditionCheckItem', table('other-main'))).toBe(false);
  });
});

describe('CupmarkCfnExecution and the admin page CloudFront distribution (ADR 0048)', () => {
  const rawText = EXECUTION_FILES.map(executionText).join('\n');
  const allowed = [
    'cloudfront:CreateDistribution',
    'cloudfront:CreateOriginAccessControl',
    'cloudfront:CreateResponseHeadersPolicy',
    'cloudfront:GetDistribution',
    'cloudfront:GetDistributionConfig',
    'cloudfront:UpdateDistribution',
    'cloudfront:DeleteDistribution',
    'cloudfront:TagResource',
    'cloudfront:UntagResource',
    'cloudfront:ListTagsForResource',
    'cloudfront:GetOriginAccessControl',
    'cloudfront:GetOriginAccessControlConfig',
    'cloudfront:UpdateOriginAccessControl',
    'cloudfront:DeleteOriginAccessControl',
    'cloudfront:GetResponseHeadersPolicy',
    'cloudfront:GetResponseHeadersPolicyConfig',
    'cloudfront:UpdateResponseHeadersPolicy',
    'cloudfront:DeleteResponseHeadersPolicy',
    'cloudfront:GetCachePolicy',
    'cloudfront:GetOriginRequestPolicy',
  ];
  const feeBearing = [
    'cloudfront:CreateFunction',
    'cloudfront:CreateAnycastIpList',
    'cloudfront:CreateMonitoringSubscription',
    'cloudfront:AssociateAlias',
    'cloudfront:CreateRealtimeLogConfig',
    'cloudfront:CreateKeyValueStore',
    'cloudfront:CreateStreamingDistribution',
  ];
  const cloudfront = (v: string | string[] | undefined): string[] => list(v).filter((a) => /^cloudfront:/i.test(a));
  const dist = `arn:aws:cloudfront::${FAKE_ACCOUNT}:distribution/E1ABCDEF`;

  it('uses no cloudfront wildcard anywhere, as Allow, Deny or NotAction', () => {
    for (const s of execution) {
      for (const a of [...list(s.Action), ...list(s.NotAction)]) expect(a, `${s.Sid ?? 'statement'}: ${a}`).not.toMatch(/^cloudfront:.*[*?]/i);
    }
    expect(rawText).not.toMatch(/cloudfront:\*/i);
  });

  it('allows exactly the listed CloudFront actions, and nothing else', () => {
    const got = execution.filter((s) => s.Effect === 'Allow').flatMap((s) => cloudfront(s.Action));
    expect([...got].sort()).toEqual([...allowed].sort());
  });

  it('exempts exactly those actions, and no CloudFront wildcard, from the eu-central-1 rule (CloudFront calls carry us-east-1)', () => {
    const region = execution.find((s) => s.Sid === 'DenyEverythingOutsideEuCentral1');
    expect(region?.Effect).toBe('Deny');
    expect([...cloudfront(region?.NotAction)].sort()).toEqual([...allowed].sort());
    // The whole list: the four service wildcards that predate this change, the 20 CloudFront actions,
    // the three ACM reads (ADR 0094 addendum 4), then the two KMS calls ACM makes under the caller's
    // identity on the certificate's key, kept to us-east-1 keys of this account by
    // DenyKmsOutsideTheCertificateKeys (ADR 0094 addendum 5).
    expect(list(region?.NotAction)).toEqual([
      'iam:*', 'sts:*', 'support:*', 'budgets:*', ...allowed,
      'acm:ListCertificates', 'acm:DescribeCertificate', 'acm:GetCertificate',
      'kms:DescribeKey', 'kms:CreateGrant',
    ]);
    const create = execution.find((s) => s.Sid === 'CupmarkCloudFrontCreate');
    expect(create?.Effect).toBe('Allow');
    expect(create?.Resource).toBe('*');
    expect(list(create?.Action)).toEqual([
      'cloudfront:CreateDistribution',
      'cloudfront:CreateOriginAccessControl',
      'cloudfront:CreateResponseHeadersPolicy',
    ]);
  });

  it('denies the fee-bearing and foreign CloudFront actions explicitly', () => {
    const denied = execution.filter((s) => s.Effect === 'Deny' && s.Condition === undefined).flatMap((s) => cloudfront(s.Action));
    for (const a of feeBearing) {
      expect(denied, a).toContain(a);
      expect(allows(execution, a, '*'), a).toBe(false);
      expect(allows(execution, a, dist), a).toBe(false);
    }
    expect(allows(execution, 'cloudfront:CreateInvalidation', dist)).toBe(false);
    expect(allows(execution, 'cloudfront:AssociateAlias', dist)).toBe(false);
  });

  it('lets CloudFormation manage a distribution, an access control and a headers policy of this account only', () => {
    const tagged = { 'aws:RequestTag/project': 'cupmark' };
    const ours = { 'aws:ResourceTag/project': 'cupmark' };
    expect(allows(execution, 'cloudfront:CreateDistribution', '*', REGION, tagged)).toBe(true);
    expect(allows(execution, 'cloudfront:CreateDistribution', '*', 'us-east-1', tagged)).toBe(true);
    expect(allows(execution, 'cloudfront:UpdateDistribution', dist, REGION, ours)).toBe(true);
    expect(allows(execution, 'cloudfront:DeleteOriginAccessControl', `arn:aws:cloudfront::${FAKE_ACCOUNT}:origin-access-control/E1`)).toBe(true);
    expect(allows(execution, 'cloudfront:UpdateResponseHeadersPolicy', `arn:aws:cloudfront::${FAKE_ACCOUNT}:response-headers-policy/p1`)).toBe(true);
    expect(allows(execution, 'cloudfront:UpdateDistribution', 'arn:aws:cloudfront::999999999999:distribution/E1', REGION, ours)).toBe(false);
    expect(allows(execution, 'cloudfront:UpdateDistribution', `arn:aws:cloudfront::${FAKE_ACCOUNT}:streaming-distribution/E1`)).toBe(false);
  });

  it('denies a create without the project=cupmark request tag, and changes to a distribution tagged otherwise', () => {
    expect(denies(execution, 'cloudfront:CreateDistribution', '*', REGION, { 'aws:RequestTag/project': 'other' })).toEqual(['DenyCloudFrontUntaggedCreate']);
    expect(allows(execution, 'cloudfront:CreateDistribution', '*', 'us-east-1', { 'aws:RequestTag/project': 'other' })).toBe(false);
    for (const action of ['cloudfront:UpdateDistribution', 'cloudfront:DeleteDistribution', 'cloudfront:TagResource', 'cloudfront:UntagResource']) {
      expect(denies(execution, action, dist, REGION, { 'aws:ResourceTag/project': 'otherproject' }), action).toEqual(['DenyCloudFrontForeignDistributions']);
    }
  });

  it('refuses to guess a condition key the request does not name (a hidden Deny would pass silently)', () => {
    expect(() => allows(execution, 'cloudfront:CreateDistribution', '*')).toThrow(/aws:RequestTag\/project/);
    expect(() => allows(execution, 'cloudfront:UpdateDistribution', dist)).toThrow(/aws:ResourceTag\/project/);
  });

  it('refuses untagged creates and changes to distributions not tagged project=cupmark (invariant 9)', () => {
    const create = execution.find((s) => s.Sid === 'DenyCloudFrontUntaggedCreate');
    expect(create?.Effect).toBe('Deny');
    expect(list(create?.Action)).toContain('cloudfront:CreateDistribution');
    expect(create?.Condition).toEqual({ StringNotEquals: { 'aws:RequestTag/project': 'cupmark' } });
    const foreign = execution.find((s) => s.Sid === 'DenyCloudFrontForeignDistributions');
    expect(foreign?.Effect).toBe('Deny');
    expect([...list(foreign?.Action)].sort()).toEqual(
      ['cloudfront:DeleteDistribution', 'cloudfront:TagResource', 'cloudfront:UntagResource', 'cloudfront:UpdateDistribution'],
    );
    expect(foreign?.Resource).toBe(`arn:aws:cloudfront::${FAKE_ACCOUNT}:distribution/*`);
    expect(foreign?.Condition).toEqual({ StringNotEquals: { 'aws:ResourceTag/project': 'cupmark' } });
  });

  it.each(EXECUTION_FILES)('%s stays comfortably under the 6144-character limit of a managed policy (spaces excluded, placeholders filled in)', (file) => {
    const filled = executionText(file).replaceAll('${ACCOUNT}', '123456789012').replaceAll('${REGION}', REGION).replace(/\s/g, '');
    // At least 1000 characters of room in each, so the next small change does not need another split.
    expect(filled.length).toBeLessThan(6144 - 1000);
  });
});

describe('CupmarkCfnExecution split into two managed policies (ADR 0094 addendum 4)', () => {
  it('keeps every Deny in CupmarkCfnExecution, so a missing second policy can only take permissions away', () => {
    expect(executionExtra.filter((s) => s.Effect === 'Deny')).toEqual([]);
    expect(executionMain.filter((s) => s.Effect === 'Deny').map((s) => s.Sid)).toEqual([
      'DenyEverythingOutsideEuCentral1',
      'DenyKmsOutsideTheCertificateKeys',
      'DenyFixedFeeAndForeignServices',
      'DenyCloudFrontUntaggedCreate',
      'DenyCloudFrontForeignDistributions',
      'DenyCognitoUntaggedCreate',
      'DenyCognitoForeignPools',
      'DenyApiUntaggedCreate',
      'DenyApiForeignTagged',
      'DenyForeignIam',
      'DenyRestApis',
      'DenyExistingSharedResources',
    ]);
  });

  it('has each statement id once across both policies, and the moved statements in the second', () => {
    const sids = execution.map((s) => s.Sid);
    expect(new Set(sids).size).toBe(sids.length);
    expect(executionExtra.map((s) => s.Sid)).toEqual([
      'ServicesThatCannotBeNameScoped',
      'CupmarkIamRolesWithBoundary',
      'CupmarkIamOther',
      'CupmarkCloudFrontCreate',
      'CupmarkCloudFrontManage',
      'CupmarkSiteCertificateRead',
      'CupmarkSiteCertificateList',
      'LambdaCodeFromCupmarkBootstrapAssets',
      'CupmarkBootstrapVersionParameter',
    ]);
  });
});

describe('CupmarkCfnExecution and the site certificate in us-east-1 (ADR 0094 addendum 4)', () => {
  const cert = `arn:aws:acm:us-east-1:${FAKE_ACCOUNT}:certificate/0f1e2d3c-4b5a-6978-8a9b-0c1d2e3f4a5b`;
  const READS = ['acm:ListCertificates', 'acm:DescribeCertificate', 'acm:GetCertificate'];
  const WRITES = [
    'acm:RequestCertificate',
    'acm:ImportCertificate',
    'acm:DeleteCertificate',
    'acm:AddTagsToCertificate',
    'acm:RemoveTagsFromCertificate',
    'acm:UpdateCertificateOptions',
    'acm:RenewCertificate',
    'acm:ExportCertificate',
    'acm:PutAccountConfiguration',
    'acm:ResendValidationEmail',
    'acm:RevokeCertificate',
  ];
  const acmAllowed = execution.filter((s) => s.Effect === 'Allow').flatMap((s) => list(s.Action)).filter((a) => /^acm:/i.test(a));

  it('allows exactly the three ACM reads (kept until a deploy shows whether they are needed, addendum 5), and no ACM wildcard', () => {
    expect([...acmAllowed].sort()).toEqual([...READS].sort());
    expect(acmAllowed.filter((a) => a.includes('*'))).toEqual([]);
    expect(executionMain.filter((s) => s.Effect === 'Allow').flatMap((s) => list(s.Action)).filter((a) => /^acm:/i.test(a))).toEqual([]);
  });

  it('lets CloudFront read certificates of this account in us-east-1, and nothing else', () => {
    for (const action of ['acm:DescribeCertificate', 'acm:GetCertificate']) {
      expect(allows(execution, action, cert, 'us-east-1'), action).toBe(true);
      expect(allows(execution, action, cert.replace(FAKE_ACCOUNT, '999999999999'), 'us-east-1'), `${action} other account`).toBe(false);
      for (const region of [REGION, 'eu-west-1', 'us-west-2']) {
        expect(allows(execution, action, cert.replaceAll('us-east-1', region), region), `${action} ${region}`).toBe(false);
      }
    }
    expect(allows(execution, 'acm:ListCertificates', '*', 'us-east-1')).toBe(true);
    for (const region of [REGION, 'eu-west-1', 'us-west-2']) {
      expect(allows(execution, 'acm:ListCertificates', '*', region), region).toBe(false);
    }
    const read = execution.find((s) => s.Sid === 'CupmarkSiteCertificateRead');
    expect(read).toEqual({
      Sid: 'CupmarkSiteCertificateRead',
      Effect: 'Allow',
      Action: ['acm:DescribeCertificate', 'acm:GetCertificate'],
      Resource: `arn:aws:acm:us-east-1:${FAKE_ACCOUNT}:certificate/*`,
    });
    const listing = execution.find((s) => s.Sid === 'CupmarkSiteCertificateList');
    expect(listing).toEqual({
      Sid: 'CupmarkSiteCertificateList',
      Effect: 'Allow',
      Action: 'acm:ListCertificates',
      Resource: '*',
      Condition: { StringEquals: { 'aws:RequestedRegion': 'us-east-1' } },
    });
  });

  it('still denies every ACM write and management action, in every region', () => {
    const fee = executionMain.find((s) => s.Sid === 'DenyFixedFeeAndForeignServices');
    const denied = list(fee?.Action).filter((a) => /^acm:/i.test(a));
    expect(denied).not.toContain('acm:*');
    for (const action of WRITES) {
      expect(denied.some((d) => matches(d, action, true)), action).toBe(true);
      for (const region of ['us-east-1', REGION]) {
        expect(allows(execution, action, cert, region), `${action} ${region}`).toBe(false);
        expect(allows(execution, action, '*', region), `${action} * ${region}`).toBe(false);
      }
    }
    // ... and no deny wildcard reaches the three reads.
    for (const read of READS) expect(denied.some((d) => matches(d, read, true)), read).toBe(false);
  });

  it('exempts no ACM action but the three reads from the region deny, and denies other ACM calls outside eu-central-1', () => {
    const region = executionMain.find((s) => s.Sid === 'DenyEverythingOutsideEuCentral1');
    expect(list(region?.NotAction).filter((a) => /^acm:/i.test(a))).toEqual(READS);
    for (const action of ['acm:ListTagsForCertificate', 'acm:GetAccountConfiguration', 'acm:SearchCertificates']) {
      expect(allows(execution, action, cert, 'us-east-1'), action).toBe(false);
    }
  });

  it('allows no Route 53 action anywhere and denies them all (invariant 9: the lead creates records with its own profile)', () => {
    const route53 = execution.filter((s) => s.Effect === 'Allow').flatMap((s) => list(s.Action)).filter((a) => /^route53/i.test(a) || a === '*');
    expect(route53).toEqual([]);
    expect(list(executionMain.find((s) => s.Sid === 'DenyFixedFeeAndForeignServices')?.Action)).toEqual(
      expect.arrayContaining(['route53:*', 'route53domains:*', 'route53resolver:*']),
    );
    for (const region of [REGION, 'us-east-1']) {
      for (const action of ['route53:ChangeResourceRecordSets', 'route53:CreateHostedZone', 'route53:ListHostedZones', 'route53domains:RegisterDomain']) {
        expect(allows(execution, action, '*', region), `${action} ${region}`).toBe(false);
        expect(allows(execution, action, 'arn:aws:route53:::hostedzone/Z1', region), `${action} ${region}`).toBe(false);
      }
    }
  });

  it('allows nothing else outside eu-central-1 than before: IAM, budgets, the 20 CloudFront actions, the three ACM reads and the two KMS calls on the certificate key', () => {
    const region = executionMain.find((s) => s.Sid === 'DenyEverythingOutsideEuCentral1');
    const exempt = list(region?.NotAction);
    expect(exempt.filter((a) => !/^(cloudfront|acm):/.test(a))).toEqual(['iam:*', 'sts:*', 'support:*', 'budgets:*', 'kms:DescribeKey', 'kms:CreateGrant']);
    expect(exempt.filter((a) => /^kms:/i.test(a) && a.includes('*'))).toEqual([]);
    for (const action of ['dynamodb:PutItem', 's3:CreateBucket', 'lambda:CreateFunction', 'ssm:GetParameter']) {
      expect(allows(execution, action, '*', 'us-east-1'), action).toBe(false);
    }
  });
});

describe('CupmarkCfnExecution and the key of the site certificate in us-east-1 (ADR 0094 addendum 5)', () => {
  // ACM calls KMS under the caller's identity when CloudFront attaches the certificate:
  // DescribeKey on the AWS-managed key aws/acm, then CreateGrant for CloudFront. The key
  // policy grants both to principals of this account, so the role needs no Allow, only
  // no Deny on that key.
  const CERT_KEY_CALLS = ['kms:DescribeKey', 'kms:CreateGrant'];
  const key = (region: string, account: string = FAKE_ACCOUNT): string =>
    `arn:aws:kms:${region}:${account}:key/1a2b3c4d-5e6f-4a7b-8c9d-0e1f2a3b4c5d`;

  it('has the KMS Deny that keeps the exemption to us-east-1 keys of this account, exactly', () => {
    expect(executionMain.find((s) => s.Sid === 'DenyKmsOutsideTheCertificateKeys')).toEqual({
      Sid: 'DenyKmsOutsideTheCertificateKeys',
      Effect: 'Deny',
      Action: CERT_KEY_CALLS,
      NotResource: `arn:aws:kms:us-east-1:${FAKE_ACCOUNT}:key/*`,
      Condition: { StringNotEquals: { 'aws:RequestedRegion': REGION } },
    });
  });

  it('denies neither call on a us-east-1 key of this account', () => {
    for (const action of CERT_KEY_CALLS) {
      expect(denies(execution, action, key('us-east-1'), 'us-east-1'), action).toEqual([]);
    }
  });

  it('denies both calls on keys in other regions and on another account\'s key', () => {
    for (const action of CERT_KEY_CALLS) {
      for (const region of ['eu-west-1', 'us-west-2']) {
        expect(denies(execution, action, key(region), region), `${action} ${region}`).toEqual(['DenyKmsOutsideTheCertificateKeys']);
        expect(allows(execution, action, key(region), region), `${action} ${region}`).toBe(false);
      }
      expect(denies(execution, action, key('us-east-1', '999999999999'), 'us-east-1'), `${action} other account`).toEqual([
        'DenyKmsOutsideTheCertificateKeys',
      ]);
      // An alias or a wildcard resource is no key of this account in us-east-1 either.
      expect(denies(execution, action, `arn:aws:kms:us-east-1:${FAKE_ACCOUNT}:alias/aws/acm`, 'us-east-1'), `${action} alias`).toEqual([
        'DenyKmsOutsideTheCertificateKeys',
      ]);
      expect(denies(execution, action, '*', 'us-east-1'), `${action} *`).toEqual(['DenyKmsOutsideTheCertificateKeys']);
    }
  });

  it('keeps every other KMS call denied outside eu-central-1, also on the certificate key', () => {
    for (const action of ['kms:Decrypt', 'kms:Encrypt', 'kms:CreateKey', 'kms:ReEncryptFrom', 'kms:ReEncryptTo', 'kms:GenerateDataKey', 'kms:RetireGrant', 'kms:RevokeGrant', 'kms:PutKeyPolicy']) {
      for (const region of ['us-east-1', 'eu-west-1', 'us-west-2']) {
        for (const resource of [key(region), '*']) {
          expect(denies(execution, action, resource, region), `${action} ${region} ${resource}`).toContain('DenyEverythingOutsideEuCentral1');
          expect(allows(execution, action, resource, region), `${action} ${region} ${resource}`).toBe(false);
        }
      }
    }
    expect(denies(execution, 'kms:CreateKey', '*')).toEqual(['DenyFixedFeeAndForeignServices']);
  });

  it('allows no KMS action in either policy: the key policy of aws/acm grants the two calls', () => {
    const kmsAllowed = (statements: readonly Statement[]): string[] =>
      statements.filter((s) => s.Effect === 'Allow').flatMap((s) => [...list(s.Action), ...list(s.NotAction)]).filter((a) => /^kms:/i.test(a) || a === '*');
    expect(kmsAllowed(executionExtra)).toEqual([]);
    expect(kmsAllowed(executionMain)).toEqual([]);
    expect(executionExtra.some((s) => s.Sid === 'CupmarkSiteCertificateKeyRead')).toBe(false);
    for (const action of CERT_KEY_CALLS) {
      expect(allows(execution, action, key('us-east-1'), 'us-east-1'), action).toBe(false);
      expect(allows(execution, action, key(REGION)), action).toBe(false);
    }
  });
});

describe('the test helper', () => {
  const s = (extra: Partial<Statement>): Statement[] => [{ Effect: 'Deny', Action: 'kms:DescribeKey', ...extra }, { Effect: 'Allow', Action: '*', Resource: '*' }];

  it('applies a NotResource Deny to the resources it does not name, and only to those', () => {
    const deny = s({ NotResource: 'arn:aws:kms:us-east-1:1:key/*' });
    expect(allows(deny, 'kms:DescribeKey', 'arn:aws:kms:us-east-1:1:key/k')).toBe(true);
    expect(allows(deny, 'kms:DescribeKey', 'arn:aws:kms:eu-west-1:1:key/k')).toBe(false);
    expect(allows(deny, 'kms:Decrypt', 'arn:aws:kms:eu-west-1:1:key/k')).toBe(true);
  });

  it('throws on a condition key or operator it does not understand, instead of skipping the statement', () => {
    expect(() => allows(s({ Resource: '*', Condition: { StringEquals: { 'kms:ViaService': 'acm.us-east-1.amazonaws.com' } } }), 'kms:DescribeKey', '*')).toThrow(/kms:ViaService/);
    expect(() => allows(s({ Resource: '*', Condition: { Bool: { 'kms:GrantIsForAWSResource': 'true' } } }), 'kms:DescribeKey', '*', REGION, { 'kms:GrantIsForAWSResource': 'true' })).toThrow(/Bool/);
    // ... but a statement about another action never needs its keys.
    expect(allows(s({ Resource: '*', Condition: { StringEquals: { 'kms:ViaService': 'x' } } }), 'kms:Decrypt', '*')).toBe(true);
  });
});

describe('Cognito and API Gateway are limited to project=cupmark by Deny statements (M19-T32, invariant 9)', () => {
  const ours = { 'aws:RequestTag/project': 'cupmark' };
  const pool = `arn:aws:cognito-idp:${REGION}:${FAKE_ACCOUNT}:userpool/${REGION}_Example1`;
  const apis = `arn:aws:apigateway:${REGION}::/apis`;
  const api = `${apis}/abc123`;
  const route = `${api}/routes/r1`;
  const denyStatement = (sid: string) => executionMain.find((s) => s.Sid === sid);

  it('pins the four Deny statements and keeps the broad Allow as it was', () => {
    expect(denyStatement('DenyCognitoUntaggedCreate')).toMatchObject({
      Action: 'cognito-idp:CreateUserPool',
      Resource: '*',
      Condition: { StringNotEquals: { 'aws:RequestTag/project': 'cupmark' } },
    });
    expect(denyStatement('DenyCognitoForeignPools')).toMatchObject({
      Action: 'cognito-idp:*',
      Resource: pool.replace(`${REGION}_Example1`, '*'),
      Condition: { StringNotEquals: { 'aws:ResourceTag/project': 'cupmark' } },
    });
    expect(denyStatement('DenyApiUntaggedCreate')).toMatchObject({
      Action: 'apigateway:POST',
      Resource: apis,
      Condition: { StringNotEquals: { 'aws:RequestTag/project': 'cupmark' } },
    });
    expect(denyStatement('DenyApiForeignTagged')).toMatchObject({
      Action: 'apigateway:*',
      Resource: `${apis}/*`,
      Condition: { Null: { 'aws:ResourceTag/project': 'false' }, StringNotEquals: { 'aws:ResourceTag/project': 'cupmark' } },
    });
    const allow = executionExtra.find((s) => s.Sid === 'ServicesThatCannotBeNameScoped');
    expect(list(allow?.Action)).toEqual(['apigateway:*', 'cognito-idp:*', 'cognito-identity:*']);
    expect(allow?.Condition).toEqual({ StringEquals: { 'aws:RequestedRegion': REGION } });
  });

  it('lets a tagged user pool and a tagged HTTP API be created and managed', () => {
    expect(allows(execution, 'cognito-idp:CreateUserPool', '*', REGION, ours)).toBe(true);
    for (const action of ['cognito-idp:UpdateUserPool', 'cognito-idp:DeleteUserPool', 'cognito-idp:CreateUserPoolClient', 'cognito-idp:TagResource']) {
      expect(allows(execution, action, pool, REGION, { 'aws:ResourceTag/project': 'cupmark' }), action).toBe(true);
    }
    expect(allows(execution, 'apigateway:POST', apis, REGION, ours)).toBe(true);
    expect(allows(execution, 'apigateway:PATCH', api, REGION, { 'aws:ResourceTag/project': 'cupmark' })).toBe(true);
    // Routes, integrations and authorizers carry no tag: a child of any API is let through
    // (the Region condition still applies); only a tag that names another project is refused.
    expect(allows(execution, 'apigateway:POST', `${api}/routes`, REGION, { 'aws:ResourceTag/project': NO_TAG })).toBe(true);
    expect(allows(execution, 'apigateway:DELETE', route, REGION, { 'aws:ResourceTag/project': NO_TAG })).toBe(true);
  });

  it('refuses an untagged or differently tagged create', () => {
    for (const tag of ['otherproject', NO_TAG]) {
      expect(denies(execution, 'cognito-idp:CreateUserPool', '*', REGION, { 'aws:RequestTag/project': tag })).toEqual(['DenyCognitoUntaggedCreate']);
      expect(allows(execution, 'cognito-idp:CreateUserPool', '*', REGION, { 'aws:RequestTag/project': tag })).toBe(false);
      expect(denies(execution, 'apigateway:POST', apis, REGION, { 'aws:RequestTag/project': tag })).toEqual(['DenyApiUntaggedCreate']);
    }
  });

  it('refuses every user pool that is not tagged project=cupmark, tagged otherwise or not tagged at all', () => {
    for (const tag of ['otherproject', NO_TAG]) {
      for (const action of ['cognito-idp:DeleteUserPool', 'cognito-idp:UpdateUserPool', 'cognito-idp:AdminDeleteUser', 'cognito-idp:TagResource']) {
        expect(allows(execution, action, pool, REGION, { 'aws:ResourceTag/project': tag }), action).toBe(false);
      }
    }
  });

  it('refuses an API or stage tagged for another project, in any action', () => {
    for (const action of ['apigateway:PATCH', 'apigateway:DELETE', 'apigateway:PUT', 'apigateway:GET']) {
      expect(denies(execution, action, api, REGION, { 'aws:ResourceTag/project': 'otherproject' }), action).toEqual(['DenyApiForeignTagged']);
    }
    expect(denies(execution, 'apigateway:DELETE', api, REGION, { 'aws:ResourceTag/project': NO_TAG })).toEqual([]);
  });

  it('still refuses both services outside eu-central-1', () => {
    expect(allows(execution, 'cognito-idp:CreateUserPool', '*', 'us-east-1', ours)).toBe(false);
    expect(allows(execution, 'apigateway:POST', apis.replace(REGION, 'us-east-1'), 'us-east-1', ours)).toBe(false);
  });

  it.each(STAGES)('stage %s: the stack tags the user pool and every API with project=cupmark, so its creates pass the Deny', (stage) => {
    const core = testApp({ context: { stage } }).stages[0]?.core;
    if (core === undefined) throw new Error(`stage ${stage} missing`);
    const t = Template.fromStack(core);
    let pools = 0;
    let httpApis = 0;
    for (const [type, tagsKey] of [['AWS::Cognito::UserPool', 'UserPoolTags'], ['AWS::ApiGatewayV2::Api', 'Tags']] as const) {
      for (const [id, r] of Object.entries(t.findResources(type))) {
        const tags = (r.Properties as Record<string, unknown>)[tagsKey];
        expect(tags, `${type} ${id}`).toMatchObject({ project: 'cupmark' });
        if (type === 'AWS::Cognito::UserPool') pools += 1;
        else httpApis += 1;
      }
    }
    expect(pools).toBeGreaterThan(0);
    expect(httpApis).toBeGreaterThan(0);
  });
});

describe('CupmarkCfnExecution refuses every IAM role and policy that is not cupmark-*, and every REST API', () => {
  const role = (name: string) => `arn:aws:iam::${FAKE_ACCOUNT}:role/${name}`;
  const managed = (name: string) => `arn:aws:iam::${FAKE_ACCOUNT}:policy/${name}`;
  const foreignIam = executionMain.find((s) => s.Sid === 'DenyForeignIam');

  it('pins the IAM Deny: NotResource of cupmark-* roles and policies, no condition, no name of another project', () => {
    expect(foreignIam).toEqual({
      Sid: 'DenyForeignIam',
      Effect: 'Deny',
      Action: 'iam:*',
      NotResource: [role('cupmark-*'), managed('cupmark-*')],
    });
  });

  it('refuses any action on a foreign role, a foreign policy and the shared bootstrap roles', () => {
    const bounded = { 'iam:PermissionsBoundary': `arn:aws:iam::${FAKE_ACCOUNT}:policy/CupmarkBoundary` };
    for (const action of ['iam:CreateRole', 'iam:DeleteRole', 'iam:PassRole', 'iam:GetRole', 'iam:AttachRolePolicy', 'iam:TagRole', 'iam:CreatePolicyVersion']) {
      for (const arn of [role('otherproject-api'), role('cdk-hnb659fds-deploy-role'), role('Cupmark-dev-api'), role('CupmarkGitHubDeploy'), managed('otherproject-p'), managed('CupmarkBoundary'), managed('AdministratorAccess')]) {
        expect(denies(execution, action, arn, REGION, bounded), `${action} ${arn}`).toContain('DenyForeignIam');
        expect(allows(execution, action, arn, REGION, bounded), `${action} ${arn}`).toBe(false);
      }
    }
    expect(denies(execution, 'iam:CreateOpenIDConnectProvider', `arn:aws:iam::${FAKE_ACCOUNT}:oidc-provider/example.test`)).toContain('DenyForeignIam');
  });

  it('keeps every IAM action the stack deploy uses on its own roles and policies', () => {
    const bounded = { 'iam:PermissionsBoundary': `arn:aws:iam::${FAKE_ACCOUNT}:policy/CupmarkBoundary` };
    for (const action of ['iam:CreateRole', 'iam:PutRolePolicy', 'iam:AttachRolePolicy', 'iam:DetachRolePolicy', 'iam:DeleteRolePolicy', 'iam:UpdateAssumeRolePolicy']) {
      expect(allows(execution, action, role('cupmark-dev-api'), REGION, bounded), action).toBe(true);
    }
    for (const action of ['iam:DeleteRole', 'iam:TagRole', 'iam:UntagRole', 'iam:GetRole', 'iam:GetRolePolicy', 'iam:ListRolePolicies', 'iam:ListAttachedRolePolicies', 'iam:PassRole']) {
      expect(allows(execution, action, role('cupmark-prod-api')), action).toBe(true);
    }
    for (const action of ['iam:CreatePolicy', 'iam:DeletePolicy', 'iam:GetPolicy', 'iam:CreatePolicyVersion', 'iam:DeletePolicyVersion', 'iam:ListPolicyVersions', 'iam:GetPolicyVersion']) {
      expect(allows(execution, action, managed('cupmark-dev-x')), action).toBe(true);
    }
  });

  it.each(STAGES)('stage %s: every IAM resource of the stack is a role named cupmark-*, so the Deny never meets the deploy', (stage) => {
    const core = testApp({ context: { stage } }).stages[0]?.core;
    if (core === undefined) throw new Error(`stage ${stage} missing`);
    const iamResources = Object.values(Template.fromStack(core).toJSON().Resources as Record<string, { Type: string; Properties: Json }>).filter((r) => r.Type.startsWith('AWS::IAM::'));
    expect(iamResources.length).toBeGreaterThan(0);
    for (const r of iamResources) {
      expect(r.Type).toBe('AWS::IAM::Role');
      expect(String(r.Properties.RoleName)).toMatch(/^cupmark-/);
    }
  });

  it('refuses every action on REST APIs, and the stacks hold none', () => {
    const rest = `arn:aws:apigateway:${REGION}::/restapis`;
    for (const action of ['apigateway:POST', 'apigateway:GET', 'apigateway:PUT', 'apigateway:DELETE', 'apigateway:PATCH']) {
      expect(denies(execution, action, rest), action).toEqual(['DenyRestApis']);
      expect(denies(execution, action, `${rest}/abc123/stages/x`), action).toEqual(['DenyRestApis']);
    }
    expect(denies(execution, 'apigateway:POST', `arn:aws:apigateway:${REGION}::/apis`, REGION, { 'aws:RequestTag/project': 'cupmark' })).toEqual([]);
    for (const stage of STAGES) {
      const stack = testApp({ context: { stage } }).stages[0]?.core;
      if (stack === undefined) throw new Error(`stage ${stage} missing`);
      const t = Template.fromStack(stack);
      expect(Object.keys(t.findResources('AWS::ApiGateway::RestApi'))).toEqual([]);
      expect(Object.keys(t.findResources('AWS::ApiGateway::Stage'))).toEqual([]);
    }
  });

  it('says plainly in the owner note that API Gateway tagging through /tags is not closed by IAM', () => {
    const note = readFileSync(new URL('../../docs/design/guardrail-change-2026-12b.md', import.meta.url), 'utf8');
    expect(note).toMatch(/\/tags/);
    expect(note).toMatch(/cannot be closed with IAM/);
    expect(executionText(EXECUTION_FILES[0])).not.toMatch(/\/tags/);
  });
});
