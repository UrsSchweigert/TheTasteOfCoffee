// The outbound picture fetch (M7-T93; ADR 0072 option A2). The address is a
// third party's (CoffeeDB's `image_url`, a roaster's shop), so every step is
// guarded:
//
// - https only, on the default port, no userinfo, a host name (never an IP
//   address), the address at most IMAGE_URL_MAX_LENGTH characters.
// - SSRF: the host is resolved here, and every address it resolves to must be
//   public (address.ts); one private, loopback, link-local or metadata address
//   refuses the fetch. The connection is then made to the address that was
//   checked (the transport is told which one), so a second DNS answer cannot
//   change it between check and use ("DNS rebinding"). The same check runs on
//   every redirect target.
// - At most MAX_REDIRECTS redirects, each one https and each checked again.
// - One deadline of 3 s over the whole exchange (all hops, headers and body).
// - At most 8 MiB of body (M7-T109; shops serve PNGs of 4 to 6 MB), counted as it streams; a declared length over the
//   limit stops before any byte is read. No content encoding is asked for.
// - The type is not decided here: the bytes are (image.ts). The Content-Type
//   header is never used.
//
// A failure is a fixed reason word and no text. Nothing here logs, and no
// reason or error carries the address, the host or an answer from the host.
import { request } from 'node:https';
import { lookup } from 'node:dns/promises';
import { isIP } from 'node:net';
import type { TcpSocketConnectOpts } from 'node:net';
import { parseImageUrl } from '../coffeedb/schemas.ts';
import { withDeadline } from '../openfoodfacts/fetching.ts';
import { isPublicAddress } from './address.ts';

export const MAX_PICTURE_BYTES = 8 * 1024 * 1024;
export const PICTURE_TIMEOUT_MS = 3_000;
export const MAX_REDIRECTS = 2;

export type PictureFetchFailure =
  | 'invalid_url'
  | 'dns'
  | 'blocked_address'
  | 'redirect'
  | 'status'
  | 'too_large'
  | 'timeout'
  | 'network';

export type PictureFetchResult = { readonly kind: 'ok'; readonly bytes: Uint8Array } | { readonly kind: 'failed'; readonly reason: PictureFetchFailure };

/** The answers of a name lookup, all of them (IPv4 and IPv6). */
export type Resolver = (hostname: string) => Promise<readonly string[]>;

export interface RawResponse {
  readonly status: number;
  /** The `Location` header, if any. */
  readonly location: string | undefined;
  /** The `Content-Length` header as a number, if it is one. */
  readonly contentLength: number | undefined;
  readonly body: AsyncIterable<Uint8Array>;
  /** Stops reading and drops the connection. */
  close(): void;
}

export interface TransportRequest {
  readonly url: URL;
  /** The checked address to connect to; the connection goes here, whatever DNS says now. */
  readonly address: string;
  readonly signal: AbortSignal;
}

/** One GET to `url`, connected to `address`, never following a redirect. */
export type Transport = (request: TransportRequest) => Promise<RawResponse>;

export interface PictureFetcherOptions {
  readonly resolve?: Resolver;
  readonly transport?: Transport;
  readonly timeoutMs?: number;
  readonly maxBytes?: number;
  readonly maxRedirects?: number;
}

export type PictureFetcher = (address: string) => Promise<PictureFetchResult>;

const REDIRECT_STATUS = new Set([301, 302, 303, 307, 308]);

const defaultResolve: Resolver = async (hostname) => (await lookup(hostname, { all: true, order: 'verbatim' })).map((entry) => entry.address);

/** A `lookup` for node:net that answers the checked address whatever the name; it serves both forms Node calls it in (one address, or `all: true`). */
export function pinnedLookup(address: string, family: 4 | 6): NonNullable<TcpSocketConnectOpts['lookup']> {
  return (_hostname, options, callback) => {
    if (options.all === true) (callback as (error: Error | null, addresses: { address: string; family: number }[]) => void)(null, [{ address, family }]);
    else (callback as (error: Error | null, address: string, family: number) => void)(null, address, family);
  };
}

