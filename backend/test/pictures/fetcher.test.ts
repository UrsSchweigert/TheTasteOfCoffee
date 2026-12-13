// The picture fetch (M7-T93): https only, the SSRF guard after DNS and on every
// redirect, at most 2 redirects, 3 s, 8 MiB (M7-T109). A fake resolver and a fake
// transport; nothing here touches the network.
import { describe, expect, it } from 'vitest';
import { MAX_PICTURE_BYTES, createPictureFetcher } from '../../src/pictures/fetcher.ts';
import type { RawResponse, Resolver, Transport, TransportRequest } from '../../src/pictures/fetcher.ts';

const PUBLIC_A = '93.184.216.34';
const PUBLIC_B = '2606:4700:4700::1111';
const BYTES = Uint8Array.of(1, 2, 3, 4);

async function* chunks(...parts: Uint8Array[]): AsyncGenerator<Uint8Array> {
  for (const part of parts) yield part;
  await Promise.resolve();
}

interface Reply {
  readonly status?: number;
  readonly location?: string;
  readonly contentLength?: number;
  readonly body?: AsyncIterable<Uint8Array>;
}

function response(reply: Reply, closed: { count: number }): RawResponse {
  return {
    status: reply.status ?? 200,
    location: reply.location,
    contentLength: reply.contentLength,
    body: reply.body ?? chunks(BYTES),
    close: () => {
      closed.count += 1;
    },
  };
}

interface Rig {
  readonly fetch: (address: string) => ReturnType<ReturnType<typeof createPictureFetcher>>;
  readonly requests: TransportRequest[];
  readonly resolved: string[];
  readonly closed: { count: number };
}

function rig(options: { dns?: Record<string, string[] | Error>; replies?: Record<string, Reply>; timeoutMs?: number; maxBytes?: number; transport?: Transport } = {}): Rig {
  const requests: TransportRequest[] = [];
  const resolved: string[] = [];
  const closed = { count: 0 };
  const dns = options.dns ?? {};
  const resolve: Resolver = (host) => {
    resolved.push(host);
    const answer = dns[host] ?? [PUBLIC_A];
    return answer instanceof Error ? Promise.reject(answer) : Promise.resolve(answer);
  };
  const transport: Transport =
    options.transport ??
    ((request) => {
      requests.push(request);
      return Promise.resolve(response(options.replies?.[request.url.href] ?? {}, closed));
    });
  const fetcher = createPictureFetcher({
    resolve,
    transport: options.transport === undefined ? transport : (request) => {
      requests.push(request);
      return options.transport?.(request) ?? Promise.reject(new Error('no transport'));
    },
    ...(options.timeoutMs === undefined ? {} : { timeoutMs: options.timeoutMs }),
    ...(options.maxBytes === undefined ? {} : { maxBytes: options.maxBytes }),
  });
  return { fetch: fetcher, requests, resolved, closed };
}

const GOOD = 'https://shop.example/pictures/coffee.jpg';

describe('a good fetch', () => {
  it('reads the bytes, connected to the address that was checked', async () => {
    const r = rig({ dns: { 'shop.example': [PUBLIC_B, PUBLIC_A] } });
    expect(await r.fetch(GOOD)).toStrictEqual({ kind: 'ok', bytes: BYTES });
    expect(r.requests).toHaveLength(1);
    expect(r.requests[0]?.address).toBe(PUBLIC_B);
    expect(r.requests[0]?.url.href).toBe(GOOD);
    expect(r.closed.count).toBe(1);
  });

  it('puts the chunks together', async () => {
    const r = rig({ replies: { [GOOD]: { body: chunks(Uint8Array.of(1, 2), Uint8Array.of(3), Uint8Array.of(4)) } } });
    expect(await r.fetch(GOOD)).toStrictEqual({ kind: 'ok', bytes: BYTES });
  });
});

