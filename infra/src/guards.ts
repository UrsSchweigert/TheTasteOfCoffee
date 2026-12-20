// Synth-time guards for CLAUDE.md invariants 5 (pay-per-use only), 6 (eu-central-1)
// and 9 (never touch existing infrastructure), for least privilege, and for deployability under
// scripts/aws/cupmark-cfn-execution-policy.json (ADR 0002).
//
// `checkApp` synthesises an app and returns every violation. It runs in two places:
// bin/cupmark.ts (so `cdk synth` fails) and the Vitest suite (over both stages, plus
// throwaway stacks that prove each guard can fail).
//
// Resource types are checked against a deny list AND an allow list. The deny list
// gives a precise reason for known fixed-fee or forbidden types. The allow list holds
// only the types docs/05-system-design.md needs; any other type fails as "not
// reviewed" until someone adds it here, with its name rule, in a reviewed pull
// request. A deny list alone would let a new fixed-fee type through unnoticed.
//
// Two kinds of stack exist: the stage stacks (CupmarkStack, deployed by CI through
// CupmarkCfnExecution) and the one `cupmark-github-oidc` (CupmarkGitHubOidcStack,
// deployed once by the owner, ADR 0009). The second has its own, much shorter allow
// list and a few documented differences, each marked "GitHub OIDC stack" below.

import { CfnResource, CliCredentialsStackSynthesizer, DefaultStackSynthesizer, Resource, Stack, Stage, TagManager, Token } from 'aws-cdk-lib';
import type { App } from 'aws-cdk-lib';
import * as dynamodb from 'aws-cdk-lib/aws-dynamodb';
import * as s3assets from 'aws-cdk-lib/aws-s3-assets';
import { CfnInclude } from 'aws-cdk-lib/cloudformation-include';
import { AssetManifestArtifact } from 'aws-cdk-lib/cx-api';
import type { CloudAssembly, CloudFormationStackArtifact } from 'aws-cdk-lib/cx-api';
import type { IConstruct } from 'constructs';
import {
  BOOTSTRAP_QUALIFIER,
  NAME_PREFIX,
  PERMISSIONS_BOUNDARY_NAME,
  PROJECT_TAG_KEY,
  PROJECT_TAG_VALUE,
  REGION,
  STAGES,
} from './config.ts';
import type { StageName } from './config.ts';
import {
  CupmarkGitHubOidcStack,
  GITHUB_DEPLOY_ROLE_NAME,
  GITHUB_DEPLOY_SUBJECTS,
  GITHUB_OIDC_AUDIENCE,
  GITHUB_OIDC_HOST,
  GITHUB_OIDC_STACK_NAME,
  GITHUB_SITE_BUCKETS_ARN,
  GITHUB_SITE_OBJECTS_ARN,
  GITHUB_SUBJECT_PREFIX,
} from './github-oidc.ts';
import { COACH_DESTINATION_REGIONS, COACH_FOUNDATION_MODEL_ID, COACH_INFERENCE_PROFILE_ID } from './coach.ts';
import { CupmarkStack } from './stage.ts';
import {
  SITE_CUSTOM_DOMAIN_STAGE,
  SITE_MINIMUM_PROTOCOL_VERSION,
  SITE_SSL_SUPPORT_METHOD,
  isApexDomain,
  isSiteCertificateArn,
  siteAliases,
  siteDistributionComment,
} from './site.ts';

export type GuardName =
  | 'resource-type'
  | 'fixed-fee-property'
  | 'region'
  | 'name'
  | 'tag'
  | 'import'
  | 'bootstrap'
  | 'boundary'
  | 'isolation'
  | 'stateful'
  | 'iam'
  | 'trust';

export interface Violation {
  readonly guard: GuardName;
  /** Stack name, or the construct path when there is no stack. */
  readonly stack: string;
  /** Logical id, construct path or template location. */
  readonly where: string;
  readonly message: string;
}

// ---------------------------------------------------------------------------
// Resource types
// ---------------------------------------------------------------------------

interface DeniedType {
  /** Exact type, or a namespace ending in `::` that matches every type in it. */
  readonly match: string;
  readonly reason: string;
  /** Types inside a denied namespace that are allowed after all (they must be on the allow list). */
  readonly except?: readonly string[];
}

const FIXED_FEE = 'fixed monthly or hourly fee (invariant 5)';
const FOREIGN = 'denied by CupmarkCfnExecution and invariant 9';

export const DENIED_RESOURCE_TYPES: readonly DeniedType[] = [
  { match: 'AWS::WAFv2::', reason: `WAF: ${FIXED_FEE}` },
  { match: 'AWS::WAF::', reason: `WAF Classic: ${FIXED_FEE}` },
  { match: 'AWS::WAFRegional::', reason: `WAF Classic regional: ${FIXED_FEE}` },
  { match: 'AWS::Shield::', reason: `Shield Advanced: ${FIXED_FEE}` },
  { match: 'AWS::EC2::NatGateway', reason: `NAT gateway: ${FIXED_FEE}` },
  { match: 'AWS::EC2::VPCEndpoint', reason: `VPC endpoint: ${FIXED_FEE}` },
  { match: 'AWS::EC2::VPCEndpointService', reason: `VPC endpoint service: ${FIXED_FEE}` },
  { match: 'AWS::EC2::Instance', reason: `EC2 instance: ${FIXED_FEE}` },
  { match: 'AWS::EC2::EIP', reason: `public IPv4 address: ${FIXED_FEE}` },
  { match: 'AWS::EC2::TransitGateway', reason: `transit gateway: ${FIXED_FEE}` },
  { match: 'AWS::EC2::VPNConnection', reason: `site-to-site VPN: ${FIXED_FEE}` },
  { match: 'AWS::EC2::ClientVpnEndpoint', reason: `client VPN: ${FIXED_FEE}` },
  { match: 'AWS::EC2::VPC', reason: `no VPC in the design; ${FOREIGN} (ec2:CreateVpc*)` },
  { match: 'AWS::RDS::', reason: `RDS and Aurora: ${FIXED_FEE}` },
  { match: 'AWS::OpenSearchService::', reason: `OpenSearch: ${FIXED_FEE}` },
  { match: 'AWS::OpenSearchServerless::', reason: `OpenSearch Serverless (minimum OCUs): ${FIXED_FEE}` },
  { match: 'AWS::Elasticsearch::', reason: `Elasticsearch: ${FIXED_FEE}` },
  { match: 'AWS::ElastiCache::', reason: `ElastiCache: ${FIXED_FEE}` },
  { match: 'AWS::MemoryDB::', reason: `MemoryDB: ${FIXED_FEE}` },
  { match: 'AWS::KMS::Key', reason: `customer-managed KMS key: ${FIXED_FEE}` },
  { match: 'AWS::KMS::ReplicaKey', reason: `customer-managed KMS key: ${FIXED_FEE}` },
  { match: 'AWS::SecretsManager::', reason: `Secrets Manager: ${FIXED_FEE}; use Parameter Store` },
  { match: 'AWS::EKS::', reason: `EKS: ${FIXED_FEE}` },
  { match: 'AWS::Redshift::', reason: `Redshift: ${FIXED_FEE}` },
  { match: 'AWS::RedshiftServerless::', reason: `Redshift Serverless (base capacity): ${FIXED_FEE}` },
  { match: 'AWS::DocDB::', reason: `DocumentDB: ${FIXED_FEE}` },
  { match: 'AWS::DocDBElastic::', reason: `DocumentDB Elastic: ${FIXED_FEE}` },
  { match: 'AWS::Neptune::', reason: `Neptune: ${FIXED_FEE}` },
  { match: 'AWS::NeptuneGraph::', reason: `Neptune Analytics: ${FIXED_FEE}` },
  { match: 'AWS::MSK::', reason: `MSK (Kafka): ${FIXED_FEE}` },
  { match: 'AWS::Kinesis::Stream', reason: `Kinesis stream (shard or stream hours): ${FIXED_FEE}` },
  { match: 'AWS::AmazonMQ::', reason: `Amazon MQ broker: ${FIXED_FEE}` },
  { match: 'AWS::ElasticLoadBalancing::', reason: `load balancer: ${FIXED_FEE}` },
  { match: 'AWS::ElasticLoadBalancingV2::', reason: `load balancer: ${FIXED_FEE}` },
  { match: 'AWS::NetworkFirewall::', reason: `Network Firewall: ${FIXED_FEE}` },
  { match: 'AWS::GlobalAccelerator::', reason: `Global Accelerator: ${FIXED_FEE}` },
  { match: 'AWS::DirectoryService::', reason: `Directory Service: ${FIXED_FEE}` },
  { match: 'AWS::Transfer::', reason: `Transfer Family server: ${FIXED_FEE}` },
  { match: 'AWS::FSx::', reason: `FSx: ${FIXED_FEE}` },
  { match: 'AWS::SageMaker::Endpoint', reason: `SageMaker endpoint: ${FIXED_FEE}` },
  { match: 'AWS::Route53::', reason: `Route 53 (no new hosted zones or records): ${FOREIGN}` },
  { match: 'AWS::Route53Resolver::', reason: `Route 53 Resolver: ${FOREIGN}` },
  // M4-T39: the admin page's distribution, its origin access control and its response
  // headers policy are allowed (ADR 0048); everything else in CloudFront stays denied: no
  // CloudFront function, key store, VPC origin, real-time log or streaming distribution.
  {
    match: 'AWS::CloudFront::',
    reason: `CloudFront other than the admin page's distribution, origin access control and response headers policy: ${FOREIGN}`,
    except: ['AWS::CloudFront::Distribution', 'AWS::CloudFront::OriginAccessControl', 'AWS::CloudFront::ResponseHeadersPolicy'],
  },
  { match: 'AWS::CertificateManager::', reason: `ACM: ${FOREIGN}` },
];

