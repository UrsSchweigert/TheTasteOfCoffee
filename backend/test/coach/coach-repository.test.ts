// The coach's counters, lock, global spend and brake in the table (M15-T6; ADR 0078 point 11,
// addendum of 2026-12-09 sections 1, 2, 5), against an in-memory table whose sends interleave:
// concurrent requests of one account cannot pass the lock, concurrent requests of many accounts
// cannot pass the global cap, a refusal writes nothing, every item has a TTL, and account deletion
// removes the account's counters and lock.
import { describe, expect, it } from 'vitest';
import { UNITS_PER_CREDIT } from '../../src/coach/config.ts';
import type { ReserveOutcome } from '../../src/coach/store.ts';
import { AccountDeletedError, CoachRepository, Repository, coachBrakeKey, coachSpendKey, coachStateKey, tombstoneKey, userPk } from '../../src/repository/index.ts';
import { verifiedUserId } from '../events.ts';
import { FakeTable } from './fake-table.ts';
import { testConfig } from './support.ts';

const ALICE = verifiedUserId('3f1c2b4a-9d8e-4f70-a1b2-c3d4e5f60718');
const PAID = 500 * UNITS_PER_CREDIT;
const T0 = new Date('2026-12-14T10:00:00.000Z');
const at = (seconds: number): Date => new Date(T0.getTime() + seconds * 1000);
const WORST_NANO = 1500 * 1100 + 400 * 5500;

function repository(table: FakeTable, overrides: Parameters<typeof testConfig>[0] = {}): CoachRepository {
  return new CoachRepository({ client: table.client, tableName: 'cupmark-test-main', config: testConfig(overrides), sleep: () => new Promise((resolve) => setImmediate(resolve)) });
}

function user(n: number): ReturnType<typeof verifiedUserId> {
  return verifiedUserId(`00000000-0000-4000-8000-${String(n).padStart(12, '0')}`);
}

const okCount = (outcomes: readonly ReserveOutcome[]): number => outcomes.filter((outcome) => outcome.ok).length;