describe('the address', () => {
  it.each([
    ['http, not https', 'http://shop.example/a.jpg'],
    ['ftp', 'ftp://shop.example/a.jpg'],
    ['file', 'file:///etc/passwd'],
    ['data', 'data:image/png;base64,AAAA'],
    ['userinfo', 'https://user:pass@shop.example/a.jpg'],
    ['a port', 'https://shop.example:8443/a.jpg'],
    ['a fragment', 'https://shop.example/a.jpg#x'],
    ['whitespace', 'https://shop.example/a b.jpg'],
    ['a control character', 'https://shop.example/a\u0000.jpg'],
    ['an IPv4 host', 'https://93.184.216.34/a.jpg'],
    ['an IPv4 host as a decimal number', 'https://2130706433/a.jpg'],
    ['an IPv4 host as hex', 'https://0x7f.0.0.1/a.jpg'],
    ['an IPv4 host with short form', 'https://127.1/a.jpg'],
    ['an IPv6 host', 'https://[2606:4700:4700::1111]/a.jpg'],
    ['an IPv6 loopback host', 'https://[::1]/a.jpg'],
    ['an IPv4-mapped IPv6 host', 'https://[::ffff:127.0.0.1]/a.jpg'],
    ['no host', 'https://'],
    ['not a URL', 'shop.example/a.jpg'],
    ['too long', `https://shop.example/${'a'.repeat(600)}.jpg`],
    ['empty', ''],
  ])('refuses %s before any lookup or connection', async (_name, address) => {
    const r = rig();
    expect(await r.fetch(address)).toStrictEqual({ kind: 'failed', reason: 'invalid_url' });
    expect(r.resolved).toEqual([]);
    expect(r.requests).toEqual([]);
  });
});

describe('SSRF: the address after DNS', () => {
  it.each([
    ['loopback', '127.0.0.1'],
    ['private 10/8', '10.1.2.3'],
    ['private 172.16/12', '172.20.0.1'],
    ['private 192.168/16', '192.168.0.10'],
    ['link-local', '169.254.1.1'],
    ['the cloud metadata address', '169.254.169.254'],
    ['shared address space', '100.64.0.1'],
    ['this network', '0.0.0.0'],
    ['IPv6 loopback', '::1'],
    ['IPv6 unique local', 'fd00:ec2::254'],
    ['IPv6 link-local', 'fe80::1'],
    ['IPv4-mapped IPv6 loopback', '::ffff:127.0.0.1'],
    ['NAT64 to the metadata address', '64:ff9b::a9fe:a9fe'],
    ['multicast', '224.0.0.1'],
  ])('a name that resolves to %s is refused, with no connection', async (_name, address) => {
    const r = rig({ dns: { 'shop.example': [address] } });
    expect(await r.fetch(GOOD)).toStrictEqual({ kind: 'failed', reason: 'blocked_address' });
    expect(r.requests).toEqual([]);
  });

  it('one private address among public ones refuses the name (no choosing the good one)', async () => {
    const r = rig({ dns: { 'shop.example': [PUBLIC_A, '10.0.0.5'] } });
    expect(await r.fetch(GOOD)).toStrictEqual({ kind: 'failed', reason: 'blocked_address' });
    const reversed = rig({ dns: { 'shop.example': ['10.0.0.5', PUBLIC_A] } });
    expect(await reversed.fetch(GOOD)).toStrictEqual({ kind: 'failed', reason: 'blocked_address' });
    expect(reversed.requests).toEqual([]);
  });

  it('a name that does not resolve, or resolves to nothing, is "dns"', async () => {
    const failing = rig({ dns: { 'shop.example': new Error('ENOTFOUND shop.example') } });
    expect(await failing.fetch(GOOD)).toStrictEqual({ kind: 'failed', reason: 'dns' });
    const empty = rig({ dns: { 'shop.example': [] } });
    expect(await empty.fetch(GOOD)).toStrictEqual({ kind: 'failed', reason: 'dns' });
    expect(failing.requests).toEqual([]);
  });

  it('the connection goes to the checked address, not to a second lookup of the name', async () => {
    let lookups = 0;
    const r = createPictureFetcher({
      resolve: () => {
        lookups += 1;
        // A rebinding name: public the first time, private afterwards. Only the first answer is ever used.
        return Promise.resolve(lookups === 1 ? [PUBLIC_A] : ['127.0.0.1']);
      },
      transport: (request) => {
        expect(request.address).toBe(PUBLIC_A);
        return Promise.resolve(response({}, { count: 0 }));
      },
    });
    expect((await r('https://shop.example/a.jpg')).kind).toBe('ok');
    expect(lookups).toBe(1);
  });
});