interface NameRule {
  /** Property path inside `Properties`. */
  readonly path: readonly string[];
  /** Allowed prefixes; `{stage}` is replaced with the stack's stage. */
  readonly prefixes: readonly string[];
  /**
   * True when CloudFormation's generated default name would not match
   * CupmarkCfnExecution, so the name must be set explicitly.
   */
  readonly required: boolean;
  /** True when the name must equal one of `prefixes` exactly (Cognito domain prefixes). */
  readonly exact?: boolean;
}

export interface ResourceRule {
  /** Why the type is expected (docs/05-system-design.md). */
  readonly why: string;
  readonly names: readonly NameRule[];
}

const STAGE_PREFIX = `${NAME_PREFIX}{stage}-`;
const optionalName = (prop: string): NameRule => ({ path: [prop], prefixes: [STAGE_PREFIX], required: false });
const requiredName = (prop: string): NameRule => ({ path: [prop], prefixes: [STAGE_PREFIX], required: true });

/**
 * The types the app is expected to use. Unnamed resources get a CloudFormation name
 * that starts with the stack name (`cupmark-<stage>-...`), which matches the execution
 * policy; where it would not, the rule makes the name required.
 */
export const ALLOWED_RESOURCE_TYPES: Readonly<Record<string, ResourceRule>> = {
  'AWS::DynamoDB::Table': { why: 'the one table', names: [optionalName('TableName')] },
  'AWS::S3::Bucket': {
    why: 'photo, backup, deletion-log and picture-copy buckets',
    names: [{ path: ['BucketName'], prefixes: [STAGE_PREFIX, `${NAME_PREFIX}catalogue-pictures-{stage}`], required: false }],
  },
  'AWS::S3::BucketPolicy': { why: 'TLS-only bucket policy; the admin page bucket also reads for its distribution (M4-T39)', names: [] },
  // M4-T39 (ADR 0048): the admin page's hosting. Pay per request, default domain only.
  'AWS::CloudFront::Distribution': {
    why: 'the admin page (M4-T39) and the companion site (ADR 0094), no WAF; a custom domain only on the prod site (M18-T7)',
    names: [],
  },
  'AWS::CloudFront::OriginAccessControl': {
    why: 'the distribution reads the private admin page bucket (M4-T39)',
    names: [{ path: ['OriginAccessControlConfig', 'Name'], prefixes: [STAGE_PREFIX], required: true }],
  },
  'AWS::CloudFront::ResponseHeadersPolicy': {
    why: 'content security policy of the admin page (M4-T39)',
    names: [{ path: ['ResponseHeadersPolicyConfig', 'Name'], prefixes: [STAGE_PREFIX], required: true }],
  },
  'AWS::Lambda::Function': { why: 'API and worker functions', names: [optionalName('FunctionName')] },
  'AWS::Lambda::EventInvokeConfig': { why: 'no Lambda async retries for the nightly job (retries are the Scheduler\'s)', names: [] },
  'AWS::Lambda::EventSourceMapping': { why: 'the capture analysis worker reads its queue, one bag per message (ADR 0088, M11-T19)', names: [] },
  'AWS::SQS::Queue': {
    why: 'the capture analysis queue and its dead-letter queue (ADR 0088, M11-T19); pay per request',
    names: [requiredName('QueueName')],
  },
  'AWS::SSM::Parameter': {
    why: 'the tutorials switch (ADR 0092 point 9, M10-T18), the sharing switch (ADR 0102 point 8) and the shelf statistics switch (ADR 0086 point 6), the coach switch and the coach session review switch (ADR 0078), created off; standard parameters, never secrets',
    names: [
      {
        path: ['Name'],
        prefixes: [
          '/cupmark/{stage}/tutorials-enabled',
          '/cupmark/{stage}/sharing-enabled',
          '/cupmark/{stage}/shelf-stats-enabled',
          '/cupmark/{stage}/coach-enabled',
          '/cupmark/{stage}/coach-review-enabled',
        ],
        required: true,
        exact: true,
      },
    ],
  },
  'AWS::SQS::QueuePolicy': { why: 'TLS-only queue policy', names: [] },
  'AWS::Lambda::Permission': { why: 'API Gateway and Scheduler invoke', names: [] },
  'AWS::Logs::LogGroup': {
    why: '14-day log retention',
    names: [{ path: ['LogGroupName'], prefixes: ['/aws/lambda/cupmark-{stage}-', '/cupmark/{stage}/'], required: true }],
  },
  'AWS::IAM::Role': { why: 'one least-privilege role per function', names: [optionalName('RoleName')] },
  // Inline policy names are not ARNs; CupmarkCfnExecution scopes iam:PutRolePolicy by role.
  'AWS::IAM::Policy': { why: 'inline policies of the function roles', names: [] },
  'AWS::Cognito::UserPool': { why: 'Sign in with Apple, and the admins\' pool (M4-T38)', names: [optionalName('UserPoolName')] },
  'AWS::Cognito::UserPoolClient': { why: 'iOS app client and admin page client', names: [optionalName('ClientName')] },
  // M4-T38: the admins' group (no IAM role attached); its name is a label, not a resource name.
  'AWS::Cognito::UserPoolGroup': { why: 'admins group of the operator pool (ADR 0060 addendum)', names: [] },
  'AWS::Cognito::UserPoolIdentityProvider': { why: 'Apple identity provider', names: [] },
  // ADR 0015: the deploy-time resource that creates the Sign in with Apple provider.
  'Custom::CupmarkAppleIdentityProvider': { why: 'Sign in with Apple provider (ADR 0015)', names: [] },
  'AWS::Cognito::UserPoolDomain': {
    why: 'hosted domain for the Apple flow, and for the admins\' sign-in (M4-T38)',
    // Exactly `cupmark-<stage>` (the owner registered that return URL with Apple, M0-T7)
    // or `cupmark-<stage>-operator` (the admin pool).
    names: [{ path: ['Domain'], prefixes: [`${NAME_PREFIX}{stage}`, `${NAME_PREFIX}{stage}-operator`], required: true, exact: true }],
  },
  'AWS::ApiGatewayV2::Api': { why: 'HTTP API', names: [requiredName('Name')] },
  'AWS::ApiGatewayV2::Stage': { why: 'HTTP API stage with throttling', names: [] },
  'AWS::ApiGatewayV2::Route': { why: 'HTTP API routes', names: [] },
  'AWS::ApiGatewayV2::Integration': { why: 'Lambda integrations', names: [] },
  'AWS::ApiGatewayV2::Authorizer': { why: 'built-in JWT authorizer', names: [] },
  'AWS::Scheduler::ScheduleGroup': { why: 'group for the schedules', names: [optionalName('Name')] },
  'AWS::Scheduler::Schedule': {
    why: 'nightly aggregates rebuild and weekly export',
    // The policy allows schedule/cupmark-*/*: the default group would be denied.
    names: [requiredName('GroupName'), optionalName('Name')],
  },
  'AWS::Logs::MetricFilter': { why: 'counts the coach\'s spend warning lines for its 80 percent alarm (ADR 0078 addendum section 2) and the failed-audit-write lines of four functions into one metric for its alarm (ADR 0048 addendum, M4-T40e); flag-gated with the alarms', names: [requiredName('FilterName')] },
  'AWS::CloudWatch::Alarm': { why: 'job failure and operational alarms (ADR 0035, M19-T10, flag-gated)', names: [optionalName('AlarmName')] },
  'AWS::SNS::Topic': { why: 'alarm notifications', names: [optionalName('TopicName')] },
  // No AWS::SNS::Subscription: the owner subscribes by hand (invariant 8, ADR 0035).
  'AWS::SNS::TopicPolicy': { why: 'only CloudWatch alarms of this account may publish', names: [] },
  'AWS::Budgets::Budget': {
    why: 'alerts at 10, 25 and 50 USD (M19-T11, flag-gated)',
    names: [{ path: ['Budget', 'BudgetName'], prefixes: [STAGE_PREFIX], required: true }],
  },
};

/**
 * GitHub OIDC stack: the only types it may hold, with exact names. In no other stack
 * is `AWS::IAM::OIDCProvider` allowed, and no other role may be `CupmarkGitHubDeploy`
 * (a stage role must start with `cupmark-<stage>-`).
 */
