// The API Lambda (docs/05-system-design.md, Components: one API function).
// Serves the routes in src/api/router.ts. Configuration comes from the
// environment set by infra (src/api/config.ts); a missing table name fails
// every request with 500, a missing cursor key fails the list routes only, a
// missing Open Food Facts contact fails only lookups that would fetch (503), a
// missing photo bucket only stops image copies (hits without an image, and
// GET /catalogue_images is 404) and label photo uploads (both routes 500).
// DELETE /account needs PHOTO_BUCKET, DELETION_LOG_BUCKET and USER_POOL_ID;
// without any of them it answers 500 before it changes anything, and every
// other route keeps working, except that a contributor's withdrawal (of a
// submission or of the publication consent) needs DELETION_LOG_BUCKET the same way. Its Sign in with Apple revocation (ADR 0119) needs
// APPLE_TEAM_ID, APPLE_KEY_ID, APPLE_CLIENT_ID and APPLE_KEY_PARAMETER; without
// them the deletion still runs. The CoffeeDB lookup (M7-T22, M7-T23, M7-T13) is
// off unless COFFEEDB_SWITCH_PARAMETER names a parameter whose value is
// exactly `on` and COFFEEDB_KEY_PARAMETER a usable key (both set by M7-T25,
// neither created by CDK); off, the pick flow answers not_available and
// beans from a catalogue coffee keep their kept name. The pictures of CoffeeDB
// coffees (M7-T93) are off unless PICTURES_BUCKET is a usable bucket and
// PICTURES_SWITCH_PARAMETER names a parameter whose value is exactly `on`; off,
// `image_id` is left out and GET /catalogue_pictures/{image_id} is 404. The
// roaster's description on the coffee page (M7-T116) is off unless
// DESCRIPTIONS_SWITCH_PARAMETER (read by the lookup) names a parameter whose
// value is exactly `on`. "New today"
// (M7-T100, GET /catalogue_daily) is off (503) unless COFFEEDB_DAILY_SWITCH_PARAMETER
// names a parameter whose value is exactly `on` and the lookup is on too.
// The deals of the Awin scan (ADR 0121: GET /offers/status, GET /deals,
// GET /go/{placement_id}, deal ids on POST /placement_events) are off unless
// OFFERS_SWITCH_PARAMETER names a parameter whose value is exactly `on`; the
// redirect also needs AWIN_MERCHANTS, and counts up to GO_DAILY_CAP per deal
// and day.
// The coach's old session records (ADR 0117 ended the review) are deleted through
// the review store on a PUT /profile that turns `consent.coach_review` off and on
// DELETE /account; no function writes or reads a record.
import { CognitoIdentityProviderClient } from '@aws-sdk/client-cognito-identity-provider';
import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { S3Client } from '@aws-sdk/client-s3';
import { SSMClient } from '@aws-sdk/client-ssm';
import { DynamoDBDocumentClient } from '@aws-sdk/lib-dynamodb';
import type { APIGatewayProxyEventV2WithJWTAuthorizer, APIGatewayProxyStructuredResultV2 } from 'aws-lambda';
import { appleRevoker } from '../account/apple-revoke.ts';
import { s3DeletionLogStore } from '../account/deletion-log.ts';
import { cognitoUserDirectory } from '../account/user-pool.ts';
import type { AccountDeletionConfig } from '../api/account.ts';
import { feedbackLimitFromEnv } from '../api/feedback.ts';
import { placementCapFromEnv } from '../api/placement-events.ts';
import { goCapFromEnv, goMerchantsFromEnv } from '../api/offers.ts';
import { AWIN_MERCHANTS_ENV } from '../awin/config.ts';
import { awinPictureReader } from '../images/awin-picture-reader.ts';
import { AwinBagStore } from '../repository/awin-bag-store.ts';
import { AwinDealStore } from '../repository/awin-deal-store.ts';
import { AwinOfferStore } from '../repository/awin-offer-store.ts';
import { ENV, brewKeyLayoutFromEnv, cursorSignerFromParameterStore, lookReportCapFromEnv, lookupCapFromEnv, pictureCapFromEnv } from '../api/config.ts';
import { empty } from '../api/http.ts';
import { createApi } from '../api/router.ts';
import { writeRateLimitFromEnv } from '../api/write-rate-limit.ts';
import { environmentsFromEnv, productsFromEnv } from '../api/subscription.ts';
import type { ApiDependencies } from '../api/router.ts';
import { s3CatalogueImageStore } from '../images/catalogue-store.ts';
import { s3LabelPhotoStore } from '../images/label-photo-store.ts';
import { s3PhotoDeletionStore } from '../images/photo-deletion-store.ts';
import { createOpenFoodFactsClient } from '../openfoodfacts/client.ts';
import { createAudit } from '../audit/writer.ts';
import { createDailyService } from '../coffeedb/daily.ts';
import { coffeeDbLookupFromEnvironment } from '../coffeedb/lookup.ts';
import { ACTIVE_COACH_PROFILE_ID } from '../coach/model-setting.ts';
import { COACH_SWITCH_PARAMETER_ENV, COFFEEDB_DAILY_SWITCH_PARAMETER_ENV, SHARING_SWITCH_PARAMETER_ENV, coachSwitch, dailySwitch, picturesSwitch, sharingSwitchCachedReading, OFFERS_SWITCH_PARAMETER_ENV, offersSwitch } from '../coffeedb/switch.ts';
import { createPictureFetcher } from '../pictures/fetcher.ts';
import { functionMemoryMb } from '../pictures/image.ts';
import { createPictureService } from '../pictures/service.ts';
import type { PictureServiceOptions } from '../pictures/service.ts';
import { s3PictureStorage } from '../pictures/store.ts';
import { CoachReviewRepository } from '../repository/coach-review-repository.ts';
import { CoffeeDbStore } from '../repository/coffeedb-store.ts';
import type { ContributorDependencies } from '../api/contributions.ts';
import { ContributionStore } from '../repository/contribution-store.ts';
import { ContributorStore } from '../repository/contributor-store.ts';
import { CuratedBrowseStore } from '../repository/curated-browse.ts';
import { EditorialListBrowse } from '../repository/editorial-list-read.ts';
import { AggregateRepository, AuditRepository, Repository, SubscriptionRepository } from '../repository/index.ts';

