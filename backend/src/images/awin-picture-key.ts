// Where the copy of a bag picture lies in the photo bucket (ADR 0122 point 3). Apart from the
// writer and the reader, so that neither function reaches the other's S3 calls.
import { IdSchema } from '../generated/contract.ts';

export const AWIN_PICTURE_PREFIX = 'deals/';

export function awinPictureKey(imageId: string): string {
  return `${AWIN_PICTURE_PREFIX}${IdSchema.parse(imageId)}.jpg`;
}
