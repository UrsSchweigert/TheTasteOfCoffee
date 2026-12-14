// The port to the coach's session records (ADR 0078 addendum of 2026-12-09, section 7). The
// records themselves, their store and their review key are M15-T19; until that store exists no
// record is ever written, so there is nothing to delete and the port has no adapter yet. The
// profile write (PUT /profile with `consent.coach_review` set to false) calls it, and M15-T19
// connects its store here and to account deletion.
import type { UserId } from '../auth/user-id.ts';

export interface CoachReviewRecords {
  /** Deletes every session record of the person at once (and replaces the review key). Idempotent. */
  deleteAllOf(user: UserId): Promise<void>;
}