type Api = (event: APIGatewayProxyEventV2WithJWTAuthorizer) => Promise<APIGatewayProxyStructuredResultV2>;

function optionalImages(s3: S3Client): Pick<ApiDependencies, 'catalogueImages' | 'labelPhotos'> {
  const bucket = process.env[ENV.photoBucket];
  const catalogueImages = s3CatalogueImageStore(s3, bucket);
  const labelPhotos = s3LabelPhotoStore(s3, bucket);
  const cleanup = s3PhotoDeletionStore(s3, bucket);
  return {
    ...(catalogueImages === undefined ? {} : { catalogueImages }),
    ...(labelPhotos === undefined ? {} : { labelPhotos: { store: labelPhotos, ...(cleanup === undefined ? {} : { cleanup }) } }),
  };
}

/** The contributor code, role, consent and submissions, with the photo bucket's two sides (ADR 0069). */
function contributorDependencies(s3: S3Client, client: DynamoDBDocumentClient, tableName: string): ContributorDependencies {
  const bucket = process.env[ENV.photoBucket];
  return {
    store: new ContributorStore({ client, tableName }),
    submissions: new ContributionStore({ client, tableName }),
    uploads: s3LabelPhotoStore(s3, bucket),
    deletion: s3PhotoDeletionStore(s3, bucket),
    deletionLog: s3DeletionLogStore(s3, process.env[ENV.deletionLogBucket]),
  };
}

/** The parts DELETE /account needs; each is absent without its configuration (the route then answers 500). */
function accountDeletion(s3: S3Client, ssm: SSMClient): AccountDeletionConfig {
  const photos = s3PhotoDeletionStore(s3, process.env[ENV.photoBucket]);
  const deletionLog = s3DeletionLogStore(s3, process.env[ENV.deletionLogBucket]);
  const users = cognitoUserDirectory(new CognitoIdentityProviderClient({}), process.env[ENV.userPoolId]);
  const apple = appleRevoker(ssm, {
    teamId: process.env[ENV.appleTeamId],
    keyId: process.env[ENV.appleKeyId],
    clientId: process.env[ENV.appleClientId],
    keyParameter: process.env[ENV.appleKeyParameter],
  });
  return {
    ...(apple === undefined ? {} : { apple }),
    ...(photos === undefined ? {} : { photos }),
    ...(deletionLog === undefined ? {} : { deletionLog }),
    ...(users === undefined ? {} : { users }),
  };
}

