// The admin's own photo of a package before it is uploaded (ADR 0118 point 13): a JPEG with a long
// edge of at most 1600 px and at most 1 MiB, the limit of a catalogue picture. Quality goes down
// first (the print stays readable), then the size. The canvas re-encode drops every metadata block
// (the server strips again).
import type { Encoder } from '../capture/images.ts';

export const MAX_PHOTO_BYTES = 1024 * 1024;
/** A chosen file over this is not decoded: a phone may run out of memory on it. */
export const MAX_CHOSEN_BYTES = 40 * 1024 * 1024;

/** Long edge and JPEG quality, tried in this order. */
export const PHOTO_STEPS: readonly (readonly [number, number])[] = [
  [1600, 0.85],
  [1600, 0.7],
  [1600, 0.55],
  [1280, 0.7],
  [1280, 0.55],
  [960, 0.55],
  [640, 0.5],
];

/** The picture to upload, or undefined when the browser cannot make a JPEG small enough. */
export async function preparePackagePhoto(source: Blob, encode: Encoder): Promise<Blob | undefined> {
  for (const [edge, quality] of PHOTO_STEPS) {
    const photo = await encode(source, edge, quality);
    // Undefined means the browser cannot read the file; a smaller size would not help.
    if (photo === undefined || photo.type !== 'image/jpeg' || photo.size === 0) return undefined;
    if (photo.size <= MAX_PHOTO_BYTES) return photo;
  }
  return undefined;
}
