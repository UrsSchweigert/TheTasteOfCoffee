// The real https transport's address pinning (M7-T93): the connection goes to
// the address that was checked, whatever the host name says. A local plain TCP
// listener stands in for the server (the TLS handshake then fails, which is
// beside the point: the listener sees the connection).
import { createServer } from 'node:net';
import type { Socket } from 'node:net';
import { describe, expect, it } from 'vitest';
import { createHttpsTransport, pinnedLookup } from '../../src/pictures/fetcher.ts';

describe('pinnedLookup', () => {
  it('answers the checked address in the single-address form', () => {
    let got: unknown[] = [];
    pinnedLookup('203.0.113.9', 4)('shop.example', {}, (...args: unknown[]) => {
      got = args;
    });
    expect(got).toEqual([null, '203.0.113.9', 4]);
  });

  it('answers it in the all:true form, and an IPv6 address with family 6', () => {
    let got: unknown[] = [];
    pinnedLookup('2606:4700:4700::1111', 6)('shop.example', { all: true }, (...args: unknown[]) => {
      got = args;
    });
    expect(got).toEqual([null, [{ address: '2606:4700:4700::1111', family: 6 }]]);
  });
});

describe('createHttpsTransport', () => {
  it('connects to the pinned loopback address for a name that does not resolve', async () => {
    const connections: Socket[] = [];
    const server = createServer((socket) => {
      connections.push(socket);
      socket.on('error', () => undefined);
      socket.destroy();
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const address = server.address();
    const port = typeof address === 'object' && address !== null ? address.port : 0;
    try {
      const transport = createHttpsTransport(port);
      await expect(transport({ url: new URL('https://unresolvable.invalid/a.jpg'), address: '127.0.0.1', signal: AbortSignal.timeout(2000) })).rejects.toBeDefined();
      expect(connections).toHaveLength(1);
    } finally {
      await new Promise<void>((resolve) => server.close(() => {
        resolve();
      }));
    }
  });
});
