// An in-memory CoachReviewRecords for the route tests (M15-T19): it keeps what was asked of it and
// writes nothing anywhere. The real store is tested in coach-review-repository.test.ts.
import type { UserId } from '../../src/auth/user-id.ts';
import type { CoachReviewEntry, CoachReviewRecords } from '../../src/coach/review.ts';

export class FakeReviewRecords implements CoachReviewRecords {
  /** The user ids whose records were deleted, in order. */
  public readonly deleted: string[] = [];
  public readonly recorded: { readonly user: string; readonly entry: CoachReviewEntry }[] = [];

  public record(user: UserId, entry: CoachReviewEntry): Promise<boolean> {
    this.recorded.push({ user: user.value, entry });
    return Promise.resolve(true);
  }

  public deleteAllOf(user: UserId): Promise<void> {
    this.deleted.push(user.value);
    return Promise.resolve();
  }
}