/** What the picture function (pictures.ts, ADR 0090) changes: the fetcher and the tile maker. */
export interface PictureOverrides {
  readonly fetch?: PictureServiceOptions['fetch'];
  readonly makeTile?: PictureServiceOptions['makeTile'];
}

/** `dailyCap` only when PICTURE_DAILY_CAP is valid; otherwise the service default (200). */
function pictureCapOption(value: string | undefined): { dailyCap?: number } {
  const dailyCap = pictureCapFromEnv(value);
  return dailyCap === undefined ? {} : { dailyCap };
}

/** `lookReportDailyCap` only when LOOK_REPORT_DAILY_CAP is valid; otherwise the route's default (30). */
function lookReportCapOption(value: string | undefined): { lookReportDailyCap?: number } {
  const lookReportDailyCap = lookReportCapFromEnv(value);
  return lookReportDailyCap === undefined ? {} : { lookReportDailyCap };
}

/** `writeRateLimit` only when WRITE_RATE_LIMIT_ENABLED is exactly `true` (off by default in both stages). */
function writeRateLimitOption(counter: Repository): Pick<ApiDependencies, 'writeRateLimit'> {
  const writeRateLimit = writeRateLimitFromEnv(counter, process.env[ENV.writeRateLimitEnabled], process.env[ENV.writeRateLimitPerMinute]);
  return writeRateLimit === undefined ? {} : { writeRateLimit };
}

