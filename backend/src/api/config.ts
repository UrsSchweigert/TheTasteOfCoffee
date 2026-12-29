// Run-time configuration of the API Lambda, injected by infra (task M1-T2).
// Nothing here has a default that could work by accident: a missing or bad
// value fails closed.
//
// Environment:
// - TABLE_NAME: the table `cupmark-<stage>-main`.
// - CURSOR_KEY_PARAMETER: the name of a Parameter Store SecureString under
//   `/cupmark/`, holding the cursor HMAC key as standard base64 of at least 32
//   random bytes. The function reads it once per cold start with
//   ssm:GetParameter (WithDecryption, the AWS-managed key `alias/aws/ssm`) and
//   keeps it in memory only. The key itself is never in the repo, the template
//   or the environment (CLAUDE.md, invariant 8).
//
// - OFF_CONTACT: the operator mailbox named in the Open Food Facts User-Agent
//   (`Cupmark/<version> (<contact>)`). Plain configuration, not a secret, and
//   never in the repo. Missing or not an e-mail address: the lookup answers
//   from the cache only and is otherwise 503, with no outbound call.
// - OFF_LOOKUP_CAP: Open Food Facts fetches per user and UTC day, default 50
//   (lookupCapFromEnv).
// - PHOTO_BUCKET: the photo bucket (`cupmark-<stage>-photos-<account>`), which
//   holds the catalogue image copies under `catalogue/` (M1-T4c, ADR 0011).
//   Missing, or not a `cupmark-` bucket name: hits are cached without an
//   image, and GET /catalogue_images/{image_id} answers 404.
// - DELETION_LOG_BUCKET: the deletion log bucket
//   (`cupmark-<stage>-deletion-log-<account>`, ADR 0017), validated like
//   PHOTO_BUCKET. USER_POOL_ID: the stage's Cognito user pool, matching
//   `^eu-central-1_[A-Za-z0-9]{1,55}$` (src/account/user-pool.ts). If either
//   (or PHOTO_BUCKET) is missing or invalid, DELETE /account answers 500 with
//   a fixed code before it changes anything; every other route keeps working.
//   Without the deletion log bucket a contributor's withdrawal (DELETE
//   /contributions/{id}, consent false) is 500 the same way.
//
// - PICTURES_BUCKET: the pictures bucket (`cupmark-catalogue-pictures-<stage>`,
//   M7-T104; ADR 0072 option A2), holding the small copies of CoffeeDB
//   pictures for a day at most; validated like PHOTO_BUCKET. PICTURES_SWITCH_PARAMETER:
//   `/cupmark/<stage>/pictures-enabled`, a standard parameter the owner sets by
//   hand (CDK never creates it); pictures are on only while its value is exactly
//   `on`. Either missing, invalid or unreadable means off: `image_id` is left
//   out of every coffee and GET /catalogue_pictures/{image_id} answers 404.
//
// - FEEDBACK_DAILY_LIMIT: feedback messages per user and UTC day, default 5
//   (feedbackLimitFromEnv in feedback.ts; a bad value makes POST /feedback 503).
// - PLACEMENT_DAILY_CAP: placement events per user and UTC day, default 100
//   (placementCapFromEnv in placement-events.ts; a bad value makes POST
//   /placement_events 503).
// - OFFERS_SWITCH_PARAMETER, AWIN_MERCHANTS: the deals of the Awin scan (ADR
//   0121); unset is off. GO_DAILY_CAP: counted redirects per deal and UTC day,
//   default 1000 (goCapFromEnv in offers.ts; a bad value counts nothing).
// - APPLE_ENVIRONMENTS: the App Store environments the stage accepts, `Sandbox` or
//   `Sandbox,Production` (environmentsFromEnv in subscription.ts; default Sandbox only;
//   a bad value makes both subscription routes 503). SUBSCRIPTION_PRODUCTS: Apple product
//   id to plan, `<product id>=explore_annual,<product id>=explore_monthly` (productsFromEnv;
//   default the placeholder ids until the owner creates the products, M4-T30; a bad value
//   makes both routes 503). Plain configuration, no secret.
//   (pictureCapFromEnv).
// - PICTURE_DAILY_CAP: CoffeeDB picture copies per account and UTC day, 1 to 10000; unset or
//   invalid means the default 200 (set to 1000 on the dev stage only).
// - LOOK_REPORT_DAILY_CAP: look reports (PUT .../look_result) per account and UTC day, 1 to 10000;
//   unset or invalid means the contract's 30 (lookReportCapFromEnv; 1000 on the dev stage only, ADR 0095 addendum M7-T156).
// - DAILY_JOB_CALL_CAP: CoffeeDB source calls a day of the "New today" job and the Highlight candidates, 1 to 800; unset or
//   invalid means 10 (the ADR 0073 rule for prod). Dev sets 40; read by coffeeDbLookupFromEnvironment in coffeedb/lookup.ts (ADR 0095 addendum, M7-T156).
// - COFFEEDB_HOURLY_BUDGET: the shared CoffeeDB source calls per UTC hour and stage, a plain integer 1 to 9000; unset or
//   invalid means 800 (hourlyBudgetFromEnv in coffeedb/lookup.ts; ADR 0093 point 14). The caller's day cap stays 100.
// - WRITE_RATE_LIMIT_ENABLED, WRITE_RATE_LIMIT_PER_MINUTE (M19-T28): the per-user write rate limit,
//   off unless ENABLED is exactly `true`; the limit is a plain integer 1 to 10000 write requests per
//   user and UTC minute (writeRateLimitFromEnv in write-rate-limit.ts). Enabled with a bad limit
//   falls back to the default 120; it never fails the API.
// - BREW_KEY_LAYOUT (ADR 0103): where the API writes a brew, `v1` (default) or `v2`. Only the exact text `v2` turns v2 on; every
//   other value, and none, is v1. Reads use both layouts whatever this is.
//
// Without a usable key the list routes answer 500 and issue or accept no
// cursor; every other route keeps working. A failed read is retried after
// 60 seconds at the earliest.
import { GetParameterCommand } from '@aws-sdk/client-ssm';
import type { SSMClient } from '@aws-sdk/client-ssm';
import { CursorSigner, MIN_CURSOR_KEY_BYTES } from './cursor.ts';

