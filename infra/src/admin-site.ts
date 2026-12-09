// The admin page's hosting (ADR 0048 point 1, M4-T39): a private S3 bucket behind one
// CloudFront distribution with origin access control, on the default CloudFront domain.
// No WAF, no custom domain or certificate, no Route 53, no access log bucket, no function
// or Lambda@Edge. Pay per request; every name starts with `cupmark-<stage>-admin`.
//
// One origin for the page and the API. The distribution has a second behaviour for
// `/admin/*` that forwards to the admin HTTP API (M4-T38), so the page calls the API on
// its own origin. That is why there is no CORS configuration: the browser never makes a
// cross-origin call to the API, and the API's own address answers 401 without a token.
// The alternative (the page calling the API address directly, CORS naming the
// distribution's domain, the content security policy naming the API address) is a cycle
// in CloudFormation: the policy needs the API address, the API needs the distribution's
// domain. Forwarding removes the cycle and the CORS rule together.
//
// What this construct does not do: upload the page's files. They come from `admin/`
// (M4-T56) with a deploy step that uses the stack outputs (M11-T17); no deploy role is
// added here (ADR 0009).

import { CfnOutput, Duration, Fn, RemovalPolicy } from 'aws-cdk-lib';
import type * as apigwv2 from 'aws-cdk-lib/aws-apigatewayv2';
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

/** The path the distribution forwards to the admin API. */
export const ADMIN_API_PATH_PATTERN = '/admin/*';

/** Noncurrent versions of the page's files are kept this long (the bucket is versioned for the stateful guard). */
export const ADMIN_SITE_NONCURRENT_DAYS = 30;

/** Hosted sign-in origin of the operator pool (the token endpoint the page calls). */
export function operatorHostedOrigin(poolDomainPrefix: string): string {
  return `https://${poolDomainPrefix}.auth.${REGION}.amazoncognito.com`;
}

/**
 * The content security policy. `connect-src` names only this origin, the operator pool's
 * sign-in endpoint and the photo bucket's regional endpoint (the presigned upload of
 * M11-T5). No inline script or style, nothing from another origin, a same-origin service
 * worker only.
 */
export function contentSecurityPolicy(cognitoOrigin: string, photoBucketOrigin: string): string {
  return [
    "default-src 'none'",
    "script-src 'self'",
    "style-src 'self'",
    "img-src 'self' data: blob:",
    "font-src 'self'",
    `connect-src 'self' ${cognitoOrigin} ${photoBucketOrigin}`,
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
  readonly httpApi: apigwv2.HttpApi;
  /** Cognito prefix domain of the operator pool. */
  readonly cognitoDomainPrefix: string;
}

export class CupmarkAdminSite extends Construct {
  public readonly bucket: s3.Bucket;
  public readonly distribution: cloudfront.Distribution;
  public readonly headersPolicy: cloudfront.ResponseHeadersPolicy;
  /** `https://<id>.cloudfront.net/`: where the hosted sign-in sends the page back to. */
  public readonly siteUrl: string;

  public constructor(scope: Construct, id: string, props: CupmarkAdminSiteProps) {
    super(scope, id);
    const { stage, data, httpApi } = props;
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
            `https://${data.photoBucket.bucketRegionalDomainName}`,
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
          { header: 'Permissions-Policy', value: 'geolocation=(), microphone=(), payment=(), usb=()', override: true },
        ],
      },
    });

    const oac = new cloudfront.S3OriginAccessControl(this, 'Oac', {
      originAccessControlName: `${name}-oac`,
      description: `Cupmark ${stage} admin page bucket`,
    });
    const pageOrigin = origins.S3BucketOrigin.withOriginAccessControl(this.bucket, { originAccessControl: oac });
    // `https://<id>.execute-api.<region>.amazonaws.com` without the scheme.
    const apiHost = Fn.select(2, Fn.split('/', httpApi.apiEndpoint));
    const apiOrigin = new origins.HttpOrigin(apiHost, { protocolPolicy: cloudfront.OriginProtocolPolicy.HTTPS_ONLY });

    this.distribution = new cloudfront.Distribution(this, 'Distribution', {
      comment: name,
      defaultRootObject: 'index.html',
      // The narrowest class: no extra edge locations to pay for.
      priceClass: cloudfront.PriceClass.PRICE_CLASS_100,
      httpVersion: cloudfront.HttpVersion.HTTP2_AND_3,
      minimumProtocolVersion: cloudfront.SecurityPolicyProtocol.TLS_V1_2_2021,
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
      additionalBehaviors: {
        [ADMIN_API_PATH_PATTERN]: {
          origin: apiOrigin,
          viewerProtocolPolicy: cloudfront.ViewerProtocolPolicy.HTTPS_ONLY,
          allowedMethods: cloudfront.AllowedMethods.ALLOW_ALL,
          cachePolicy: cloudfront.CachePolicy.CACHING_DISABLED,
          // The Authorization header and the query string reach the API; the Host header does not.
          originRequestPolicy: cloudfront.OriginRequestPolicy.ALL_VIEWER_EXCEPT_HOST_HEADER,
          responseHeadersPolicy: this.headersPolicy,
        },
      },
    });

    this.siteUrl = `https://${this.distribution.distributionDomainName}/`;

    const out = (outputName: string, value: string, description: string): void => {
      new CfnOutput(this, outputName, { value, description }).overrideLogicalId(outputName);
    };
    out(ADMIN_SITE_OUTPUTS.bucket, this.bucket.bucketName, 'Bucket for the admin page files (M11-T17 uploads to it)');
    out(ADMIN_SITE_OUTPUTS.distributionId, this.distribution.distributionId, 'CloudFront distribution of the admin page');
    out(ADMIN_SITE_OUTPUTS.url, this.siteUrl, 'Address of the admin page');
  }
}
