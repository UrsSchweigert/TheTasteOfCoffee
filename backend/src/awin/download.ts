// The two downloads of the bags (ADR 0122 points 3 and 9): the product feed
// and a bag's picture. Neither follows a redirect. The feed's address holds the
// feed key, so no error here carries an address, a cause or anything else but a
// fixed word.
import { gunzipSync } from 'node:zlib';
import { stripJpeg } from '../images/jpeg.ts';
import { BodyTooLarge, discard, isRedirect, readLimitedBytes, withDeadline } from '../openfoodfacts/fetching.ts';
import type { Fetch } from '../openfoodfacts/fetching.ts';
import { AwinScanError } from './errors.ts';
import { FEED_COLUMNS } from './product.ts';

export const AWIN_FEED_ORIGIN = 'https://productdata.awin.com';
export const MAX_FEED_PACKED_BYTES = 5 * 1024 * 1024;
export const MAX_FEED_BYTES = 30 * 1024 * 1024;
export const FEED_TIMEOUT_MS = 30_000;
export const MAX_DEAL_PICTURE_BYTES = 500 * 1024;
export const PICTURE_TIMEOUT_MS = 5_000;

export function feedAddress(feedKey: string, feedId: string): string {
  return `${AWIN_FEED_ORIGIN}/datafeed/download/apikey/${feedKey}/language/de/fid/${feedId}/columns/${FEED_COLUMNS.join(',')}/format/csv/delimiter/%2C/compression/gzip/`;
}

function unpacked(bytes: Uint8Array, decodedByFetch: boolean): Uint8Array {
  if (bytes[0] !== 0x1f || bytes[1] !== 0x8b) {
    // Fetch unpacks a transfer encoding by itself; anything else is not what was asked for.
    if (decodedByFetch) return bytes;
    throw new AwinScanError('feed_body');
  }
  try {
    return gunzipSync(bytes, { maxOutputLength: MAX_FEED_BYTES });
  } catch (error) {
    const tooLarge = error instanceof Error && 'code' in error && error.code === 'ERR_BUFFER_TOO_LARGE';
    throw new AwinScanError(tooLarge ? 'feed_too_large' : 'feed_body');
  }
}

/** The feed as text: at most 5 MB packed and 30 MB unpacked. */
export async function fetchFeed(request: { readonly feedKey: string; readonly feedId: string; readonly fetch: Fetch; readonly timeoutMs?: number }): Promise<string> {
  const url = feedAddress(request.feedKey, request.feedId);
  const exchange = async (signal: AbortSignal): Promise<string> => {
    const response = await request.fetch(url, { method: 'GET', headers: { 'accept-encoding': 'identity' }, redirect: 'manual', signal });
    if (isRedirect(response, url)) {
      discard(response);
      throw new AwinScanError('feed_redirect');
    }
    if (response.status !== 200) {
      discard(response);
      throw new AwinScanError('feed_status');
    }
    const decodedByFetch = response.headers.get('content-encoding') === 'gzip';
    const bytes = unpacked(await readLimitedBytes(response, decodedByFetch ? MAX_FEED_BYTES : MAX_FEED_PACKED_BYTES), decodedByFetch);
    try {
      return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    } catch {
      throw new AwinScanError('feed_body');
    }
  };
  const result = await withDeadline<{ readonly text: string } | 'timeout'>(
    request.timeoutMs ?? FEED_TIMEOUT_MS,
    async (signal) => ({ text: await exchange(signal) }),
    'timeout',
    (error) => {
      // The original error is dropped: it may quote the address.
      if (error instanceof AwinScanError) throw error;
      throw new AwinScanError(error instanceof BodyTooLarge ? 'feed_too_large' : 'feed_network');
    },
  );
  if (result === 'timeout') throw new AwinScanError('feed_timeout');
  return result.text;
}

/**
 * The picture without its metadata, or undefined when it cannot be had: not a
 * JPEG of at most 500 KB, a redirect, another status or no answer. The address
 * must have passed the host check already.
 */
export async function fetchPicture(address: string, fetch: Fetch, timeoutMs = PICTURE_TIMEOUT_MS): Promise<Uint8Array | undefined> {
  return withDeadline<Uint8Array | undefined>(
    timeoutMs,
    async (signal) => {
      const response = await fetch(address, { method: 'GET', headers: { accept: 'image/jpeg' }, redirect: 'manual', signal });
      const type = response.headers.get('content-type')?.split(';')[0]?.trim().toLowerCase();
      if (isRedirect(response, new URL(address).href) || response.status !== 200 || type !== 'image/jpeg') {
        discard(response);
        return undefined;
      }
      return stripJpeg(await readLimitedBytes(response, MAX_DEAL_PICTURE_BYTES));
    },
    undefined,
    () => undefined,
  );
}
