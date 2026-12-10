// The companion site's hosting (ADR 0094, M18-T2): a private S3 bucket behind one CloudFront
// distribution with origin access control, on the default CloudFront domain. Same pattern as the
// admin page (admin-site.ts), with two differences: the pages are cached (the managed
// CachingOptimized policy, which honours the Cache-Control the sync script sets), and the headers
// policy is for a page with no script at all.
//
// No WAF, no custom domain or certificate (prod gets those in M18-T7), no Route 53, no access log
// bucket, no CloudFront function or Lambda@Edge, no cache policy of our own. Every name starts
// with `cupmark-<stage>-site`. The construct uploads no files: `scripts/deploy/site-sync.sh`
// does, from the stack outputs.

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

export interface CupmarkSiteProps {
  readonly stage: StageName;
}

export class CupmarkSite extends Construct {
  public readonly bucket: s3.Bucket;
  public readonly distribution: cloudfront.Distribution;
  public readonly headersPolicy: cloudfront.ResponseHeadersPolicy;
  /** `https://<id>.cloudfront.net/` */
  public readonly siteUrl: string;

  public constructor(scope: Construct, id: string, props: CupmarkSiteProps) {
    super(scope, id);
    const { stage } = props;
    const name = `${NAME_PREFIX}${stage}-site`;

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

    this.siteUrl = `https://${this.distribution.distributionDomainName}/`;

    const out = (outputName: string, value: string, description: string): void => {
      new CfnOutput(this, outputName, { value, description }).overrideLogicalId(outputName);
    };
    out(SITE_OUTPUTS.bucket, this.bucket.bucketName, 'Bucket for the companion site files (scripts/deploy/site-sync.sh uploads to it)');
    out(SITE_OUTPUTS.distributionId, this.distribution.distributionId, 'CloudFront distribution of the companion site');
    out(SITE_OUTPUTS.url, this.siteUrl, 'Address of the companion site on the default CloudFront domain');
  }
}
