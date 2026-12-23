// The AI coach's items (M15-T6; ADR 0078 point 11 and the addendum of 2026-12-09, sections 1, 2
// and 5). The only module that writes them. Every decision is made by the pure functions of
// coach/limits.ts on a strongly consistent read, and every write carries a condition on the
// revision it read: two requests can never both pass a limit, and a write that raced is read and
// decided again.
//
// Items (docs/05-system-design.md, Data model):
// - `USER#<sub>` / `COACH#STATE`: the account's lock, spacing, month counter, and the two window
//   sets (the explanation routes' 3-minute window and day, the brew route's 3-minute window and
//   day) in token units. In the caller's partition, so account deletion removes it with the rest;
//   TTL `expires_at` two days after its month ends.
// - `USER#<sub>` / `COACH#BREW#<sessionId>`: one brew session, holding only the number of coach
//   steps asked in it (every admitted request counts, whatever its answer) and the session's 32
//   random key bytes (ADR 0115; nothing typed or generated, nothing derived from either). In the caller's
//   partition, so a foreign id is never found and account deletion removes it; TTL `expires_at`
//   the session's end (`brew_session_seconds` after its first step), checked on every read too,
//   since DynamoDB deletes expired items late.
// - `COACH_SPEND#<yyyy-mm>` / `META`: the stage's spend of the UTC month in nano-USD,
//   reservations included, changed only by atomic conditional additions. No user in it. TTL 35
//   days after its month ends.
// - `COACH_BRAKE` / `META`: the recent model failures of the stage and the end of the brake. No
//   user in it. TTL one hour after its last use.
//
// A reservation is one transaction: the account item, the spend item and the check that the
// account is not deleted (the tombstone, ADR 0017); for a brew step also the session item (a new
// one on the condition that it does not exist, an existing one by an atomic ADD on the condition
// that it is below the cap and not expired), so the cap holds whatever two requests read.
// Nothing here logs.
import { ConditionalCheckFailedException, TransactionCanceledException } from '@aws-sdk/client-dynamodb';
import { GetCommand, PutCommand, TransactWriteCommand, UpdateCommand } from '@aws-sdk/lib-dynamodb';
import type { DynamoDBDocumentClient } from '@aws-sdk/lib-dynamodb';
import { randomBytes, randomUUID } from 'node:crypto';
import { z } from 'zod';
import type { UserId } from '../auth/user-id.ts';
import { newUlid } from '../ids/ulid.ts';
import { nanoOf, worstCaseOf } from '../coach/config.ts';
import type { CoachConfig } from '../coach/config.ts';
import { EMPTY_ACCOUNT, NO_BRAKE, admit, brakeHolds, current, extended, globalFits, monthOf, settled, withFailure } from '../coach/limits.ts';
import type { BrakeState, CoachAccountState, Settlement } from '../coach/limits.ts';
import type { BrewSessionRequest, CoachStore, Reservation, ReserveOutcome } from '../coach/store.ts';
import { AccountDeletedError, CorruptItemError, InvalidValuesError, WriteConflictError } from './errors.ts';
import { coachBrakeKey, coachBrewSessionKey, coachSpendKey, coachStateKey, tombstoneKey } from './keys.ts';
import type { Key } from './keys.ts';

const ITEM_TYPE = { state: 'COACH_STATE', spend: 'COACH_SPEND', brake: 'COACH_BRAKE', brewSession: 'COACH_BREW' } as const;
/** A write that raced another is read and decided again this often. */
export const COACH_WRITE_ATTEMPTS = 8;
const DAY_SECONDS = 24 * 60 * 60;
/** The length of a brew session's key. */
export const BREW_SESSION_KEY_BYTES = 32;
/** The account item outlives its month by this much. */
export const COACH_STATE_MARGIN_SECONDS = 2 * DAY_SECONDS;
/** The spend item outlives its month by this much. */
export const COACH_SPEND_MARGIN_SECONDS = 35 * DAY_SECONDS;
/** The brake item outlives its last use by this much. */
export const COACH_BRAKE_MARGIN_SECONDS = 60 * 60;

const Units = z.int().min(0);
const Ms = z.int().min(0);
const Day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const WindowList = z.array(z.object({ id: z.uuid(), atMs: Ms, units: Units })).max(1000);

