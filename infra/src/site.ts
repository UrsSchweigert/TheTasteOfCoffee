// The companion site's hosting (ADR 0094, M18-T2): a private S3 bucket behind one CloudFront
// distribution with origin access control, on the default CloudFront domain. Same pattern as the
// admin page (admin-site.ts), with two differences: the pages are cached (the managed
// CachingOptimized policy, which honours the Cache-Control the sync script sets), and the headers
// policy is for a page with no script at all.
//
// No WAF, no Route 53, no access log bucket, no CloudFront function or Lambda@Edge, no cache
// policy of our own. Every name starts with `cupmark-<stage>-site`. The construct uploads no
// files: `scripts/deploy/site-sync.sh` does, from the stack outputs.
//
// Prod only (M18-T7, ADR 0094 point 4 and addendum 2): with the contexts `cupmark:siteDomain` and
// `cupmark:siteCertificateArn` (from the `prod` environment secrets SITE_DOMAIN and
// SITE_CERTIFICATE_ARN, never written in the repo), the distribution also answers the apex and
// `www` names, with the certificate the owner created by hand in us-east-1, attached by ARN
// (SNI only, TLSv1.2_2021). No ACM resource, no `Certificate.fromCertificateArn` (an imported
// resource), no lookup: the two values are written into the distribution's L1 properties. The
// guards in guards.ts allow exactly this on exactly this distribution.

import { CfnOutput, Duration, RemovalPolicy } from 'aws-cdk-lib';
import * as cloudfront from 'aws-cdk-lib/aws-cloudfront';
import * as origins from 'aws-cdk-lib/aws-cloudfront-origins';
import * as s3 from 'aws-cdk-lib/aws-s3';
import { Construct } from 'constructs';
import { NAME_PREFIX } from './config.ts';
import type { StageName } from './config.ts';
import { bucketName, privateBucketProps } from './data.ts';

/** Stack output names for the sync script and the smoke check. */
export const SITE_OUTPUTS = {
  bucket: 'SiteBucketName',
  distributionId: 'SiteDistributionId',
  url: 'SiteUrl',
} as const;

/** Noncurrent versions of the site's files are kept this long (the bucket is versioned for the stateful guard). */
export const SITE_NONCURRENT_DAYS = 30;

/** HSTS: two years, without includeSubDomains and without preload (other subdomains are not this repo's; ADR 0094 point 3). */
export const SITE_HSTS_SECONDS = 63072000;

/** The site has no script, form, font or image from anywhere but itself (`scripts/site.test.mjs` keeps it so). */
export const SITE_CONTENT_SECURITY_POLICY = [
  "default-src 'none'",
  "style-src 'self'",
  "img-src 'self'",
  "font-src 'self'",
  "base-uri 'none'",
  "form-action 'none'",
  "frame-ancestors 'none'",
].join('; ');

/** Every browser feature the site does not need, switched off. */
export const SITE_PERMISSIONS_POLICY = [
  'accelerometer=()',
  'autoplay=()',
  'camera=()',
  'display-capture=()',
  'geolocation=()',
  'gyroscope=()',
  'magnetometer=()',
  'microphone=()',
  'midi=()',
  'payment=()',
  'publickey-credentials-get=()',
  'usb=()',
  'xr-spatial-tracking=()',
].join(', ');

/** Context keys of the prod site's names and certificate (M18-T7). Both or neither; prod only. */
export const SITE_DOMAIN_CONTEXT_KEY = 'cupmark:siteDomain';
export const SITE_CERTIFICATE_ARN_CONTEXT_KEY = 'cupmark:siteCertificateArn';

/** The distribution's comment, by which the guards find the one distribution that may carry the names. */
export function siteDistributionComment(stage: StageName): string {
  return `${NAME_PREFIX}${stage}-site`;
}

/** Only the stage that may carry the owner's names and certificate. */
export const SITE_CUSTOM_DOMAIN_STAGE: StageName = 'prod';
/** Viewer certificate settings of the prod site (ADR 0094 point 4). */
export const SITE_SSL_SUPPORT_METHOD = 'sni-only';
export const SITE_MINIMUM_PROTOCOL_VERSION = 'TLSv1.2_2021';
/** CloudFront takes ACM certificates only from us-east-1 (ADR 0094 addendum, the one exception to invariant 6). */
export const SITE_CERTIFICATE_REGION = 'us-east-1';

/**
 * An apex domain: lower-case labels, at least two, a letter-only top-level label, not starting
 * with `www.` (the `www` name is added by the construct).
 */
const APEX_DOMAIN = /^(?=.{4,253}$)(?!www\.)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/;

export function isApexDomain(value: unknown): value is string {
  return typeof value === 'string' && APEX_DOMAIN.test(value);
}

/** `arn:aws:acm:us-east-1:<account>:certificate/<uuid>`, for exactly that account. */
export function isSiteCertificateArn(value: unknown, account: string): value is string {
  if (typeof value !== 'string' || !/^\d{12}$/.test(account)) return false;
  return new RegExp(
    `^arn:aws:acm:${SITE_CERTIFICATE_REGION}:${account}:certificate/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$`,
  ).test(value);
}

/** The two names the prod distribution answers: the apex and `www`. */
export function siteAliases(domainName: string): string[] {
  return [domainName, `www.${domainName}`];
}

