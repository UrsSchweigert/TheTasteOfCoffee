// M4-T39: the admin page's hosting (S3 + CloudFront on the default domain).
import { CfnResource } from 'aws-cdk-lib';
import { Fn } from 'aws-cdk-lib';
import type { Stack } from 'aws-cdk-lib';
import { Template } from 'aws-cdk-lib/assertions';
import * as cloudfront from 'aws-cdk-lib/aws-cloudfront';
import { describe, expect, it } from 'vitest';
import { ADMIN_SITE_OUTPUTS, REGIONAL_API_ORIGIN, contentSecurityPolicy } from '../src/admin-site.ts';
import { STAGES } from '../src/config.ts';
import type { StageName } from '../src/config.ts';
import { checkApp, formatViolations } from '../src/guards.ts';
import { testApp, violationsAfter } from './helpers.ts';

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
  const { stages } = testApp({ context: { stage } });
  const s = stages[0];
  if (s === undefined) throw new Error(`stage ${stage} missing`);
  return Template.fromStack(s.core).toJSON() as Tpl;
}

const flat = (v: unknown): string => JSON.stringify(v);

describe.each(STAGES)('stage %s', (stage) => {
  const t = templateJson(stage);
  const all = Object.entries(t.Resources);
  const ofType = (type: string): [string, Resource][] => all.filter(([, r]) => r.Type === type);
  const only = (type: string): [string, Resource] => {
    // The companion site (M18-T2) has its own CloudFront resources; this file is about the admin page.
    const hit = ofType(type).filter(([id]) => !id.startsWith('Site'));
    expect(hit, type).toHaveLength(1);
    const first = hit[0];
    if (first === undefined) throw new Error('missing');
    return first;
  };
  const bucket = (): [string, Resource] => {
    const hit = ofType('AWS::S3::Bucket').filter(([id]) => id.startsWith('AdminSite'));
    expect(hit).toHaveLength(1);
    const first = hit[0];
    if (first === undefined) throw new Error('missing');
    return first;
  };
  const dist = (): { config: Json; id: string } => {
    const [id, r] = only('AWS::CloudFront::Distribution');
    return { id, config: r.Properties.DistributionConfig as Json };
  };

  it('passes every guard', () => {
    expect(formatViolations(checkApp(testApp({ context: { stage } }).app))).toBe('');
  });

  describe('the bucket', () => {
    it('is private, versioned, encrypted, TLS only, retained and named cupmark-<stage>-admin-<account>', () => {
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
      expect(flat(b.Properties.BucketName)).toContain(`cupmark-${stage}-admin-`);
      const policy = ofType('AWS::S3::BucketPolicy').find(([, p]) => flat(p.Properties.Bucket).includes(id));
      const statements = (policy?.[1].Properties.PolicyDocument as { Statement: Json[] }).Statement;
      expect(statements.some((s) => s.Effect === 'Deny' && flat(s.Condition).includes('SecureTransport'))).toBe(true);
    });

    it('lets only the CloudFront service read objects, and only for this distribution', () => {
      const [id] = bucket();
      const policy = ofType('AWS::S3::BucketPolicy').find(([, p]) => flat(p.Properties.Bucket).includes(id));
      const statements = (policy?.[1].Properties.PolicyDocument as { Statement: Json[] }).Statement;
      const allows = statements.filter((s) => s.Effect === 'Allow');
      expect(allows).toHaveLength(1);
      expect(allows[0]?.Principal).toEqual({ Service: 'cloudfront.amazonaws.com' });
      expect(allows[0]?.Action).toBe('s3:GetObject');
      expect(flat(allows[0]?.Condition)).toContain(dist().id);
    });
  });

  describe('the distribution', () => {
    it('uses the default domain: no WAF, no alias, no custom certificate, no log bucket, no function', () => {
      const { config } = dist();
      for (const key of ['WebACLId', 'Aliases', 'ViewerCertificate', 'Logging']) expect(config[key], key).toBeUndefined();
      expect(flat(config)).not.toMatch(/FunctionAssociations|LambdaFunctionAssociations|OriginShield/);
      expect(config.PriceClass).toBe('PriceClass_100');
      expect(config.DefaultRootObject).toBe('index.html');
    });

    it('reads the bucket through origin access control, with no origin access identity', () => {
      const { config } = dist();
      const origins = config.Origins as Json[];
      const s3 = origins.find((o) => o.S3OriginConfig !== undefined);
      expect(s3?.OriginAccessControlId).toBeDefined();
      expect((s3?.S3OriginConfig as Json).OriginAccessIdentity).toBe('');
      const [oacId, oac] = only('AWS::CloudFront::OriginAccessControl');
      expect(flat(s3?.OriginAccessControlId)).toContain(oacId);
      expect((oac.Properties.OriginAccessControlConfig as Json).Name).toBe(`cupmark-${stage}-admin-oac`);
    });

    it('serves only https, with a single behaviour and one origin (the bucket): nothing of the API passes CloudFront', () => {
      const { config } = dist();
      const def = config.DefaultCacheBehavior as Json;
      expect(def.ViewerProtocolPolicy).toBe('redirect-to-https');
      expect(def.AllowedMethods).toEqual(['GET', 'HEAD']);
      expect(def.CachePolicyId).toBe(cloudfront.CachePolicy.CACHING_DISABLED.cachePolicyId);
      expect(config.CacheBehaviors).toBeUndefined();
      const origins = config.Origins as Json[];
      expect(origins).toHaveLength(1);
      expect(origins[0]?.S3OriginConfig).toBeDefined();
      expect(origins[0]?.CustomOriginConfig).toBeUndefined();
      expect(flat(config)).not.toContain('AdminHttpApi');
    });

    it('does not depend on the admin API (the content security policy uses the host wildcard)', () => {
      expect(flat(t.Resources[dist().id])).not.toContain('AdminHttpApi');
    });

    it('lets the admin API answer CORS for exactly the distribution origin: no wildcard, no other origin', () => {
      const apis = ofType('AWS::ApiGatewayV2::Api').filter(([, r]) => String(r.Properties.Name).endsWith('-admin-api'));
      expect(apis).toHaveLength(1);
      const cors = apis[0]?.[1].Properties.CorsConfiguration as Json;
      const origins = cors.AllowOrigins as unknown[];
      expect(origins).toHaveLength(1);
      expect(flat(origins[0])).toContain(dist().id);
      expect(flat(origins[0])).toContain('https://');
      expect(flat(origins[0])).not.toMatch(/\*|\/"\]\]\}$/);
      expect(cors.AllowMethods).toEqual(['GET', 'POST', 'PUT', 'DELETE', 'OPTIONS']);
      expect(cors.AllowCredentials).toBeUndefined();
      expect(flat(cors)).not.toContain('"*"');
    });
  });

  describe('the response headers policy', () => {
    const [, policy] = only('AWS::CloudFront::ResponseHeadersPolicy');
    const config = policy.Properties.ResponseHeadersPolicyConfig as Json;
    const security = config.SecurityHeadersConfig as Json;
    const csp = flat((security.ContentSecurityPolicy as Json).ContentSecurityPolicy);

    it('is named cupmark-<stage>-admin-headers and attached to the behaviour', () => {
      expect(config.Name).toBe(`cupmark-${stage}-admin-headers`);
      const { config: dc } = dist();
      expect(flat((dc.DefaultCacheBehavior as Json).ResponseHeadersPolicyId)).toContain('AdminSiteHeaders');
    });

    it('allows script and style only from the same origin: no inline code, nothing from elsewhere', () => {
      expect(csp).toContain("default-src 'none'");
      expect(csp).toContain("script-src 'self';");
      expect(csp).toContain("style-src 'self';");
      expect(csp).not.toMatch(/unsafe-inline|unsafe-eval/);
      expect(csp).toContain("frame-ancestors 'none'");
      expect(csp).toContain("base-uri 'none'");
    });

    it('sends exactly this Permissions-Policy: the position for the page itself (M11-T34), everything else as before', () => {
      expect(config.CustomHeadersConfig).toEqual({
        Items: [{ Header: 'Permissions-Policy', Override: true, Value: 'geolocation=(self), microphone=(), payment=(), usb=()' }],
      });
    });

    it('keeps the CSP string exactly as before (the position call is same-origin: no change)', () => {
      const parts = ((security.ContentSecurityPolicy as Json).ContentSecurityPolicy as { 'Fn::Join': [string, unknown[]] })['Fn::Join'][1];
      const text = parts.map((x) => (typeof x === 'string' ? x : '<account>')).join('');
      expect(text).toBe(
        `default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' data: blob:; font-src 'self'; connect-src 'self' https://*.execute-api.eu-central-1.amazonaws.com https://cupmark-${stage}-operator.auth.eu-central-1.amazoncognito.com https://cupmark-${stage}-photos-<account>.s3.eu-central-1.amazonaws.com; worker-src 'self'; manifest-src 'self'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'`,
      );
    });

    it('names in connect-src only this origin, the regional API host wildcard, the operator pool endpoint and the photo bucket regional endpoint', () => {
      const parts = ((security.ContentSecurityPolicy as Json).ContentSecurityPolicy as { 'Fn::Join': [string, unknown[]] })['Fn::Join'][1];
      const text = parts.map((x) => (typeof x === 'string' ? x : '<photo-bucket-domain>')).join('');
      const connect = /connect-src ([^;]*);/.exec(text);
      expect(connect?.[1]).toBeDefined();
      const sources = (connect?.[1] ?? '').split(' ');
      expect(sources[0]).toBe("'self'");
      expect(sources[1]).toBe('https://*.execute-api.eu-central-1.amazonaws.com');
      expect(sources[2]).toBe(`https://cupmark-${stage}-operator.auth.eu-central-1.amazoncognito.com`);
      expect(sources[3]).toBe(`https://cupmark-${stage}-photos-<photo-bucket-domain>.s3.eu-central-1.amazonaws.com`);
      expect(sources).toHaveLength(4);
      // From the literal bucket name and the account id, not the bucket's attribute: the bucket's CORS rule
      // names the distribution, so the distribution must not depend on the bucket (no cycle).
      expect(flat(security.ContentSecurityPolicy)).toContain('AWS::AccountId');
      expect(flat(security.ContentSecurityPolicy)).not.toContain('RegionalDomainName');
      expect(flat(security.ContentSecurityPolicy)).not.toContain('DataPhotoBucket');
    });

    it("allows a same-origin service worker (worker-src 'self')", () => {
      expect(csp).toContain("worker-src 'self'");
    });

    it('sets HSTS, no-sniff, frame deny and no referrer', () => {
      expect((security.StrictTransportSecurity as Json).AccessControlMaxAgeSec).toBeGreaterThanOrEqual(31536000);
      expect(security.ContentTypeOptions).toBeDefined();
      expect((security.FrameOptions as Json).FrameOption).toBe('DENY');
      expect((security.ReferrerPolicy as Json).ReferrerPolicy).toBe('no-referrer');
    });
  });

  describe('the sign-in client', () => {
    it("returns to the page's own address, not the placeholder", () => {
      const client = ofType('AWS::Cognito::UserPoolClient').find(([, r]) => String(r.Properties.ClientName).endsWith('-operator-web'));
      expect(client).toBeDefined();
      const props: Json = client?.[1].Properties ?? {};
      for (const key of ['CallbackURLs', 'LogoutURLs']) {
        const urls = props[key] as unknown[];
        expect(urls).toHaveLength(1);
        const text = flat(urls[0]);
        expect(text).toContain('AdminSiteDistribution');
        expect(text).toContain('DomainName');
        expect(text).toMatch(/"\/"\]\]\}$/);
        expect(text).not.toContain('localhost');
      }
    });
  });

  describe('the whole stack', () => {
    it('adds exactly one distribution, one origin access control and one response headers policy; no WAF, certificate, Route 53 or CloudFront function', () => {
      const types = all.map(([, r]) => r.Type);
      // Two of each since M18-T2: the admin page's and the companion site's (site.test.ts).
      expect(types.filter((x) => x.startsWith('AWS::CloudFront')).sort()).toEqual([
        'AWS::CloudFront::Distribution',
        'AWS::CloudFront::Distribution',
        'AWS::CloudFront::OriginAccessControl',
        'AWS::CloudFront::OriginAccessControl',
        'AWS::CloudFront::ResponseHeadersPolicy',
        'AWS::CloudFront::ResponseHeadersPolicy',
      ]);
      for (const prefix of ['AWS::WAF', 'AWS::Route53', 'AWS::CertificateManager', 'AWS::KMS', 'AWS::SecretsManager', 'AWS::EC2', 'AWS::RDS']) {
        expect(types.filter((x) => x.startsWith(prefix)), prefix).toEqual([]);
      }
    });

    it('names and tags the hosting with the cupmark- prefix and project=cupmark', () => {
      const { config, id } = dist();
      expect(config.Comment).toBe(`cupmark-${stage}-admin`);
      expect(id).toContain('AdminSite');
      const tags = t.Resources[id]?.Properties.Tags as { Key: string; Value: string }[];
      expect(tags).toContainEqual({ Key: 'project', Value: 'cupmark' });
      const [, b] = bucket();
      expect(b.Properties.Tags).toContainEqual({ Key: 'project', Value: 'cupmark' });
    });

    it('has outputs for the deploy step: bucket, distribution id and page address', () => {
      for (const name of Object.values(ADMIN_SITE_OUTPUTS)) expect(t.Outputs[name], name).toBeDefined();
      expect(flat(t.Outputs[ADMIN_SITE_OUTPUTS.url]?.Value)).toMatch(/AdminSiteDistribution.*DomainName.*"\/"\]\]\}$/);
    });

    it('shares nothing with the other stage', () => {
      const other = STAGES.filter((s) => s !== stage);
      for (const o of other) expect(flat(t)).not.toContain(`cupmark-${o}-`);
    });
  });
});

