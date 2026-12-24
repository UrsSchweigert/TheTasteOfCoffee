// An in-memory CoachReviewRecords for the route tests: it keeps which deletions were asked for and
// writes nothing anywhere. The real store is tested in coach-review-repository.test.ts.
import type { UserId } from '../../src/auth/user-id.ts';
import type { CoachReviewRecords } from '../../src/coach/review.ts';

export class FakeReviewRecords implements CoachReviewRecords {
  /** The user ids whose records were deleted, in order. */
  public readonly deleted: string[] = [];

  public deleteAllOf(user: UserId): Promise<void> {
    this.deleted.push(user.value);
    return Promise.resolve();
  }
}
