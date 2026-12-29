// The subscription transaction (token) and Apple's server notification (no token: Apple's signature is the
// check, ADR 0046), with the audit record each one writes (ADR 0048 points 3, 4 and 7).
import type { AuditProcess } from '../../generated/audit.ts';
import { payloadDecision } from '../../audit/subscription.ts';
import { empty } from '../http.ts';
import {
  DEFAULT_ENVIRONMENTS,
  PLACEHOLDER_PRODUCTS,
  parseNotificationRequest,
  parseTransactionRequest,
  postAppleNotification,
  postSubscriptionTransaction,
} from '../subscription.ts';
import type { SubscriptionConfig, SubscriptionOutcome } from '../subscription.ts';
import type { ApiEvent } from '../http.ts';
import type { InputGuard, PathRoute } from '../route-table.ts';
import type { ApiDependencies } from '../router.ts';
import { BAD_REQUEST, attempt, defaultNow, jitteredDelay, outcomeOf } from './kit.ts';
import type { RouteDef } from './kit.ts';

/**
 * What a subscription route decided about a payload. A record of an applied
 * payload is written every time; an ignored or rejected one at most once per UTC
 * day and account, because anyone can send those at will (ADR 0048 point 3).
 */
async function auditPayload(deps: ApiDependencies, process: AuditProcess, outcome: SubscriptionOutcome, account: string | undefined): Promise<void> {
  const decided = payloadDecision(outcome);
  if (decided === undefined) return;
  await deps.audit?.(
    {
      actor: 'payload',
      process,
      ...(account === undefined ? {} : { subject: { kind: 'user' as const, id: account } }),
      ...decided,
      at: (deps.now ?? defaultNow)(),
    },
    { oncePerDay: decided.decision !== 'payload_applied' },
  );
}

/** The subscription transaction (M4-T10, ADR 0046 point 7). The caller is the token's subject; the body names no user. */
const subscriptionRoutesTable: RouteDef[] = [
  {
    method: 'POST',
    path: '/subscription/transactions',
    parameters: {},
    operation: 'postSubscriptionTransaction',
    guard: 'no_query',
    rateLimited: true,
    handle: async ({ event, user, deps }) => {
      const signed = parseTransactionRequest(event);
      if (signed === undefined) return BAD_REQUEST;
      if (deps.subscriptions === undefined) return { result: empty(500), error: 'SubscriptionsUnavailable' };
      const store = deps.subscriptions;
      const config = deps.subscriptionConfig ?? DEFAULT_SUBSCRIPTION_CONFIG;
      let outcome: SubscriptionOutcome;
      try {
        outcome = await attempt(() => postSubscriptionTransaction(store, config, user, signed, (deps.now ?? defaultNow)()), deps.retryDelayMs ?? jitteredDelay);
      } catch (error) {
        return outcomeOf(error);
      }
      await auditPayload(deps, 'subscription_transaction', outcome, user.value);
      return outcome;
    },
  },
];

const DEFAULT_SUBSCRIPTION_CONFIG: SubscriptionConfig = { environments: DEFAULT_ENVIRONMENTS, products: PLACEHOLDER_PRODUCTS };

/** A route that needs no token: Apple calls it, and Apple's signature is the check (ADR 0046). It never reads the authorizer. */
export interface PublicCall {
  readonly event: ApiEvent;
  readonly deps: ApiDependencies;
  /** Path parameters as sent, not yet checked. */
  readonly params: Readonly<Record<string, string>>;
}

export interface PublicRouteDef extends PathRoute {
  readonly operation: string;
  readonly guard?: InputGuard;
  readonly handle: (call: PublicCall) => Promise<SubscriptionOutcome>;
}

const publicRoutesTable: readonly PublicRouteDef[] = [
  {
    method: 'POST',
    path: '/apple/notifications',
    operation: 'postAppleNotification',
    guard: 'no_query',
    handle: async ({ event, deps }: PublicCall): Promise<SubscriptionOutcome> => {
      const parsed = parseNotificationRequest(event);
      if ('reason' in parsed) return { ...BAD_REQUEST, error: 'NotificationBodyRejected', reason: parsed.reason };
      const signed = parsed.signed;
      if (deps.subscriptions === undefined) return { result: empty(500), error: 'SubscriptionsUnavailable' };
      const store = deps.subscriptions;
      const config = deps.subscriptionConfig ?? DEFAULT_SUBSCRIPTION_CONFIG;
      let outcome: SubscriptionOutcome;
      try {
        outcome = await attempt(() => postAppleNotification(store, config, signed, (deps.now ?? defaultNow)()), deps.retryDelayMs ?? jitteredDelay);
      } catch (error) {
        return outcomeOf(error);
      }
      await auditPayload(deps, 'subscription_notification', outcome, outcome.account);
      return outcome;
    },
  },
];

export function subscriptionRoutes(): readonly RouteDef[] {
  return subscriptionRoutesTable;
}

export function publicRoutes(): readonly PublicRouteDef[] {
  return publicRoutesTable;
}