describe('the coach repository', () => {
  it('reserves the worst case on the account and the global spend in one write, and settles the real units', async () => {
    const table = new FakeTable();
    const coach = repository(table);
    const outcome = await coach.reserve(ALICE, T0, PAID);
    expect(outcome.ok).toBe(true);
    if (!outcome.ok) return;
    const state = table.get(userPk(ALICE), 'COACH#STATE');
    expect(state).toMatchObject({ type: 'COACH_STATE', rev: 1, monthUnits: 3500, dayUnits: 3500, month: '2026-12' });
    expect(table.get('COACH_SPEND#2026-12', 'META')).toMatchObject({ spendNano: WORST_NANO });
    expect(await coach.monthUnits(ALICE, at(1))).toBe(3500);

    const after = await coach.settle(ALICE, outcome.reservation, { kind: 'charged', units: 1200 + 5 * 300 }, { inputTokens: 1200, outputTokens: 300 }, at(2));
    expect(after).toBe(2700);
    expect(table.get(userPk(ALICE), 'COACH#STATE')).toMatchObject({ rev: 2, monthUnits: 2700, dayUnits: 2700 });
    expect(table.get(userPk(ALICE), 'COACH#STATE')?.lock).toBeUndefined();
    expect(table.get('COACH_SPEND#2026-12', 'META')).toMatchObject({ spendNano: 1200 * 1100 + 300 * 5500 });
  });

  it('a released call gives the month back and keeps the global reservation', async () => {
    const table = new FakeTable();
    const coach = repository(table);
    const outcome = await coach.reserve(ALICE, T0, PAID);
    if (!outcome.ok) throw new Error('refused');
    expect(await coach.settle(ALICE, outcome.reservation, { kind: 'released' }, undefined, at(2))).toBe(0);
    expect(table.get(userPk(ALICE), 'COACH#STATE')).toMatchObject({ monthUnits: 0, dayUnits: 3500 });
    expect(table.get('COACH_SPEND#2026-12', 'META')).toMatchObject({ spendNano: WORST_NANO });
  });

  it('concurrent requests of one account: exactly one passes the lock, the others are busy and write nothing', async () => {
    const table = new FakeTable();
    const coach = repository(table);
    const outcomes = await Promise.all(Array.from({ length: 12 }, () => coach.reserve(ALICE, T0, PAID)));
    expect(okCount(outcomes)).toBe(1);
    for (const outcome of outcomes) if (!outcome.ok) expect(outcome.refusal.code).toBe('busy');
    expect(table.get(userPk(ALICE), 'COACH#STATE')).toMatchObject({ monthUnits: 3500, dayUnits: 3500 });
    expect(table.get('COACH_SPEND#2026-12', 'META')).toMatchObject({ spendNano: WORST_NANO });
  });

  it('concurrent requests of many accounts cannot pass the global cap', async () => {
    const table = new FakeTable();
    // 2 US cents are 20,000,000 nano-USD: 5 worst cases (3,850,000 each at the Haiku 4.5 price) fit, the 6th does not.
    const coach = repository(table, { global_cap_usd_cents: 2 });
    const outcomes = await Promise.all(Array.from({ length: 40 }, (_, n) => coach.reserve(user(n + 1), T0, PAID)));
    expect(okCount(outcomes)).toBe(5);
    for (const outcome of outcomes) if (!outcome.ok) expect(outcome.refusal).toEqual({ code: 'not_available' });
    const spend = table.get('COACH_SPEND#2026-12', 'META')?.spendNano;
    expect(spend).toBe(5 * WORST_NANO);
    expect(Number(spend)).toBeLessThanOrEqual(20_000_000);
    // Refused accounts have no item at all.
    expect(table.partition('USER#')).toHaveLength(5);
    expect(await coach.globalAvailable(T0)).toBe(false);
  });

  it('the global cap refuses even with a stale read (the conditional addition decides)', async () => {
    const table = new FakeTable();
    table.put({ ...coachSpendKey('2026-12'), type: 'COACH_SPEND', spendNano: 10_000_000 - WORST_NANO, expires_at: 1 });
    const coach = repository(table, { global_cap_usd_cents: 1 });
    const [first, second] = await Promise.all([coach.reserve(user(1), T0, PAID), coach.reserve(user(2), T0, PAID)]);
    expect([first.ok, second.ok].filter(Boolean)).toHaveLength(1);
  });

  it('an account that repeats a failing or dropped request every 10 seconds is stopped by the windows, its month untouched', async () => {
    const table = new FakeTable();
    const coach = repository(table);
    const codes = new Map<string, number>();
    let admitted = 0;
    // Six hours of a request every 10 seconds; every admitted call fails (no token counts) or is dropped (real units known).
    for (let second = 0; second < 6 * 3600; second += 10) {
      const now = at(second);
      const outcome = await coach.reserve(ALICE, now, PAID);
      if (!outcome.ok) {
        codes.set(outcome.refusal.code, (codes.get(outcome.refusal.code) ?? 0) + 1);
        continue;
      }
      admitted += 1;
      const dropped = admitted % 2 === 0;
      await coach.settle(ALICE, outcome.reservation, dropped ? { kind: 'released', units: 3000 } : { kind: 'released' }, undefined, at(second + 2));
      expect(await coach.monthUnits(ALICE, at(second + 3))).toBe(0);
    }
    // At most 6 credits in any 3 minutes (the overshoot is one call), and 60 credits in the UTC day.
    expect(codes.get('short_window_limit')).toBeGreaterThan(0);
    expect(codes.get('day_limit')).toBeGreaterThan(0);
    const state = table.get(userPk(ALICE), 'COACH#STATE');
    expect(state).toMatchObject({ monthUnits: 0 });
    expect(Number(state?.dayUnits)).toBeLessThan(60_000 + 3500);
    expect(admitted).toBeLessThanOrEqual(19);
    // The global spend keeps every reservation (Bedrock may still bill).
    expect(table.get('COACH_SPEND#2026-12', 'META')?.spendNano).toBe(admitted * WORST_NANO);
  });

  it('a refusal of the account writes nothing', async () => {
    const table = new FakeTable();
    const coach = repository(table);
    const first = await coach.reserve(ALICE, T0, PAID);
    if (!first.ok) throw new Error('refused');
    const before = structuredClone([...table.items.entries()]);
    expect(await coach.reserve(ALICE, at(1), PAID)).toMatchObject({ ok: false, refusal: { code: 'busy' } });
    expect([...table.items.entries()]).toEqual(before);
  });

  it('refuses a deleted account (the tombstone) without writing', async () => {
    const table = new FakeTable();
    table.put({ ...tombstoneKey(ALICE), deletedAt: T0.toISOString(), expires_at: Math.floor(T0.getTime() / 1000) + 7200 });
    await expect(repository(table).reserve(ALICE, T0, PAID)).rejects.toBeInstanceOf(AccountDeletedError);
    expect(table.get(userPk(ALICE), 'COACH#STATE')).toBeUndefined();
    expect(table.get('COACH_SPEND#2026-12', 'META')).toBeUndefined();
  });

  it('account deletion removes the counters and the lock; the stage items hold no user', async () => {
    const table = new FakeTable();
    const coach = repository(table);
    const outcome = await coach.reserve(ALICE, T0, PAID);
    if (!outcome.ok) throw new Error('refused');
    await coach.recordFailure(T0);
    expect(table.get(userPk(ALICE), 'COACH#STATE')?.lock).toBeDefined();
    await new Repository({ client: table.client, tableName: 'cupmark-test-main' }).deleteUserPartition(ALICE);
    expect(table.get(userPk(ALICE), 'COACH#STATE')).toBeUndefined();
    expect(table.partition(userPk(ALICE))).toHaveLength(0);
    for (const item of [...table.partition('COACH_SPEND#'), ...table.partition('COACH_BRAKE')]) expect(JSON.stringify(item)).not.toContain(ALICE.value);
    // A settlement after the deletion recreates nothing.
    await coach.settle(ALICE, outcome.reservation, { kind: 'charged', units: 3000 }, { inputTokens: 1500, outputTokens: 300 }, at(2));
    expect(table.partition(userPk(ALICE))).toHaveLength(0);
  });

  it('every coach item expires by TTL', async () => {
    const table = new FakeTable();
    const coach = repository(table);
    const outcome = await coach.reserve(ALICE, T0, PAID);
    if (!outcome.ok) throw new Error('refused');
    await coach.recordFailure(T0);
    const january = Date.UTC(2027, 0, 1) / 1000;
    expect(table.get(coachStateKey(ALICE).pk, coachStateKey(ALICE).sk)?.expires_at).toBe(january + 2 * 86400);
    expect(table.get(coachSpendKey('2026-12').pk, 'META')?.expires_at).toBe(january + 35 * 86400);
    expect(table.get(coachBrakeKey().pk, 'META')?.expires_at).toBe(Math.floor(T0.getTime() / 1000) + 60 + 3600);
    for (const item of table.items.values()) expect(typeof item.expires_at).toBe('number');
  });

  it('the brake engages after 5 failures within a minute, also when they are recorded at once', async () => {
    const table = new FakeTable();
    const coach = repository(table);
    await Promise.all(Array.from({ length: 4 }, () => coach.recordFailure(T0)));
    expect(await coach.brakeHolds(T0)).toBe(false);
    await coach.recordFailure(at(30));
    expect(await coach.brakeHolds(at(30))).toBe(true);
    expect(await coach.brakeHolds(at(30 + 299))).toBe(true);
    expect(await coach.brakeHolds(at(30 + 300))).toBe(false);
  });

  it('a failing table fails the call (the route answers 500) and writes nothing', async () => {
    const table = new FakeTable();
    table.failWith = 'InternalServerError';
    await expect(repository(table).reserve(ALICE, T0, PAID)).rejects.toThrow('table is down');
    expect(table.items.size).toBe(0);
  });
});
