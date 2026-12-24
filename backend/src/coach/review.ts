// The port to the coach's old session records (ADR 0078 addendum of 2026-12-09, section 7). ADR 0117
// ended the session review: nothing writes or reads a record any more, `consent.coach_review` is
// ignored, and what is left is the deletion, which the API function calls when a PUT /profile sets
// that flag to false and on account deletion. The one adapter is
// repository/coach-review-repository.ts. M22-T36 removes both once every old record has expired.
import type { UserId } from '../auth/user-id.ts';

export interface CoachReviewRecords {
  /** Deletes every session record of the person at once and replaces the review key. Idempotent. */
  deleteAllOf(user: UserId): Promise<void>;
}