export const GITHUB_OIDC_RESOURCE_TYPES: Readonly<Record<string, ResourceRule>> = {
  'AWS::IAM::Role': {
    why: 'the GitHub deploy role (ADR 0009)',
    names: [{ path: ['RoleName'], prefixes: [GITHUB_DEPLOY_ROLE_NAME], required: true, exact: true }],
  },
  'AWS::IAM::OIDCProvider': {
    why: 'the GitHub OIDC provider, create mode only (ADR 0009)',
    // IAM names the provider after its URL; invariant 9's prefix cannot apply.
    names: [{ path: ['Url'], prefixes: [`https://${GITHUB_OIDC_HOST}`], required: true, exact: true }],
  },
};

function deniedReason(type: string): string | undefined {
  const hit = DENIED_RESOURCE_TYPES.find(
    (d) => (d.match.endsWith('::') ? type.startsWith(d.match) : type === d.match) && !(d.except ?? []).includes(type),
  );
  return hit?.reason;
}

/**
 * ADR 0035 retired the DynamoDB stream reader; the only event source mapping allowed is one
 * whose source is an SQS queue of the same template (the capture analysis worker, M11-T19).
 */
function eventSourceProblems(type: string, props: Record<string, unknown>, byId: Record<string, unknown>): string[] {
  if (type !== 'AWS::Lambda::EventSourceMapping') return [];
  const source = get(props, ['EventSourceArn', 'Fn::GetAtt']);
  const target = Array.isArray(source) && typeof source[0] === 'string' ? get(byId, [source[0], 'Type']) : undefined;
  return target === 'AWS::SQS::Queue' ? [] : ['the event source must be an SQS queue of this stack (no stream, no other source)'];
}

/**
 * M18-T7 (ADR 0094 point 4, addendum 2): the one distribution that may carry names and a custom
 * certificate. Exactly the companion site's distribution of the prod stage (comment
 * `cupmark-prod-site`, the only one with that comment in the stack), with exactly the aliases apex
 * and `www.` apex, and exactly a viewer certificate of
 * `arn:aws:acm:us-east-1:<this stack's account>:certificate/<uuid>`, SNI only, TLSv1.2_2021.
 * Anything else, and every other distribution, keeps the Aliases and ViewerCertificate guards.
 * Returns the logical id and the certificate ARN (the one string allowed to name us-east-1), or
 * undefined.
 */
export function siteCustomDomainException(
  stage: StageName | undefined,
  resources: Json,
  ownAccount: string | undefined,
): { readonly logicalId: string; readonly certificateArn: string } | undefined {
  if (stage !== SITE_CUSTOM_DOMAIN_STAGE || ownAccount === undefined) return undefined;
  const comment = siteDistributionComment(stage);
  const hits = Object.entries(resources).filter(
    ([, r]) => get(r, ['Type']) === 'AWS::CloudFront::Distribution' && get(r, ['Properties', 'DistributionConfig', 'Comment']) === comment,
  );
  const hit = hits.length === 1 ? hits[0] : undefined;
  if (hit === undefined) return undefined;
  const [logicalId, resource] = hit;
  const config = get(resource, ['Properties', 'DistributionConfig']);
  const aliases = get(config, ['Aliases']);
  const domain: unknown = Array.isArray(aliases) ? aliases[0] : undefined;
  if (!isApexDomain(domain) || JSON.stringify(aliases) !== JSON.stringify(siteAliases(domain))) return undefined;
  const cert = get(config, ['ViewerCertificate']);
  const arn = get(cert, ['AcmCertificateArn']);
  if (
    !isRecord(cert) ||
    Object.keys(cert).sort().join(',') !== 'AcmCertificateArn,MinimumProtocolVersion,SslSupportMethod' ||
    cert.SslSupportMethod !== SITE_SSL_SUPPORT_METHOD ||
    cert.MinimumProtocolVersion !== SITE_MINIMUM_PROTOCOL_VERSION ||
    !isSiteCertificateArn(arn, ownAccount)
  ) {
    return undefined;
  }
  return { logicalId, certificateArn: arn };
}

/** Properties that turn an otherwise pay-per-use type into a fixed fee. */
function fixedFeeProperties(type: string, props: Record<string, unknown>, siteDomainAllowed = false): string[] {
  const found: string[] = [];
  if ((type === 'AWS::Lambda::Alias' || type === 'AWS::Lambda::Version') && props.ProvisionedConcurrencyConfig !== undefined) {
    found.push('ProvisionedConcurrencyConfig: provisioned concurrency is billed per hour');
  }
  if (type === 'AWS::Lambda::EventSourceMapping' && props.ProvisionedPollerConfig !== undefined) {
    found.push('ProvisionedPollerConfig: provisioned pollers are billed per hour');
  }
  if (type === 'AWS::CloudFront::Distribution') {
    const config = get(props, ['DistributionConfig']);
    if (get(config, ['WebACLId']) !== undefined) found.push('WebACLId: a web ACL (WAF) is billed monthly');
    // M18-T7: the prod site distribution only, checked in siteCustomDomainException.
    if (!siteDomainAllowed && get(config, ['Aliases']) !== undefined) {
      found.push('Aliases: no custom domain (only the prod site distribution, with its own names; ADR 0048, ADR 0094)');
    }
    const cert = get(config, ['ViewerCertificate']);
    if (!siteDomainAllowed && cert !== undefined && get(cert, ['CloudFrontDefaultCertificate']) !== true) {
      found.push('ViewerCertificate: only the default CloudFront certificate (no custom certificate)');
    }
    if (get(config, ['Logging']) !== undefined) found.push('Logging: no access log bucket (ADR 0048)');
    const origins = [...asList(get(config, ['Origins']))];
    if (origins.some((o) => get(o, ['OriginShield', 'Enabled']) === true)) found.push('OriginShield: billed per request');
    const behaviors = [get(config, ['DefaultCacheBehavior']), ...asList(get(config, ['CacheBehaviors']))];
    if (behaviors.some((b) => asList(get(b, ['FunctionAssociations'])).length > 0 || asList(get(b, ['LambdaFunctionAssociations'])).length > 0)) {
      found.push('function or Lambda@Edge association: not used (ADR 0048)');
    }
  }
  if (type === 'AWS::SSM::Parameter') {
    // Advanced parameters (and Intelligent-Tiering, which may pick them) and parameter policies cost a monthly fee.
    if (props.Tier !== undefined && props.Tier !== 'Standard') {
      found.push('Tier must be Standard (or absent); Advanced and Intelligent-Tiering parameters are billed monthly');
    }
    if (props.Policies !== undefined) found.push('Policies: parameter policies need the Advanced tier, billed monthly');
  }
  if (type === 'AWS::DynamoDB::Table' || type === 'AWS::DynamoDB::GlobalTable') {
    if (props.BillingMode !== 'PAY_PER_REQUEST') {
      found.push('BillingMode must be PAY_PER_REQUEST; provisioned capacity is billed per hour');
    }
    if (props.KinesisStreamSpecification !== undefined) {
      found.push('KinesisStreamSpecification: a Kinesis stream is billed per hour; use DynamoDB Streams');
    }
  }
  return found;
}

// ---------------------------------------------------------------------------
// Stateful resources
// ---------------------------------------------------------------------------

/**
 * Types that hold data. Each must survive stack deletion and resource replacement
 * (DeletionPolicy and UpdateReplacePolicy Retain) and carry its own safety net:
 * deletion protection and point-in-time recovery for tables, versioning and a full
 * public access block for buckets (docs/05-system-design.md, Persistence and recovery),
 * deletion protection for the user pool, whose user ids key every `USER#<sub>`
 * partition: losing the pool would orphan all user data.
 */
export const STATEFUL_RESOURCE_TYPES: readonly string[] = [
  'AWS::DynamoDB::Table',
  'AWS::DynamoDB::GlobalTable',
  'AWS::S3::Bucket',
  'AWS::Cognito::UserPool',
];

const PUBLIC_ACCESS_BLOCK = ['BlockPublicAcls', 'BlockPublicPolicy', 'IgnorePublicAcls', 'RestrictPublicBuckets'];

/**
 * `retainAll`: GitHub OIDC stack. Its role and provider hold no data, but deleting them
 * would cut off every deploy, and the role predates the stack (ADR 0009), so every
 * resource there must be Retain too.
 */
