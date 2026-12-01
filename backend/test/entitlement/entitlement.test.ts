// The entitlement computation (M4-T8, ADR 0046 point 1, ADR 0039): a pure
// function of the stored creation time and subscription record and an injected
// clock. Boundaries of the 30 day trial, precedence, and every state.
import { describe, expect, it } from 'vitest';
import { EntitlementSchema } from '../../src/generated/contract.ts';
import { TRIAL_MS, computeEntitlement, isPaid } from '../../src/entitlement/entitlement.ts';
import type { StoredSubscription } from '../../src/entitlement/entitlement.ts';

const CREATED = '2026-11-01T10:00:00.000Z';
const created = Date.parse(CREATED);
const at = (ms: number): Date => new Date(created + ms);
const HOUR = 3_600_000;
const DAY = 24 * HOUR;

function sub(expiresAt: string, extra: Partial<StoredSubscription> = {}): StoredSubscription {
  return { product_id: 'explore_monthly', expires_at: expiresAt, source: 'apple_transaction', environment: 'sandbox', ...extra };
}

describe('the trial', () => {
  it('is 30 x 24 hours', () => {
    expect(TRIAL_MS).toBe(30 * DAY);
  });

  it('is on one millisecond after creation and at 29 days 23 hours', () => {
    expect(computeEntitlement({ createdAt: CREATED }, at(1)).state).toBe('trial');
    expect(computeEntitlement({ createdAt: CREATED }, at(29 * DAY + 23 * HOUR)).state).toBe('trial');
    expect(computeEntitlement({ createdAt: CREATED }, at(30 * DAY - 1)).state).toBe('trial');
  });

  it('is over at exactly 30 days', () => {
    expect(computeEntitlement({ createdAt: CREATED }, at(30 * DAY)).state).toBe('free');
    expect(computeEntitlement({ createdAt: CREATED }, at(30 * DAY + 1)).state).toBe('free');
  });

  it('is on at the moment of creation', () => {
    expect(computeEntitlement({ createdAt: CREATED }, at(0)).state).toBe('trial');
  });

  it('reads a clock before the creation time as trial, and never beyond creation + 30 days', () => {
    expect(computeEntitlement({ createdAt: CREATED }, at(-1000)).state).toBe('trial');
    expect(computeEntitlement({ createdAt: CREATED }, at(-HOUR)).trial_ends_on).toBe('2026-12-01');
    expect(computeEntitlement({ createdAt: CREATED }, at(-HOUR)).state).toBe('trial');
  });

  it('names the UTC date of the instant the trial ends', () => {
    expect(computeEntitlement({ createdAt: CREATED }, at(DAY)).trial_ends_on).toBe('2026-12-01');
    // 23:59:59.999 on 2026-11-30 + 30 days is 2026-12-30.
    expect(computeEntitlement({ createdAt: '2026-11-30T23:59:59.999Z' }, new Date('2026-12-01T00:00:00.000Z')).trial_ends_on).toBe('2026-12-30');
  });
});

describe('subscribed', () => {
  it('is on while the effective expiry is in the future, and off at the expiry instant', () => {
    const expires = '2026-12-20T00:00:00.000Z';
    const now = Date.parse(expires);
    expect(computeEntitlement({ createdAt: CREATED, subscription: sub(expires) }, new Date(now - 1)).state).toBe('subscribed');
    expect(computeEntitlement({ createdAt: CREATED, subscription: sub(expires) }, new Date(now)).state).toBe('expired');
  });

  it('wins over the trial', () => {
    const result = computeEntitlement({ createdAt: CREATED, subscription: sub('2027-01-01T00:00:00.000Z') }, at(DAY));
    expect(result.state).toBe('subscribed');
    expect(result.trial_ends_on).toBe('2026-12-01');
  });

  it('works without a creation time', () => {
    expect(computeEntitlement({ subscription: sub('2027-01-01T00:00:00.000Z') }, at(0)).state).toBe('subscribed');
  });

  it('returns the record without revoked_at, and the date of the expiry', () => {
    const result = computeEntitlement({ createdAt: CREATED, subscription: sub('2027-01-01T08:00:00.000Z') }, at(DAY));
    expect(result.expires_on).toBe('2027-01-01');
    expect(result.subscription).toEqual({ product_id: 'explore_monthly', expires_at: '2027-01-01T08:00:00.000Z', source: 'apple_transaction', environment: 'sandbox' });
    expect(EntitlementSchema.safeParse(result).success).toBe(true);
  });

  it('is off for a revoked record, even with a future expiry (a refund)', () => {
    const revoked = sub('2027-01-01T00:00:00.000Z', { revoked_at: '2026-11-20T00:00:00.000Z' });
    expect(computeEntitlement({ createdAt: CREATED, subscription: revoked }, at(60 * DAY)).state).toBe('expired');
    // Within the trial a revoked subscriber is back in the trial.
    expect(computeEntitlement({ createdAt: CREATED, subscription: revoked }, at(DAY)).state).toBe('trial');
    expect(JSON.stringify(computeEntitlement({ createdAt: CREATED, subscription: revoked }, at(60 * DAY)))).not.toContain('revoked');
  });
});

describe('expired and free', () => {
  it('expired: a lapsed subscription after the trial', () => {
    const result = computeEntitlement({ createdAt: CREATED, subscription: sub('2026-12-05T00:00:00.000Z') }, at(40 * DAY));
    expect(result.state).toBe('expired');
    expect(result.expires_on).toBe('2026-12-05');
  });

  it('a lapsed subscription inside the trial is trial', () => {
    expect(computeEntitlement({ createdAt: CREATED, subscription: sub('2026-11-05T00:00:00.000Z') }, at(10 * DAY)).state).toBe('trial');
  });

  it('free: trial over, never subscribed', () => {
    const result = computeEntitlement({ createdAt: CREATED }, at(31 * DAY));
    expect(result.state).toBe('free');
    expect(result.subscription).toBeUndefined();
    expect(result.expires_on).toBeUndefined();
  });

  it('free: no creation time and no record (no trial clock)', () => {
    const result = computeEntitlement({}, at(0));
    expect(result).toEqual({ state: 'free' });
  });

  it('paid access is trial or subscribed only', () => {
    expect(isPaid({ state: 'trial' })).toBe(true);
    expect(isPaid({ state: 'subscribed' })).toBe(true);
    expect(isPaid({ state: 'expired' })).toBe(false);
    expect(isPaid({ state: 'free' })).toBe(false);
  });
});
