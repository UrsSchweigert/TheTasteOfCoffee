// The admin write routes (ADR 0048 point 2): one Lambda `cupmark-<stage>-admin-write` with its own role,
// behind the operator authorizer and nowhere else. The read function's role is never widened for it.
// The role holds only the item actions the write repository sends, each limited to the partitions it
// touches with `dynamodb:LeadingKeys`: no Scan, batch action or parameter; Query on the table only for the curated
// entries, a submission and the editorial lists, and on the review-queue index. In the photo bucket: the package photo upload (ADR 0118
// point 13; read and write of `uploads/operator/*`, write of `catalogue/*`), a submission's photos (ADR 0069: read, and
// every version deleted once it is decided) and a plain delete in `catalogue/`, which only places a delete marker, for the
// promoted copy of a save that was refused.

import { Duration } from 'aws-cdk-lib';
import * as apigwv2 from 'aws-cdk-lib/aws-apigatewayv2';
import type { HttpUserPoolAuthorizer } from 'aws-cdk-lib/aws-apigatewayv2-authorizers';
import { HttpLambdaIntegration } from 'aws-cdk-lib/aws-apigatewayv2-integrations';
import * as iam from 'aws-cdk-lib/aws-iam';
import type * as lambda from 'aws-cdk-lib/aws-lambda';
import { Construct } from 'constructs';
import type { StageName } from './config.ts';
import { CATALOGUE_IMAGE_PREFIX } from './api.ts';
import { CONTRIBUTION_PHOTO_PREFIX, OPERATOR_UPLOAD_PREFIX, REVIEW_QUEUE_INDEX } from './data.ts';
import type { CupmarkData } from './data.ts';
import { cupmarkFunction } from './functions.ts';

/** The partitions a confirmed write reads, writes and deletes: confirmations, closed decisions, the moderation list, two config items and the audit log. */
export const ADMIN_WRITE_OWN_KEYS: readonly string[] = [
  'ADMIN_CONFIRM#*',
  'ADMIN_CLOSED#*',
  'MODERATED_BEANS',
  'CONFIG#PLACEMENTS',
  'CONFIG#THRESHOLDS',
  'AUDIT#*',
  'AUDIT_SUBJECT#*',
];
/** The bean items: read, checked in a transaction, and rewritten whole by the confirmation of a `suggest_verify` proposal. Never deleted. */
export const ADMIN_WRITE_BEAN_KEYS: readonly string[] = ['BEAN#*'];
/** The coffee directory (ADR 0118 point 5): a saved curated entry puts its bean's row in the same transaction. Put only. */
export const ADMIN_WRITE_DIRECTORY_KEYS: readonly string[] = ['ADMIN_COFFEES'];
/** The keys a `ConditionCheckItem` in a transaction names: the bean (it must exist) and the moderation list. */
export const ADMIN_WRITE_CHECK_KEYS: readonly string[] = ['BEAN#*', 'MODERATED_BEANS', 'CURATED_MAKERS'];
/**
 * The curated makers, entry drafts and publications without a contributor photo (ADR 0118 point 9; repository/curated-store.ts):
 * the items it reads, the one list it queries (the entries, for a free barcode and a maker's rename), what it puts (a publish
 * claims the `BARCODE#` pointer) and what it updates.
 */
export const ADMIN_WRITE_CURATED_GET_KEYS: readonly string[] = ['CURATED_MAKERS', 'CURATED_ENTRIES', 'BARCODE#*'];
export const ADMIN_WRITE_CURATED_QUERY_KEYS: readonly string[] = ['CURATED_ENTRIES'];
export const ADMIN_WRITE_CURATED_PUT_KEYS: readonly string[] = ['CURATED_MAKERS', 'CURATED_ENTRIES', 'BARCODE#*'];
export const ADMIN_WRITE_CURATED_UPDATE_KEYS: readonly string[] = ['CURATED_MAKERS', 'CURATED_ENTRIES', 'BEAN#*'];
/** The package photo upload records (ADR 0118 point 13): issued, read and completed. */
export const ADMIN_WRITE_UPLOAD_KEYS: readonly string[] = ['CURATED_UPLOAD#*'];

/**
 * The contributor role (ADR 0069 point 4): an account is found by its code and its `CONTRIBUTOR` item read and updated. IAM
 * cannot limit by sort key, so the update reaches `USER#*`.
 */
export const ADMIN_WRITE_CONTRIBUTOR_GET_KEYS: readonly string[] = ['CONTRIBUTOR#*', 'USER#*'];
export const ADMIN_WRITE_CONTRIBUTOR_UPDATE_KEYS: readonly string[] = ['USER#*'];
/** A submission being accepted or rejected: read, listed for its photo records, marked decided, the photo records deleted. */
export const ADMIN_WRITE_CONTRIBUTION_KEYS: readonly string[] = ['CONTRIBUTION#*'];

/** The editorial lists (ADR 0083 point j): one list read, the lists counted, one list saved or published. No delete. */
export const ADMIN_WRITE_LIST_KEYS: readonly string[] = ['EDITORIAL_LISTS'];

