// The port to the coach's session records (M15-T19; ADR 0078 addendum of 2026-12-09, section 7).
// The one adapter is repository/coach-review-repository.ts. The coach function writes a record
// through it (only while the stage switch `/cupmark/<stage>/coach-review-enabled` is on and the
// person's `consent.coach_review` is true at the time of the request); the API function deletes
// through it when a PUT /profile sets `consent.coach_review` to false and on account deletion.
//
// A record holds the request's ids and numbers, the checked answer (topic id, change ids, text),
// the outcome, the token units and the UTC day. Never a user id, a name, a picture, a brew or a
// bean id (the request has none), and nothing of it is ever logged. There is no read here: only
// the operator's admin route reads records (M15-T20).
import type { UserId } from '../auth/user-id.ts';
import type { CoachExplanationRequest, CoachTopic, DialinChange } from '../generated/contract.ts';
import type { AnswerRule } from './answer.ts';

/** What happened to the model's answer: shown to the person (`answered`, `not_coffee`) or dropped by the form check. */
export type CoachReviewOutcome = 'answered' | 'not_coffee' | 'unusable_answer';

/** One session record before it is stored. */
export interface CoachReviewEntry {
  /** The validated request: ids and bounded numbers only (contracts/openapi.yaml, CoachExplanationRequest). */
  readonly request: CoachExplanationRequest;
  readonly outcome: CoachReviewOutcome;
  /** The checked answer's topic; absent for a dropped answer. */
  readonly topic?: CoachTopic;
  /** The checked answer's change ids; absent for a dropped answer. */
  readonly changeIds?: readonly DialinChange[];
  /** The checked answer text (model-generated, at most 600 characters); absent for `not_coffee` and a dropped answer. */
  readonly text?: string;
  /** The rule that dropped the answer; only for `unusable_answer`. */
  readonly answerRule?: AnswerRule;
  /** Token units of the call: input + weight x output. */
  readonly units: number;
}

export interface CoachReviewRecords {
  /**
   * Writes one record under the person's review key, only if the profile still has
   * `consent.coach_review` true at the time of the write and the account is not deleted
   * (otherwise nothing is written). Returns true when a record was written.
   */
  record(user: UserId, entry: CoachReviewEntry, now: Date): Promise<boolean>;
  /** Deletes every session record of the person at once and replaces the review key. Idempotent. */
  deleteAllOf(user: UserId): Promise<void>;
}

/** The coach function's part: the stage switch and the store. */
export interface CoachReview {
  /** `/cupmark/<stage>/coach-review-enabled`, on only when exactly `on`, at most 60 seconds old. */
  readonly enabled: () => Promise<boolean>;
  readonly records: CoachReviewRecords;
}
