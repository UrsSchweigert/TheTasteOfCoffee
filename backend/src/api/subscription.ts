// POST /subscription/transactions and POST /apple/notifications (M4-T10; ADR 0046 point 7).
//
// Trust: nothing in a body is used before its Apple signature verified (src/apple/signed-data.ts:
// the chain to the pinned root, ES256, bundle id, environment), and the signature is checked
// before any table access. The record is recomputed from the verified transaction fields
// (product, expiresDate, revocationDate, grace expiry), never from the notification type, so a
// type this code does not know cannot change an entitlement. Newest wins by Apple's signedDate
// (strictly later, in the repository); a payload more than 5 minutes ahead of server time is refused.
//
// POST /subscription/transactions (token): 200 the entitlement now computed (also when the stored
// record was already as new), 400 bad signature, chain or payload, another environment, an unknown
// product, a revoked transaction of an id the caller does not own, or no profile yet, 409 the original transaction belongs to
// another account, 503 a bad stage setting. The user is the token's subject; the body names none.
//
// POST /apple/notifications (no token): 200 with an empty body for every payload that verified,
// including one that is ignored (another bundle or environment, no transaction in it, an unknown
// product, an unknown account, a replay, an older payload), so Apple does not retry what cannot
// succeed; 400 for a body that is not the contract's shape (reason: bad_content_type, no_body, body_too_large,
// body_encoding, bad_json, bad_schema or bad_query) and for a payload that does not verify (reason: the
// AppleSignedDataError code or clock_skew); 503 for a bad stage setting. Nothing of a
// payload is logged: the log has a fixed error name and a fixed reason code.
import type { UserId } from '../auth/user-id.ts';
import { computeEntitlement } from '../entitlement/entitlement.ts';
import { AppleNotificationRequestSchema, SubscriptionProductSchema, SubscriptionTransactionRequestSchema } from '../generated/contract.ts';
import type { SubscriptionProduct } from '../generated/contract.ts';
import { AppleSignedDataError, MAX_JWS_LENGTH, verifyNotification, verifyRenewalInfo, verifyTransaction } from '../apple/signed-data.ts';
import type { AppleEnvironment, AppleSignedDataErrorCode, VerifyOptions } from '../apple/signed-data.ts';
import { isNotificationUuid, isOriginalTransactionId } from '../repository/keys.ts';
import type { Repository, SubscriptionRepository, SubscriptionWrite } from '../repository/index.ts';
import { empty, json, parseJsonBody, readJsonBody } from './http.ts';
import type { ApiEvent, ApiResult, BodyRefusal } from './http.ts';

export type SubscriptionStore = Pick<SubscriptionRepository, 'claimSubscription' | 'applyNotification'> & Pick<Repository, 'getProfileRecord'>;

export interface SubscriptionConfig {
  /** The App Store environments the stage accepts; undefined (a bad setting) makes both routes 503. */
  readonly environments: readonly AppleEnvironment[] | undefined;
  /** Apple product id to plan; undefined (a bad setting) makes both routes 503. */
  readonly products: ReadonlyMap<string, SubscriptionProduct> | undefined;
  /** Test overrides of the pinned root and the bundle id; never set from the environment. */
  readonly verify?: Pick<VerifyOptions, 'root' | 'bundleId'>;
}

/**
 * Placeholder Apple product ids until the owner creates the products in App Store Connect (M4-T30,
 * which sets SUBSCRIPTION_PRODUCTS for the stage). They name no real product.
 */
export const PLACEHOLDER_PRODUCTS: ReadonlyMap<string, SubscriptionProduct> = new Map<string, SubscriptionProduct>([
  ['placeholder.explore.annual', 'explore_annual'],
  ['placeholder.explore.monthly', 'explore_monthly'],
]);

/** Without APPLE_ENVIRONMENTS only the sandbox is accepted: fail closed, never production by accident. */
export const DEFAULT_ENVIRONMENTS: readonly AppleEnvironment[] = ['Sandbox'];

/** A payload signed more than this far ahead of server time is refused (ADR 0046, the figure of ADR 0035). */
export const MAX_CLOCK_SKEW_MS = 5 * 60 * 1000;

/** The only product type the paid tier knows. */
const SUBSCRIPTION_TYPE = 'Auto-Renewable Subscription';

/** APPLE_ENVIRONMENTS: comma-separated `Sandbox` and `Production`; absent or empty is the default; anything else is undefined (503). */
export function environmentsFromEnv(value: string | undefined): readonly AppleEnvironment[] | undefined {
  if (value === undefined || value.trim() === '') return DEFAULT_ENVIRONMENTS;
  const found: AppleEnvironment[] = [];
  for (const part of value.split(',').map((entry) => entry.trim())) {
    if (part !== 'Sandbox' && part !== 'Production') return undefined;
    if (found.includes(part)) return undefined;
    found.push(part);
  }
  return found;
}

