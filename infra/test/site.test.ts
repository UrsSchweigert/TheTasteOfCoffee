// M18-T2: the companion site's hosting (S3 + CloudFront on the default domain; ADR 0094).
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { Template } from 'aws-cdk-lib/assertions';
import * as cloudfront from 'aws-cdk-lib/aws-cloudfront';
import { describe, expect, it } from 'vitest';
import { STAGES } from '../src/config.ts';
import type { StageName } from '../src/config.ts';
import { checkApp, formatViolations } from '../src/guards.ts';
import { SITE_CONTENT_SECURITY_POLICY, SITE_OUTPUTS, SITE_PERMISSIONS_POLICY } from '../src/site.ts';
import { testApp } from './helpers.ts';

type Json = Record<string, unknown>;
interface Resource {
  Type: string;
  Properties: Json;
  DeletionPolicy?: string;
  UpdateReplacePolicy?: string;
}
interface Tpl {
  Resources: Record<string, Resource>;
  Outputs: Record<string, { Value: unknown }>;
}

function templateJson(stage: StageName): Tpl {
  const s = testApp({ context: { stage } }).stages[0];
  if (s === undefined) throw new Error(`stage ${stage} missing`);
  return Template.fromStack(s.core).toJSON() as Tpl;
}
const flat = (v: unknown): string => JSON.stringify(v);