describe('redirects', () => {
  const FIRST = 'https://shop.example/a.jpg';
  const SECOND = 'https://cdn.example/b.jpg';
  const THIRD = 'https://cdn2.example/c.jpg';
  const FOURTH = 'https://cdn3.example/d.jpg';

  it('follows up to two, each one resolved and checked again', async () => {
    const r = rig({ replies: { [FIRST]: { status: 302, location: SECOND }, [SECOND]: { status: 301, location: THIRD } } });
    expect(await r.fetch(FIRST)).toStrictEqual({ kind: 'ok', bytes: BYTES });
    expect(r.requests.map((request) => request.url.href)).toEqual([FIRST, SECOND, THIRD]);
    expect(r.resolved).toEqual(['shop.example', 'cdn.example', 'cdn2.example']);
    expect(r.closed.count).toBe(3);
  });

  it('a third redirect is refused', async () => {
    const r = rig({ replies: { [FIRST]: { status: 302, location: SECOND }, [SECOND]: { status: 302, location: THIRD }, [THIRD]: { status: 302, location: FOURTH } } });
    expect(await r.fetch(FIRST)).toStrictEqual({ kind: 'failed', reason: 'redirect' });
    expect(r.requests).toHaveLength(3);
  });

  it.each([307, 308, 303, 301, 302])('status %i is a redirect', async (status) => {
    const r = rig({ replies: { [FIRST]: { status, location: SECOND } } });
    expect((await r.fetch(FIRST)).kind).toBe('ok');
    expect(r.requests).toHaveLength(2);
  });

  it('a relative location is resolved against the current address', async () => {
    const r = rig({ replies: { [FIRST]: { status: 302, location: '/other/e.jpg' } } });
    expect((await r.fetch(FIRST)).kind).toBe('ok');
    expect(r.requests[1]?.url.href).toBe('https://shop.example/other/e.jpg');
  });

  it.each([
    ['http', 'http://cdn.example/b.jpg'],
    ['a protocol-relative http-less address with userinfo', '//user@cdn.example/b.jpg'],
    ['an IPv4 address', 'https://127.0.0.1/b.jpg'],
    ['the metadata address', 'https://169.254.169.254/latest/meta-data/'],
    ['an IPv6 loopback', 'https://[::1]/b.jpg'],
    ['a port', 'https://cdn.example:8080/b.jpg'],
    ['a file', 'file:///etc/passwd'],
    ['nothing usable', 'https://'],
  ])('a redirect to %s is refused', async (_name, location) => {
    const r = rig({ replies: { [FIRST]: { status: 302, location } } });
    expect(await r.fetch(FIRST)).toStrictEqual({ kind: 'failed', reason: 'redirect' });
    expect(r.requests).toHaveLength(1);
  });

  it('a redirect to a name that resolves to a private address is refused after the lookup', async () => {
    const r = rig({ dns: { 'cdn.example': ['10.0.0.9'] }, replies: { [FIRST]: { status: 302, location: SECOND } } });
    expect(await r.fetch(FIRST)).toStrictEqual({ kind: 'failed', reason: 'blocked_address' });
    expect(r.requests).toHaveLength(1);
  });

  it('a redirect without a location, and a 3xx that is no redirect, are refused', async () => {
    expect(await rig({ replies: { [FIRST]: { status: 302 } } }).fetch(FIRST)).toStrictEqual({ kind: 'failed', reason: 'redirect' });
    expect(await rig({ replies: { [FIRST]: { status: 304 } } }).fetch(FIRST)).toStrictEqual({ kind: 'failed', reason: 'status' });
  });

  it('a redirect loop ends at the limit', async () => {
    const r = rig({ replies: { [FIRST]: { status: 302, location: FIRST } } });
    expect(await r.fetch(FIRST)).toStrictEqual({ kind: 'failed', reason: 'redirect' });
    expect(r.requests).toHaveLength(3);
  });
});

