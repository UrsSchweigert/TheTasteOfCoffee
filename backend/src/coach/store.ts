// The coach's store port (M15-T6). The service knows this interface only; the one adapter is
// repository/coach-repository.ts (DynamoDB, conditional writes). Every method takes the verified
// UserId (the token's subject) and nothing else that names a person.
import type { UserId } from '../auth/user-id.ts';
import type { CoachLock, Refusal, Settlement } from './limits.ts';

/** A reservation the service holds while the model is called. */
export interface Reservation {
  readonly lock: CoachLock;
  /** The UTC month whose global spend counter carries the reservation. */
  readonly spendMonth: string;
  /** The global spend after the reservation, nano-USD (for the warning line). */
  readonly spendNano: number;
  /** The account's month units with the reservation (the credits shown if the settlement fails). */
  readonly monthUnits: number;
}

export type ReserveOutcome = { readonly ok: true; readonly reservation: Reservation } | { readonly ok: false; readonly refusal: Refusal };

export interface CoachStore {
  /** The units used of the month allowance at `now` (open reservations included). */
  monthUnits(user: UserId, now: Date): Promise<number>;
  /** True if one more worst-case call fits under the global cap this month. */
  globalAvailable(now: Date): Promise<boolean>;
  /**
   * Checks the lock, the spacing, the 3-minute window, the day, the month allowance and then the
   * global cap, in that order, and on success writes the reservation of all of them in one
   * conditional transaction. A refusal writes nothing.
   */
  reserve(user: UserId, now: Date, allowanceUnits: number): Promise<ReserveOutcome>;
  /**
   * Settles the account's reservation. A charged call also settles the global spend at the real
   * token counts in `real`; for a released call the global counter keeps the reservation (Bedrock
   * may still bill).
   * Returns the month units after it.
   */
  settle(user: UserId, reservation: Reservation, settlement: Settlement, real: { readonly inputTokens: number; readonly outputTokens: number } | undefined, now: Date): Promise<number>;
  /** True while the error brake holds. */
  brakeHolds(now: Date): Promise<boolean>;
  /** Counts one model failure (error, timeout, throttle) for the brake. */
  recordFailure(now: Date): Promise<void>;
}