function build(overrides: PictureOverrides): Api | undefined {
  const tableName = process.env[ENV.tableName] ?? '';
  if (tableName === '') return undefined;
  const s3 = new S3Client({});
  const client = DynamoDBDocumentClient.from(new DynamoDBClient({}));
  const repository = new Repository({ client, tableName, brewKeyLayout: brewKeyLayoutFromEnv(process.env[ENV.brewKeyLayout]) });
  const subscriptions = new SubscriptionRepository({ client, tableName });
  const ssm = new SSMClient({});
  const coffeeDbStore = new CoffeeDbStore({ client, tableName });
  const dealPictures = awinPictureReader(process.env[ENV.photoBucket], s3);
  // Pictures (M7-T93): off without the bucket or while the switch is not exactly `on`.
  const pictures = createPictureService({
    switchOn: picturesSwitch({ parameterName: process.env[ENV.picturesSwitchParameter], client: ssm }),
    store: coffeeDbStore,
    storage: s3PictureStorage(s3, process.env[ENV.picturesBucket]),
    ...pictureCapOption(process.env[ENV.pictureDailyCap]),
    fetch: overrides.fetch ?? createPictureFetcher(),
    ...(overrides.makeTile === undefined ? {} : { makeTile: overrides.makeTile }),
    // The picture copies of the "New today" build count against the job's own cap (M7-T100).
    jobStore: coffeeDbStore,
    // Set by the Lambda runtime: a picture whose decode would not fit this function is refused (M7-T109).
    functionMemoryMb: functionMemoryMb(process.env.AWS_LAMBDA_FUNCTION_MEMORY_SIZE),
  });
  // The only path to CoffeeDB (ADR 0067): the switch, the key, the cache and the limits are the lookup's.
  const lookup = coffeeDbLookupFromEnvironment(process.env, { store: coffeeDbStore, daily: coffeeDbStore, ssm });
  return createApi({
    // The audit writer (M4-T35). It never fails a request; a failed write is one log line.
    audit: createAudit({
      store: new AuditRepository({ client, tableName }),
      log: (line) => {
        console.log(line);
      },
    }),
    store: repository,
    placements: repository,
    placementConfig: { dailyCap: placementCapFromEnv(process.env[ENV.placementDailyCap]) },
    // The deals of the daily Awin scan (ADR 0121): off unless the offers switch is exactly `on`.
    offers: {
      switchOn: offersSwitch({ parameterName: process.env[OFFERS_SWITCH_PARAMETER_ENV], client: ssm }),
      deals: new AwinDealStore({ client, tableName }),
      bags: new AwinBagStore({ client, tableName }),
      coffees: new AwinOfferStore({ client, tableName }),
      ...(dealPictures === undefined ? {} : { pictures: dealPictures }),
      merchants: goMerchantsFromEnv(process.env[AWIN_MERCHANTS_ENV]),
      counter: repository,
      dailyCap: goCapFromEnv(process.env[ENV.goDailyCap]),
    },
    // The community route reads aggregates only through this (ADR 0035 point 10).
    aggregates: new AggregateRepository({ client, tableName }),
    subscriptions: {
      claimSubscription: (user, write) => subscriptions.claimSubscription(user, write),
      applyNotification: (write, uuid, onAccount) => subscriptions.applyNotification(write, uuid, onAccount),
      getProfileRecord: (user) => repository.getProfileRecord(user),
    },
    subscriptionConfig: {
      environments: environmentsFromEnv(process.env[ENV.appleEnvironments]),
      products: productsFromEnv(process.env[ENV.subscriptionProducts]),
    },
    cursorSigner: cursorSignerFromParameterStore(process.env[ENV.cursorKeyParameter], ssm),
    coffeeDb: { lookup, kept: coffeeDbStore, picturesOn: () => pictures.enabled(), switchOn: () => lookup.switchIsOn() },
    lookReports: coffeeDbStore,
    ...lookReportCapOption(process.env[ENV.lookReportDailyCap]),
    // "New today" (M7-T100; ADR 0073): on only with its own switch and the lookup switch.
    daily: createDailyService({
      source: lookup.daily,
      store: coffeeDbStore,
      dailyOn: dailySwitch({ parameterName: process.env[COFFEEDB_DAILY_SWITCH_PARAMETER_ENV], client: ssm }),
    }),
    pictures,
    openFoodFacts: {
      client: createOpenFoodFactsClient({ contact: process.env[ENV.openFoodFactsContact] }),
      dailyCap: lookupCapFromEnv(process.env[ENV.openFoodFactsLookupCap]),
    },
    feedback: { dailyLimit: feedbackLimitFromEnv(process.env[ENV.feedbackDailyLimit]) },
    // POST /coach/ratings (ADR 0117): closed unless the coach switch is exactly `on`.
    coachRating: { enabled: coachSwitch({ parameterName: process.env[COACH_SWITCH_PARAMETER_ENV], client: ssm }), modelId: ACTIVE_COACH_PROFILE_ID },
    // The per-user write rate limit (M19-T28): off unless the stage switches it on.
    ...writeRateLimitOption(repository),
    ...optionalImages(s3),
    accountDeletion: accountDeletion(s3, ssm),
    // The coach's session records: deleted on a review flag turned off and on account deletion (M15-T19).
    coachReview: new CoachReviewRepository({ client, tableName }),
    // The browse lists of published curated coffees (ADR 0069 point 3): read only.
    curated: new CuratedBrowseStore({ client, tableName }),
    // The published editorial lists (ADR 0083 point j): read only.
    lists: new EditorialListBrowse({ client, tableName }),
    // Trusted contributors (ADR 0069): the code, role, consent and submissions.
    contributors: contributorDependencies(s3, client, tableName),
    // The sharing switch (ADR 0102): on only for exactly `on`; a failed read is told apart from off and answers 503.
    sharingState: sharingSwitchCachedReading({ parameterName: process.env[SHARING_SWITCH_PARAMETER_ENV], client: ssm }),
  });
}

export type ApiHandler = (event: APIGatewayProxyEventV2WithJWTAuthorizer) => Promise<APIGatewayProxyStructuredResultV2>;

/** The Lambda handler; the picture function builds its own with other picture limits (pictures.ts). One built API per handler, never shared between handlers. */
export function createHandler(overrides: PictureOverrides = {}): ApiHandler {
  let api: Api | undefined;
  return async (event) => {
    api ??= build(overrides);
    if (api === undefined) {
      console.log(JSON.stringify({ operation: 'configuration', status: 500, error: 'TableNameMissing' }));
      return empty(500);
    }
    return api(event);
  };
}

export const handler: ApiHandler = createHandler();