describe.each(STAGES)('stage %s', (stage) => {
  const t = templateJson(stage);
  const all = Object.entries(t.Resources);
  const ofType = (type: string): [string, Resource][] => all.filter(([, r]) => r.Type === type);
  const one = (hit: [string, Resource][]): [string, Resource] => {
    expect(hit).toHaveLength(1);
    const first = hit[0];
    if (first === undefined) throw new Error('missing');
    return first;
  };
  const siteOnly = (type: string): [string, Resource] => one(ofType(type).filter(([id]) => id.startsWith('Site')));
  const bucket = (): [string, Resource] => siteOnly('AWS::S3::Bucket');
  const dist = (): { id: string; config: Json } => {
    const [id, r] = siteOnly('AWS::CloudFront::Distribution');
    return { id, config: r.Properties.DistributionConfig as Json };
  };
  const headers = (): Json => siteOnly('AWS::CloudFront::ResponseHeadersPolicy')[1].Properties.ResponseHeadersPolicyConfig as Json;

  it('passes every guard', () => {
    expect(formatViolations(checkApp(testApp({ context: { stage } }).app))).toBe('');
  });

  it('has a private, versioned, encrypted, TLS-only, retained bucket named cupmark-<stage>-site-<account>', () => {
    const [id, b] = bucket();
    expect(b.Properties.PublicAccessBlockConfiguration).toEqual({
      BlockPublicAcls: true,
      BlockPublicPolicy: true,
      IgnorePublicAcls: true,
      RestrictPublicBuckets: true,
    });
    expect(b.Properties.VersioningConfiguration).toEqual({ Status: 'Enabled' });
    expect(flat(b.Properties.BucketEncryption)).toContain('AES256');
    expect(b.DeletionPolicy).toBe('Retain');
    expect(b.UpdateReplacePolicy).toBe('Retain');
    expect(flat(b.Properties.BucketName)).toContain(`cupmark-${stage}-site-`);
    expect(flat(b.Properties.LifecycleConfiguration)).toContain('"NoncurrentDays":30');
    expect(b.Properties.Tags).toContainEqual({ Key: 'project', Value: 'cupmark' });
    const policy = ofType('AWS::S3::BucketPolicy').find(([, p]) => flat(p.Properties.Bucket).includes(id));
    const statements = (policy?.[1].Properties.PolicyDocument as { Statement: Json[] }).Statement;
    expect(statements.some((s) => s.Effect === 'Deny' && flat(s.Condition).includes('SecureTransport'))).toBe(true);
    // Only this distribution may read, and only objects.
    const allows = statements.filter((s) => s.Effect === 'Allow');
    expect(allows).toHaveLength(1);
    expect(allows[0]?.Principal).toEqual({ Service: 'cloudfront.amazonaws.com' });
    expect(allows[0]?.Action).toBe('s3:GetObject');
    expect(flat(allows[0]?.Condition)).toContain(dist().id);
  });

  it('has a distribution on the default domain: no WAF, alias, certificate, log, function; class 100; http2and3', () => {
    const { config, id } = dist();
    for (const key of ['WebACLId', 'Aliases', 'ViewerCertificate', 'Logging']) expect(config[key], key).toBeUndefined();
    expect(flat(config)).not.toMatch(/FunctionAssociations|LambdaFunctionAssociations|OriginShield/);
    expect(config.Comment).toBe(`cupmark-${stage}-site`);
    expect(config.PriceClass).toBe('PriceClass_100');
    expect(config.HttpVersion).toBe('http2and3');
    expect(config.DefaultRootObject).toBe('index.html');
    expect(config.Enabled).toBe(true);
    expect(t.Resources[id]?.Properties.Tags).toContainEqual({ Key: 'project', Value: 'cupmark' });
  });

  it('serves https only, GET and HEAD, the managed CachingOptimized policy, one origin, one behaviour', () => {
    const { config } = dist();
    const def = config.DefaultCacheBehavior as Json;
    expect(def.ViewerProtocolPolicy).toBe('redirect-to-https');
    expect(def.AllowedMethods).toEqual(['GET', 'HEAD']);
    expect(def.CachePolicyId).toBe(cloudfront.CachePolicy.CACHING_OPTIMIZED.cachePolicyId);
    expect(def.Compress).toBe(true);
    expect(config.CacheBehaviors).toBeUndefined();
    const origins = config.Origins as Json[];
    expect(origins).toHaveLength(1);
    expect(origins[0]?.CustomOriginConfig).toBeUndefined();
    expect((origins[0]?.S3OriginConfig as Json).OriginAccessIdentity).toBe('');
    const [oacId, oac] = siteOnly('AWS::CloudFront::OriginAccessControl');
    expect(flat(origins[0]?.OriginAccessControlId)).toContain(oacId);
    expect((oac.Properties.OriginAccessControlConfig as Json).Name).toBe(`cupmark-${stage}-site-oac`);
  });

  it('answers a missing key (origin 403 and 404) as 404 with /index.html as the body', () => {
    const errors = dist().config.CustomErrorResponses as Json[];
    expect(errors.map((e) => e.ErrorCode).sort()).toEqual([403, 404]);
    for (const e of errors) {
      expect(e.ResponseCode).toBe(404);
      expect(e.ResponsePagePath).toBe('/index.html');
    }
  });

  it('pins the response headers policy', () => {
    const config = headers();
    expect(config.Name).toBe(`cupmark-${stage}-site-headers`);
    const security = config.SecurityHeadersConfig as Json;
    expect((security.ContentSecurityPolicy as Json).ContentSecurityPolicy).toBe(
      "default-src 'none'; style-src 'self'; img-src 'self'; font-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
    );
    expect(SITE_CONTENT_SECURITY_POLICY).not.toMatch(/script|unsafe|connect-src/);
    expect(security.StrictTransportSecurity).toEqual({
      AccessControlMaxAgeSec: 63072000,
      Override: true,
      IncludeSubdomains: false,
      Preload: false,
    });
    expect(security.ContentTypeOptions).toEqual({ Override: true });
    expect(security.FrameOptions).toEqual({ FrameOption: 'DENY', Override: true });
    expect(security.ReferrerPolicy).toEqual({ ReferrerPolicy: 'no-referrer', Override: true });
    expect(config.CustomHeadersConfig).toEqual({
      Items: [{ Header: 'Permissions-Policy', Override: true, Value: SITE_PERMISSIONS_POLICY }],
    });
    expect(SITE_PERMISSIONS_POLICY).toContain('camera=()');
    expect(SITE_PERMISSIONS_POLICY).toContain('geolocation=()');
    expect(flat((dist().config.DefaultCacheBehavior as Json).ResponseHeadersPolicyId)).toContain('SiteHeaders');
  });

  it('has the outputs of the sync and smoke scripts', () => {
    for (const name of Object.values(SITE_OUTPUTS)) expect(t.Outputs[name], name).toBeDefined();
    expect(flat(t.Outputs[SITE_OUTPUTS.url]?.Value)).toMatch(/SiteDistribution.*DomainName.*"\/"\]\]\}$/);
  });

  it('has no forbidden resource type, and exactly two distributions (admin and site)', () => {
    const types = all.map(([, r]) => r.Type);
    for (const prefix of [
      'AWS::WAF',
      'AWS::Route53',
      'AWS::CertificateManager',
      'AWS::KMS',
      'AWS::SecretsManager',
      'AWS::EC2',
      'AWS::RDS',
      'AWS::CloudFront::Function',
      'AWS::CloudFront::CachePolicy',
      'AWS::CloudFront::RealtimeLogConfig',
    ]) {
      expect(types.filter((x) => x.startsWith(prefix)), prefix).toEqual([]);
    }
    expect(types.filter((x) => x === 'AWS::CloudFront::Distribution')).toHaveLength(2);
  });

  it('leaves the admin page distribution as it was (no caching, its own comment, no error pages)', () => {
    const [, r] = one(ofType('AWS::CloudFront::Distribution').filter(([i]) => i.startsWith('AdminSite')));
    const cfg = r.Properties.DistributionConfig as Json;
    expect((cfg.DefaultCacheBehavior as Json).CachePolicyId).toBe(cloudfront.CachePolicy.CACHING_DISABLED.cachePolicyId);
    expect(cfg.Comment).toBe(`cupmark-${stage}-admin`);
    expect(cfg.CustomErrorResponses).toBeUndefined();
  });

  it('needs only CloudFront actions that CupmarkCfnExecution and CupmarkCfnExecutionExtra allow', () => {
    // Two managed policies on one role since ADR 0094 addendum 4.
    const statements = ['cupmark-cfn-execution-policy.json', 'cupmark-cfn-execution-extra-policy.json'].flatMap(
      (file) =>
        (
          JSON.parse(readFileSync(fileURLToPath(new URL(`../../scripts/aws/${file}`, import.meta.url)), 'utf8')) as {
            Statement: { Effect: string; Action?: string | string[] }[];
          }
        ).Statement,
    );
    const allowed = new Set(
      statements.filter((s) => s.Effect === 'Allow')
        .flatMap((s) => (s.Action === undefined ? [] : [s.Action].flat()))
        .filter((a) => a.startsWith('cloudfront:')),
    );
    expect(allowed.size).toBe(20);
    const needs: Record<string, string[]> = {
      'AWS::CloudFront::Distribution': [
        'CreateDistribution',
        'GetDistribution',
        'GetDistributionConfig',
        'UpdateDistribution',
        'DeleteDistribution',
        'TagResource',
        'UntagResource',
        'ListTagsForResource',
      ],
      'AWS::CloudFront::OriginAccessControl': [
        'CreateOriginAccessControl',
        'GetOriginAccessControl',
        'GetOriginAccessControlConfig',
        'UpdateOriginAccessControl',
        'DeleteOriginAccessControl',
      ],
      'AWS::CloudFront::ResponseHeadersPolicy': [
        'CreateResponseHeadersPolicy',
        'GetResponseHeadersPolicy',
        'GetResponseHeadersPolicyConfig',
        'UpdateResponseHeadersPolicy',
        'DeleteResponseHeadersPolicy',
      ],
    };
    const used = new Set(all.map(([, r]) => r.Type).filter((x) => x.startsWith('AWS::CloudFront::')));
    for (const type of used) {
      expect(Object.keys(needs), type).toContain(type);
      for (const a of needs[type] ?? []) expect(allowed.has(`cloudfront:${a}`), a).toBe(true);
    }
    // The managed cache policy is referenced by id: reading it is allowed, creating one is not.
    expect(allowed.has('cloudfront:GetCachePolicy')).toBe(true);
    expect(allowed.has('cloudfront:CreateCachePolicy')).toBe(false);
  });

  it('shares nothing with the other stage', () => {
    for (const o of STAGES.filter((s) => s !== stage)) expect(flat(t)).not.toContain(`cupmark-${o}-`);
  });
});