export interface SiteCustomDomain {
  /** The apex; `www.` is added. Never written in the repo (GitHub environment secret SITE_DOMAIN). */
  readonly domainName: string;
  /** The owner's certificate in us-east-1 (GitHub environment secret SITE_CERTIFICATE_ARN). */
  readonly certificateArn: string;
}

export interface CupmarkSiteProps {
  readonly stage: StageName;
  /** Prod only (M18-T7): the apex and `www` names and the existing certificate. */
  readonly customDomain?: SiteCustomDomain | undefined;
}

export class CupmarkSite extends Construct {
  public readonly bucket: s3.Bucket;
  public readonly distribution: cloudfront.Distribution;
  public readonly headersPolicy: cloudfront.ResponseHeadersPolicy;
  /** `https://<id>.cloudfront.net/` */
  public readonly siteUrl: string;

  public constructor(scope: Construct, id: string, props: CupmarkSiteProps) {
    super(scope, id);
    const { stage, customDomain } = props;
    const name = siteDistributionComment(stage);
    if (customDomain !== undefined && stage !== SITE_CUSTOM_DOMAIN_STAGE) {
      throw new Error(`The site's domain and certificate are for ${SITE_CUSTOM_DOMAIN_STAGE} only, not ${stage}`);
    }

    this.bucket = new s3.Bucket(this, 'Bucket', {
      ...privateBucketProps(),
      bucketName: bucketName(stage, 'site'),
      removalPolicy: RemovalPolicy.RETAIN,
      lifecycleRules: [
        { id: 'expire-old-site-versions', noncurrentVersionExpiration: Duration.days(SITE_NONCURRENT_DAYS) },
        { id: 'remove-expired-delete-markers', expiredObjectDeleteMarker: true },
      ],
    });

    this.headersPolicy = new cloudfront.ResponseHeadersPolicy(this, 'Headers', {
      responseHeadersPolicyName: `${name}-headers`,
      comment: `Cupmark ${stage} companion site: strict content security policy, no script`,
      securityHeadersBehavior: {
        contentSecurityPolicy: { contentSecurityPolicy: SITE_CONTENT_SECURITY_POLICY, override: true },
        strictTransportSecurity: {
          accessControlMaxAge: Duration.seconds(SITE_HSTS_SECONDS),
          includeSubdomains: false,
          preload: false,
          override: true,
        },
        contentTypeOptions: { override: true },
        frameOptions: { frameOption: cloudfront.HeadersFrameOption.DENY, override: true },
        referrerPolicy: { referrerPolicy: cloudfront.HeadersReferrerPolicy.NO_REFERRER, override: true },
      },
      customHeadersBehavior: {
        customHeaders: [{ header: 'Permissions-Policy', value: SITE_PERMISSIONS_POLICY, override: true }],
      },
    });

    const oac = new cloudfront.S3OriginAccessControl(this, 'Oac', {
      originAccessControlName: `${name}-oac`,
      description: `Cupmark ${stage} companion site bucket`,
    });
    const origin = origins.S3BucketOrigin.withOriginAccessControl(this.bucket, { originAccessControl: oac });
    this.distribution = new cloudfront.Distribution(this, 'Distribution', {
      comment: name,
      defaultRootObject: 'index.html',
      priceClass: cloudfront.PriceClass.PRICE_CLASS_100,
      httpVersion: cloudfront.HttpVersion.HTTP2_AND_3,
      enableLogging: false,
      defaultBehavior: {
        origin,
        viewerProtocolPolicy: cloudfront.ViewerProtocolPolicy.REDIRECT_TO_HTTPS,
        allowedMethods: cloudfront.AllowedMethods.ALLOW_GET_HEAD,
        // The AWS managed policy: no cache policy of our own (CreateCachePolicy is not in the guardrail).
        cachePolicy: cloudfront.CachePolicy.CACHING_OPTIMIZED,
        responseHeadersPolicy: this.headersPolicy,
        compress: true,
      },
      // A private bucket answers 403 for a missing key: show it as 404, with the English page as the body.
      errorResponses: [403, 404].map((httpStatus) => ({
        httpStatus,
        responseHttpStatus: 404,
        responsePagePath: '/index.html',
        ttl: Duration.seconds(60),
      })),
    });

    if (customDomain !== undefined) {
      // L1 properties, not the L2 `certificate` prop: that would need an imported certificate
      // resource (Certificate.fromCertificateArn), which the import guard forbids.
      const cfn = this.distribution.node.defaultChild as cloudfront.CfnDistribution;
      cfn.addPropertyOverride('DistributionConfig.Aliases', siteAliases(customDomain.domainName));
      cfn.addPropertyOverride('DistributionConfig.ViewerCertificate', {
        AcmCertificateArn: customDomain.certificateArn,
        SslSupportMethod: SITE_SSL_SUPPORT_METHOD,
        MinimumProtocolVersion: SITE_MINIMUM_PROTOCOL_VERSION,
      });
    }

    this.siteUrl = `https://${this.distribution.distributionDomainName}/`;

    const out = (outputName: string, value: string, description: string): void => {
      new CfnOutput(this, outputName, { value, description }).overrideLogicalId(outputName);
    };
    out(SITE_OUTPUTS.bucket, this.bucket.bucketName, 'Bucket for the companion site files (scripts/deploy/site-sync.sh uploads to it)');
    out(SITE_OUTPUTS.distributionId, this.distribution.distributionId, 'CloudFront distribution of the companion site');
    out(SITE_OUTPUTS.url, this.siteUrl, 'Address of the companion site on the default CloudFront domain');
  }
}