export const ENV = {
  tableName: 'TABLE_NAME',
  cursorKeyParameter: 'CURSOR_KEY_PARAMETER',
  openFoodFactsContact: 'OFF_CONTACT',
  openFoodFactsLookupCap: 'OFF_LOOKUP_CAP',
  photoBucket: 'PHOTO_BUCKET',
  picturesBucket: 'PICTURES_BUCKET',
  picturesSwitchParameter: 'PICTURES_SWITCH_PARAMETER',
  deletionLogBucket: 'DELETION_LOG_BUCKET',
  userPoolId: 'USER_POOL_ID',
  appleTeamId: 'APPLE_TEAM_ID',
  appleKeyId: 'APPLE_KEY_ID',
  appleClientId: 'APPLE_CLIENT_ID',
  appleKeyParameter: 'APPLE_KEY_PARAMETER',
  feedbackDailyLimit: 'FEEDBACK_DAILY_LIMIT',
  placementDailyCap: 'PLACEMENT_DAILY_CAP',
  goDailyCap: 'GO_DAILY_CAP',
  appleEnvironments: 'APPLE_ENVIRONMENTS',
  subscriptionProducts: 'SUBSCRIPTION_PRODUCTS',
  pictureDailyCap: 'PICTURE_DAILY_CAP',
  lookReportDailyCap: 'LOOK_REPORT_DAILY_CAP',
  writeRateLimitEnabled: 'WRITE_RATE_LIMIT_ENABLED',
  writeRateLimitPerMinute: 'WRITE_RATE_LIMIT_PER_MINUTE',
  brewKeyLayout: 'BREW_KEY_LAYOUT',
} as const;

/** BREW_KEY_LAYOUT: `v2` exactly, else `v1` (the safe layout: it is what the code before the migration writes). */
export function brewKeyLayoutFromEnv(value: string | undefined): 'v1' | 'v2' {
  return value === 'v2' ? 'v2' : 'v1';
}

/** Open Food Facts fetches per user and UTC day when OFF_LOOKUP_CAP is not set (docs/05, Barcode lookup). */
export const DEFAULT_LOOKUP_CAP = 50;
/** The largest cap accepted; above it the setting is treated as a mistake. */
export const MAX_LOOKUP_CAP = 10_000;

/**
 * OFF_LOOKUP_CAP: absent or empty is DEFAULT_LOOKUP_CAP; otherwise a plain
 * integer from 0 (no fetches at all, the cache still answers) to
 * MAX_LOOKUP_CAP. Anything else is undefined: the lookup then fails closed
 * with 503 before it counts or fetches.
 */
