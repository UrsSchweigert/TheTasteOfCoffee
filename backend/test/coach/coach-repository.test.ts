// The coach's counters, lock, global spend and brake in the table (M15-T6; ADR 0078 point 11,
// addendum of 2026-12-09 sections 1, 2, 5), against an in-memory table whose sends interleave:
// concurrent requests of one account cannot pass the lock, concurrent requests of many accounts
// cannot pass the global cap, a refusal writes nothing, every item has a TTL, and account deletion
// removes the account's counters and lock.
import { TransactWriteCommand } from '@aws-sdk/lib-dynamodb';
import type { DynamoDBDocumentClient } from '@aws-sdk/lib-dynamodb';
import { describe, expect, it } from 'vitest';
import { UNITS_PER_CREDIT } from '../../src/coach/config.ts';
import type { ReserveOutcome } from '../../src/coach/store.ts';
import { AccountDeletedError, CoachRepository, Repository, coachBrakeKey, coachBrewSessionKey, coachSpendKey, coachStateKey, tombstoneKey, userPk } from '../../src/repository/index.ts';
import { verifiedUserId } from '../events.ts';
import { FakeTable } from './fake-table.ts';
import { testConfig } from './support.ts';

const ALICE = verifiedUserId('3f1c2b4a-9d8e-4f70-a1b2-c3d4e5f60718');
const PAID = 500 * UNITS_PER_CREDIT;
const T0 = new Date('2026-12-14T10:00:00.000Z');
const at = (seconds: number): Date => new Date(T0.getTime() + seconds * 1000);
const WORST_NANO = 1500 * 1100 + 500 * 5500;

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
    expect(state).toMatchObject({ type: 'COACH_STATE', rev: 1, monthUnits: 4000, dayUnits: 4000, month: '2026-12' });
    expect(table.get('COACH_SPEND#2026-12', 'META')).toMatchObject({ spendNano: WORST_NANO });
    expect(await coach.monthUnits(ALICE, at(1))).toBe(4000);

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
    expect(table.get(userPk(ALICE), 'COACH#STATE')).toMatchObject({ monthUnits: 0, dayUnits: 4000 });
    expect(table.get('COACH_SPEND#2026-12', 'META')).toMatchObject({ spendNano: WORST_NANO });
  });

  it('concurrent requests of one account: exactly one passes the lock, the others are busy and write nothing', async () => {
    const table = new FakeTable();
    const coach = repository(table);
    const outcomes = await Promise.all(Array.from({ length: 12 }, () => coach.reserve(ALICE, T0, PAID)));
    expect(okCount(outcomes)).toBe(1);
    for (const outcome of outcomes) if (!outcome.ok) expect(outcome.refusal.code).toBe('busy');
    expect(table.get(userPk(ALICE), 'COACH#STATE')).toMatchObject({ monthUnits: 4000, dayUnits: 4000 });
    expect(table.get('COACH_SPEND#2026-12', 'META')).toMatchObject({ spendNano: WORST_NANO });
  });

  it('concurrent requests of many accounts cannot pass the global cap', async () => {
    const table = new FakeTable();
    // 3 US cents are 30,000,000 nano-USD: 6 worst cases (4,400,000 each at the Haiku 4.5 price) fit, the 7th does not.
    const coach = repository(table, { global_cap_usd_cents: 3 });
    const outcomes = await Promise.all(Array.from({ length: 40 }, (_, n) => coach.reserve(user(n + 1), T0, PAID)));
    expect(okCount(outcomes)).toBe(6);
    for (const outcome of outcomes) if (!outcome.ok) expect(outcome.refusal).toEqual({ code: 'not_available' });
    const spend = table.get('COACH_SPEND#2026-12', 'META')?.spendNano;
    expect(spend).toBe(6 * WORST_NANO);
    expect(Number(spend)).toBeLessThanOrEqual(30_000_000);
    // Refused accounts have no item at all.
    expect(table.partition('USER#')).toHaveLength(6);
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
    expect(Number(state?.dayUnits)).toBeLessThan(60_000 + 4000);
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

  describe('extend (the one retry of a dropped answer)', () => {
    async function reserved(table: FakeTable, coach: CoachRepository): Promise<Extract<ReserveOutcome, { ok: true }>['reservation']> {
      const outcome = await coach.reserve(ALICE, T0, PAID);
      if (!outcome.ok) throw new Error('refused');
      expect(table.get(userPk(ALICE), 'COACH#STATE')).toMatchObject({ monthUnits: 4000 });
      return outcome.reservation;
    }

    it('raises the account and the spend by one more worst case', async () => {
      const table = new FakeTable();
      const coach = repository(table);
      const raised = await coach.extend(ALICE, await reserved(table, coach), PAID, at(5));
      expect(raised).toMatchObject({ monthUnits: 8000, reservedNano: 2 * WORST_NANO, lock: { reservedUnits: 8000 } });
      expect(table.get(userPk(ALICE), 'COACH#STATE')).toMatchObject({ monthUnits: 8000, dayUnits: 8000 });
      expect(table.get('COACH_SPEND#2026-12', 'META')).toMatchObject({ spendNano: 2 * WORST_NANO });
    });

    it('gives no retry after the account deletion began, and writes nothing', async () => {
      const table = new FakeTable();
      const coach = repository(table);
      const reservation = await reserved(table, coach);
      table.put({ ...tombstoneKey(ALICE), deletedAt: T0.toISOString(), expires_at: Math.floor(T0.getTime() / 1000) + 7200 });
      const before = structuredClone([...table.items.entries()]);
      expect(await coach.extend(ALICE, reservation, PAID, at(5))).toBeUndefined();
      expect([...table.items.entries()]).toEqual(before);
    });

    it('the conditional addition decides when another account moved the spend after the read: no retry, nothing written', async () => {
      const table = new FakeTable();
      const config = testConfig({ global_cap_usd_cents: 1 });
      let moved = false;
      const client = {
        send: (command: unknown): Promise<unknown> => {
          if (command instanceof TransactWriteCommand && !moved && (command.input.TransactItems ?? []).length === 3 && command.input.TransactItems?.[0]?.Put?.Item?.rev === 2) {
            moved = true;
            table.put({ ...coachSpendKey('2026-12'), type: 'COACH_SPEND', spendNano: 5_700_000, expires_at: 1 });
          }
          return (table.client.send as (command: unknown) => Promise<unknown>)(command);
        },
      } as unknown as DynamoDBDocumentClient;
      const coach = new CoachRepository({ client, tableName: 'cupmark-test-main', config, sleep: () => Promise.resolve() });
      const reservation = await reserved(table, coach);
      expect(await coach.extend(ALICE, reservation, PAID, at(5))).toBeUndefined();
      expect(moved).toBe(true);
      expect(table.get(userPk(ALICE), 'COACH#STATE')).toMatchObject({ monthUnits: 4000, dayUnits: 4000 });
      expect(table.get('COACH_SPEND#2026-12', 'META')).toMatchObject({ spendNano: 5_700_000 });
    });

    it('a later request closes a raised lock that never settled: 8,000 back to the month, 8,000 kept in the day and the window', async () => {
      const table = new FakeTable();
      // A wide window, so that the raised reservation does not itself refuse the next request.
      const coach = repository(table, { window_credits: 100 });
      const reservation = await reserved(table, coach);
      expect(await coach.extend(ALICE, reservation, PAID, at(5))).toBeDefined();
      const next = await coach.reserve(ALICE, at(40), PAID);
      expect(next.ok).toBe(true);
      const state = table.get(userPk(ALICE), 'COACH#STATE');
      expect(state).toMatchObject({ monthUnits: 4000, dayUnits: 12_000 });
      expect((state?.window as { units: number }[]).map((entry) => entry.units).sort()).toEqual([4000, 8000]);
    });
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

  describe('the brew session', () => {
    const SESSION = '01HZX3V9K5M7N2P4Q6R8S0T1VW';
    const sessionItem = (steps: number, expiresAt = Math.floor(T0.getTime() / 1000) + 3 * 3600): Record<string, unknown> => ({ ...coachBrewSessionKey(ALICE, SESSION), type: 'COACH_BREW', steps, expires_at: expiresAt });

    it('a first step starts a session with one step in the same transaction as the reservation, in the brew windows', async () => {
      const table = new FakeTable();
      const coach = new CoachRepository({ client: table.client, tableName: 'cupmark-test-main', config: testConfig(), sleep: () => Promise.resolve(), newSessionId: () => SESSION });
      const outcome = await coach.reserve(ALICE, T0, PAID, { session: undefined });
      expect(outcome).toMatchObject({ ok: true, reservation: { brew: { session: SESSION, stepsUsed: 1 }, lock: { windows: 'brew' } } });
      expect(table.get(userPk(ALICE), `COACH#BREW#${SESSION}`)).toEqual({ ...sessionItem(1), memoryKey: expect.any(Uint8Array) as unknown });
      expect(table.get(userPk(ALICE), 'COACH#STATE')).toMatchObject({ monthUnits: 4000, dayUnits: 0, window: [], brewDay: '2026-12-14', brewDayUnits: 4000 });
      expect(table.commands.filter((name) => name === 'TransactWriteCommand')).toHaveLength(1);
    });

    it('concurrent steps of one session: exactly one passes and is counted, the others are busy and write nothing', async () => {
      const table = new FakeTable();
      table.put(sessionItem(5));
      const coach = repository(table);
      const outcomes = await Promise.all(Array.from({ length: 12 }, () => coach.reserve(ALICE, T0, PAID, { session: SESSION })));
      expect(okCount(outcomes)).toBe(1);
      for (const outcome of outcomes) if (!outcome.ok) expect(outcome.refusal.code).toBe('busy');
      expect(table.get(userPk(ALICE), `COACH#BREW#${SESSION}`)).toMatchObject({ steps: 6 });
    });

    it('concurrent first steps never share a session: each starts its own or is busy', async () => {
      const table = new FakeTable();
      const coach = repository(table);
      const outcomes = await Promise.all(Array.from({ length: 8 }, () => coach.reserve(ALICE, T0, PAID, { session: undefined })));
      expect(okCount(outcomes)).toBe(1);
      expect(table.partition(userPk(ALICE)).filter((item) => String(item.sk).startsWith('COACH#BREW#'))).toHaveLength(1);
    });

    it('the count is raised by a conditional ADD: a session that reached the cap after the read is not passed, and nothing is written', async () => {
      const table = new FakeTable();
      table.put(sessionItem(11));
      let moved = false;
      const client = {
        send: (command: unknown): Promise<unknown> => {
          if (command instanceof TransactWriteCommand && !moved) {
            // Another write takes the session to the cap between this request's read and its write.
            moved = true;
            table.put(sessionItem(12));
          }
          return (table.client.send as (command: unknown) => Promise<unknown>)(command);
        },
      } as unknown as DynamoDBDocumentClient;
      const coach = new CoachRepository({ client, tableName: 'cupmark-test-main', config: testConfig(), sleep: () => Promise.resolve() });
      expect(await coach.reserve(ALICE, T0, PAID, { session: SESSION })).toEqual({ ok: false, refusal: { code: 'brew_cap_reached' } });
      expect(moved).toBe(true);
      expect(table.get(userPk(ALICE), `COACH#BREW#${SESSION}`)).toMatchObject({ steps: 12 });
      expect(table.get(userPk(ALICE), 'COACH#STATE')).toBeUndefined();
      expect(table.get('COACH_SPEND#2026-12', 'META')).toBeUndefined();
    });

    it('the write refuses a session that ended after the read, and nothing is written', async () => {
      const table = new FakeTable();
      table.put(sessionItem(3));
      let moved = false;
      const client = {
        send: (command: unknown): Promise<unknown> => {
          if (command instanceof TransactWriteCommand && !moved) {
            moved = true;
            table.put(sessionItem(3, Math.floor(T0.getTime() / 1000)));
          }
          return (table.client.send as (command: unknown) => Promise<unknown>)(command);
        },
      } as unknown as DynamoDBDocumentClient;
      const coach = new CoachRepository({ client, tableName: 'cupmark-test-main', config: testConfig(), sleep: () => Promise.resolve() });
      expect(await coach.reserve(ALICE, T0, PAID, { session: SESSION })).toEqual({ ok: false, refusal: { code: 'brew_session_unknown' } });
      expect(table.get(userPk(ALICE), 'COACH#STATE')).toBeUndefined();
    });

    it('the settlement and the retry move the brew windows of a brew reservation', async () => {
      const table = new FakeTable();
      table.put(sessionItem(0));
      const coach = repository(table);
      const outcome = await coach.reserve(ALICE, T0, PAID, { session: SESSION });
      if (!outcome.ok) throw new Error('refused');
      const raised = await coach.extend(ALICE, outcome.reservation, PAID, at(5));
      expect(raised).toMatchObject({ brew: { session: SESSION, stepsUsed: 1 }, lock: { reservedUnits: 8000, windows: 'brew' } });
      expect(table.get(userPk(ALICE), 'COACH#STATE')).toMatchObject({ monthUnits: 8000, dayUnits: 0, brewDayUnits: 8000 });
      if (raised === undefined) throw new Error('no retry');
      await coach.settle(ALICE, raised, { kind: 'charged', units: 1200, billedUnits: 2400 }, { inputTokens: 1400, outputTokens: 200 }, at(8));
      const state = table.get(userPk(ALICE), 'COACH#STATE');
      expect(state).toMatchObject({ monthUnits: 1200, dayUnits: 0, window: [], brewDayUnits: 2400 });
      expect((state?.brewWindow as { units: number }[]).map((entry) => entry.units)).toEqual([2400]);
      // The settlement does not touch the session's count.
      expect(table.get(userPk(ALICE), `COACH#BREW#${SESSION}`)).toMatchObject({ steps: 1 });
    });

    it('a later request closes a stale brew lock: the month gets it back, the brew window and day keep the worst case', async () => {
      const table = new FakeTable();
      table.put(sessionItem(0));
      const coach = repository(table);
      const outcome = await coach.reserve(ALICE, T0, PAID, { session: SESSION });
      if (!outcome.ok) throw new Error('refused');
      expect((await coach.reserve(ALICE, at(40), PAID)).ok).toBe(true);
      expect(table.get(userPk(ALICE), 'COACH#STATE')).toMatchObject({ monthUnits: 4000, dayUnits: 4000, brewDayUnits: 4000 });
    });

    it('a deleted account starts no session (the tombstone check of the same transaction)', async () => {
      const table = new FakeTable();
      table.put({ ...tombstoneKey(ALICE), deletedAt: T0.toISOString(), expires_at: Math.floor(T0.getTime() / 1000) + 7200 });
      await expect(repository(table).reserve(ALICE, T0, PAID, { session: undefined })).rejects.toBeInstanceOf(AccountDeletedError);
      expect(table.partition(userPk(ALICE))).toHaveLength(0);
    });

    it('a corrupt session item fails the call and writes nothing', async () => {
      const table = new FakeTable();
      table.put({ ...coachBrewSessionKey(ALICE, SESSION), type: 'COACH_BREW', steps: 'many', expires_at: 1 });
      await expect(repository(table).reserve(ALICE, T0, PAID, { session: SESSION })).rejects.toThrow('brew session');
      expect(table.get(userPk(ALICE), 'COACH#STATE')).toBeUndefined();
    });
  });

  describe('the brew session key', () => {
    const SESSION = '01HZX3V9K5M7N2P4Q6R8S0T1VW';
    const BOB = verifiedUserId('7a2d9c10-1b3e-4c55-9f01-223344556677');
    const end = Math.floor(T0.getTime() / 1000) + 3 * 3600;

    async function start(table: FakeTable, now = T0): Promise<{ coach: CoachRepository; session: string }> {
      const coach = repository(table);
      const outcome = await coach.reserve(ALICE, now, PAID, { session: undefined });
      if (!outcome.ok || outcome.reservation.brew === undefined) throw new Error('refused');
      await coach.settle(ALICE, outcome.reservation, { kind: 'released' }, undefined, now);
      return { coach, session: outcome.reservation.brew.session };
    }

    it('a new session gets 32 random bytes of its own, which a later step leaves as they are', async () => {
      const table = new FakeTable();
      const { coach, session } = await start(table);
      const key = await coach.brewSessionKey(ALICE, session, at(1));
      expect(key).toHaveLength(32);
      expect((await coach.reserve(ALICE, at(20), PAID, { session })).ok).toBe(true);
      expect(await coach.brewSessionKey(ALICE, session, at(21))).toEqual(key);
      const other = await start(table, at(60));
      expect(await coach.brewSessionKey(ALICE, other.session, at(61))).not.toEqual(key);
    });

    it('gives the key only to the caller, only while the session has not ended, although the item is still there', async () => {
      const table = new FakeTable();
      const { coach, session } = await start(table);
      expect(await coach.brewSessionKey(BOB, session, at(1))).toBeUndefined();
      expect(await coach.brewSessionKey(ALICE, SESSION, at(1))).toBeUndefined();
      expect(await coach.brewSessionKey(ALICE, session, at(3 * 3600 - 1))).toHaveLength(32);
      expect(await coach.brewSessionKey(ALICE, session, at(3 * 3600))).toBeUndefined();
      expect(await coach.brewSessionKey(ALICE, session, at(4 * 3600))).toBeUndefined();
      expect(table.get(userPk(ALICE), `COACH#BREW#${session}`)).toBeDefined();
    });

    it('a session without a key gives none and still reads and counts', async () => {
      const table = new FakeTable();
      table.put({ ...coachBrewSessionKey(ALICE, SESSION), type: 'COACH_BREW', steps: 2, expires_at: end });
      const coach = repository(table);
      expect(await coach.brewSessionKey(ALICE, SESSION, T0)).toBeUndefined();
      expect(await coach.reserve(ALICE, T0, PAID, { session: SESSION })).toMatchObject({ ok: true, reservation: { brew: { stepsUsed: 3 } } });
      expect(table.get(userPk(ALICE), `COACH#BREW#${SESSION}`)).not.toHaveProperty('memoryKey');
    });

    it('a stored key of another length is a corrupt item', async () => {
      const table = new FakeTable();
      table.put({ ...coachBrewSessionKey(ALICE, SESSION), type: 'COACH_BREW', steps: 1, memoryKey: new Uint8Array(16), expires_at: end });
      await expect(repository(table).brewSessionKey(ALICE, SESSION, T0)).rejects.toThrow('does not match its schema');
    });

    it('account deletion removes the item and its key', async () => {
      const table = new FakeTable();
      const { coach, session } = await start(table);
      await new Repository({ client: table.client, tableName: 'cupmark-test-main' }).deleteUserPartition(ALICE);
      expect(await coach.brewSessionKey(ALICE, session, at(1))).toBeUndefined();
      expect(table.partition(userPk(ALICE))).toHaveLength(0);
    });
  });

  describe('the worst case of a question with memory', () => {
    const MEMORY_NANO = 2500 * 1100 + 500 * 5500;
    const MEMORY = { session: undefined, memory: true };

    it('reserves 5,000 units and 5,500,000 nano-USD, raises by the same for the retry, and settles the real units', async () => {
      expect(MEMORY_NANO).toBe(5_500_000);
      const table = new FakeTable();
      const coach = repository(table);
      const outcome = await coach.reserve(ALICE, T0, PAID, MEMORY);
      if (!outcome.ok) throw new Error('refused');
      expect(outcome.reservation).toMatchObject({ reservedNano: MEMORY_NANO, spendNano: MEMORY_NANO, lock: { reservedUnits: 5000 } });
      expect(table.get(userPk(ALICE), 'COACH#STATE')).toMatchObject({ monthUnits: 5000, brewDayUnits: 5000 });
      const raised = await coach.extend(ALICE, outcome.reservation, PAID, at(5));
      expect(raised).toMatchObject({ reservedNano: 2 * MEMORY_NANO, lock: { reservedUnits: 10_000 } });
      expect(table.get('COACH_SPEND#2026-12', 'META')).toMatchObject({ spendNano: 2 * MEMORY_NANO });
      if (raised === undefined) throw new Error('no retry');
      expect(await coach.settle(ALICE, raised, { kind: 'charged', units: 2000, billedUnits: 4000 }, { inputTokens: 3000, outputTokens: 200 }, at(8))).toBe(2000);
      expect(table.get(userPk(ALICE), 'COACH#STATE')).toMatchObject({ monthUnits: 2000, brewDayUnits: 4000 });
      expect(table.get('COACH_SPEND#2026-12', 'META')).toMatchObject({ spendNano: 3000 * 1100 + 200 * 5500 });
    });

    it('a brew request without memory reserves 4,000 units and 4,400,000 nano-USD', async () => {
      const coach = repository(new FakeTable());
      expect(await coach.reserve(ALICE, T0, PAID, { session: undefined, memory: false })).toMatchObject({ ok: true, reservation: { reservedNano: WORST_NANO, lock: { reservedUnits: 4000 } } });
    });

    it('with less than 5 credits left a follow-up is allowance_used_up and writes nothing; a first question still fits', async () => {
      const table = new FakeTable();
      const coach = repository(table);
      expect(await coach.reserve(ALICE, T0, 4999, MEMORY)).toEqual({ ok: false, refusal: { code: 'allowance_used_up' } });
      expect(table.items.size).toBe(0);
      expect((await coach.reserve(ALICE, T0, 4999, { session: undefined })).ok).toBe(true);
      expect((await repository(new FakeTable()).reserve(ALICE, T0, 5000, MEMORY)).ok).toBe(true);
    });

    it('no retry when one more worst case of this request does not fit the month', async () => {
      const coach = repository(new FakeTable());
      const outcome = await coach.reserve(ALICE, T0, 9999, MEMORY);
      if (!outcome.ok) throw new Error('refused');
      expect(await coach.extend(ALICE, outcome.reservation, 9999, at(5))).toBeUndefined();
    });

    it('the global cap has to hold the request’s own worst case, also for the retry', async () => {
      // Room for 4,400,000 but not for 5,500,000 under a cap of 1 US cent.
      const table = new FakeTable();
      table.put({ ...coachSpendKey('2026-12'), type: 'COACH_SPEND', spendNano: 10_000_000 - WORST_NANO, expires_at: 1 });
      const coach = repository(table, { global_cap_usd_cents: 1 });
      expect(await coach.reserve(ALICE, T0, PAID, MEMORY)).toEqual({ ok: false, refusal: { code: 'not_available' } });
      expect(table.partition('USER#')).toHaveLength(0);
      expect((await coach.reserve(ALICE, T0, PAID, { session: undefined })).ok).toBe(true);

      // Room for one worst case with memory and a plain one, not for a second with memory.
      const retry = new FakeTable();
      retry.put({ ...coachSpendKey('2026-12'), type: 'COACH_SPEND', spendNano: 10_000_000 - MEMORY_NANO - WORST_NANO, expires_at: 1 });
      const second = repository(retry, { global_cap_usd_cents: 1 });
      const outcome = await second.reserve(ALICE, T0, PAID, MEMORY);
      if (!outcome.ok) throw new Error('refused');
      expect(await second.extend(ALICE, outcome.reservation, PAID, at(5))).toBeUndefined();
      expect(retry.get('COACH_SPEND#2026-12', 'META')).toMatchObject({ spendNano: 10_000_000 - WORST_NANO });
    });

    it('the 3-minute window of 12 credits admits while under it and refuses after three failed follow-ups', async () => {
      const table = new FakeTable();
      const coach = repository(table);
      for (const second of [0, 20, 40]) {
        const outcome = await coach.reserve(ALICE, at(second), PAID, MEMORY);
        if (!outcome.ok) throw new Error(`refused at ${String(second)}: ${outcome.refusal.code}`);
        await coach.settle(ALICE, outcome.reservation, { kind: 'released' }, undefined, at(second + 2));
      }
      expect(table.get(userPk(ALICE), 'COACH#STATE')).toMatchObject({ monthUnits: 0, brewDayUnits: 15_000 });
      expect(await coach.reserve(ALICE, at(60), PAID, MEMORY)).toMatchObject({ ok: false, refusal: { code: 'short_window_limit', retryAfterSeconds: 120 } });
    });
  });
});