/** The real transport: node:https, connected to the checked address, with SNI and the certificate checked against the host name. */
/** `port` is 443; a test passes another to reach a local listener. */
export const createHttpsTransport = (port = 443): Transport => ({ url, address, signal }) =>
  new Promise<RawResponse>((resolve, reject) => {
    const family = isIP(address) === 6 ? 6 : 4;
    const req = request(
      {
        protocol: 'https:',
        hostname: url.hostname,
        port,
        path: `${url.pathname}${url.search}`,
        method: 'GET',
        headers: { accept: 'image/jpeg,image/png,image/webp', 'accept-encoding': 'identity', 'user-agent': 'Cupmark' },
        servername: url.hostname,
        agent: false,
        signal,
        // The name is not resolved again: the connection goes to the address that was checked.
        lookup: pinnedLookup(address, family),
      },
      (response) => {
        const declared = response.headers['content-length'];
        const length = typeof declared === 'string' && /^\d{1,12}$/.test(declared) ? Number(declared) : undefined;
        const location = response.headers.location;
        resolve({
          status: response.statusCode ?? 0,
          location: typeof location === 'string' ? location : undefined,
          contentLength: length,
          body: response,
          close: () => {
            response.destroy();
          },
        });
      },
    );
    req.on('error', reject);
    req.end();
  });

export const httpsTransport: Transport = createHttpsTransport();

async function readBody(response: RawResponse, limit: number): Promise<Uint8Array | 'too_large'> {
  if (response.contentLength !== undefined && response.contentLength > limit) return 'too_large';
  const chunks: Uint8Array[] = [];
  let size = 0;
  for await (const chunk of response.body) {
    size += chunk.byteLength;
    if (size > limit) return 'too_large';
    chunks.push(chunk);
  }
  return new Uint8Array(Buffer.concat(chunks));
}

/** A redirect target, resolved against the current address; only https passes and only a host name (parseImageUrl). */
function nextUrl(location: string, current: URL): string | undefined {
  try {
    return parseImageUrl(new URL(location, current).href);
  } catch {
    return undefined;
  }
}

export function createPictureFetcher(options: PictureFetcherOptions = {}): PictureFetcher {
  const resolve = options.resolve ?? defaultResolve;
  const transport = options.transport ?? httpsTransport;
  const timeoutMs = options.timeoutMs ?? PICTURE_TIMEOUT_MS;
  const maxBytes = options.maxBytes ?? MAX_PICTURE_BYTES;
  const maxRedirects = options.maxRedirects ?? MAX_REDIRECTS;

  async function exchange(start: string, signal: AbortSignal): Promise<PictureFetchResult> {
    let target = parseImageUrl(start);
    for (let hop = 0; ; hop += 1) {
      if (target === undefined) return { kind: 'failed', reason: hop === 0 ? 'invalid_url' : 'redirect' };
      const url = new URL(target);
      // A host name only; the URL parser has already turned a numeric form into dotted decimal, which parseImageUrl refuses.
      if (isIP(url.hostname) !== 0) return { kind: 'failed', reason: 'invalid_url' };
      let addresses: readonly string[];
      try {
        addresses = await resolve(url.hostname);
      } catch {
        return { kind: 'failed', reason: 'dns' };
      }
      const first = addresses[0];
      if (first === undefined) return { kind: 'failed', reason: 'dns' };
      if (!addresses.every(isPublicAddress)) return { kind: 'failed', reason: 'blocked_address' };
      const response = await transport({ url, address: first, signal });
      try {
        if (REDIRECT_STATUS.has(response.status)) {
          if (hop >= maxRedirects || response.location === undefined) return { kind: 'failed', reason: 'redirect' };
          target = nextUrl(response.location, url);
          continue;
        }
        if (response.status !== 200) return { kind: 'failed', reason: 'status' };
        const body = await readBody(response, maxBytes);
        return body === 'too_large' ? { kind: 'failed', reason: 'too_large' } : { kind: 'ok', bytes: body };
      } finally {
        response.close();
      }
    }
  }

  return (address) =>
    withDeadline<PictureFetchResult>(
      timeoutMs,
      (signal) => exchange(address, signal),
      { kind: 'failed', reason: 'timeout' },
      // The error is dropped: it may quote the address or the host's answer.
      () => ({ kind: 'failed', reason: 'network' }),
    );
}
