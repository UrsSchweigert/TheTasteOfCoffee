// What the two subscription routes decided, as audit ids (M4-T35; ADR 0048 point
// 3). A pure mapping from the outcome the route already returns: it reads fixed
// error names and reason codes only, never a payload.
import type { SubscriptionOutcome } from '../api/subscription.ts';
import type { AuditDecision, AuditReason } from '../generated/audit.ts';

export interface PayloadDecision {
  readonly decision: Extract<AuditDecision, 'payload_applied' | 'payload_ignored' | 'payload_rejected'>;
  readonly reason: AuditReason;
}

const REASONS: ReadonlyMap<string, AuditReason> = new Map<string, AuditReason>([
  // Store outcomes.
  ['stale', 'older_signed_date'],
  ['unknown', 'unknown_user'],
  // A refusal of the transaction route.
  ['no_profile', 'unknown_user'],
  // Verification codes: the signature or its chain.
  ['malformed', 'bad_signature'],
  ['bad_algorithm', 'bad_signature'],
  ['missing_chain', 'bad_signature'],
  ['wrong_root', 'bad_signature'],
  ['bad_chain', 'bad_signature'],
  ['certificate_not_valid_now', 'bad_signature'],
  ['missing_marker', 'bad_signature'],
  ['bad_signature', 'bad_signature'],
  // A server-side fault, not the payload's.
  ['root_not_configured', 'run_error'],
  // Another environment.
  ['wrong_environment', 'wrong_environment'],
  ['environment_mismatch', 'wrong_environment'],
  ['renewal_environment_mismatch', 'wrong_environment'],
]);

function reasonOf(code: string | undefined): AuditReason {
  return (code === undefined ? undefined : REASONS.get(code)) ?? 'none';
}

/**
 * The decision of a subscription route's outcome, or undefined if nothing was
 * decided about a payload (a bad request body, a bad stage setting, a failure
 * that Apple or the app will retry).
 */
export function payloadDecision(outcome: SubscriptionOutcome): PayloadDecision | undefined {
  const status = outcome.result.statusCode;
  if (status === 200) {
    // `applied`, or a store outcome or a verified payload that changed nothing.
    if (outcome.reason === 'applied') return { decision: 'payload_applied', reason: 'none' };
    return { decision: 'payload_ignored', reason: reasonOf(outcome.reason) };
  }
  if (status === 409) return { decision: 'payload_rejected', reason: 'none' };
  // A 400 without one of these error names is a body that did not parse: there was no payload.
  if (status === 400 && (outcome.error === 'AppleSignedDataError' || outcome.error === 'SubscriptionRejected')) {
    return { decision: 'payload_rejected', reason: reasonOf(outcome.reason) };
  }
  return undefined;
}