describe('contentSecurityPolicy', () => {
  it('lists only self, the regional API host wildcard and the two sources it is given', () => {
    const csp = contentSecurityPolicy('https://a.example', 'https://b.example');
    expect(csp).toContain(`connect-src 'self' ${REGIONAL_API_ORIGIN} https://a.example https://b.example;`);
    expect(csp).not.toContain('https://*.amazonaws.com');
  });
});

describe('the guards around the hosting', () => {
  const dummyDistribution = (stack: Stack, extra: Json): CfnResource =>
    new CfnResource(stack, 'ExtraDistribution', { type: 'AWS::CloudFront::Distribution', properties: { DistributionConfig: { Enabled: true, ...extra } } });
  const messages = (v: { message: string }[]): string => v.map((x) => x.message).join('\n');

  it('rejects a web ACL, an alias, a custom certificate, a log bucket and a function association', () => {
    const v = violationsAfter((stack) => {
      dummyDistribution(stack, {
        WebACLId: 'x',
        Aliases: ['a.example'],
        ViewerCertificate: { AcmCertificateArn: 'arn' },
        Logging: { Bucket: 'b' },
        DefaultCacheBehavior: { FunctionAssociations: [{ EventType: 'viewer-request' }] },
      });
    });
    const text = messages(v);
    for (const word of ['WebACLId', 'Aliases', 'ViewerCertificate', 'Logging', 'function or Lambda@Edge']) expect(text).toContain(word);
  });

  it('still rejects the other CloudFront types', () => {
    for (const type of ['AWS::CloudFront::Function', 'AWS::CloudFront::KeyValueStore', 'AWS::CloudFront::CachePolicy', 'AWS::CloudFront::VpcOrigin']) {
      const v = violationsAfter((stack) => {
        new CfnResource(stack, 'Bad', { type });
      });
      expect(messages(v), type).toMatch(/is forbidden: CloudFront/);
    }
  });

  it('rejects a function association on a cache behaviour and an enabled origin shield', () => {
    const text = messages(
      violationsAfter((stack) => {
        dummyDistribution(stack, {
          DefaultCacheBehavior: {},
          CacheBehaviors: [{ PathPattern: '/x', LambdaFunctionAssociations: [{ EventType: 'origin-request' }] }],
          Origins: [{ OriginShield: { Enabled: true } }],
        });
      }),
    );
    expect(text).toContain('function or Lambda@Edge');
    expect(text).toContain('OriginShield');
    const shield = messages(
      violationsAfter((stack) => {
        dummyDistribution(stack, { Origins: [{ OriginShield: { Enabled: true } }] });
      }),
    );
    expect(shield).toContain('OriginShield');
    const fn = messages(
      violationsAfter((stack) => {
        dummyDistribution(stack, { CacheBehaviors: [{ FunctionAssociations: [{ EventType: 'viewer-request' }] }] });
      }),
    );
    expect(fn).toContain('function or Lambda@Edge');
  });

  it('rejects a bucket policy that allows anything but the CloudFront read of this bucket for a distribution of the template', () => {
    const bad = (make: (refs: { bucket: CfnResource; other: CfnResource; dist: CfnResource }) => Json, ownBucket = true): string =>
      messages(
        violationsAfter((stack) => {
          const bucket = new CfnResource(stack, 'PolBucket', { type: 'AWS::S3::Bucket' });
          const other = new CfnResource(stack, 'OtherBucket', { type: 'AWS::S3::Bucket' });
          const dist = new CfnResource(stack, 'PolDist', { type: 'AWS::CloudFront::Distribution', properties: { DistributionConfig: { Enabled: true } } });
          new CfnResource(stack, 'BadPolicy', {
            type: 'AWS::S3::BucketPolicy',
            properties: { Bucket: (ownBucket ? bucket : other).ref, PolicyDocument: { Version: '2012-10-17', Statement: [make({ bucket, other, dist })] } },
          });
        }),
      );
    const ok = (r: { bucket: CfnResource; dist: CfnResource }): Json => ({
      Effect: 'Allow',
      Principal: { Service: 'cloudfront.amazonaws.com' },
      Action: 's3:GetObject',
      Resource: Fn.join('', [r.bucket.getAtt('Arn').toString(), '/*']),
      Condition: { StringEquals: { 'AWS:SourceArn': Fn.join('', ['arn:aws:cloudfront::1:distribution/', r.dist.ref]) } },
    });
    const refuse = 'a bucket policy may only';
    expect(bad(ok)).not.toContain(refuse);
    expect(bad((r) => ({ ...ok(r), Principal: '*' }))).toContain(refuse);
    expect(bad((r) => ({ ...ok(r), Principal: { Service: 'lambda.amazonaws.com' } }))).toContain(refuse);
    expect(bad((r) => ({ ...ok(r), Action: 's3:*' }))).toContain(refuse);
    expect(bad((r) => ({ ...ok(r), Action: ['s3:GetObject', 's3:PutObject'] }))).toContain(refuse);
    expect(
      bad((r) => {
        const rest: Json = { ...ok(r) };
        delete rest.Condition;
        return rest;
      }),
    ).toContain(refuse);
    // Another bucket's objects, or this bucket's objects under the wrong key shape.
    expect(bad((r) => ({ ...ok(r), Resource: Fn.join('', [r.other.getAtt('Arn').toString(), '/*']) }))).toContain(refuse);
    expect(bad(ok, false)).toContain(refuse);
    // A distribution that is not in this template.
    expect(bad((r) => ({ ...ok(r), Condition: { StringEquals: { 'AWS:SourceArn': 'arn:aws:cloudfront::1:distribution/E1' } } }))).toContain(refuse);
    // A resource of another type is not a distribution.
    expect(bad((r) => ({ ...ok(r), Condition: { StringEquals: { 'AWS:SourceArn': r.other.ref } } }))).toContain(refuse);
  });
});
