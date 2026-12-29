// The one call to Awin (M12-T78; ADR 0121 point 1): the offers of the joined
// merchants that are active, page by page. The request holds nothing about any
// person. Redirects are not followed, so the token goes to no other host.
import { z } from 'zod';
import { discard, isRedirect, readLimitedBytes, withDeadline } from '../openfoodfacts/fetching.ts';
import type { Fetch } from '../openfoodfacts/fetching.ts';
import { AwinScanError } from './errors.ts';

export const AWIN_API_ORIGIN = 'https://api.awin.com';
export const AWIN_PAGE_SIZE = 50;
export const AWIN_MAX_PAGES = 5;
export const AWIN_TIMEOUT_MS = 10_000;
/** Far more than 50 offers with long terms. */
export const AWIN_MAX_RESPONSE_BYTES = 2 * 1024 * 1024;

/** The envelope only; each item is judged on its own (deal.ts), so one bad item never fails the run. */
const page = z.object({
  data: z.array(z.unknown()).max(AWIN_PAGE_SIZE),
  pagination: z.object({ total: z.int().min(0) }),
});

export interface AwinRequest {
  readonly publisherId: string;
  readonly token: string;
  readonly fetch: Fetch;
  readonly timeoutMs?: number;
}

async function fetchPage(request: AwinRequest, number: number): Promise<z.infer<typeof page>> {
  const url = `${AWIN_API_ORIGIN}/publisher/${request.publisherId}/promotions`;
  const exchange = async (signal: AbortSignal): Promise<z.infer<typeof page>> => {
    const response = await request.fetch(url, {
      method: 'POST',
      headers: { authorization: `Bearer ${request.token}`, 'content-type': 'application/json', accept: 'application/json' },
      body: JSON.stringify({ filters: { membership: 'joined', status: 'active' }, pagination: { page: number, pageSize: AWIN_PAGE_SIZE } }),
      redirect: 'manual',
      signal,
    });
    if (isRedirect(response, url)) {
      discard(response);
      throw new AwinScanError('redirect');
    }
    if (response.status !== 200) {
      discard(response);
      throw new AwinScanError('status');
    }
    const bytes = await readLimitedBytes(response, AWIN_MAX_RESPONSE_BYTES);
    let json: unknown;
    try {
      json = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
    } catch {
      throw new AwinScanError('bad_body');
    }
    const parsed = page.safeParse(json);
    if (!parsed.success) throw new AwinScanError('bad_body');
    return parsed.data;
  };
  const result = await withDeadline<z.infer<typeof page> | 'timeout'>(request.timeoutMs ?? AWIN_TIMEOUT_MS, exchange, 'timeout', (error) => {
    // The original error is dropped: it may quote the request.
    throw error instanceof AwinScanError ? error : new AwinScanError('network');
  });
  if (result === 'timeout') throw new AwinScanError('timeout');
  return result;
}

/** Every item of the answer, at most AWIN_MAX_PAGES calls. Any failed page fails the whole read. */
export async function fetchPromotions(request: AwinRequest): Promise<readonly unknown[]> {
  const items: unknown[] = [];
  for (let number = 1; number <= AWIN_MAX_PAGES; number += 1) {
    const { data, pagination } = await fetchPage(request, number);
    // A first page that is empty while offers are said to exist is not an empty answer.
    if (number === 1 && data.length === 0 && pagination.total > 0) throw new AwinScanError('bad_body');
    items.push(...data);
    if (data.length === 0 || items.length >= pagination.total) break;
  }
  return items;
}
