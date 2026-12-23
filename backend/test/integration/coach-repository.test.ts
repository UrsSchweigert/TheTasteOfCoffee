// The coach repository against DynamoDB Local: the real condition expressions of the reservation, the one retry's
// extension and the settlement (the global cap's conditional ADD, the tombstone check, a stale raised lock), and the
// brew session's (a new session only if it does not exist, the count raised by an ADD only below the cap and before
// the session's end, all in the reservation's transaction). Run with `npm run test:integration` or
// `DYNAMODB_ENDPOINT=http://localhost:<port> npx vitest run test/integration/coach-repository.test.ts`; skipped when
// DynamoDB Local is not reachable (test/integration/dynamodb-local.ts).
import { GetCommand, PutCommand, QueryCommand, TransactWriteCommand, UpdateCommand } from '@aws-sdk/lib-dynamodb';
import type { DynamoDBDocumentClient } from '@aws-sdk/lib-dynamodb';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { UNITS_PER_CREDIT } from '../../src/coach/config.ts';
import { AccountDeletedError, CoachRepository, Repository, coachBrewSessionKey, coachSpendKey, coachStateKey, tombstoneKey, userPk } from '../../src/repository/index.ts';
import { testConfig } from '../coach/support.ts';
import { verifiedUserId } from '../events.ts';
import { connectDynamoDbLocal, createTestTable, deleteTestTable } from './dynamodb-local.ts';

const local = await connectDynamoDbLocal();

const PAID = 500 * UNITS_PER_CREDIT;
const WORST_NANO = 1500 * 1100 + 500 * 5500;
const T0 = new Date('2026-12-20T10:00:00.000Z');
const T0_SECONDS = Math.floor(T0.getTime() / 1000);
const at = (seconds: number): Date => new Date(T0.getTime() + seconds * 1000);

/** A fresh user per test, so the tests share one table and never each other's items. */
let users = 0;
function nextUser(): ReturnType<typeof verifiedUserId> {
  users += 1;
  return verifiedUserId(`00000000-0000-4000-8000-${String(users).padStart(12, '0')}`);
}

/** A fresh session id per test (ULID form). */
let sessions = 0;
function nextSession(): string {
  sessions += 1;
  return `01HZX3V9K5M7N2P4Q6R8S${String(sessions).padStart(5, '0')}`;
}