/** The removal of a deal (ADR 0121 point 5): the list is read and the separate item of removed ids is read and written. */
export const ADMIN_WRITE_DEAL_KEYS: readonly string[] = ['AWIN_DEALS'];

const onKeys = (keys: readonly string[]): Record<string, Record<string, string[]>> => ({
  'ForAllValues:StringLike': { 'dynamodb:LeadingKeys': [...keys] },
});

/** The twelve routed actions of the admin contract, each with its `/dry_run` twin (test/admin-write.test.ts checks them against the contract). */
export const ADMIN_WRITE_ROUTES: readonly string[] = [
  '/admin/bean_states',
  '/admin/thresholds',
  '/admin/placements',
  '/admin/proposal_decisions',
  '/admin/overrides',
  // ADR 0118 point 9: the curated makers, entry drafts and publications.
  '/admin/curated_makers',
  '/admin/curated_entries',
  '/admin/curated_publications',
  // ADR 0069 points 4 and 5: the contributor role, and the rejection of a submission (acceptance is a curated entry).
  '/admin/contributors',
  '/admin/contribution_rejections',
  // ADR 0083 point j: an editorial list saved, and published or unpublished.
  '/admin/lists',
  '/admin/list_publications',
  // ADR 0121 point 5: a deal removed.
  '/admin/deals/{placement_id}/removal',
].flatMap((path) => [path, `${path}/dry_run`]);

/** The package photo upload of a curated entry (ADR 0118 point 13): own-record writes, so no `/dry_run` twin. */
export const ADMIN_WRITE_PHOTO_ROUTES: readonly string[] = [
  '/admin/curated_entries/{entry_id}/photos',
  '/admin/curated_entries/{entry_id}/photos/{photo_id}/complete',
];

export interface CupmarkAdminWriteProps {
  readonly stage: StageName;
  readonly data: CupmarkData;
  readonly httpApi: apigwv2.HttpApi;
  readonly authorizer: HttpUserPoolAuthorizer;
  readonly operatorClientId: string;
  readonly concurrency: number;
}

export class CupmarkAdminWrite extends Construct {
  public readonly writeFunction: lambda.Function;