const APPLE_PRODUCT_ID = /^[A-Za-z0-9._-]{1,100}$/;

/** SUBSCRIPTION_PRODUCTS: comma-separated `<apple product id>=<plan>`; absent or empty is the placeholder map; anything else is undefined (503). */
export function productsFromEnv(value: string | undefined): ReadonlyMap<string, SubscriptionProduct> | undefined {
  if (value === undefined || value.trim() === '') return PLACEHOLDER_PRODUCTS;
  const map = new Map<string, SubscriptionProduct>();
  for (const entry of value.split(',')) {
    const [id, plan, ...rest] = entry.trim().split('=');
    const product = SubscriptionProductSchema.safeParse(plan);
    if (id === undefined || rest.length > 0 || !APPLE_PRODUCT_ID.test(id) || !product.success || map.has(id)) return undefined;
    map.set(id, product.data);
  }
  return map;
}

export interface SubscriptionOutcome {
  readonly result: ApiResult;
  /** A fixed error name for the log. */
  readonly error?: string;
  /** A fixed reason code for the log. */
  readonly reason?: string;
  /** The account a notification was applied to or found stale for; for the audit record only, never logged. */
  readonly account?: string;
}

function refused(status: number, error: string, reason?: string): SubscriptionOutcome {
  return { result: empty(status), error, ...(reason === undefined ? {} : { reason }) };
}

function ok(reason?: string): SubscriptionOutcome {
  return { result: empty(200), ...(reason === undefined ? {} : { reason }) };
}

function verifyOptions(config: SubscriptionConfig, environments: readonly AppleEnvironment[], now: Date): VerifyOptions {
  return { environments, now, ...(config.verify ?? {}) };
}

/** An instant as fixed-width UTC, or undefined for one outside years 0000 to 9999. */
function isoOf(epochMs: number): string | undefined {
  const date = new Date(epochMs);
  if (!Number.isFinite(epochMs) || Number.isNaN(date.getTime())) return undefined;
  const iso = date.toISOString();
  return /^\d{4}-/.test(iso) ? iso : undefined;
}

function signedTooFarAhead(signedDate: number, now: Date): boolean {
  return signedDate > now.getTime() + MAX_CLOCK_SKEW_MS;
}

function environmentId(environment: AppleEnvironment): 'sandbox' | 'production' {
  return environment === 'Sandbox' ? 'sandbox' : 'production';
}

/** What the verified transaction fields say, or a fixed reason if they cannot be a subscription record. */
function recordOf(
  tx: ReturnType<typeof verifyTransaction>,
  config: SubscriptionConfig,
  signedDate: number,
  graceExpiresDate?: number,
): SubscriptionWrite | string {
  const plan = config.products?.get(tx.productId);
  if (plan === undefined) return 'unknown_product';
  if (tx.type !== SUBSCRIPTION_TYPE) return 'not_a_subscription';
  if (tx.expiresDate === undefined) return 'no_expiry';
  if (!isOriginalTransactionId(tx.originalTransactionId)) return 'bad_original_transaction_id';
  const expiresAt = isoOf(Math.max(tx.expiresDate, graceExpiresDate ?? 0));
  const revokedAt = tx.revocationDate === undefined ? undefined : isoOf(tx.revocationDate);
  if (expiresAt === undefined || (tx.revocationDate !== undefined && revokedAt === undefined)) return 'bad_date';
  return {
    originalTransactionId: tx.originalTransactionId,
    subscription: { product_id: plan, expires_at: expiresAt, source: 'apple_transaction', environment: environmentId(tx.environment) },
    ...(revokedAt === undefined ? {} : { revokedAt }),
    signedDate,
  };
}

/** The request body, or undefined (400). */
export function parseTransactionRequest(event: ApiEvent): string | undefined {
  return parseJsonBody(event, SubscriptionTransactionRequestSchema)?.signed_transaction;
}

/**
 * The largest notification body accepted. A real notice holds two signed inner payloads, each with
 * its own certificate chain, base64 encoded twice: about 17 to 20 KB, over the 16 KiB of every other
 * route. The contract caps `signedPayload` at 32768 characters (the tighter bound; the verifier alone
 * would take MAX_JWS_LENGTH), so the body limit is that cap plus 1 KiB for the JSON around it.
 */
export const MAX_NOTIFICATION_BODY_BYTES = 32768 + 1024;

