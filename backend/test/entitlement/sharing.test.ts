// Who counts (ADR 0102): unit tests of the one decision function.
import { describe, expect, it } from 'vitest';
import type { StoredSubscription } from '../../src/entitlement/entitlement.ts';
import { canOptOut, sharingOf } from '../../src/entitlement/sharing.ts';

const CREATED = '2026-11-01T10:00:00.000Z';
const NOW = new Date('2026-11-10T10:00:00.000Z');
const LATER = new Date('2027-01-10T10:00:00.000Z');
const sub = (expiresAt: string, revokedAt?: string): StoredSubscription => ({ product_id: 'explore_annual', expires_at: expiresAt, source: 'apple_transaction', environment: 'production', ...(revokedAt === undefined ? {} : { revoked_at: revokedAt }) });
const values = (optOut?: boolean) => ({ consent: { ...(optOut === undefined ? {} : { sharing_opt_out: optOut }) } });

describe('sharingOf', () => {
  it('a subscribed person may opt out; the opt-out takes them out', () => {
    const subscription = sub('2027-11-01T10:00:00.000Z');
    expect(sharingOf({ values: values(true), createdAt: CREATED, subscription }, NOW)).toEqual({ opt_out_available: true, counts_in_aggregates: false });
    expect(sharingOf({ values: values(false), createdAt: CREATED, subscription }, NOW)).toEqual({ opt_out_available: true, counts_in_aggregates: true });
    expect(sharingOf({ values: values(), createdAt: CREATED, subscription }, NOW)).toEqual({ opt_out_available: true, counts_in_aggregates: true });
  });

  it('the trial counts as free: no opt-out, and a stored opt-out is not used', () => {
    expect(sharingOf({ values: values(true), createdAt: CREATED }, NOW)).toEqual({ opt_out_available: false, counts_in_aggregates: true });
  });

  it('free, expired and revoked people count whatever is stored, and the same person counts again after the expiry', () => {
    const subscription = sub('2026-12-01T10:00:00.000Z');
    expect(sharingOf({ values: values(true), createdAt: CREATED, subscription }, NOW).counts_in_aggregates).toBe(false);
    expect(sharingOf({ values: values(true), createdAt: CREATED, subscription }, LATER)).toEqual({ opt_out_available: false, counts_in_aggregates: true });
    expect(sharingOf({ values: values(true), createdAt: CREATED }, LATER).counts_in_aggregates).toBe(true);
    expect(sharingOf({ values: values(true), createdAt: CREATED, subscription: sub('2027-11-01T10:00:00.000Z', '2026-11-05T10:00:00.000Z') }, NOW).counts_in_aggregates).toBe(true);
  });

  it('a profile without a creation time or subscription counts', () => {
    expect(sharingOf({ values: values(true) }, NOW)).toEqual({ opt_out_available: false, counts_in_aggregates: true });
  });

  it('canOptOut is true only for subscribed', () => {
    expect(canOptOut({ state: 'subscribed' })).toBe(true);
    for (const state of ['trial', 'expired', 'free'] as const) expect(canOptOut({ state })).toBe(false);
  });
});