  public constructor(scope: Construct, id: string, props: CupmarkAdminWriteProps) {
    super(scope, id);
    const tableArn = props.data.table.tableArn;
    this.writeFunction = cupmarkFunction(this, {
      stage: props.stage,
      part: 'admin-write',
      id: 'AdminWrite',
      description: 'Cupmark admin write routes (contracts/admin.openapi.yaml)',
      memorySize: 256,
      timeout: Duration.seconds(10),
      concurrency: props.concurrency,
      environment: {
        TABLE_NAME: props.data.table.tableName,
        OPERATOR_CLIENT_ID: props.operatorClientId,
        // The same bucket twice: PHOTO_BUCKET for a submission's photos, PACKAGE_PHOTO_BUCKET for the package photo upload.
        PHOTO_BUCKET: props.data.photoBucket.bucketName,
        PACKAGE_PHOTO_BUCKET: props.data.photoBucket.bucketName,
      },
      statements: [
        new iam.PolicyStatement({
          sid: 'TableGet',
          actions: ['dynamodb:GetItem'],
          resources: [tableArn],
          conditions: onKeys([...ADMIN_WRITE_OWN_KEYS, ...ADMIN_WRITE_BEAN_KEYS]),
        }),
        new iam.PolicyStatement({
          sid: 'TableWrite',
          actions: ['dynamodb:PutItem', 'dynamodb:DeleteItem'],
          resources: [tableArn],
          conditions: onKeys(ADMIN_WRITE_OWN_KEYS),
        }),
        new iam.PolicyStatement({
          sid: 'TableBeanPut',
          actions: ['dynamodb:PutItem'],
          resources: [tableArn],
          conditions: onKeys(ADMIN_WRITE_BEAN_KEYS),
        }),
        new iam.PolicyStatement({
          sid: 'TableDirectoryPut',
          actions: ['dynamodb:PutItem'],
          resources: [tableArn],
          conditions: onKeys(ADMIN_WRITE_DIRECTORY_KEYS),
        }),
        new iam.PolicyStatement({
          sid: 'CuratedGet',
          actions: ['dynamodb:GetItem'],
          resources: [tableArn],
          conditions: onKeys(ADMIN_WRITE_CURATED_GET_KEYS),
        }),
        new iam.PolicyStatement({
          sid: 'CuratedQuery',
          actions: ['dynamodb:Query'],
          resources: [tableArn],
          conditions: onKeys(ADMIN_WRITE_CURATED_QUERY_KEYS),
        }),
        new iam.PolicyStatement({
          sid: 'CuratedPut',
          actions: ['dynamodb:PutItem'],
          resources: [tableArn],
          conditions: onKeys(ADMIN_WRITE_CURATED_PUT_KEYS),
        }),
        new iam.PolicyStatement({
          sid: 'CuratedUpdate',
          actions: ['dynamodb:UpdateItem'],
          resources: [tableArn],
          conditions: onKeys(ADMIN_WRITE_CURATED_UPDATE_KEYS),
        }),
        new iam.PolicyStatement({
          sid: 'TableCheck',
          actions: ['dynamodb:ConditionCheckItem'],
          resources: [tableArn],
          conditions: onKeys(ADMIN_WRITE_CHECK_KEYS),
        }),
        new iam.PolicyStatement({
          sid: 'CuratedUploads',
          actions: ['dynamodb:GetItem', 'dynamodb:PutItem', 'dynamodb:UpdateItem'],
          resources: [tableArn],
          conditions: onKeys(ADMIN_WRITE_UPLOAD_KEYS),
        }),
        new iam.PolicyStatement({
          sid: 'ContributorGet',
          actions: ['dynamodb:GetItem'],
          resources: [tableArn],
          conditions: onKeys(ADMIN_WRITE_CONTRIBUTOR_GET_KEYS),
        }),
        new iam.PolicyStatement({
          sid: 'ContributorUpdate',
          actions: ['dynamodb:UpdateItem'],
          resources: [tableArn],
          conditions: onKeys(ADMIN_WRITE_CONTRIBUTOR_UPDATE_KEYS),
        }),
        new iam.PolicyStatement({
          sid: 'Contributions',
          actions: ['dynamodb:GetItem', 'dynamodb:Query', 'dynamodb:UpdateItem', 'dynamodb:DeleteItem'],
          resources: [tableArn],
          conditions: onKeys(ADMIN_WRITE_CONTRIBUTION_KEYS),
        }),
        new iam.PolicyStatement({
          sid: 'EditorialLists',
          actions: ['dynamodb:GetItem', 'dynamodb:Query', 'dynamodb:PutItem'],
          resources: [tableArn],
          conditions: onKeys(ADMIN_WRITE_LIST_KEYS),
        }),
        new iam.PolicyStatement({
          sid: 'AwinDeals',
          actions: ['dynamodb:GetItem', 'dynamodb:PutItem'],
          resources: [tableArn],
          conditions: onKeys(ADMIN_WRITE_DEAL_KEYS),
        }),
        // The pending count of a contributor and the lookup of a photo id.
        new iam.PolicyStatement({
          sid: 'ReviewQueueIndex',
          actions: ['dynamodb:Query'],
          resources: [`${tableArn}/index/${REVIEW_QUEUE_INDEX.indexName}`],
        }),
        // The presigned POST is signed with this role (PutObject), and completion reads the raw upload. The 1-day
        // lifecycle rule of `uploads/` removes it; a missing object answers AccessDenied without a list grant.
        new iam.PolicyStatement({
          sid: 'OperatorRawUploads',
          actions: ['s3:GetObject', 's3:PutObject'],
          resources: [props.data.photoBucket.arnForObjects(`${OPERATOR_UPLOAD_PREFIX}*`)],
        }),
        // Only the stripped copy is written here.
        new iam.PolicyStatement({
          sid: 'CataloguePictures',
          actions: ['s3:PutObject'],
          resources: [props.data.photoBucket.arnForObjects(`${CATALOGUE_IMAGE_PREFIX}*`)],
        }),
        // Without the version action the copy stays recoverable as a noncurrent version until the bucket's rule removes it.
        new iam.PolicyStatement({
          sid: 'RefusedPictureCopy',
          actions: ['s3:DeleteObject'],
          resources: [props.data.photoBucket.arnForObjects(`${CATALOGUE_IMAGE_PREFIX}*`)],
        }),
        // A submission's photo: read to promote it (a missing grant would look like a missing photo), deleted once decided.
        new iam.PolicyStatement({
          sid: 'ContributionPhotos',
          actions: ['s3:GetObject', 's3:DeleteObject', 's3:DeleteObjectVersion'],
          resources: [props.data.photoBucket.arnForObjects(`${CONTRIBUTION_PHOTO_PREFIX}*`)],
        }),
        new iam.PolicyStatement({
          sid: 'ContributionPhotoVersions',
          actions: ['s3:ListBucketVersions'],
          resources: [props.data.photoBucket.bucketArn],
          conditions: { StringLike: { 's3:prefix': [`${CONTRIBUTION_PHOTO_PREFIX}*`] } },
        }),
      ],
    });
    const integration = new HttpLambdaIntegration('AdminWriteIntegration', this.writeFunction, {
      payloadFormatVersion: apigwv2.PayloadFormatVersion.VERSION_2_0,
    });
    for (const path of [...ADMIN_WRITE_ROUTES, ...ADMIN_WRITE_PHOTO_ROUTES]) {
      new apigwv2.HttpRoute(this, `Route POST ${path}`, {
        httpApi: props.httpApi,
        routeKey: apigwv2.HttpRouteKey.with(path, apigwv2.HttpMethod.POST),
        integration,
        authorizer: props.authorizer,
      });
    }
  }
}