/** The notification body's signed payload, or the fixed reason it was refused (400). */
export function parseNotificationRequest(event: ApiEvent): { readonly signed: string } | { readonly reason: BodyRefusal } {
  const read = readJsonBody(event, AppleNotificationRequestSchema, MAX_NOTIFICATION_BODY_BYTES);
  return 'value' in read ? { signed: read.value.signedPayload } : read;
}

export async function postSubscriptionTransaction(
  store: SubscriptionStore,
  config: SubscriptionConfig,
  user: UserId,
  signedTransaction: string,
  now: Date,
): Promise<SubscriptionOutcome> {
  if (config.environments === undefined || config.products === undefined) return refused(503, 'SubscriptionConfigUnavailable');
  let tx: ReturnType<typeof verifyTransaction>;
  try {
    tx = verifyTransaction(signedTransaction, verifyOptions(config, config.environments, now));
  } catch (error) {
    if (error instanceof AppleSignedDataError) return refused(400, 'AppleSignedDataError', error.code);
    throw error;
  }
  if (signedTooFarAhead(tx.signedDate, now)) return refused(400, 'SubscriptionRejected', 'clock_skew');
  const write = recordOf(tx, config, tx.signedDate);
  if (typeof write === 'string') return refused(400, 'SubscriptionRejected', write);

  const claimed = await store.claimSubscription(user, write);
  if (claimed === 'owned_by_other') return refused(409, 'SubscriptionOwnedByOther');
  // A revoked transaction of an id the caller does not own (or that is unknown) is refused; of an id they own it is applied.
  if (claimed === 'rejected') return refused(400, 'SubscriptionRejected', 'revoked');
  if (claimed === 'no_profile') return refused(400, 'SubscriptionRejected', 'no_profile');
  const record = await store.getProfileRecord(user);
  if (record === undefined) return refused(400, 'SubscriptionRejected', 'no_profile');
  return { result: json(200, computeEntitlement(record, now)), reason: claimed };
}

/** After a valid signature these mean "not for this stage or not usable": acknowledged, nothing written. */
const IGNORED_AFTER_SIGNATURE: ReadonlySet<AppleSignedDataErrorCode> = new Set(['wrong_bundle_id', 'wrong_environment', 'bad_payload']);

function notificationFailure(error: unknown): SubscriptionOutcome {
  if (!(error instanceof AppleSignedDataError)) throw error;
  return IGNORED_AFTER_SIGNATURE.has(error.code) ? ok(error.code) : refused(400, 'AppleSignedDataError', error.code);
}

export async function postAppleNotification(
  store: Pick<SubscriptionStore, 'applyNotification'>,
  config: SubscriptionConfig,
  signedPayload: string,
  now: Date,
): Promise<SubscriptionOutcome> {
  if (config.environments === undefined || config.products === undefined) return refused(503, 'SubscriptionConfigUnavailable');
  const options = verifyOptions(config, config.environments, now);

  let notification: ReturnType<typeof verifyNotification>;
  try {
    notification = verifyNotification(signedPayload, options);
  } catch (error) {
    return notificationFailure(error);
  }
  if (signedTooFarAhead(notification.signedDate, now)) return refused(400, 'SubscriptionRejected', 'clock_skew');
  if (!isNotificationUuid(notification.notificationUUID)) return ok('bad_notification_uuid');
  // A type that carries no transaction (a change of the renewal setting, a test, a summary) changes nothing.
  if (notification.signedTransactionInfo === undefined) return ok('no_transaction');

  // The inner payloads are UNVERIFIED until they pass the same checks as the outer one.
  let tx: ReturnType<typeof verifyTransaction>;
  try {
    tx = verifyTransaction(notification.signedTransactionInfo, options);
  } catch (error) {
    return notificationFailure(error);
  }
  let grace: number | undefined;
  if (notification.signedRenewalInfo !== undefined) {
    try {
      const renewal = verifyRenewalInfo(notification.signedRenewalInfo, options);
      if (renewal.originalTransactionId !== tx.originalTransactionId) return ok('renewal_mismatch');
      if (renewal.environment !== notification.environment) return ok('renewal_environment_mismatch');
      grace = renewal.gracePeriodExpiresDate;
    } catch (error) {
      return notificationFailure(error);
    }
  }
  if (tx.environment !== notification.environment) return ok('environment_mismatch');
  const write = recordOf(tx, config, notification.signedDate, grace);
  if (typeof write === 'string') return ok(write);

  let account: string | undefined;
  const applied = await store.applyNotification(write, notification.notificationUUID, (sub) => {
    account = sub;
  });
  // An 'unknown' outcome names no account (the profile is gone or the account is being deleted).
  return { ...ok(applied), ...(account === undefined || applied === 'unknown' ? {} : { account }) };
}
