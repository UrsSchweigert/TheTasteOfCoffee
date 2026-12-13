// The admin page's hosting (ADR 0048 point 1, M4-T39): a private S3 bucket behind one
// CloudFront distribution with origin access control, on the default CloudFront domain.
// No WAF, no custom domain or certificate, no Route 53, no access log bucket, no function
// or Lambda@Edge. Pay per request; every name starts with `cupmark-<stage>-admin`.
//
// The page calls the regional admin API directly, with CORS. ADR 0048 keeps personal
// data off CloudFront's edges (invariant 6), so the distribution serves only the static
// files and has no behaviour for the API. The cycle (the content security policy needs the
// API's address, the API's CORS needs the distribution's domain) is broken on the policy
// side: `connect-src` names the host wildcard of the regional API Gateway, so the
// distribution does not depend on the API; the API's CORS names exactly this
// distribution's origin (the API may depend on the distribution).
//
// What this construct does not do: upload the page's files. They come from `admin/`
// (M4-T56) with a deploy step that uses the stack outputs (M11-T17); no deploy role is
// added here (ADR 0009).

import { CfnOutput, Duration, RemovalPolicy } from 'aws-cdk-lib';
import * as cloudfront from 'aws-cdk-lib/aws-cloudfront';
import * as origins from 'aws-cdk-lib/aws-cloudfront-origins';
import * as s3 from 'aws-cdk-lib/aws-s3';
import { Construct } from 'constructs';
import { NAME_PREFIX, REGION } from './config.ts';
import type { StageName } from './config.ts';
import { bucketName, privateBucketProps } from './data.ts';
import type { CupmarkData } from './data.ts';

/** Stack output names for the deploy step of the page's files. */
export const ADMIN_SITE_OUTPUTS = {
  bucket: 'AdminSiteBucketName',
  distributionId: 'AdminDistributionId',
  url: 'AdminSiteUrl',
} as const;

/** Every regional API Gateway endpoint (the admin API's id is not known before the API exists). */
export const REGIONAL_API_ORIGIN = `https://*.execute-api.${REGION}.amazonaws.com`;

/** Noncurrent versions of the page's files are kept this long (the bucket is versioned for the stateful guard). */
export const ADMIN_SITE_NONCURRENT_DAYS = 30;

/**
 * The photo bucket's regional endpoint, from its literal name. It is not `bucketRegionalDomainName`:
 * that would make the distribution depend on the bucket while the bucket's CORS rule (M11-T10)
 * names the distribution's origin, a cycle. The bucket name is fixed (account id suffix).
 */
export function photoBucketOrigin(stage: StageName): string {
  return `https://${bucketName(stage, 'photos')}.s3.${REGION}.amazonaws.com`;
}

/** Hosted sign-in origin of the operator pool (the token endpoint the page calls). */
export function operatorHostedOrigin(poolDomainPrefix: string): string {
  return `https://${poolDomainPrefix}.auth.${REGION}.amazoncognito.com`;
}

/**
 * The content security policy. `connect-src` names only this origin, the regional API
 * Gateway host wildcard, the operator pool's sign-in endpoint and the photo bucket's
 * regional endpoint (the presigned upload of M11-T5). No inline script or style, nothing from another origin, a same-origin service
 * worker only.
 */
export function contentSecurityPolicy(cognitoOrigin: string, photoBucketOrigin: string): string {
  return [
    "default-src 'none'",
    "script-src 'self'",
    "style-src 'self'",
    "img-src 'self' data: blob:",
    "font-src 'self'",
    `connect-src 'self' ${REGIONAL_API_ORIGIN} ${cognitoOrigin} ${photoBucketOrigin}`,
    "worker-src 'self'",
    "manifest-src 'self'",
    "base-uri 'none'",
    "form-action 'self'",
    "frame-ancestors 'none'",
  ].join('; ');
}

export interface CupmarkAdminSiteProps {
  readonly stage: StageName;
  readonly data: CupmarkData;
  /** Cognito prefix domain of the operator pool. */
  readonly cognitoDomainPrefix: string;
}

