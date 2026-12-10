// M18-T7: the owner's apex and `www` names and the existing us-east-1 certificate on the prod
// site distribution (ADR 0094 point 4 and addendum 2). Placeholder values only: a domain under
// example.org and a made-up certificate ARN in the fake test account. The real values reach prod
// only through the `prod` environment secrets SITE_DOMAIN and SITE_CERTIFICATE_ARN.
import { Template } from 'aws-cdk-lib/assertions';
import * as cloudfront from 'aws-cdk-lib/aws-cloudfront';
import * as origins from 'aws-cdk-lib/aws-cloudfront-origins';
import { describe, expect, it } from 'vitest';
import type { CupmarkApp } from '../src/app.ts';
import { checkApp, formatViolations } from '../src/guards.ts';
import type { Violation } from '../src/guards.ts';
import {
  SITE_CERTIFICATE_ARN_CONTEXT_KEY,
  SITE_DOMAIN_CONTEXT_KEY,
  isApexDomain,
  isSiteCertificateArn,
  siteAliases,
} from '../src/site.ts';
import type { CupmarkStack } from '../src/stage.ts';
import { FAKE_ACCOUNT, testApp } from './helpers.ts';

const DOMAIN = 'cupmark-site.example.org';
const CERT_ID = '0f1e2d3c-4b5a-6978-8a9b-0c1d2e3f4a5b';
const ARN = `arn:aws:acm:us-east-1:${FAKE_ACCOUNT}:certificate/${CERT_ID}`;
const OTHER_ACCOUNT = '210987654321';

type Json = Record<string, unknown>;
interface Resource {
  Type: string;
  Properties: Json;
}

const siteContext = (extra: Json = {}): Json => ({
  stage: 'prod',
  [`cupmark:prod:account`]: FAKE_ACCOUNT,
  [SITE_DOMAIN_CONTEXT_KEY]: DOMAIN,
  [SITE_CERTIFICATE_ARN_CONTEXT_KEY]: ARN,
  ...extra,
});

function prodApp(context: Json = siteContext()): CupmarkApp {
  // Template validation off as in violationsAfter: throwaway changes below are incomplete on purpose.
  return testApp({ context: { '@aws-cdk/core:validateAgainstDefaultRules': false, ...context } });
}

function coreOf(app: CupmarkApp, stage: 'dev' | 'prod'): CupmarkStack {
  const s = app.stages.find((x) => x.cupmarkStage === stage);
  if (s === undefined) throw new Error(`${stage} missing`);
  return s.core;
}

function distributions(stack: CupmarkStack): Record<string, Json> {
  const t = Template.fromStack(stack).toJSON() as { Resources: Record<string, Resource> };
  return Object.fromEntries(
    Object.entries(t.Resources)
      .filter(([, r]) => r.Type === 'AWS::CloudFront::Distribution')
      .map(([id, r]) => [id, r.Properties.DistributionConfig as Json]),
  );
}

function siteConfig(stack: CupmarkStack): Json {
  const hit = Object.entries(distributions(stack)).filter(([id]) => id.startsWith('SiteDistribution'));
  expect(hit).toHaveLength(1);
  return hit[0]?.[1] ?? {};
}

function violationsAfterProd(mutate: (core: CupmarkStack) => void, context: Json = siteContext()): Violation[] {
  const app = prodApp(context);
  mutate(coreOf(app, 'prod'));
  return checkApp(app.app);
}

const messages = (v: readonly Violation[]): string => formatViolations(v);

describe('prod site distribution with the owner domain and certificate', () => {
  const app = prodApp();
  const core = coreOf(app, 'prod');
  const t = Template.fromStack(core).toJSON() as { Resources: Record<string, Resource> };

  it('passes every guard', () => {
    expect(messages(checkApp(app.app))).toBe('');
  });

  it('answers the apex and www with the given certificate, SNI only, TLSv1.2_2021', () => {
    const config = siteConfig(core);
    expect(config.Aliases).toEqual([DOMAIN, `www.${DOMAIN}`]);
    expect(config.ViewerCertificate).toEqual({
      AcmCertificateArn: ARN,
      SslSupportMethod: 'sni-only',
      MinimumProtocolVersion: 'TLSv1.2_2021',
    });
    // Everything else of M18-T2 stays as it was.
    expect(config.Comment).toBe('cupmark-prod-site');
    expect(config.PriceClass).toBe('PriceClass_100');
    for (const key of ['WebACLId', 'Logging']) expect(config[key], key).toBeUndefined();
  });

  it('creates no certificate, no Route 53 resource and no lookup', () => {
    const types = Object.values(t.Resources).map((r) => r.Type);
    expect(types.filter((x) => x.startsWith('AWS::CertificateManager') || x.startsWith('AWS::Route53'))).toEqual([]);
    expect(types.filter((x) => x.startsWith('Custom::')).sort()).toEqual(['Custom::CupmarkAppleIdentityProvider']);
    expect(app.app.synth().manifest.missing ?? []).toEqual([]);
  });

  it('leaves the admin page distribution without names or certificate', () => {
    const admin = Object.entries(distributions(core)).filter(([id]) => id.startsWith('AdminSite'));
    expect(admin).toHaveLength(1);
    expect(admin[0]?.[1].Aliases).toBeUndefined();
    expect(admin[0]?.[1].ViewerCertificate).toBeUndefined();
  });

  it('names us-east-1 only in the certificate ARN', () => {
    const text = JSON.stringify(t);
    expect(text.split('us-east-1').length - 1).toBe(1);
    expect(text).toContain(ARN);
  });
});