export function lookupCapFromEnv(value: string | undefined): number | undefined {
  if (value === undefined || value.trim() === '') return DEFAULT_LOOKUP_CAP;
  const trimmed = value.trim();
  if (!/^(?:0|[1-9][0-9]{0,4})$/.test(trimmed)) return undefined;
  const cap = Number(trimmed);
  return cap <= MAX_LOOKUP_CAP ? cap : undefined;
}

/** The largest PICTURE_DAILY_CAP accepted. */
export const MAX_PICTURE_DAILY_CAP = 10_000;

/** PICTURE_DAILY_CAP: a plain decimal 1..MAX_PICTURE_DAILY_CAP; missing or invalid is undefined (the service default). */
export function pictureCapFromEnv(value: string | undefined): number | undefined {
  if (value === undefined) return undefined;
  const trimmed = value.trim();
  if (!/^[1-9][0-9]{0,4}$/.test(trimmed)) return undefined;
  const cap = Number(trimmed);
  return cap <= MAX_PICTURE_DAILY_CAP ? cap : undefined;
}

/** The largest LOOK_REPORT_DAILY_CAP accepted. */
export const MAX_LOOK_REPORT_DAILY_CAP = 10_000;

/**
 * LOOK_REPORT_DAILY_CAP (ADR 0095 addendum, M7-T156): the look reports per account and UTC day, a plain decimal
 * 1..MAX_LOOK_REPORT_DAILY_CAP. Missing or invalid is undefined: the route's default (30, the contract's value) applies.
 */
export function lookReportCapFromEnv(value: string | undefined): number | undefined {
  if (value === undefined) return undefined;
  const trimmed = value.trim();
  if (!/^[1-9][0-9]{0,4}$/.test(trimmed)) return undefined;
  const cap = Number(trimmed);
  return cap <= MAX_LOOK_REPORT_DAILY_CAP ? cap : undefined;
}

/** Only parameters this project owns (CLAUDE.md, invariant 9). */
const PARAMETER_NAME = /^\/cupmark\/[A-Za-z0-9_./-]{1,200}$/;
const BASE64 = /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/;

/** The key bytes in a parameter value, or undefined if it is not strict base64 of at least 32 bytes. */
export function decodeCursorKey(value: string): Uint8Array | undefined {
  const trimmed = value.trim();
  if (!BASE64.test(trimmed)) return undefined;
  const bytes = Buffer.from(trimmed, 'base64');
  return bytes.length >= MIN_CURSOR_KEY_BYTES ? bytes : undefined;
}

export function isCursorKeyParameterName(name: string | undefined): name is string {
  return name !== undefined && PARAMETER_NAME.test(name) && !name.includes('//') && !name.endsWith('/');
}

/** How long a failed key read is remembered before Parameter Store is asked again. */
export const CURSOR_KEY_FAILURE_TTL_MS = 60_000;

export interface CursorKeyLoaderOptions {
  /** Clock in milliseconds, for tests. */
  readonly now?: () => number;
}

/**
 * A loader for the cursor signer from Parameter Store. It caches the signer
 * after the first success. After a failure (no such parameter, no access, not
 * a SecureString, a bad key) it resolves undefined, and keeps resolving
 * undefined without calling Parameter Store for CURSOR_KEY_FAILURE_TTL_MS, so
 * a missing key costs one call a minute, not one per list request. Concurrent
 * calls share one read. It never throws and never exposes the key.
 */
export function cursorSignerFromParameterStore(
  parameterName: string | undefined,
  client: Pick<SSMClient, 'send'>,
  options: CursorKeyLoaderOptions = {},
): () => Promise<CursorSigner | undefined> {
  const now = options.now ?? Date.now;
  let signer: CursorSigner | undefined;
  let failedAt: number | undefined;
  let pending: Promise<CursorSigner | undefined> | undefined;

  const read = async (name: string): Promise<CursorSigner | undefined> => {
    try {
      const result = await client.send(new GetParameterCommand({ Name: name, WithDecryption: true }));
      const parameter = result.Parameter;
      if (parameter?.Type !== 'SecureString' || parameter.Value === undefined) return undefined;
      const key = decodeCursorKey(parameter.Value);
      return key === undefined ? undefined : new CursorSigner(key);
    } catch {
      return undefined;
    }
  };

  return async () => {
    if (signer !== undefined) return signer;
    if (!isCursorKeyParameterName(parameterName)) return undefined;
    if (failedAt !== undefined && now() - failedAt < CURSOR_KEY_FAILURE_TTL_MS) return undefined;
    pending ??= read(parameterName).then((loaded) => {
      pending = undefined;
      if (loaded === undefined) failedAt = now();
      else signer = loaded;
      return loaded;
    });
    return pending;
  };
}
