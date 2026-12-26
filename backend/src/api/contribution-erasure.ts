// Deleting submissions with their photos (ADR 0069 points 4 and 8): one withdrawn submission, all of them when the consent
// is withdrawn, and all of them with the account. The order makes a retry finish the job:
// 1. the submission with its typed text goes and the account's pointer is marked;
// 2. every version of every photo object ever issued for it (`contributions/` and `uploads/`);
// 3. the photo items, pending uploads and the pointer.
// What an admin already took into a curated entry, and a picture copied to `catalogue/`, stay: they name no account.
import type { UserId } from '../auth/user-id.ts';
import type { PhotoDeletionStore } from '../images/photo-deletion-store.ts';
import type { ContributionStore } from '../repository/contribution-store.ts';

/** Photos to delete and no photo store: nothing of the submission is touched (500). */
export class ContributionPhotoStoreMissingError extends Error {
  public override readonly name = 'ContributionPhotoStoreMissingError';
}

/**
 * Deletes one submission of the caller. With `onlyPending` false once an admin has decided it, and nothing is deleted; a
 * deletion that began earlier is always finished.
 */
export async function eraseContribution(store: ContributionStore, photos: PhotoDeletionStore | undefined, user: UserId, contributionId: string, onlyPending: boolean): Promise<boolean> {
  const found = await store.pointer(user, contributionId);
  if (found === undefined) return true;
  if (found.photoIds.length > 0 && photos === undefined) throw new ContributionPhotoStoreMissingError('no photo store');
  if (!found.withdrawn && !(await store.withdraw(user, contributionId, onlyPending))) return false;
  // Read again: an upload started just before step 1 is on the pointer now, and none can start after it.
  const pointer = await store.pointer(user, contributionId);
  if (pointer === undefined) return true;
  for (const photoId of pointer.photoIds) {
    await photos?.deleteContribution(photoId);
    await photos?.deleteUpload(photoId);
  }
  await store.remove(user, pointer);
  return true;
}

/**
 * Deletes every submission of the caller, in any state. All are withdrawn before the first photo is touched, so a storage
 * failure leaves none that an admin could still accept.
 */
export async function eraseAllContributions(store: ContributionStore, photos: PhotoDeletionStore | undefined, user: UserId): Promise<void> {
  const pointers = await store.pointers(user);
  for (const { contributionId, withdrawn } of pointers) if (!withdrawn) await store.withdraw(user, contributionId, false);
  for (const { contributionId } of pointers) await eraseContribution(store, photos, user, contributionId, false);
}