describe('without the contexts', () => {
  it('the prod synth is unchanged: the default domain only', () => {
    const app = prodApp({ stage: 'prod', 'cupmark:prod:account': FAKE_ACCOUNT });
    const config = siteConfig(coreOf(app, 'prod'));
    expect(config.Aliases).toBeUndefined();
    expect(config.ViewerCertificate).toBeUndefined();
    expect(messages(checkApp(app.app))).toBe('');
  });

  it('an empty string counts as not given (a missing secret in the workflow)', () => {
    const app = prodApp(siteContext({ [SITE_DOMAIN_CONTEXT_KEY]: '', [SITE_CERTIFICATE_ARN_CONTEXT_KEY]: '' }));
    expect(siteConfig(coreOf(app, 'prod')).Aliases).toBeUndefined();
  });
});

describe('the synth fails', () => {
  const fails = (context: Json, message: RegExp): void => {
    let error: unknown;
    try {
      prodApp(context);
    } catch (e) {
      error = e;
    }
    expect(error).toBeInstanceOf(Error);
    const text = (error as Error).message;
    expect(text).toMatch(message);
    // The values are never echoed: they stay out of logs.
    expect(text).not.toContain(DOMAIN);
    expect(text).not.toContain(CERT_ID);
  };

  it('for dev', () => {
    fails(siteContext({ stage: 'dev', 'cupmark:dev:account': FAKE_ACCOUNT }), /for -c stage=prod only; dev never gets a domain/);
  });

  it('for a synth of both stages', () => {
    const context = siteContext();
    delete context.stage;
    fails(context, /for -c stage=prod only/);
  });

  it('when only one of the two is set', () => {
    fails(siteContext({ [SITE_CERTIFICATE_ARN_CONTEXT_KEY]: undefined }), /needs both .* or neither/);
    fails(siteContext({ [SITE_DOMAIN_CONTEXT_KEY]: undefined }), /needs both .* or neither/);
    fails(siteContext({ [SITE_DOMAIN_CONTEXT_KEY]: '' }), /needs both .* or neither/);
  });

  it('for an ARN that is not an ACM certificate of this account in us-east-1', () => {
    for (const bad of [
      ARN.replace('us-east-1', 'eu-central-1'),
      ARN.replace(FAKE_ACCOUNT, OTHER_ACCOUNT),
      ARN.replace(':acm:', ':iam:'),
      ARN.replace('certificate/', 'certificate/x'),
      `${ARN}/`,
      ARN.toUpperCase(),
      `arn:aws:acm:us-east-1:${FAKE_ACCOUNT}:certificate/*`,
    ]) {
      fails(siteContext({ [SITE_CERTIFICATE_ARN_CONTEXT_KEY]: bad }), /must be arn:aws:acm:us-east-1:<the prod account>:certificate\/<uuid>/);
    }
  });

  it('without the prod account', () => {
    fails(siteContext({ 'cupmark:prod:account': undefined }), /needs the prod account/);
  });

  it('for a domain that is not a lower-case apex', () => {
    for (const bad of [`https://${DOMAIN}`, `www.${DOMAIN}`, DOMAIN.toUpperCase(), `${DOMAIN}.`, 'localhost', `${DOMAIN}/x`, `*.${DOMAIN}`]) {
      fails(siteContext({ [SITE_DOMAIN_CONTEXT_KEY]: bad }), /must be a lower-case apex domain/);
    }
  });
});

describe('the shape checks', () => {
  it('accept the placeholders and nothing looser', () => {
    expect(isApexDomain(DOMAIN)).toBe(true);
    expect(isApexDomain('a.b')).toBe(false);
    expect(siteAliases(DOMAIN)).toEqual([DOMAIN, `www.${DOMAIN}`]);
    expect(isSiteCertificateArn(ARN, FAKE_ACCOUNT)).toBe(true);
    expect(isSiteCertificateArn(ARN, OTHER_ACCOUNT)).toBe(false);
    expect(isSiteCertificateArn(ARN, '')).toBe(false);
  });
});