function statefulProblems(type: string, resource: unknown, props: Record<string, unknown>, retainAll = false): string[] {
  if (!retainAll && !STATEFUL_RESOURCE_TYPES.includes(type)) return [];
  const found: string[] = [];
  for (const policy of ['DeletionPolicy', 'UpdateReplacePolicy']) {
    const value = get(resource, [policy]);
    if (value === 'Retain') continue;
    const shown = value === undefined ? 'unset (Delete)' : typeof value === 'string' ? value : JSON.stringify(value);
    found.push(`${policy} is ${shown}, must be Retain (RemovalPolicy.RETAIN)`);
  }
  if (type === 'AWS::DynamoDB::Table') {
    if (props.DeletionProtectionEnabled !== true) found.push('DeletionProtectionEnabled must be true');
    if (get(props, ['PointInTimeRecoverySpecification', 'PointInTimeRecoveryEnabled']) !== true) {
      found.push('PointInTimeRecoverySpecification.PointInTimeRecoveryEnabled must be true');
    }
  }
  if (type === 'AWS::S3::Bucket') {
    if (get(props, ['VersioningConfiguration', 'Status']) !== 'Enabled') found.push('VersioningConfiguration.Status must be Enabled');
    const missing = PUBLIC_ACCESS_BLOCK.filter((k) => get(props, ['PublicAccessBlockConfiguration', k]) !== true);
    if (missing.length > 0) found.push(`PublicAccessBlockConfiguration must set ${missing.join(', ')} to true`);
  }
  if (type === 'AWS::Cognito::UserPool' && props.DeletionProtection !== 'ACTIVE') {
    found.push('DeletionProtection must be ACTIVE');
  }
  return found;
}

// ---------------------------------------------------------------------------
// IAM policies (least privilege)
// ---------------------------------------------------------------------------

/**
 * AWS-managed ARNs an identity policy or role may name although they are not
 * Cupmark's: none so far. Each entry needs a reason in a reviewed pull request. In
 * particular AWSLambdaBasicExecutionRole is not here: it allows logs on `*`; every
 * function gets an explicit role that may only write to its own log group.
 */
export const AWS_MANAGED_ARN_EXCEPTIONS: readonly string[] = [];

/** Placeholder for a `Ref` or `Fn::GetAtt` of a resource in the same template: `${owned:<Type>}`. */
const OWNED = '${owned';
const ownedToken = (type: unknown): string => `${OWNED}:${typeof type === 'string' ? type : '?'}}`;
const UNKNOWN = '${unknown}';
const ACCOUNT_PLACEHOLDER = '${account}';

const PSEUDO: Readonly<Record<string, string>> = {
  'AWS::Partition': 'aws',
  'AWS::Region': REGION,
  'AWS::AccountId': ACCOUNT_PLACEHOLDER,
  'AWS::URLSuffix': 'amazonaws.com',
};

/** A policy value as text, with references to this template's resources as `${owned:<Type>}`. */
function renderArn(value: unknown, resources: Json, depth = 0): string {
  if (typeof value === 'string') return value;
  if (depth > 5) return UNKNOWN;
  const typeOf = (id: string): string => ownedToken(get(resources[id], ['Type']));
  const ref = get(value, ['Ref']);
  if (typeof ref === 'string') return PSEUDO[ref] ?? (ref in resources ? typeOf(ref) : UNKNOWN);
  const att = get(value, ['Fn::GetAtt']);
  if (Array.isArray(att)) return typeof att[0] === 'string' && att[0] in resources ? typeOf(att[0]) : UNKNOWN;
  const join = get(value, ['Fn::Join']);
  if (Array.isArray(join) && join.length === 2 && typeof join[0] === 'string' && Array.isArray(join[1])) {
    const parts = join[1] as unknown[];
    return parts.map((p) => renderArn(p, resources, depth + 1)).join(join[0]);
  }
  const sub = get(value, ['Fn::Sub']);
  if (typeof sub === 'string') {
    return sub.replace(/\$\{([^}]+)\}/g, (_m, name: string) => {
      const pseudo = PSEUDO[name];
      if (pseudo !== undefined) return pseudo;
      const id = name.split('.')[0] ?? '';
      return id in resources ? typeOf(id) : UNKNOWN;
    });
  }
  return UNKNOWN;
}

/**
 * Literal ARNs the app may name, per service: the resource part of the ARN (after
 * `arn:aws:<service>:<region>:<account>:`) must start with one of these prefixes, so
 * the first name segment is Cupmark's. `cupmark-` later in the path does not count.
 * A service that is not listed fails closed; resources of this template (Ref or
 * Fn::GetAtt, such as the user pool's ARN) are always allowed, with any suffix.
 */
export const OWNED_ARN_PREFIXES: Readonly<Record<string, readonly string[]>> = {
  // Bucket names; `cdk-cupmark-assets-` is the Cupmark bootstrap's asset bucket.
  s3: ['cupmark-', 'cdk-cupmark-assets-'],
  dynamodb: ['table/cupmark-'],
  lambda: ['function:cupmark-'],
  ssm: ['parameter/cupmark/'],
  logs: ['log-group:/aws/lambda/cupmark-', 'log-group:/cupmark/'],
  iam: ['role/cupmark-', 'role/Cupmark', 'policy/Cupmark'],
  // The AI coach's model permission (ADR 0078): the EU inference profile and its foundation model, exactly (no wildcard passes
  // wildcardProblem). Only the coach role may name them (iamProblems).
  bedrock: [`inference-profile/${COACH_INFERENCE_PROFILE_ID}`, `foundation-model/${COACH_FOUNDATION_MODEL_ID}`],
};

/** The one role that may have a `bedrock:` action: `cupmark-<stage>-coach` (ADR 0078; invariant 5 and 6). */
const COACH_ROLE_NAME = /^cupmark-(?:dev|prod)-coach$/;

/**
 * The EU regions other than eu-central-1 that the template may name, and only inside the coach's foundation-model ARNs (ADR 0078
 * addendum of 2026-12-08, CLAUDE.md invariant 6): the model call may be processed there; nothing is created there.
 */
const COACH_MODEL_ARN_FRAGMENTS: readonly string[] = COACH_DESTINATION_REGIONS.filter((r) => r !== REGION).map(
  (r) => `:bedrock:${r}::foundation-model/${COACH_FOUNDATION_MODEL_ID}`,
);

/**
 * GitHub OIDC stack only, on top of OWNED_ARN_PREFIXES: the roles of the `cupmark`
 * bootstrap (CDKToolkit-cupmark), which the deploy role assumes. No stage role may name
 * them: a function that could assume the deploy role could change every stack.
 */
export const GITHUB_OIDC_ARN_PREFIXES: Readonly<Record<string, readonly string[]>> = {
  iam: ['role/cdk-cupmark-'],
};

/**
 * Where an Allow statement's Resource may contain a wildcard (`*` or `?`). Everywhere
 * else a wildcard fails, even after a Cupmark prefix (`table/cupmark-*`), because it
 * would also match resources created later, by anyone. The resource up to the wildcard
 * must already pass the prefix check.
 */
// Known limitation: `index/*` or `stream/*` on a table of this template (for example
// `${table.tableArn}/index/*`) fails, because only S3 and logs have an exception. Name the
// index or stream exactly instead (the api role names `index/gsi1`); add an exception here,
// with its reason, only if a role really needs every index or stream.
export const RESOURCE_WILDCARD_EXCEPTIONS: readonly { readonly service: string; readonly pattern: RegExp; readonly why: string }[] = [
  {
    service: 's3',
    pattern: /^[^*?]+\/\*$/,
    why: 'objects of one bucket, or under one key prefix of it (`<bucket>/catalogue/*`): object keys are ids generated at run time',
  },
  {
    service: 'logs',
    pattern: /^[^*?]+:log-group:[^*?]+:\*$/,
    why: 'the log streams of one named log group (`log-group:<name>:*`): Lambda generates the stream names',
  },
];

/**
 * GitHub OIDC stack only (M18-T8, ADR 0094 point 6): the two wildcard resources of the deploy
 * role's site upload policy, exactly as written: the site buckets of both stages and their
 * objects. No stage role may name them, and no other wildcard is allowed in that stack.
 */
export const GITHUB_OIDC_WILDCARD_RESOURCES: readonly string[] = [GITHUB_SITE_BUCKETS_ARN, GITHUB_SITE_OBJECTS_ARN];