const StateItem = z.object({
  type: z.literal(ITEM_TYPE.state),
  rev: z.int().min(1),
  lastStartMs: Ms.optional(),
  lock: z
    .object({ id: z.uuid(), windows: z.literal('brew').optional(), untilMs: Ms, startedMs: Ms, reservedUnits: Units, month: z.string().regex(/^\d{4}-\d{2}$/), day: Day })
    .optional(),
  month: z.string().regex(/^\d{4}-\d{2}$/).optional(),
  monthUnits: Units,
  day: Day.optional(),
  dayUnits: Units,
  window: WindowList,
  // The brew route's window set; absent on an account that has not used the brew route.
  brewDay: Day.optional(),
  brewDayUnits: Units.optional(),
  brewWindow: WindowList.optional(),
});
/** A brew session: its step count, its end and its key (absent on a session started before there was one), nothing else. */
const BrewSessionItem = z.object({
  type: z.literal(ITEM_TYPE.brewSession),
  steps: z.int().min(0).max(1000),
  expires_at: z.int().min(0),
  memoryKey: z
    .instanceof(Uint8Array)
    .refine((key) => key.length === BREW_SESSION_KEY_BYTES)
    .optional(),
});
const SpendItem = z.object({ type: z.literal(ITEM_TYPE.spend), spendNano: z.int() });
const BrakeItem = z.object({ type: z.literal(ITEM_TYPE.brake), rev: z.int().min(1), failures: z.array(Ms).max(1000), untilMs: Ms.optional() });

export interface CoachRepositoryOptions {
  readonly client: DynamoDBDocumentClient;
  readonly tableName: string;
  readonly config: CoachConfig;
  /** The wait before a write that raced is tried again; for tests. Default 5 to 30 ms, growing. */
  readonly sleep?: (attempt: number) => Promise<void>;
  /** The id of a new reservation; for tests. Default a random UUID. */
  readonly newLockId?: () => string;
  /** The id of a new brew session at `now`; for tests. Default a new ULID (80 random bits). */
  readonly newSessionId?: (now: Date) => string;
}

interface Conditioned {
  ConditionExpression: string;
  ExpressionAttributeNames?: Record<string, string>;
  ExpressionAttributeValues?: Record<string, unknown>;
}

interface ConditionalPut extends Conditioned {
  TableName: string;
  Item: Record<string, unknown>;
}

interface Read<T> {
  readonly value: T;
  /** The revision read; undefined when the item does not exist. */
  readonly rev: number | undefined;
}

function epochSeconds(ms: number): number {
  return Math.floor(ms / 1000);
}

/** Epoch seconds of the first moment of the UTC month after `month` (`yyyy-mm`). */
function nextMonthStart(month: string): number {
  return epochSeconds(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 1));
}

/** The item without undefined values (the document client refuses them). */
function stateAttributes(state: CoachAccountState): Record<string, unknown> {
  return {
    ...(state.lastStartMs === undefined ? {} : { lastStartMs: state.lastStartMs }),
    ...(state.lock === undefined ? {} : { lock: { ...state.lock } }),
    ...(state.month === undefined ? {} : { month: state.month }),
    monthUnits: state.monthUnits,
    ...(state.day === undefined ? {} : { day: state.day }),
    dayUnits: state.dayUnits,
    window: state.window.map((entry) => ({ ...entry })),
    // Written only once the brew route was used, so the item of an account that never brews is as it was.
    ...(state.brewDay === undefined ? {} : { brewDay: state.brewDay, brewDayUnits: state.brewDayUnits }),
    ...(state.brewWindow.length === 0 ? {} : { brewWindow: state.brewWindow.map((entry) => ({ ...entry })) }),
  };
}

function isConditionFailure(error: unknown): boolean {
  return error instanceof ConditionalCheckFailedException;
}

export class CoachRepository implements CoachStore {
  readonly #client: DynamoDBDocumentClient;
  readonly #table: string;
  readonly #config: CoachConfig;
  readonly #sleep: (attempt: number) => Promise<void>;
  readonly #newLockId: () => string;
  readonly #newSessionId: (now: Date) => string;

  public constructor(options: CoachRepositoryOptions) {
    if (options.tableName === '') throw new InvalidValuesError('a table name is required');
    this.#client = options.client;
    this.#table = options.tableName;
    this.#config = options.config;
    this.#sleep = options.sleep ?? ((attempt) => new Promise((resolve) => setTimeout(resolve, attempt * (5 + Math.random() * 25))));
    this.#newLockId = options.newLockId ?? randomUUID;
    this.#newSessionId = options.newSessionId ?? ((now) => newUlid(now.getTime()));
  }

  // ---- reads ----

