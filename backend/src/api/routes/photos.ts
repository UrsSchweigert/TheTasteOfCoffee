// Pictures and photos: the catalogue's stored images and pictures, the tutorial pictures and the label photo
// upload (ADR 0016). The label photos are user-scoped: every item is in the caller's partition.
import { IdSchema } from '../../generated/contract.ts';
import { WriteConflictError } from '../../repository/index.ts';
import { getCatalogueImage } from '../catalogue-images.ts';
import { getCataloguePicture } from '../catalogue-pictures.ts';
import { picturesGate } from '../coffeedb-gate.ts';
import { completeContributionPhoto } from '../contributions.ts';
import { empty } from '../http.ts';
import { completeLabelPhoto, createLabelPhotoUpload } from '../label-photos.ts';
import type { LabelPhotoOutcome } from '../label-photos.ts';
import { getTutorialPicture } from '../tutorials.ts';
import { attempt, defaultNow, jitteredDelay, outcomeOf } from './kit.ts';
import type { Outcome, RouteDef } from './kit.ts';

async function labelPhotoOutcome(operation: () => Promise<LabelPhotoOutcome>): Promise<Outcome> {
  try {
    return await operation();
  } catch (error) {
    return outcomeOf(error);
  }
}

/** The images and pictures served from the photo bucket, and the label photo upload (M1-T4c, M1-T4d). */
const photoRoutesTable: RouteDef[] = [
  {
    method: 'GET',
    path: '/catalogue_images/{image_id}',
    // ImageIdPath: the contract's `Id`.
    parameters: { image_id: IdSchema },
    operation: 'getCatalogueImage',
    guard: 'bare',
    handle: async ({ params, deps }) => {
      return getCatalogueImage(deps.catalogueImages, params.image_id ?? '');
    },
  },
  {
    method: 'GET',
    path: '/tutorial_pictures/{picture_id}',
    // PictureIdPath: the contract's `Id`.
    parameters: { picture_id: IdSchema },
    operation: 'getTutorialPicture',
    guard: 'bare',
    handle: async ({ params, deps }) => {
      return getTutorialPicture(deps.tutorials, params.picture_id ?? '');
    },
  },
  {
    method: 'GET',
    path: '/catalogue_pictures/{image_id}',
    // ImageIdPath: the contract's `Id`.
    parameters: { image_id: IdSchema },
    operation: 'getCataloguePicture',
    guard: 'bare',
    paid: true,
    gate: picturesGate,
    handle: async ({ user, params, deps }) => {
      try {
        // A write that raced another (the picture counter, hot when several pictures load at once) is repeated, as the
        // other writes are (`attempt`). It wrote nothing, so repeating is safe; still racing, the picture is 503 (one
        // picture unavailable), never 500, which would read as a failed request.
        return await attempt(
          () => getCataloguePicture(deps.pictures, user, params.image_id ?? '', (deps.now ?? defaultNow)()),
          deps.retryDelayMs ?? jitteredDelay
        );
      } catch (error) {
        if (error instanceof WriteConflictError) return { result: empty(503), error: 'WriteConflictError' };
        // Only a deleted account (401) or a table failure (500) reaches here; the copy's own failures are 503 inside.
        return outcomeOf(error);
      }
    },
  },
  {
    method: 'POST',
    path: '/beans/{bean_id}/label_photos',
    parameters: { bean_id: IdSchema },
    operation: 'createLabelPhotoUpload',
    sharingConsent: true,
    guard: 'bare',
    rateLimited: true,
    handle: async ({ user, params, deps }) => {
      return labelPhotoOutcome(() => createLabelPhotoUpload(deps.store, deps.labelPhotos, user, params.bean_id ?? ''));
    },
  },
  {
    method: 'POST',
    path: '/label_photos/{photo_id}/complete',
    // PhotoIdPath: the contract's `Id`.
    parameters: { photo_id: IdSchema },
    operation: 'completeLabelPhoto',
    sharingConsent: true,
    guard: 'bare',
    rateLimited: true,
    handle: async ({ user, params, deps }) => {
      const retry = <T>(call: () => Promise<T>): Promise<T> => attempt(call, deps.retryDelayMs ?? jitteredDelay);
      const photoId = params.photo_id ?? '';
      return labelPhotoOutcome(() => completeLabelPhoto(deps.store, deps.labelPhotos, user, photoId, retry, () => completeContributionPhoto(deps.contributors, user, photoId)));
    },
  },
];

export function photoRoutes(): readonly RouteDef[] {
  return photoRoutesTable;
}