/** The service of an ARN text, also for `${owned:<Type>}...`. */
function serviceOf(text: string): string {
  const owned = /^\$\{owned:AWS::([A-Za-z0-9]+)::/.exec(text);
  if (owned?.[1] !== undefined) return owned[1].toLowerCase();
  return text.split(':')[2] ?? '';
}

function wildcardProblem(text: string): string | undefined {
  if (!/[*?]/.test(text)) return undefined;
  const service = serviceOf(text);
  if (RESOURCE_WILDCARD_EXCEPTIONS.some((e) => e.service === service && e.pattern.test(text))) return undefined;
  return `resource "${text}" has a wildcard; only RESOURCE_WILDCARD_EXCEPTIONS allow one (S3 objects "<bucket>[/<prefix>]/*", log streams "log-group:<name>:*")`;
}

function iamResourceProblem(
  value: unknown,
  resources: Json,
  ownAccount: string | undefined,
  prefixesFor: Readonly<Record<string, readonly string[]>>,
  exactWildcards: readonly string[],
): string | undefined {
  const text = renderArn(value, resources);
  if (AWS_MANAGED_ARN_EXCEPTIONS.includes(text)) return undefined;
  if (exactWildcards.includes(text)) return undefined;
  if (text.includes(UNKNOWN)) return `resource ${JSON.stringify(value)} cannot be checked at synth time`;
  if (text === '*') return 'Resource "*" is not allowed';
  if (text.startsWith(OWNED)) return wildcardProblem(text);
  if (!text.startsWith('arn:')) return `resource "${text}" is not an ARN of this stack`;
  const parts = text.split(':');
  const service = parts[2] ?? '';
  const account = parts[4] ?? '';
  const resource = parts.slice(5).join(':');
  if (account !== '' && account !== ACCOUNT_PLACEHOLDER && account !== ownAccount) return `resource "${text}" is in another account`;
  if (resource.startsWith(OWNED)) return wildcardProblem(text);
  const prefixes = prefixesFor[service];
  if (prefixes === undefined) return `resource "${text}": service ${service} is not on OWNED_ARN_PREFIXES; name a resource of this template instead`;
  // Bedrock: the exact ARNs of the coach's model permission, not a prefix of them.
  if (service === 'bedrock' && !prefixes.includes(resource)) {
    return `resource "${text}" is not one of the exact Bedrock ARNs of the coach: ${prefixes.map((p) => `bedrock:...:${p}`).join(' or ')}`;
  }
  if (!prefixes.some((p) => resource.startsWith(p))) {
    return `resource "${text}" is not a Cupmark resource: it must start with ${prefixes.map((p) => `${service}:${p}`).join(' or ')}`;
  }
  return wildcardProblem(text);
}

function asList(value: unknown): unknown[] {
  if (value === undefined) return [];
  return Array.isArray(value) ? value : [value];
}

/** Every problem of one identity policy document. */
function policyDocumentProblems(
  doc: unknown,
  resources: Json,
  ownAccount: string | undefined,
  prefixesFor: Readonly<Record<string, readonly string[]>>,
  exactWildcards: readonly string[] = [],
): string[] {
  const found: string[] = [];
  for (const [i, statement] of asList(get(doc, ['Statement'])).entries()) {
    const at = `Statement[${String(i)}]`;
    for (const key of ['NotAction', 'NotResource', 'NotPrincipal']) {
      if (get(statement, [key]) !== undefined) found.push(`${at}: ${key} is not allowed`);
    }
    if (get(statement, ['Effect']) !== 'Allow') continue;
    const actions = asList(get(statement, ['Action']));
    if (actions.length === 0) found.push(`${at}: no Action`);
    for (const action of actions) {
      if (typeof action !== 'string') found.push(`${at}: action ${JSON.stringify(action)} is not a literal`);
      else if (/[*?]/.test(action)) found.push(`${at}: action "${action}" has a wildcard`);
    }
    const targets = asList(get(statement, ['Resource']));
    if (targets.length === 0) found.push(`${at}: no Resource`);
    for (const target of targets) {
      const problem = iamResourceProblem(target, resources, ownAccount, prefixesFor, exactWildcards);
      if (problem !== undefined) found.push(`${at}: ${problem}`);
    }
  }
  return found;
}

/** Service principals a stage role may trust. Each new one needs a reviewed pull request. */
export const TRUSTED_SERVICE_PRINCIPALS: readonly string[] = ['lambda.amazonaws.com', 'scheduler.amazonaws.com'];

const GITHUB_PROVIDER_ARN = `arn:aws:iam::${ACCOUNT_PLACEHOLDER}:oidc-provider/${GITHUB_OIDC_HOST}`;

/**
 * Every problem of a role's trust policy. Stage roles may only trust a service in
 * TRUSTED_SERVICE_PRINCIPALS with `sts:AssumeRole`. GitHub OIDC stack: the role may only
 * trust the GitHub provider (by its ARN, the one documented foreign ARN, or the provider
 * of the same template in create mode) with `sts:AssumeRoleWithWebIdentity`, `aud`
 * `sts.amazonaws.com` and only the `environment:dev` / `environment:prod` subjects of this
 * repository, all `StringEquals`. No `AWS`
 * principal (another account or role) and no `*` principal anywhere.
 */
function trustProblems(doc: unknown, resources: Json, githubOidc: boolean): string[] {
  const found: string[] = [];
  const statements = asList(get(doc, ['Statement']));
  if (statements.length === 0) found.push('trust policy has no statement');
  for (const [i, statement] of statements.entries()) {
    const at = `trust Statement[${String(i)}]`;
    if (get(statement, ['Effect']) !== 'Allow') {
      found.push(`${at}: only Allow statements are expected`);
      continue;
    }
    for (const key of ['NotAction', 'NotPrincipal']) {
      if (get(statement, [key]) !== undefined) found.push(`${at}: ${key} is not allowed`);
    }
    const principal = get(statement, ['Principal']);
    const kinds = isRecord(principal) ? Object.keys(principal) : [];
    const actions = asList(get(statement, ['Action']));
    if (!isRecord(principal) || kinds.length !== 1) {
      found.push(`${at}: principal ${JSON.stringify(principal)} must be exactly one Service or Federated principal`);
      continue;
    }
    if (kinds[0] === 'Service') {
      for (const service of asList(principal.Service)) {
        if (typeof service !== 'string' || !TRUSTED_SERVICE_PRINCIPALS.includes(service)) {
          found.push(`${at}: service principal ${JSON.stringify(service)} is not on TRUSTED_SERVICE_PRINCIPALS`);
        }
      }
      if (actions.length !== 1 || actions[0] !== 'sts:AssumeRole') found.push(`${at}: a service may only be trusted with sts:AssumeRole`);
      continue;
    }
    if (kinds[0] !== 'Federated') {
      found.push(`${at}: ${String(kinds[0])} principals are not allowed; only a service or the GitHub provider may assume a role`);
      continue;
    }
    if (!githubOidc) {
      found.push(`${at}: a Federated principal is only allowed in ${GITHUB_OIDC_STACK_NAME}`);
      continue;
    }
    const providers = asList(principal.Federated).map((p) => renderArn(p, resources));
    if (providers.length !== 1 || !(providers[0] === GITHUB_PROVIDER_ARN || providers[0] === ownedToken('AWS::IAM::OIDCProvider'))) {
      found.push(`${at}: Federated must be the GitHub provider ${GITHUB_PROVIDER_ARN}; got ${JSON.stringify(providers)}`);
    }
    if (actions.length !== 1 || actions[0] !== 'sts:AssumeRoleWithWebIdentity') {
      found.push(`${at}: the GitHub provider may only be trusted with sts:AssumeRoleWithWebIdentity`);
    }
    const condition = get(statement, ['Condition']);
    const operators = isRecord(condition) ? Object.keys(condition) : [];
    if (operators.length !== 1 || operators[0] !== 'StringEquals') {
      found.push(`${at}: Condition must use StringEquals only (no StringLike, no wildcard subjects); got ${JSON.stringify(operators)}`);
    }
    const aud = get(condition, ['StringEquals', `${GITHUB_OIDC_HOST}:aud`]);
    if (aud !== GITHUB_OIDC_AUDIENCE) found.push(`${at}: ${GITHUB_OIDC_HOST}:aud must be exactly ${GITHUB_OIDC_AUDIENCE}`);
    const subs = asList(get(condition, ['StringEquals', `${GITHUB_OIDC_HOST}:sub`]));
    if (subs.length === 0) found.push(`${at}: ${GITHUB_OIDC_HOST}:sub must be set`);
    for (const sub of subs) {
      // Only the environment subjects (ADR 0018): a `ref:` subject would also match jobs
      // without an environment, such as claude.yml's issue_comment job on main.
      if (typeof sub !== 'string' || !GITHUB_DEPLOY_SUBJECTS.includes(sub)) {
        found.push(`${at}: sub ${JSON.stringify(sub)} must be one of ${GITHUB_DEPLOY_SUBJECTS.join(', ')} (environment subjects of ${GITHUB_SUBJECT_PREFIX} only)`);
      }
    }
  }
  return found;
}

/**
 * Bucket policies may only deny. The TLS-only policy is the one documented use of
 * `s3:*` and Principal `*`: in Deny statements they take access away from everyone
 * without TLS 1.2. An Allow in a bucket policy would grant access outside IAM roles.
 */
/**
 * M4-T39: the one Allow a bucket policy may hold is the origin access control read of the
 * admin page: the CloudFront service principal, `s3:GetObject` only, on the objects of
 * this policy's own bucket, with a condition on the ARN of a distribution of this template
 * (so no other distribution, and none outside the stack, can read the bucket).
 */
function refersTo(value: unknown, logicalId: string, resources: Json, type?: string): boolean {
  if (Array.isArray(value)) return value.some((v) => refersTo(v, logicalId, resources, type));
  if (!isRecord(value)) return false;
  const ref = value.Ref;
  if (typeof ref === 'string' && (logicalId === '' ? type !== undefined && get(resources[ref], ['Type']) === type : ref === logicalId)) return true;
  const att = value['Fn::GetAtt'];
  if (Array.isArray(att) && typeof att[0] === 'string' && att[0] === logicalId && logicalId !== '') return true;
  return Object.values(value).some((v) => refersTo(v, logicalId, resources, type));
}

function isCloudFrontReadStatement(statement: unknown, bucketId: string, resources: Json): boolean {
  if (get(statement, ['Effect']) !== 'Allow') return false;
  if (get(statement, ['Principal', 'Service']) !== 'cloudfront.amazonaws.com') return false;
  if (get(statement, ['Action']) !== 's3:GetObject') return false;
  // Objects of this bucket only: `<bucket arn>/*`.
  const resource = get(statement, ['Resource']);
  if (bucketId === '' || !refersTo(resource, bucketId, resources) || !JSON.stringify(resource).endsWith('"/*"]]}')) return false;
  const source = get(statement, ['Condition', 'StringEquals', 'AWS:SourceArn']);
  return source !== undefined && refersTo(source, '', resources, 'AWS::CloudFront::Distribution');
}

function bucketPolicyProblems(props: Json, resources: Json): string[] {
  const bucket = get(props, ['Bucket', 'Ref']);
  const bucketId = typeof bucket === 'string' ? bucket : '';
  return asList(get(props, ['PolicyDocument', 'Statement']))
    .map((s, i) =>
      get(s, ['Effect']) === 'Deny' || isCloudFrontReadStatement(s, bucketId, resources)
        ? undefined
        : `Statement[${String(i)}]: a bucket policy may only Deny, or Allow s3:GetObject on its own bucket's objects to the CloudFront service for a distribution of this template (AWS:SourceArn)`,
    )
    .filter((p): p is string => p !== undefined);
}

function iamProblems(type: string, props: Json, resources: Json, ownAccount: string | undefined, githubOidc: boolean): string[] {
  const found: string[] = [];
  const prefixesFor: Record<string, readonly string[]> = { ...OWNED_ARN_PREFIXES };
  if (githubOidc) {
    for (const [service, extra] of Object.entries(GITHUB_OIDC_ARN_PREFIXES)) prefixesFor[service] = [...(prefixesFor[service] ?? []), ...extra];
  }
  const exactWildcards = githubOidc ? GITHUB_OIDC_WILDCARD_RESOURCES : [];
  if (type === 'AWS::IAM::Policy') {
    found.push(...policyDocumentProblems(props.PolicyDocument, resources, ownAccount, prefixesFor, exactWildcards));
    // The coach's permission is an inline policy of its own role; a separate policy (whoever it is attached to) may not hold a bedrock action.
    for (const statement of asList(get(props.PolicyDocument, ['Statement']))) {
      if (asList(get(statement, ['Action'])).some((a) => typeof a === 'string' && a.startsWith('bedrock:'))) {
        found.push('a bedrock action is only for the inline policy of the role cupmark-<stage>-coach (ADR 0078)');
      }
    }
  }
  if (type === 'AWS::S3::BucketPolicy') found.push(...bucketPolicyProblems(props, resources));
  if (type === 'AWS::IAM::Role') {
    const isCoachRole = typeof props.RoleName === 'string' && COACH_ROLE_NAME.test(props.RoleName);
    for (const [i, policy] of asList(props.Policies).entries()) {
      const name = get(policy, ['PolicyName']);
      if (!isCoachRole) {
        for (const statement of asList(get(policy, ['PolicyDocument', 'Statement']))) {
          if (asList(get(statement, ['Action'])).some((a) => typeof a === 'string' && a.startsWith('bedrock:'))) {
            found.push(`Policies[${String(i)}] (${typeof name === 'string' ? name : '?'}) a bedrock action is only for the role cupmark-<stage>-coach (ADR 0078)`);
          }
        }
      }
      for (const p of policyDocumentProblems(get(policy, ['PolicyDocument']), resources, ownAccount, prefixesFor, exactWildcards)) {
        found.push(`Policies[${String(i)}] (${typeof name === 'string' ? name : '?'}) ${p}`);
      }
    }
    for (const arn of asList(props.ManagedPolicyArns)) {
      const text = renderArn(arn, resources);
      if (!AWS_MANAGED_ARN_EXCEPTIONS.includes(text) && !text.startsWith(OWNED)) {
        found.push(`managed policy "${text}" is not on AWS_MANAGED_ARN_EXCEPTIONS`);
      }
    }
  }
  return found;
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

type Json = Record<string, unknown>;

function isRecord(value: unknown): value is Json {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function get(obj: unknown, path: readonly string[]): unknown {
  let cur: unknown = obj;
  for (const key of path) {
    if (!isRecord(cur)) return undefined;
    cur = cur[key];
  }
  return cur;
}

/** Every location (dotted path) where `key` is used as an object key. */
function findKey(value: unknown, key: string, at = ''): string[] {
  if (Array.isArray(value)) return value.flatMap((v, i) => findKey(v, key, `${at}[${String(i)}]`));
  if (!isRecord(value)) return [];
  return Object.entries(value).flatMap(([k, v]) => {
    const here = at === '' ? k : `${at}.${k}`;
    return k === key ? [here, ...findKey(v, key, here)] : findKey(v, key, here);
  });
}

// Any AWS region id, e.g. us-east-1, eu-west-3, ap-southeast-4, us-gov-west-1.
const REGION_PATTERN = /\b(?:af|ap|ca|cn|eu|il|me|mx|sa|us)(?:-gov|-iso[a-z]?)?-(?:central|north|south|east|west|northeast|northwest|southeast|southwest)-\d{1,2}\b/g;

function foreignRegions(text: string): string[] {
  return [...new Set(text.match(REGION_PATTERN) ?? [])].filter((r) => r !== REGION);
}

function hasProjectTag(tags: unknown): boolean {
  if (Array.isArray(tags)) {
    return tags.some((t) => isRecord(t) && t.Key === PROJECT_TAG_KEY && t.Value === PROJECT_TAG_VALUE);
  }
  return isRecord(tags) && tags[PROJECT_TAG_KEY] === PROJECT_TAG_VALUE;
}

/** Types whose `Ref` returns the physical name, and the property that sets it. */
const REF_RETURNS_NAME: Readonly<Record<string, string>> = {
  'AWS::Lambda::Function': 'FunctionName',
  'AWS::DynamoDB::Table': 'TableName',
  'AWS::S3::Bucket': 'BucketName',
  'AWS::IAM::Role': 'RoleName',
};

/**
 * The part of a name that is known at synth time: a literal string, or the leading
 * literal parts of an `Fn::Join` with `Ref`s to resources of this template resolved to
 * their own name (or, when unnamed, to the `<stackName>-` prefix CloudFormation
 * generates). Returns undefined when nothing is known.
 */
function knownPrefix(value: unknown, resources: Json, stackName: string, depth = 0): string | undefined {
  if (typeof value === 'string') return value;
  const join = get(value, ['Fn::Join']);
  if (depth > 3 || !Array.isArray(join) || join.length !== 2) return undefined;
  const [delimiter, parts] = join as [unknown, unknown];
  if (typeof delimiter !== 'string' || !Array.isArray(parts)) return undefined;
  let known = '';
  for (const [i, part] of parts.entries()) {
    if (i > 0) known += delimiter;
    if (typeof part === 'string') {
      known += part;
      continue;
    }
    const ref = get(part, ['Ref']);
    const target = typeof ref === 'string' ? resources[ref] : undefined;
    const nameProp = REF_RETURNS_NAME[String(get(target, ['Type']))];
    if (nameProp !== undefined) {
      const own = get(target, ['Properties', nameProp]);
      const ownPrefix = own === undefined ? `${stackName}-` : knownPrefix(own, resources, stackName, depth + 1);
      if (ownPrefix !== undefined) known += ownPrefix;
      // A literal own name is complete; anything after it is still known.
      if (typeof own === 'string') continue;
    }
    break;
  }
  return known === '' ? undefined : known;
}

/** The trailing literal of a string or an `Fn::Join`, e.g. the end of an ARN. */
function lastLiteral(value: unknown): string | undefined {
  if (typeof value === 'string') return value;
  const parts = get(value, ['Fn::Join']);
  if (!Array.isArray(parts)) return undefined;
  const list: unknown = parts[1];
  if (!Array.isArray(list)) return undefined;
  const last: unknown = list[list.length - 1];
  return typeof last === 'string' ? last : undefined;
}

function tagManagerOf(resource: CfnResource): TagManager | undefined {
  if (TagManager.isTaggable(resource)) return resource.tags;
  if (TagManager.isTaggableV2(resource)) return resource.cdkTagManager;
  return undefined;
}

function capitalise(s: string): string {
  return s.charAt(0).toUpperCase() + s.slice(1);
}

// ---------------------------------------------------------------------------
// The check
// ---------------------------------------------------------------------------

/** Synthesises `app` (idempotent) and returns every guard violation. */
export function checkApp(app: App): Violation[] {
  app.synth();
  const out: Violation[] = [];
  const all = app.node.findAll();

  for (const c of all) {
    if (c instanceof CfnInclude) {
      out.push({ guard: 'import', stack: stackLabel(c), where: c.node.path, message: 'CfnInclude imports a template this repo did not write' });
    }
    if (c instanceof Resource && !Resource.isOwnedResource(c) && !isKnownInternalReference(c)) {
      out.push({
        guard: 'import',
        stack: stackLabel(c),
        where: c.node.path,
        message: 'imported resource (fromXxx/fromLookup): the app may only reference resources it creates',
      });
    }
  }

  const stacks = all.filter((c): c is Stack => Stack.isStack(c));
  for (const stack of stacks) out.push(...checkStack(stack));
  return out;
}

/**
 * References that aws-cdk-lib L2 constructs create on their own and that point at
 * AWS-managed resources, not at another project's. Keep this list short and reviewed.
 */
function isKnownInternalReference(c: IConstruct): boolean {
  // dynamodb.Table always references the AWS-managed service-linked role for DynamoDB
  // auto scaling (AWSServiceRoleForApplicationAutoScaling_DynamoDBTable). It is only
  // used when auto scaling is configured, which on-demand billing never is.
  if (c.node.id === 'ScalingRole' && c.node.scope instanceof dynamodb.Table) return true;
  // A file asset (Lambda code) references the asset bucket of its stack's bootstrap.
  // With the Cupmark synthesizer that is `cdk-cupmark-assets-<account>-<region>` of
  // CDKToolkit-cupmark, the one exception invariant 9 names; the bootstrap guard below
  // proves every stack uses that synthesizer.
  const asset = c.node.scope;
  if (c.node.id === 'AssetBucket' && asset instanceof s3assets.Asset) {
    const stack = Stack.of(c);
    const bucket = JSON.stringify(stack.resolve(asset.s3BucketName));
    return (
      stack.synthesizer instanceof DefaultStackSynthesizer &&
      stack.synthesizer.bootstrapQualifier === BOOTSTRAP_QUALIFIER &&
      bucket.includes(`cdk-${BOOTSTRAP_QUALIFIER}-assets-`)
    );
  }
  return false;
}

function stackLabel(c: IConstruct): string {
  try {
    return Stack.of(c).stackName;
  } catch {
    return c.node.path;
  }
}

/** What every guard family needs to know about one stack. */
interface StackCtx {
  readonly stack: Stack;
  readonly name: string;
  readonly githubOidc: boolean;
  readonly stage: StageName | undefined;
  readonly assembly: CloudAssembly;
  readonly artifact: CloudFormationStackArtifact;
  readonly template: unknown;
  readonly templateText: string;
  readonly ownAccount: string | undefined;
  readonly byId: Json;
  readonly siteDomain: ReturnType<typeof siteCustomDomainException>;
  readonly bootstrapParam: string;
  /** The GitHub OIDC stack in import mode (ADR 0018): the one documented exception to the tag guard. */
  readonly tagExempt: boolean;
}

function finding(ctx: { readonly name: string }, guard: GuardName, where: string, message: string): Violation {
  return { guard, stack: ctx.name, where, message };
}

function checkStack(stack: Stack): Violation[] {
  const name = stack.stackName;
  const githubOidc = stack instanceof CupmarkGitHubOidcStack;
  const stage: StageName | undefined = stack instanceof CupmarkStack ? stack.cupmarkStage : undefined;
  const early = { name };

  if (stack.nested) return [finding(early, 'resource-type', stack.node.path, 'nested stacks are not allowed')];
  const out = checkNaming(stack, name, githubOidc, stage);

  // Region, part 1: the construct, before anything is synthesised.
  if (stack.region !== REGION) out.push(finding(early, 'region', 'env', `stack region is ${stack.region}, must be ${REGION}`));
  const owner = Stage.of(stack);
  if (owner === undefined) {
    out.push(finding(early, 'region', stack.node.path, 'stack is not inside a stage or app'));
    return out;
  }
  const assembly = owner.synth();
  const artifact = assembly.getStackArtifact(stack.artifactId);
  const template: unknown = artifact.template;
  const templateText = JSON.stringify(template);
  const ownAccount = Token.isUnresolved(stack.account) ? undefined : stack.account;
  const resources = get(template, ['Resources']);
  const byId: Json = isRecord(resources) ? resources : {};
  const ctx: StackCtx = {
    stack,
    name,
    githubOidc,
    stage,
    assembly,
    artifact,
    template,
    templateText,
    ownAccount,
    byId,
    // M18-T7: the prod site's certificate ARN is the one string that may name us-east-1.
    siteDomain: githubOidc ? undefined : siteCustomDomainException(stage, byId, ownAccount),
    bootstrapParam: `/cdk-bootstrap/${BOOTSTRAP_QUALIFIER}/version`,
    tagExempt: stack instanceof CupmarkGitHubOidcStack && stack.importMode,
  };

  out.push(...checkRegion(ctx));
  out.push(...checkBootstrap(ctx));
  out.push(...checkImports(ctx));
  out.push(...checkIsolation(ctx));
  out.push(...checkStackTags(ctx));
  out.push(...checkResources(ctx));
  out.push(...checkResourceTags(ctx));
  return out;
}

/** Stack names and the base class of every stack. */
function checkNaming(stack: Stack, name: string, githubOidc: boolean, stage: StageName | undefined): Violation[] {
  const ctx = { name };
  const out: Violation[] = [];
  if (!(stack instanceof CupmarkStack) && !githubOidc) {
    out.push(finding(ctx, 'name', stack.node.path, 'every stack must extend CupmarkStack (src/stage.ts)'));
  }
  const stagePrefix = `${NAME_PREFIX}${stage ?? '<stage>'}-`;
  if (githubOidc) {
    // GitHub OIDC stack: one fixed name, at the top of the app, never inside a stage.
    if (name !== GITHUB_OIDC_STACK_NAME) out.push(finding(ctx, 'name', 'stackName', `stack name ${name} must be ${GITHUB_OIDC_STACK_NAME}`));
    if (Stage.of(stack) !== stack.node.root) {
      out.push(finding(ctx, 'name', stack.node.path, `${GITHUB_OIDC_STACK_NAME} must not be inside a stage`));
    }
  } else if (!name.startsWith(stagePrefix)) {
    out.push(finding(ctx, 'name', 'stackName', `stack name ${name} must start with ${stagePrefix}`));
  }
  return out;
}

/** Region, part 2: the manifest and every string in the template. */
function checkRegion(ctx: StackCtx): Violation[] {
  const out: Violation[] = [];
  const { artifact, siteDomain } = ctx;
  if (artifact.environment.region !== REGION) {
    out.push(finding(ctx, 'region', 'manifest', `manifest region is ${artifact.environment.region}, must be ${REGION}`));
  }
  let regionText = siteDomain === undefined ? ctx.templateText : ctx.templateText.split(siteDomain.certificateArn).join('');
  // The coach's model permission names the EU regions of its inference profile (the one exception, ADR 0078); the exact ARN text only.
  for (const fragment of COACH_MODEL_ARN_FRAGMENTS) regionText = regionText.split(fragment).join('');
  for (const r of foreignRegions(regionText)) out.push(finding(ctx, 'region', 'template', `template mentions region ${r}`));
  for (const r of foreignRegions(JSON.stringify(artifact.manifest))) out.push(finding(ctx, 'region', 'manifest', `manifest mentions region ${r}`));
  return out;
}

/** Bootstrap: the Cupmark qualifier, never the shared default bootstrap. */
function checkBootstrap(ctx: StackCtx): Violation[] {
  const { artifact } = ctx;
  const out = ctx.githubOidc ? bootstrapOfGitHubOidc(ctx) : bootstrapOfStage(ctx);
  if ((ctx.templateText + JSON.stringify(artifact.manifest)).includes('hnb659fds')) {
    out.push(finding(ctx, 'bootstrap', 'template', 'references the shared default bootstrap (qualifier hnb659fds)'));
  }
  return out;
}

function bootstrapOfGitHubOidc(ctx: StackCtx): Violation[] {
  const { artifact, stack } = ctx;
  const out: Violation[] = [];
  // GitHub OIDC stack (ADR 0009): deployed with the caller's credentials, so no
  // bootstrap role and no CupmarkCfnExecution. The template still goes to the Cupmark
  // asset bucket, and the stack has no other asset (no Lambda code).
  const synth = stack.synthesizer;
  if (!(synth instanceof CliCredentialsStackSynthesizer) || synth.bootstrapQualifier !== BOOTSTRAP_QUALIFIER) {
    out.push(finding(ctx, 'bootstrap', 'synthesizer', `must be CliCredentialsStackSynthesizer with qualifier ${BOOTSTRAP_QUALIFIER}`));
  }
  if (artifact.assumeRoleArn !== undefined || artifact.cloudFormationExecutionRoleArn !== undefined) {
    out.push(finding(ctx, 'bootstrap', 'manifest', 'must deploy with the caller\'s credentials: no assume role and no CloudFormation execution role'));
  }
  if (artifact.stackTemplateAssetObjectUrl?.startsWith(`s3://cdk-${BOOTSTRAP_QUALIFIER}-assets-`) !== true) {
    out.push(finding(ctx, 'bootstrap', 'manifest', `template must go to cdk-${BOOTSTRAP_QUALIFIER}-assets-*; got ${String(artifact.stackTemplateAssetObjectUrl)}`));
  }
  for (const dep of artifact.dependencies) {
    if (!(dep instanceof AssetManifestArtifact)) continue;
    const { files = {}, dockerImages = {} } = dep.contents;
    const others = Object.values(files).filter((f) => f.source.path !== artifact.templateFile);
    if (others.length > 0 || Object.keys(dockerImages).length > 0) {
      out.push(finding(ctx, 'bootstrap', 'assets', `${GITHUB_OIDC_STACK_NAME} must have no assets besides its template`));
    }
  }
  return out;
}

function bootstrapOfStage(ctx: StackCtx): Violation[] {
  const { artifact } = ctx;
  const out: Violation[] = [];
  if (get(ctx.template, ['Parameters', 'BootstrapVersion', 'Default']) !== ctx.bootstrapParam) {
    out.push(finding(ctx, 'bootstrap', 'Parameters.BootstrapVersion', `must default to ${ctx.bootstrapParam} (DefaultStackSynthesizer qualifier ${BOOTSTRAP_QUALIFIER})`));
  }
  if (artifact.assumeRoleArn?.includes(`cdk-${BOOTSTRAP_QUALIFIER}-deploy-role-`) !== true) {
    out.push(finding(ctx, 'bootstrap', 'manifest', `deploy role must be cdk-${BOOTSTRAP_QUALIFIER}-deploy-role-*; got ${String(artifact.assumeRoleArn)}`));
  }
  return out;
}

/** Imports and lookups. */
function checkImports(ctx: StackCtx): Violation[] {
  const out: Violation[] = [];
  for (const at of findKey(ctx.template, 'Fn::ImportValue')) out.push(finding(ctx, 'import', at, 'Fn::ImportValue is not allowed'));
  for (const m of ctx.assembly.manifest.missing ?? []) {
    out.push(finding(ctx, 'import', m.key, `context lookup ${m.provider} is not allowed`));
  }
  const params = get(ctx.template, ['Parameters']);
  if (isRecord(params)) {
    for (const [id, p] of Object.entries(params)) {
      const type = get(p, ['Type']);
      const def = get(p, ['Default']);
      if (typeof type === 'string' && type.startsWith('AWS::SSM::Parameter::Value')) {
        const ok = def === ctx.bootstrapParam || (typeof def === 'string' && def.startsWith(`/cupmark/${ctx.stage ?? '<stage>'}/`));
        if (!ok) out.push(finding(ctx, 'import', `Parameters.${id}`, `SSM parameter ${String(def)} is not a Cupmark parameter of this stage`));
      }
    }
  }
  return out;
}

/** Stage isolation: no reference to another stage's names. */
function checkIsolation(ctx: StackCtx): Violation[] {
  const out: Violation[] = [];
  for (const other of STAGES.filter((s) => s !== ctx.stage)) {
    if (ctx.templateText.includes(`${NAME_PREFIX}${other}-`) || ctx.templateText.includes(`/cupmark/${other}/`)) {
      out.push(finding(ctx, 'isolation', 'template', `references stage ${other}; nothing is shared between stages`));
    }
  }
  return out;
}

/** Stack tags (CloudFormation propagates them to every resource that supports tags). */
function checkStackTags(ctx: StackCtx): Violation[] {
  if (!ctx.tagExempt && ctx.artifact.tags[PROJECT_TAG_KEY] !== PROJECT_TAG_VALUE) {
    return [finding(ctx, 'tag', 'manifest', `stack tag ${PROJECT_TAG_KEY}=${PROJECT_TAG_VALUE} is missing`)];
  }
  return [];
}

/** Every resource: fixed fees, state, IAM, trust, allowed type, names and the boundary. */
function checkResources(ctx: StackCtx): Violation[] {
  const out: Violation[] = [];
  for (const [id, res] of Object.entries(ctx.byId)) out.push(...checkResource(ctx, id, res));
  return out;
}

function checkResource(ctx: StackCtx, id: string, res: unknown): Violation[] {
  const out: Violation[] = [];
  const add = (guard: GuardName, message: string): void => {
    out.push(finding(ctx, guard, id, message));
  };
  const { githubOidc, byId, ownAccount } = ctx;
  const type = get(res, ['Type']);
  const propsValue = get(res, ['Properties']);
  const props: Json = isRecord(propsValue) ? propsValue : {};
  if (typeof type !== 'string') {
    add('resource-type', 'resource without a type');
    return out;
  }
  for (const f of fixedFeeProperties(type, props, id === ctx.siteDomain?.logicalId)) add('fixed-fee-property', `${type}: ${f}`);
  for (const p of eventSourceProblems(type, props, byId)) add('resource-type', `${type}: ${p}`);
  for (const p of statefulProblems(type, res, props, githubOidc)) add('stateful', `${type}: ${p}`);
  for (const p of iamProblems(type, props, byId, ownAccount, githubOidc)) add('iam', `${type}: ${p}`);
  if (type === 'AWS::IAM::Role') {
    for (const p of trustProblems(props.AssumeRolePolicyDocument, byId, githubOidc)) add('trust', `${type}: ${p}`);
  }
  out.push(...typeAndNameFindings(ctx, id, type, props));
  // GitHub OIDC stack: no boundary. The hand-made role has none, the stack is not
  // deployed through CupmarkCfnExecution (which requires it), and CupmarkBoundary does
  // not allow sts:AssumeRole on the bootstrap roles. Its own policy is pinned instead.
  if (type === 'AWS::IAM::Role' && !githubOidc) {
    if (lastLiteral(props.PermissionsBoundary)?.endsWith(`:policy/${PERMISSIONS_BOUNDARY_NAME}`) !== true) {
      add('boundary', `IAM role without the ${PERMISSIONS_BOUNDARY_NAME} permissions boundary`);
    }
  }
  return out;
}

/** Forbidden or unlisted resource types, and the name rules of an allowed one. */
function typeAndNameFindings(ctx: StackCtx, id: string, type: string, props: Json): Violation[] {
  const { githubOidc, byId } = ctx;
  const denied = deniedReason(type);
  const rule = (githubOidc ? GITHUB_OIDC_RESOURCE_TYPES : ALLOWED_RESOURCE_TYPES)[type];
  if (denied !== undefined) return [finding(ctx, 'resource-type', id, `${type} is forbidden: ${denied}`)];
  if (rule === undefined) {
    const list = githubOidc ? 'GITHUB_OIDC_RESOURCE_TYPES' : 'the reviewed allow list';
    return [finding(ctx, 'resource-type', id, `${type} is not on ${list} in src/guards.ts`)];
  }
  const out: Violation[] = [];
  for (const n of rule.names) {
    const value = get(props, n.path);
    const prefixes = n.prefixes.map((p) => p.replace('{stage}', ctx.stage ?? '<stage>'));
    const prop = n.path.join('.');
    const known = knownPrefix(value, byId, ctx.name);
    const shown = typeof value === 'string' ? `"${value}"` : 'is not a literal and';
    if (value === undefined) {
      if (n.required) out.push(finding(ctx, 'name', id, `${type}.${prop} must be set and start with ${prefixes.join(' or ')}`));
    } else if (n.exact === true) {
      if (typeof value !== 'string' || !prefixes.includes(value)) {
        out.push(finding(ctx, 'name', id, `${type}.${prop} ${shown} must be exactly ${prefixes.join(' or ')}`));
      }
    } else if (known === undefined || !prefixes.some((p) => known.startsWith(p))) {
      out.push(finding(ctx, 'name', id, `${type}.${prop} ${shown} must start with ${prefixes.join(' or ')}`));
    }
  }
  return out;
}

/** Resource tags: every taggable L1 must carry the project tag in the template. */
function checkResourceTags(ctx: StackCtx): Violation[] {
  const out: Violation[] = [];
  for (const c of ctx.stack.node.findAll()) {
    if (!CfnResource.isCfnResource(c) || Stack.of(c) !== ctx.stack) continue;
    const tm = tagManagerOf(c);
    if (tm === undefined) continue;
    const logicalId: unknown = ctx.stack.resolve(c.logicalId);
    const id = typeof logicalId === 'string' ? logicalId : c.node.path;
    const tags = get(ctx.byId[id], ['Properties', capitalise(tm.tagPropertyName)]);
    if (!ctx.tagExempt && !hasProjectTag(tags)) {
      out.push(finding(ctx, 'tag', id, `${c.cfnResourceType} lacks tag ${PROJECT_TAG_KEY}=${PROJECT_TAG_VALUE}`));
    }
  }
  return out;
}

export function formatViolations(violations: readonly Violation[]): string {
  return violations.map((v) => `[${v.guard}] ${v.stack} ${v.where}: ${v.message}`).join('\n');
}
