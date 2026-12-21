// The repository's part of the answers, versions and dates of the profile (ADR 0112, 0113, 0114): defaults for left-out
// answers, the server-set dates, a write that raced, and the deletion of the item with its dates.
import { describe, expect, it } from 'vitest';
import { Repository, WriteConflictError, userPk } from '../../src/repository/index.ts';
import { agreementDatesAfter, agreementsOf } from '../../src/repository/agreements.ts';
import { ConditionTable } from './condition-table.ts';
import { verifiedUserId } from '../events.ts';

const ALICE = verifiedUserId('3f1c2b4a-9d8e-4f70-a1b2-c3d4e5f60718');
const T0 = new Date('2026-12-22T09:00:00.000Z');
const T1 = new Date('2026-12-22T10:00:00.000Z');
const T2 = new Date('2026-12-22T11:00:00.000Z');
const ALL = { contribute_to_aggregates: true, contribute_shelf_statistics: true, contribute_roaster_talks: true, offers: true, ai_coach: true, agreements_version: 1, ai_terms_version: 1 };
const profile = (consent: Record<string, unknown>) => ({ locale: 'en' as const, consent: { contribute_to_aggregates: false, ...consent } });

function setup(): { table: ConditionTable; repo: Repository; item: () => Record<string, unknown> | undefined } {
  const table = new ConditionTable();
  const repo = new Repository({ client: table.client, tableName: 'cupmark-test-main', newReviewKey: () => '44444444-2222-4333-8444-555555555555' });
  return { table, repo, item: () => table.get(userPk(ALICE), 'PROFILE') };
}

describe('putProfile: left-out answers and versions', () => {
  it('stores false for roaster talks and offers when a body leaves them out, and no agreements version', async () => {
    const { repo, item } = setup();
    await repo.putProfile(ALICE, profile(ALL), T0);
    const answer = await repo.putProfile(ALICE, profile({}), T1);
    expect(answer.consent).toEqual({ contribute_to_aggregates: false, contribute_shelf_statistics: false, contribute_roaster_talks: false, offers: false, ai_coach: true, ai_terms_version: 1 });
    expect(item()?.values).toEqual({ locale: 'en', consent: answer.consent });
  });

  it('a first write without any of them stores false for each', async () => {
    const { repo, item } = setup();
    await repo.putProfile(ALICE, profile({}), T0);
    expect(item()?.values).toEqual({ locale: 'en', consent: { contribute_to_aggregates: false, contribute_shelf_statistics: false, contribute_roaster_talks: false, offers: false } });
    expect(item()).not.toHaveProperty('answeredAt');
    expect(item()).not.toHaveProperty('aiTermsAt');
  });

  it('keeps the AI-terms version with a kept ai_coach, and replaces it when sent', async () => {
    const { repo } = setup();
    await repo.putProfile(ALICE, profile({ ai_coach: true, ai_terms_version: 2 }), T0);
    expect((await repo.putProfile(ALICE, profile({}), T1)).consent.ai_terms_version).toBe(2);
    expect((await repo.putProfile(ALICE, profile({ ai_terms_version: 3 }), T2)).consent.ai_terms_version).toBe(3);
  });
});

describe('putProfile: the dates', () => {
  it('stores the dates the function decides, set from the write time and never from the body', async () => {
    const { repo, item } = setup();
    await repo.putProfile(ALICE, profile(ALL), T0);
    expect(item()).toMatchObject({ answeredAt: T0.toISOString(), aiTermsAt: T0.toISOString() });
    await repo.putProfile(ALICE, profile({ ...ALL, offers: false }), T1);
    expect(item()).toMatchObject({ answeredAt: T1.toISOString(), aiTermsAt: T0.toISOString() });
    await repo.putProfile(ALICE, profile({ ...ALL, offers: false, ai_coach: false }), T2);
    expect(item()).toMatchObject({ answeredAt: T1.toISOString(), aiTermsAt: T2.toISOString() });
    expect(JSON.stringify(item()?.values)).not.toMatch(/answeredAt|aiTermsAt|answered_at|ai_terms_at/);
  });

  it('a replayed write changes neither date nor updatedAt of the dates, and the dates come back on the record', async () => {
    const { repo, item } = setup();
    await repo.putProfile(ALICE, profile(ALL), T0);
    await repo.putProfile(ALICE, profile(ALL), T2);
    expect(item()).toMatchObject({ answeredAt: T0.toISOString(), aiTermsAt: T0.toISOString() });
    expect(await repo.getProfileRecord(ALICE)).toMatchObject({ answeredAt: T0.toISOString(), aiTermsAt: T0.toISOString() });
  });

  it('a write that moves a date but lost a race to another write is a WriteConflictError and stores nothing', async () => {
    const { table, repo, item } = setup();
    await repo.putProfile(ALICE, profile({ ...ALL, offers: false }), T0);
    const before = item();
    table.beforeTransaction = () => {
      const current = table.get(userPk(ALICE), 'PROFILE') ?? {};
      table.put({ ...current, updatedAt: '2026-12-22T09:30:00.000Z' });
      table.beforeTransaction = undefined;
    };
    await expect(repo.putProfile(ALICE, profile(ALL), T1)).rejects.toThrow(WriteConflictError);
    expect(item()).toEqual({ ...before, updatedAt: '2026-12-22T09:30:00.000Z' });
  });

  it('a corrupt stored date fails the read instead of being trusted', async () => {
    const { table, repo } = setup();
    await repo.putProfile(ALICE, profile(ALL), T0);
    table.put({ ...(table.get(userPk(ALICE), 'PROFILE') ?? {}), answeredAt: 'yesterday' });
    await expect(repo.getProfileRecord(ALICE)).rejects.toThrow();
  });
});

describe('account deletion removes the profile item with its dates', () => {
  it('the item and its answers, versions and dates are gone', async () => {
    const { repo, item } = setup();
    await repo.putProfile(ALICE, profile(ALL), T0);
    expect(item()).toMatchObject({ answeredAt: T0.toISOString() });
    await repo.deleteUserPartition(ALICE);
    expect(item()).toBeUndefined();
    expect(await repo.getProfileRecord(ALICE)).toBeUndefined();
  });
});

describe('agreementDatesAfter and agreementsOf', () => {
  const stored = (consent: Record<string, unknown>, dates = {}) => ({ values: profile(consent), ...dates });
  const AT = '2026-12-22T12:00:00.000Z';

  it('a first write dates only what was answered', () => {
    expect(agreementDatesAfter(undefined, profile({}), AT)).toEqual({});
    expect(agreementDatesAfter(undefined, profile({ offers: true }), AT)).toEqual({ answeredAt: AT });
    expect(agreementDatesAfter(undefined, profile({ ai_coach: true }), AT)).toEqual({ aiTermsAt: AT });
    expect(agreementDatesAfter(undefined, profile({ ai_coach: false, ai_terms_version: 1 }), AT)).toEqual({ aiTermsAt: AT });
  });

  it('keeps stored dates when nothing changes, and treats an absent answer as false', () => {
    const dates = { answeredAt: '2026-01-01T00:00:00.000Z', aiTermsAt: '2026-02-01T00:00:00.000Z' };
    expect(agreementDatesAfter(stored({}, dates), profile({ offers: false, ai_coach: false }), AT)).toEqual(dates);
  });

  it('the object has only what exists', () => {
    expect(agreementsOf(profile({}), {})).toEqual({});
    expect(agreementsOf(profile({ agreements_version: 2 }), { aiTermsAt: AT })).toEqual({ ai_terms_at: AT, agreements_version: 2 });
  });
});