  async #get(key: Key): Promise<Record<string, unknown> | undefined> {
    const result = await this.#client.send(new GetCommand({ TableName: this.#table, Key: key, ConsistentRead: true }));
    return result.Item as Record<string, unknown> | undefined;
  }

  async #account(user: UserId): Promise<Read<CoachAccountState>> {
    const item = await this.#get(coachStateKey(user));
    if (item === undefined) return { value: EMPTY_ACCOUNT, rev: undefined };
    const parsed = StateItem.safeParse(item);
    if (!parsed.success) throw new CorruptItemError('stored coach state does not match its schema');
    const { rev, brewDay, brewDayUnits, brewWindow, ...rest } = parsed.data;
    return { value: { ...rest, brewDay, brewDayUnits: brewDayUnits ?? 0, brewWindow: brewWindow ?? [] }, rev };
  }

  /** The caller's brew session, or undefined when the caller has no such session or it has ended at `now`. */
  async #brewSession(user: UserId, session: string, now: Date): Promise<z.infer<typeof BrewSessionItem> | undefined> {
    const item = await this.#get(coachBrewSessionKey(user, session));
    if (item === undefined) return undefined;
    const parsed = BrewSessionItem.safeParse(item);
    if (!parsed.success) throw new CorruptItemError('stored brew session does not match its schema');
    return parsed.data.expires_at > epochSeconds(now.getTime()) ? parsed.data : undefined;
  }

  public async brewSessionKey(user: UserId, session: string, now: Date): Promise<Uint8Array | undefined> {
    return (await this.#brewSession(user, session, now))?.memoryKey;
  }

  /**
   * The transaction part that counts this request on the brew session: a new session with one step (it
   * must not exist yet), or one more step on the session read (it must still be below the cap and not
   * have ended). Its condition decides even when another request moved the session after the read.
   */
  #brewWrite(user: UserId, session: string, isNew: boolean, now: Date): { Put: ConditionalPut } | { Update: Conditioned & { TableName: string; Key: Key; UpdateExpression: string } } {
    const nowSeconds = epochSeconds(now.getTime());
    if (isNew) {
      return {
        Put: {
          TableName: this.#table,
          Item: { ...coachBrewSessionKey(user, session), type: ITEM_TYPE.brewSession, steps: 1, memoryKey: randomBytes(BREW_SESSION_KEY_BYTES), expires_at: epochSeconds(now.getTime() + this.#config.brewSessionMs) },
          ConditionExpression: 'attribute_not_exists(pk)',
        },
      };
    }
    return {
      Update: {
        TableName: this.#table,
        Key: coachBrewSessionKey(user, session),
        UpdateExpression: 'ADD #steps :one',
        ConditionExpression: '#steps < :cap AND expires_at > :now',
        ExpressionAttributeNames: { '#steps': 'steps' },
        ExpressionAttributeValues: { ':one': 1, ':cap': this.#config.brewStepCap, ':now': nowSeconds },
      },
    };
  }

  /** The month's spend in nano-USD (0 when nothing was spent). */
  async #spend(month: string): Promise<number> {
    const item = await this.#get(coachSpendKey(month));
    if (item === undefined) return 0;
    const parsed = SpendItem.safeParse(item);
    if (!parsed.success) throw new CorruptItemError('stored coach spend does not match its schema');
    return Math.max(0, parsed.data.spendNano);
  }

  async #brake(): Promise<Read<BrakeState>> {
    const item = await this.#get(coachBrakeKey());
    if (item === undefined) return { value: NO_BRAKE, rev: undefined };
    const parsed = BrakeItem.safeParse(item);
    if (!parsed.success) throw new CorruptItemError('stored coach brake does not match its schema');
    return { value: { failures: parsed.data.failures, untilMs: parsed.data.untilMs }, rev: parsed.data.rev };
  }

  public async monthUnits(user: UserId, now: Date): Promise<number> {
    return current((await this.#account(user)).value, now, this.#config).monthUnits;
  }

  public async globalAvailable(now: Date): Promise<boolean> {
    return globalFits(await this.#spend(monthOf(now)), this.#config);
  }

  public async brakeHolds(now: Date): Promise<boolean> {
    return brakeHolds((await this.#brake()).value, now);
  }

  // ---- writes ----

  /** The condition of a write on what was read: the item is still absent, or still at the revision read. */
  #onRead(rev: number | undefined): Conditioned {
    return rev === undefined
      ? { ConditionExpression: 'attribute_not_exists(pk)' }
      : { ConditionExpression: '#rev = :rev', ExpressionAttributeNames: { '#rev': 'rev' }, ExpressionAttributeValues: { ':rev': rev } };
  }

  #statePut(user: UserId, state: CoachAccountState, rev: number | undefined): ConditionalPut {
    // Every state written has been rolled to its month (limits.ts, rolled).
    const month = state.month;
    if (month === undefined) throw new InvalidValuesError('a coach state without its month');
    return {
      TableName: this.#table,
      Item: { ...coachStateKey(user), type: ITEM_TYPE.state, rev: (rev ?? 0) + 1, ...stateAttributes(state), expires_at: nextMonthStart(month) + COACH_STATE_MARGIN_SECONDS },
      ...this.#onRead(rev),
    };
  }

  /**
   * The atomic change of the month's spend by `delta` nano-USD. With `room`, only while the spend is
   * at most `room` (cap minus the worst case): so concurrent reservations of many accounts can never
   * pass the cap together, whatever each of them read.
   */
  #spendUpdate(month: string, delta: number, room?: number): { TableName: string; Key: Key; UpdateExpression: string; ExpressionAttributeNames: Record<string, string>; ExpressionAttributeValues: Record<string, unknown>; ConditionExpression?: string } {
    return {
      TableName: this.#table,
      Key: coachSpendKey(month),
      UpdateExpression: 'SET #type = :type, expires_at = :expires ADD spendNano :delta',
      ExpressionAttributeNames: { '#type': 'type' },
      ExpressionAttributeValues: { ':type': ITEM_TYPE.spend, ':expires': nextMonthStart(month) + COACH_SPEND_MARGIN_SECONDS, ':delta': delta, ...(room === undefined ? {} : { ':room': room }) },
      ...(room === undefined ? {} : { ConditionExpression: 'attribute_not_exists(spendNano) OR spendNano <= :room' }),
    };
  }

  public async reserve(user: UserId, now: Date, allowanceUnits: number, brew?: BrewSessionRequest): Promise<ReserveOutcome> {
    const month = monthOf(now);
    const lockId = this.#newLockId();
    // A request without a session starts one with an id made here, once, so a write that raced keeps the same id.
    const session = brew === undefined ? undefined : (brew.session ?? this.#newSessionId(now));
    const isNewSession = brew !== undefined && brew.session === undefined;
    const worst = worstCaseOf(this.#config, brew?.memory);
    for (let attempt = 1; attempt <= COACH_WRITE_ATTEMPTS; attempt += 1) {
      const [account, spend, steps] = await Promise.all([
        this.#account(user),
        this.#spend(month),
        session === undefined || isNewSession ? Promise.resolve(0) : this.#brewSession(user, session, now).then((found) => found?.steps),
      ]);
      // The brew session first: a capped or unknown session is refused before any limit is looked at, and writes nothing.
      if (steps === undefined) return { ok: false, refusal: { code: 'brew_session_unknown' } };
      if (session !== undefined && steps >= this.#config.brewStepCap) return { ok: false, refusal: { code: 'brew_cap_reached' } };
      const admission = admit(account.value, now, this.#config, allowanceUnits, lockId, session === undefined ? 'explanations' : 'brew', worst.units);
      if (!admission.ok) return admission;
      // The global cap is the last check (the route's order): a person's own limits are named first.
      if (!globalFits(spend, this.#config, worst.nano)) return { ok: false, refusal: { code: 'not_available' } };
      const spendNano = spend + worst.nano;
      try {
        await this.#client.send(
          new TransactWriteCommand({
            TransactItems: [
              { Put: this.#statePut(user, admission.state, account.rev) },
              { Update: this.#spendUpdate(month, worst.nano, this.#config.globalCapNano - worst.nano) },
              {
                ConditionCheck: {
                  TableName: this.#table,
                  Key: tombstoneKey(user),
                  ConditionExpression: 'attribute_not_exists(pk) OR expires_at <= :now',
                  ExpressionAttributeValues: { ':now': epochSeconds(now.getTime()) },
                },
              },
              ...(session === undefined ? [] : [this.#brewWrite(user, session, isNewSession, now)]),
            ],
          }),
        );
        const counted = session === undefined ? {} : { brew: { session, stepsUsed: steps + 1 } };
        return { ok: true, reservation: { lock: admission.lock, spendMonth: month, spendNano, monthUnits: admission.state.monthUnits, worst, reservedNano: worst.nano, ...counted } };
      } catch (error) {
        if (!(error instanceof TransactionCanceledException)) throw error;
        if (error.CancellationReasons?.[2]?.Code === 'ConditionalCheckFailed') throw new AccountDeletedError('the account is deleted', { cause: error });
        // Another write moved the account, the spend or the brew session in between (or a transaction conflict): read
        // and decide again. A spend that no longer fits is then refused as not_available, a session at the cap as
        // brew_cap_reached and one that ended as brew_session_unknown, on the read.
        await this.#sleep(attempt);
      }
    }
    throw new WriteConflictError('the coach counters kept changing during the write');
  }

  public async extend(user: UserId, reservation: Reservation, allowanceUnits: number, now: Date): Promise<Reservation | undefined> {
    const { worst } = reservation;
    for (let attempt = 1; attempt <= COACH_WRITE_ATTEMPTS; attempt += 1) {
      const account = await this.#account(user);
      const next = account.rev === undefined ? undefined : extended(account.value, reservation.lock.id, now, this.#config, allowanceUnits, worst.units);
      if (next?.lock === undefined) return undefined;
      const spend = await this.#spend(reservation.spendMonth);
      if (!globalFits(spend, this.#config, worst.nano)) return undefined;
      try {
        await this.#client.send(
          new TransactWriteCommand({
            TransactItems: [
              { Put: this.#statePut(user, next, account.rev) },
              { Update: this.#spendUpdate(reservation.spendMonth, worst.nano, this.#config.globalCapNano - worst.nano) },
              {
                ConditionCheck: {
                  TableName: this.#table,
                  Key: tombstoneKey(user),
                  ConditionExpression: 'attribute_not_exists(pk) OR expires_at <= :now',
                  ExpressionAttributeValues: { ':now': epochSeconds(now.getTime()) },
                },
              },
            ],
          }),
        );
        return { ...reservation, lock: next.lock, spendNano: spend + worst.nano, monthUnits: next.monthUnits, reservedNano: reservation.reservedNano + worst.nano };
      } catch (error) {
        if (!(error instanceof TransactionCanceledException)) throw error;
        // A deleted account gets no second model call.
        if (error.CancellationReasons?.[2]?.Code === 'ConditionalCheckFailed') return undefined;
        await this.#sleep(attempt);
      }
    }
    return undefined;
  }

  public async settle(user: UserId, reservation: Reservation, settlement: Settlement, real: { readonly inputTokens: number; readonly outputTokens: number } | undefined, now: Date): Promise<number> {
    let monthUnits: number | undefined;
    for (let attempt = 1; attempt <= COACH_WRITE_ATTEMPTS && monthUnits === undefined; attempt += 1) {
      const account = await this.#account(user);
      const next = account.rev === undefined ? undefined : settled(account.value, reservation.lock.id, settlement, now, this.#config);
      if (next === undefined) {
        // The lock is gone (closed as stale by a later request) or the account was deleted: nothing to write.
        monthUnits = current(account.value, now, this.#config).monthUnits;
        break;
      }
      try {
        await this.#client.send(new PutCommand(this.#statePut(user, next, account.rev)));
        monthUnits = current(next, now, this.#config).monthUnits;
      } catch (error) {
        if (!isConditionFailure(error)) throw error;
        await this.#sleep(attempt);
      }
    }
    if (monthUnits === undefined) throw new WriteConflictError('the coach state kept changing during the settlement');

    // A charged call settles the global spend at its real cost; a released one keeps the reservation there.
    if (settlement.kind === 'charged' && real !== undefined) {
      const delta = nanoOf(this.#config, real.inputTokens, real.outputTokens) - reservation.reservedNano;
      await this.#adjustSpend(reservation.spendMonth, delta);
    }
    return monthUnits;
  }

  async #adjustSpend(month: string, delta: number): Promise<void> {
    if (delta === 0) return;
    // The spend holds this call's reservation, so a negative delta cannot take it below zero.
    await this.#client.send(new UpdateCommand(this.#spendUpdate(month, delta)));
  }

  public async recordFailure(now: Date): Promise<void> {
    for (let attempt = 1; attempt <= COACH_WRITE_ATTEMPTS; attempt += 1) {
      const brake = await this.#brake();
      const next = withFailure(brake.value, now, this.#config);
      const lastUse = Math.max(next.untilMs ?? 0, ...next.failures.map((at) => at + this.#config.brakeWindowMs));
      try {
        await this.#client.send(
          new PutCommand({
            TableName: this.#table,
            Item: {
              ...coachBrakeKey(),
              type: ITEM_TYPE.brake,
              rev: (brake.rev ?? 0) + 1,
              failures: [...next.failures],
              ...(next.untilMs === undefined ? {} : { untilMs: next.untilMs }),
              expires_at: epochSeconds(lastUse) + COACH_BRAKE_MARGIN_SECONDS,
            },
            ...this.#onRead(brake.rev),
          }),
        );
        return;
      } catch (error) {
        if (!isConditionFailure(error)) throw error;
        await this.#sleep(attempt);
      }
    }
    throw new WriteConflictError('the coach brake kept changing during the write');
  }
}