describe('the guard exception is narrow', () => {
  const cfnOf = (d: cloudfront.Distribution): cloudfront.CfnDistribution => d.node.defaultChild as cloudfront.CfnDistribution;
  const site = (core: CupmarkStack): cloudfront.Distribution => {
    const d = core.node.findAll().find((c) => c.node.path === `${core.node.path}/Site/Distribution`);
    if (!(d instanceof cloudfront.Distribution)) throw new Error('site distribution missing');
    return d;
  };
  const admin = (core: CupmarkStack): cloudfront.Distribution => {
    const d = core.node.findAll().find((c) => c.node.path === `${core.node.path}/Admin/Site/Distribution`);
    if (!(d instanceof cloudfront.Distribution)) throw new Error('admin distribution missing');
    return d;
  };
  const fixedFee = (v: readonly Violation[]): string => messages(v.filter((x) => x.guard === 'fixed-fee-property'));

  it('another distribution in prod may not carry names or a certificate', () => {
    const v = violationsAfterProd((core) => {
      cfnOf(admin(core)).addPropertyOverride('DistributionConfig.Aliases', [`admin.${DOMAIN}`]);
      cfnOf(admin(core)).addPropertyOverride('DistributionConfig.ViewerCertificate', {
        AcmCertificateArn: ARN,
        SslSupportMethod: 'sni-only',
        MinimumProtocolVersion: 'TLSv1.2_2021',
      });
    });
    expect(fixedFee(v)).toMatch(/AdminSiteDistribution.*Aliases/);
    expect(fixedFee(v)).toMatch(/AdminSiteDistribution.*ViewerCertificate/);
    expect(fixedFee(v)).not.toMatch(/ SiteDistribution/);
  });

  it('the dev site distribution may not carry them, even with the right shapes', () => {
    const app = prodApp({ stage: 'dev', 'cupmark:dev:account': FAKE_ACCOUNT });
    const core = coreOf(app, 'dev');
    cfnOf(site(core)).addPropertyOverride('DistributionConfig.Aliases', siteAliases(DOMAIN));
    cfnOf(site(core)).addPropertyOverride('DistributionConfig.ViewerCertificate', {
      AcmCertificateArn: ARN,
      SslSupportMethod: 'sni-only',
      MinimumProtocolVersion: 'TLSv1.2_2021',
    });
    const v = checkApp(app.app);
    expect(fixedFee(v)).toMatch(/SiteDistribution.*Aliases/);
    expect(fixedFee(v)).toMatch(/SiteDistribution.*ViewerCertificate/);
    expect(messages(v.filter((x) => x.guard === 'region'))).toContain('us-east-1');
  });

  for (const [label, path, value] of [
    ['a third name', 'DistributionConfig.Aliases', [...siteAliases(DOMAIN), `shop.${DOMAIN}`]],
    ['only the www name', 'DistributionConfig.Aliases', [`www.${DOMAIN}`]],
    ['a certificate of another account', 'DistributionConfig.ViewerCertificate.AcmCertificateArn', ARN.replace(FAKE_ACCOUNT, OTHER_ACCOUNT)],
    ['an older TLS minimum', 'DistributionConfig.ViewerCertificate.MinimumProtocolVersion', 'TLSv1'],
    ['a dedicated IP (fixed fee)', 'DistributionConfig.ViewerCertificate.SslSupportMethod', 'vip'],
    ['an extra certificate setting', 'DistributionConfig.ViewerCertificate.CloudFrontDefaultCertificate', false],
  ] as const) {
    it(`the prod site distribution fails with ${label}`, () => {
      const v = violationsAfterProd((core) => {
        cfnOf(site(core)).addPropertyOverride(path, value);
      });
      expect(fixedFee(v)).toMatch(/SiteDistribution/);
      // Without the exception the certificate ARN's region is a finding too.
      expect(messages(v.filter((x) => x.guard === 'region'))).toContain('us-east-1');
    });
  }

  it('a second distribution with the same comment voids the exception', () => {
    const v = violationsAfterProd((core) => {
      new cloudfront.Distribution(core, 'Twin', {
        comment: 'cupmark-prod-site',
        defaultBehavior: { origin: new origins.HttpOrigin('origin.example.org') },
      });
    });
    expect(fixedFee(v)).toMatch(/SiteDistribution.*Aliases/);
  });

  it('us-east-1 elsewhere in the prod template is still a finding', () => {
    const v = violationsAfterProd((core) => {
      core.templateOptions.description = 'mentions us-east-1';
    });
    expect(messages(v.filter((x) => x.guard === 'region'))).toContain('us-east-1');
    expect(fixedFee(v)).toBe('');
  });
});