describe.skipIf(!local.reachable)('the coach repository on DynamoDB Local', () => {
  const { client, documentClient } = local;
  let tableName = '';

  function coach(options: { client?: DynamoDBDocumentClient; config?: Parameters<typeof testConfig>[0]; newSessionId?: () => string } = {}): CoachRepository {
    return new CoachRepository({
      client: options.client ?? documentClient,
      tableName,
      config: testConfig(options.config ?? {}),
      sleep: () => Promise.resolve(),
      ...(options.newSessionId === undefined ? {} : { newSessionId: options.newSessionId }),
    });
  }

  async function item(key: { pk: string; sk: string }): Promise<Record<string, unknown> | undefined> {
    return (await documentClient.send(new GetCommand({ TableName: tableName, Key: key, ConsistentRead: true }))).Item as Record<string, unknown> | undefined;
  }

  async function partition(user: ReturnType<typeof verifiedUserId>): Promise<Record<string, unknown>[]> {
    const result = await documentClient.send(new QueryCommand({ TableName: tableName, KeyConditionExpression: 'pk = :pk', ExpressionAttributeValues: { ':pk': userPk(user) }, ConsistentRead: true }));
    return (result.Items ?? []) as Record<string, unknown>[];
  }

  async function putSession(user: ReturnType<typeof verifiedUserId>, session: string, steps: number, expiresAt = T0_SECONDS + 3 * 3600): Promise<void> {
    await documentClient.send(new PutCommand({ TableName: tableName, Item: { ...coachBrewSessionKey(user, session), type: 'COACH_BREW', steps, expires_at: expiresAt } }));
  }

  /** A client that runs `before` once, just before the first transaction, so another write lands between a read and its write. */
  function racing(before: () => Promise<void>): DynamoDBDocumentClient {
    let done = false;
    return {
      send: async (command: unknown): Promise<unknown> => {
        if (command instanceof TransactWriteCommand && !done) {
          done = true;
          await before();
        }
        return (documentClient.send as (command: unknown) => Promise<unknown>)(command);
      },
    } as unknown as DynamoDBDocumentClient;
  }

  beforeAll(async () => {
    tableName = await createTestTable(client);
  });
  afterAll(async () => {
    if (tableName !== '') await deleteTestTable(client, tableName);
  });

  describe('reserve, extend and settle', () => {
    it('reserves the worst case, raises it once for the retry, and settles at the real units', async () => {
      const user = nextUser();
      const repo = coach({ config: { global_cap_usd_cents: 100_000 } });
      const month = '2027-01';
      const now = new Date('2027-01-05T10:00:00.000Z');
      const outcome = await repo.reserve(user, now, PAID);
      if (!outcome.ok) throw new Error(`refused: ${outcome.refusal.code}`);
      expect(await item(coachStateKey(user))).toMatchObject({ rev: 1, monthUnits: 4000, dayUnits: 4000 });
      const raised = await repo.extend(user, outcome.reservation, PAID, new Date(now.getTime() + 5000));
      if (raised === undefined) throw new Error('no retry');
      expect(await item(coachStateKey(user))).toMatchObject({ rev: 2, monthUnits: 8000, dayUnits: 8000 });
      expect(await item(coachSpendKey(month))).toMatchObject({ spendNano: 2 * WORST_NANO });
      const after = await repo.settle(user, raised, { kind: 'charged', units: 1200, billedUnits: 2400 }, { inputTokens: 1400, outputTokens: 200 }, new Date(now.getTime() + 8000));
      expect(after).toBe(1200);
      expect(await item(coachStateKey(user))).toMatchObject({ rev: 3, monthUnits: 1200, dayUnits: 2400 });
      expect((await item(coachStateKey(user)))?.lock).toBeUndefined();
      expect(await item(coachSpendKey(month))).toMatchObject({ spendNano: 1400 * 1100 + 200 * 5500 });
    });

    it('the global cap: the conditional ADD refuses a reservation that a stale read let through', async () => {
      // February's spend sits one worst case below a cap of 1 US cent: exactly one of two accounts fits.
      const now = new Date('2027-02-01T10:00:00.000Z');
      await documentClient.send(new PutCommand({ TableName: tableName, Item: { ...coachSpendKey('2027-02'), type: 'COACH_SPEND', spendNano: 10_000_000 - WORST_NANO - 1, expires_at: 1 } }));
      const repo = coach({ config: { global_cap_usd_cents: 1 } });
      const outcomes = await Promise.all([repo.reserve(nextUser(), now, PAID), repo.reserve(nextUser(), now, PAID)]);
      expect(outcomes.filter((outcome) => outcome.ok)).toHaveLength(1);
      expect(outcomes.find((outcome) => !outcome.ok)).toEqual({ ok: false, refusal: { code: 'not_available' } });
      expect(await item(coachSpendKey('2027-02'))).toMatchObject({ spendNano: 10_000_000 - 1 });
    });

    it('the tombstone check refuses a reservation and an extension of a deleted account, and writes nothing', async () => {
      const user = nextUser();
      await documentClient.send(new PutCommand({ TableName: tableName, Item: { ...tombstoneKey(user), deletedAt: T0.toISOString(), expires_at: T0_SECONDS + 7200 } }));
      await expect(coach().reserve(user, T0, PAID)).rejects.toBeInstanceOf(AccountDeletedError);
      expect(await partition(user)).toHaveLength(0);

      const other = nextUser();
      const repo = coach();
      const outcome = await repo.reserve(other, T0, PAID);
      if (!outcome.ok) throw new Error('refused');
      await documentClient.send(new PutCommand({ TableName: tableName, Item: { ...tombstoneKey(other), deletedAt: T0.toISOString(), expires_at: T0_SECONDS + 7200 } }));
      expect(await repo.extend(other, outcome.reservation, PAID, at(5))).toBeUndefined();
      expect(await item(coachStateKey(other))).toMatchObject({ rev: 1, monthUnits: 4000 });
    });

    it('a later request closes a raised lock that never settled: the month gets 8,000 back, the day keeps them', async () => {
      const user = nextUser();
      const repo = coach({ config: { window_credits: 100 } });
      const outcome = await repo.reserve(user, T0, PAID);
      if (!outcome.ok) throw new Error('refused');
      expect(await repo.extend(user, outcome.reservation, PAID, at(5))).toBeDefined();
      expect((await repo.reserve(user, at(40), PAID)).ok).toBe(true);
      expect(await item(coachStateKey(user))).toMatchObject({ monthUnits: 4000, dayUnits: 12_000 });
    });
  });

  describe('the worst case of a question with memory', () => {
    it('reserves, raises and settles 5,000 units and 5,500,000 nano-USD', async () => {
      const user = nextUser();
      const repo = coach({ config: { global_cap_usd_cents: 100_000 } });
      const now = new Date('2027-03-05T10:00:00.000Z');
      const outcome = await repo.reserve(user, now, PAID, { session: undefined, memory: true });
      if (!outcome.ok) throw new Error(`refused: ${outcome.refusal.code}`);
      const raised = await repo.extend(user, outcome.reservation, PAID, new Date(now.getTime() + 5000));
      if (raised === undefined) throw new Error('no retry');
      expect(await item(coachStateKey(user))).toMatchObject({ monthUnits: 10_000, brewDayUnits: 10_000 });
      expect(await item(coachSpendKey('2027-03'))).toMatchObject({ spendNano: 11_000_000 });
      await repo.settle(user, raised, { kind: 'charged', units: 2000, billedUnits: 4000 }, { inputTokens: 3000, outputTokens: 200 }, new Date(now.getTime() + 8000));
      expect(await item(coachStateKey(user))).toMatchObject({ monthUnits: 2000, brewDayUnits: 4000 });
      expect(await item(coachSpendKey('2027-03'))).toMatchObject({ spendNano: 3000 * 1100 + 200 * 5500 });
    });
  });

  describe('the brew session', () => {
    it('a first step writes a new session with one step and a 3-hour end, in the brew windows', async () => {
      const user = nextUser();
      const session = nextSession();
      const outcome = await coach({ newSessionId: () => session }).reserve(user, T0, PAID, { session: undefined });
      expect(outcome).toMatchObject({ ok: true, reservation: { brew: { session, stepsUsed: 1 } } });
      expect(await item(coachBrewSessionKey(user, session))).toEqual({ ...coachBrewSessionKey(user, session), type: 'COACH_BREW', steps: 1, memoryKey: expect.any(Uint8Array) as unknown, expires_at: T0_SECONDS + 3 * 3600 });
      expect(await coach().brewSessionKey(user, session, at(1))).toHaveLength(32);
      expect(await coach().brewSessionKey(user, session, at(3 * 3600))).toBeUndefined();
      expect(await coach().brewSessionKey(nextUser(), session, at(1))).toBeUndefined();
      expect(await item(coachStateKey(user))).toMatchObject({ dayUnits: 0, brewDayUnits: 4000, lock: { windows: 'brew' } });
    });

    it('a new session is not written over an existing item of the same id (attribute_not_exists)', async () => {
      const user = nextUser();
      const session = nextSession();
      await putSession(user, session, 7);
      // The store never makes an id twice; if it did, the transaction is cancelled every time and nothing is overwritten.
      await expect(coach({ newSessionId: () => session }).reserve(user, T0, PAID, { session: undefined })).rejects.toThrow('kept changing');
      expect(await item(coachBrewSessionKey(user, session))).toMatchObject({ steps: 7 });
      expect(await item(coachStateKey(user))).toBeUndefined();
    });

    it('counts the steps of a session to the cap, then refuses with brew_cap_reached and writes nothing', async () => {
      const user = nextUser();
      const session = nextSession();
      await putSession(user, session, 0);
      const repo = coach({ config: { brew_step_cap: 3, brew_window_credits: 1000 } });
      for (let n = 0; n < 3; n += 1) {
        const outcome = await repo.reserve(user, at(n * 40), PAID, { session });
        if (!outcome.ok) throw new Error(`refused: ${outcome.refusal.code}`);
        expect(outcome.reservation.brew).toEqual({ session, stepsUsed: n + 1 });
        await repo.settle(user, outcome.reservation, { kind: 'released' }, undefined, at(n * 40 + 2));
      }
      const before = await item(coachStateKey(user));
      expect(await repo.reserve(user, at(200), PAID, { session })).toEqual({ ok: false, refusal: { code: 'brew_cap_reached' } });
      expect(await item(coachStateKey(user))).toEqual(before);
      expect(await item(coachBrewSessionKey(user, session))).toMatchObject({ steps: 3 });
    });

    it('the ADD condition holds the cap when the session reached it between the read and the write', async () => {
      const user = nextUser();
      const session = nextSession();
      await putSession(user, session, 11);
      const spendBefore = await item(coachSpendKey('2026-12'));
      const repo = coach({
        client: racing(async () => {
          await documentClient.send(new UpdateCommand({ TableName: tableName, Key: coachBrewSessionKey(user, session), UpdateExpression: 'ADD steps :one', ExpressionAttributeValues: { ':one': 1 } }));
        }),
      });
      expect(await repo.reserve(user, T0, PAID, { session })).toEqual({ ok: false, refusal: { code: 'brew_cap_reached' } });
      expect(await item(coachBrewSessionKey(user, session))).toMatchObject({ steps: 12 });
      expect(await item(coachStateKey(user))).toBeUndefined();
      expect(await item(coachSpendKey('2026-12'))).toEqual(spendBefore);
    });

    it('the write refuses a session that ended between the read and the write (expires_at > now)', async () => {
      const user = nextUser();
      const session = nextSession();
      await putSession(user, session, 2);
      const repo = coach({ client: racing(() => putSession(user, session, 2, T0_SECONDS)) });
      expect(await repo.reserve(user, T0, PAID, { session })).toEqual({ ok: false, refusal: { code: 'brew_session_unknown' } });
      expect(await item(coachStateKey(user))).toBeUndefined();
    });

    it('an expired, a foreign and an unknown session id start nothing', async () => {
      const alice = nextUser();
      const bob = nextUser();
      const session = nextSession();
      await putSession(alice, session, 1, T0_SECONDS);
      expect(await coach().reserve(alice, T0, PAID, { session })).toEqual({ ok: false, refusal: { code: 'brew_session_unknown' } });
      await putSession(alice, session, 1);
      expect(await coach().reserve(bob, T0, PAID, { session })).toEqual({ ok: false, refusal: { code: 'brew_session_unknown' } });
      expect(await coach().reserve(bob, T0, PAID, { session: nextSession() })).toEqual({ ok: false, refusal: { code: 'brew_session_unknown' } });
      expect(await partition(bob)).toHaveLength(0);
      expect(await item(coachStateKey(alice))).toBeUndefined();
    });

    it('concurrent steps of one session: one is counted, the others are busy', async () => {
      const user = nextUser();
      const session = nextSession();
      await putSession(user, session, 4);
      const repo = coach();
      const outcomes = await Promise.all(
        Array.from({ length: 6 }, () =>
          repo.reserve(user, T0, PAID, { session }).catch((error: unknown) => {
            // A transaction conflict that outlasts the attempts is answered as busy by the route.
            if (error instanceof Error && error.name === 'WriteConflictError') return { ok: false as const, refusal: { code: 'busy' as const } };
            throw error;
          }),
        ),
      );
      expect(outcomes.filter((outcome) => outcome.ok)).toHaveLength(1);
      expect(await item(coachBrewSessionKey(user, session))).toMatchObject({ steps: 5 });
    });

    it('account deletion removes the session with the coach counters', async () => {
      const user = nextUser();
      const session = nextSession();
      expect((await coach({ newSessionId: () => session }).reserve(user, T0, PAID, { session: undefined })).ok).toBe(true);
      expect(await partition(user)).toHaveLength(2);
      await new Repository({ client: documentClient, tableName }).deleteUserPartition(user);
      expect(await partition(user)).toHaveLength(0);
    });
  });
});
