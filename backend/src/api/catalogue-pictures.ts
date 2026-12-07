// GET /catalogue_pictures/{image_id} (task M7-T93; ADR 0072 option A2;
// contracts/openapi.yaml, getCataloguePicture). The server's small copy of a
// CoffeeDB coffee's picture, so the app never contacts the roasters' shops and
// the picture address never reaches it.
//
// - Behind the token like every route; the id is checked against the
//   contract's `Id` by the router. A query or a body is 400. The caller is the
//   token's subject, used for the daily picture cap only.
// - 404: pictures are off (the switch, or no bucket), the id is unknown, or its
//   record's 24-hour cache has expired. 429: the caller's daily picture cap
//   (with `retry-after` to the next UTC midnight).
//   503: the copy cannot be made now (the fetch, the image or the bucket
//   failed); no body, the app shows its placeholder.
// - 200 carries the bytes base64-encoded, as the HTTP API proxy integration
//   needs for binary bodies, `Content-Type: image/jpeg`, `X-Content-Type-Options:
//   nosniff` and `Cache-Control: private, no-store`: the copy is kept for a day
//   at most and is the roasters' picture, so no cache, the app's included, keeps
//   it beyond the session (the app holds it in memory only).
// - The log line carries a fixed word (`copy`, `made`, `not_kept` or the
//   failure's reason) and never the address.
import type { UserId } from '../auth/user-id.ts';
import type { PictureService } from '../pictures/service.ts';
import type { ApiResult } from './http.ts';
import { empty } from './http.ts';
import { retryAfterSeconds } from './retry-after.ts';

export const CATALOGUE_PICTURE_HEADERS = {
  'content-type': 'image/jpeg',
  'x-content-type-options': 'nosniff',
  'cache-control': 'private, no-store',
} as const;

export interface CataloguePictureOutcome {
  readonly result: ApiResult;
  readonly error?: string;
  readonly reason?: string;
}

export async function getCataloguePicture(pictures: PictureService | undefined, user: UserId, imageId: string, now: Date): Promise<CataloguePictureOutcome> {
  if (pictures === undefined) return { result: empty(404), reason: 'off' };
  const found = await pictures.get(user, imageId);
  switch (found.kind) {
    case 'ok':
      return {
        result: { statusCode: 200, headers: { ...CATALOGUE_PICTURE_HEADERS }, body: Buffer.from(found.jpeg).toString('base64'), isBase64Encoded: true },
        reason: found.source,
      };
    case 'not_found':
      return { result: empty(404), reason: found.reason };
    case 'cap':
      // The cap counts per UTC day: the caller may ask again at the next UTC midnight.
      return { result: { ...empty(429), headers: { 'retry-after': String(retryAfterSeconds(now)) } }, error: 'PictureCapReached' };
    case 'unavailable':
      return { result: empty(503), error: 'PictureUnavailable', reason: found.reason };
  }
}
