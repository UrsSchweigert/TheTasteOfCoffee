// A tutorial photo before it is uploaded (ADR 0092 point 5, the flow of ADR 0088 point 4): a JPEG with a long edge
// of at most 1600 px, 1280 px as the fallback when that is still too big, and never over the upload policy's
// 8 MiB. The canvas re-encode drops every metadata block (the server strips again).
import { FALLBACK_EDGE, MAX_EDGE, SOFT_LIMIT_BYTES } from '../capture/images.ts';
import type { Encoder } from '../capture/images.ts';

/** The upload policy's limits: 1 byte to 8 MiB, image/jpeg. */
export const MAX_UPLOAD_BYTES = 8 * 1024 * 1024;

const fits = (blob: Blob | undefined): blob is Blob => blob !== undefined && blob.type === 'image/jpeg' && blob.size >= 1 && blob.size <= SOFT_LIMIT_BYTES && blob.size <= MAX_UPLOAD_BYTES;

/** The picture to upload, or undefined when the browser cannot make a JPEG small enough. */
export async function prepareTutorialPhoto(source: Blob, encode: Encoder): Promise<Blob | undefined> {
  const first = await encode(source, MAX_EDGE, 0.85);
  if (fits(first)) return first;
  const second = await encode(source, FALLBACK_EDGE, 0.75);
  return fits(second) ? second : undefined;
}