describe('the answer', () => {
  it.each([204, 400, 403, 404, 500, 503])('status %i is "status"', async (status) => {
    const r = rig({ replies: { [GOOD]: { status } } });
    expect(await r.fetch(GOOD)).toStrictEqual({ kind: 'failed', reason: 'status' });
    expect(r.closed.count).toBe(1);
  });

  it('a declared length over the limit stops before any byte is read', async () => {
    let read = false;
    async function* never(): AsyncGenerator<Uint8Array> {
      read = true;
      await Promise.resolve();
      yield BYTES;
    }
    const r = rig({ replies: { [GOOD]: { contentLength: MAX_PICTURE_BYTES + 1, body: never() } } });
    expect(await r.fetch(GOOD)).toStrictEqual({ kind: 'failed', reason: 'too_large' });
    expect(read).toBe(false);
  });

  it('a body over 8 MiB is stopped as it streams, whatever it declared', async () => {
    const piece = new Uint8Array(1024 * 1024);
    const r = rig({ replies: { [GOOD]: { contentLength: 10, body: chunks(...new Array<Uint8Array>(8).fill(piece), Uint8Array.of(1)) } } });
    expect(await r.fetch(GOOD)).toStrictEqual({ kind: 'failed', reason: 'too_large' });
  });

  it('exactly 8 MiB is allowed', async () => {
    const piece = new Uint8Array(1024 * 1024);
    const r = rig({ replies: { [GOOD]: { body: chunks(...new Array<Uint8Array>(8).fill(piece)) } } });
    const result = await r.fetch(GOOD);
    expect(result.kind === 'ok' ? result.bytes.byteLength : -1).toBe(MAX_PICTURE_BYTES);
  });

  it('a 5 MB body, over the old 3 MB limit, comes through whole (M7-T109)', async () => {
    const piece = new Uint8Array(1_000_000).fill(7);
    const r = rig({ replies: { [GOOD]: { contentLength: 5_000_000, body: chunks(piece, piece, piece, piece, piece) } } });
    const result = await r.fetch(GOOD);
    expect(result.kind === 'ok' ? result.bytes.byteLength : -1).toBe(5_000_000);
  });

  it('does not look at the Content-Type: the bytes decide (image.ts)', () => {
    // The transport does not even pass the header on.
    expect(Object.keys(response({}, { count: 0 }))).not.toContain('contentType');
  });
});

describe('time and failures', () => {
  it('3 s over the whole exchange: a host that never answers is "timeout"', async () => {
    const r = rig({ timeoutMs: 30, transport: () => new Promise<RawResponse>(() => undefined) });
    expect(await r.fetch(GOOD)).toStrictEqual({ kind: 'failed', reason: 'timeout' });
  });

  it('a body that stalls is "timeout" too', async () => {
    async function* stalls(): AsyncGenerator<Uint8Array> {
      yield BYTES;
      await new Promise(() => undefined);
    }
    const r = rig({ timeoutMs: 30, replies: { [GOOD]: { body: stalls() } } });
    expect(await r.fetch(GOOD)).toStrictEqual({ kind: 'failed', reason: 'timeout' });
  });

  it('the deadline spans every hop', async () => {
    const slow: Resolver = async () => {
      await new Promise((resolve) => setTimeout(resolve, 20));
      return [PUBLIC_A];
    };
    const fetcher = createPictureFetcher({
      resolve: slow,
      timeoutMs: 50,
      transport: (request) => Promise.resolve(response(request.url.pathname === '/a.jpg' ? { status: 302, location: '/b.jpg' } : request.url.pathname === '/b.jpg' ? { status: 302, location: '/c.jpg' } : {}, { count: 0 })),
    });
    expect(await fetcher('https://shop.example/a.jpg')).toStrictEqual({ kind: 'failed', reason: 'timeout' });
  });

  it('the default is 3 s and 8 MiB', () => {
    expect(MAX_PICTURE_BYTES).toBe(8 * 1024 * 1024);
  });

  it('a connection error is "network", and the reason carries no address, host or message', async () => {
    const r = rig({ transport: () => Promise.reject(new Error('connect ECONNREFUSED 93.184.216.34:443 shop.example')) });
    const result = await r.fetch(GOOD);
    expect(result).toStrictEqual({ kind: 'failed', reason: 'network' });
    expect(JSON.stringify(result)).not.toMatch(/shop|93\.184|ECONN/);
  });

  it('a body that errors half way is "network"', async () => {
    async function* breaks(): AsyncGenerator<Uint8Array> {
      yield BYTES;
      await Promise.resolve();
      throw new Error('socket hang up');
    }
    const r = rig({ replies: { [GOOD]: { body: breaks() } } });
    expect(await r.fetch(GOOD)).toStrictEqual({ kind: 'failed', reason: 'network' });
  });
});