export class CupmarkAdminSite extends Construct {
  public readonly bucket: s3.Bucket;
  public readonly distribution: cloudfront.Distribution;
  public readonly headersPolicy: cloudfront.ResponseHeadersPolicy;
  /** `https://<id>.cloudfront.net/`: where the hosted sign-in sends the page back to. */
  public readonly siteUrl: string;
  /** `https://<id>.cloudfront.net`: the one origin the admin API's CORS allows. */
  public readonly siteOrigin: string;

  public constructor(scope: Construct, id: string, props: CupmarkAdminSiteProps) {
    super(scope, id);
    const { stage } = props;
    const name = `${NAME_PREFIX}${stage}-admin`;

    this.bucket = new s3.Bucket(this, 'Bucket', {
      ...privateBucketProps(),
      bucketName: bucketName(stage, 'admin'),
      removalPolicy: RemovalPolicy.RETAIN,
      lifecycleRules: [
        { id: 'expire-old-page-versions', noncurrentVersionExpiration: Duration.days(ADMIN_SITE_NONCURRENT_DAYS) },
        { id: 'remove-expired-delete-markers', expiredObjectDeleteMarker: true },
      ],
    });

    this.headersPolicy = new cloudfront.ResponseHeadersPolicy(this, 'Headers', {
      responseHeadersPolicyName: `${name}-headers`,
      comment: `Cupmark ${stage} admin page: strict content security policy`,
      securityHeadersBehavior: {
        contentSecurityPolicy: {
          contentSecurityPolicy: contentSecurityPolicy(
            operatorHostedOrigin(props.cognitoDomainPrefix),
            photoBucketOrigin(stage),
          ),
          override: true,
        },
        strictTransportSecurity: { accessControlMaxAge: Duration.days(730), includeSubdomains: true, override: true },
        contentTypeOptions: { override: true },
        frameOptions: { frameOption: cloudfront.HeadersFrameOption.DENY, override: true },
        referrerPolicy: { referrerPolicy: cloudfront.HeadersReferrerPolicy.NO_REFERRER, override: true },
      },
      customHeadersBehavior: {
        customHeaders: [
          { header: 'Permissions-Policy', value: 'geolocation=(self), microphone=(), payment=(), usb=()', override: true },
        ],
      },
    });

    const oac = new cloudfront.S3OriginAccessControl(this, 'Oac', {
      originAccessControlName: `${name}-oac`,
      description: `Cupmark ${stage} admin page bucket`,
    });
    const pageOrigin = origins.S3BucketOrigin.withOriginAccessControl(this.bucket, { originAccessControl: oac });
    this.distribution = new cloudfront.Distribution(this, 'Distribution', {
      comment: name,
      defaultRootObject: 'index.html',
      // The narrowest class: no extra edge locations to pay for.
      // (The default certificate fixes the minimum TLS version; it cannot be set without a custom one.)
      priceClass: cloudfront.PriceClass.PRICE_CLASS_100,
      httpVersion: cloudfront.HttpVersion.HTTP2_AND_3,
      enableLogging: false,
      defaultBehavior: {
        origin: pageOrigin,
        viewerProtocolPolicy: cloudfront.ViewerProtocolPolicy.REDIRECT_TO_HTTPS,
        allowedMethods: cloudfront.AllowedMethods.ALLOW_GET_HEAD,
        // A handful of small files: no caching, so a new page version is live at once.
        cachePolicy: cloudfront.CachePolicy.CACHING_DISABLED,
        responseHeadersPolicy: this.headersPolicy,
        compress: true,
      },
    });

    this.siteOrigin = `https://${this.distribution.distributionDomainName}`;
    this.siteUrl = `${this.siteOrigin}/`;

    const out = (outputName: string, value: string, description: string): void => {
      new CfnOutput(this, outputName, { value, description }).overrideLogicalId(outputName);
    };
    out(ADMIN_SITE_OUTPUTS.bucket, this.bucket.bucketName, 'Bucket for the admin page files (M11-T17 uploads to it)');
    out(ADMIN_SITE_OUTPUTS.distributionId, this.distribution.distributionId, 'CloudFront distribution of the admin page');
    out(ADMIN_SITE_OUTPUTS.url, this.siteUrl, 'Address of the admin page');
  }
}
