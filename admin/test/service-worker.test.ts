// @vitest-environment node
// The fetch handler of src/sw.ts, run against a fake worker scope and a fake cache.
import { beforeEach, describe, expect, it, vi } from 'vitest';

type Listener = (event: unknown) => void;
const listeners = new Map<string, Listener>();
const store = new Map<string, Response>();
let online = true;
let cachedKeys: string[] = [];

const fakeCaches = {
  open: () => Promise.resolve({
    add: (file: string) => {
      store.set(`https://page.example/${file}`, new Response('shell'));
      return Promise.resolve();
    },
    put: (req: Request, res: Response) => {
      cachedKeys.push(req.url);
      store.set(req.url, res);
      return Promise.resolve();
    },
  }),
  match: (req: Request, options?: { ignoreSearch?: boolean }) => {
    const url = new URL(req.url);
    const wanted = options?.ignoreSearch === true ? `${url.origin}${url.pathname}` : url.href;
    return Promise.resolve(store.get(wanted)?.clone());
  },
  keys: () => Promise.resolve([]),
  delete: () => Promise.resolve(true),
};

beforeEach(async () => {
  listeners.clear();
  store.clear();
  cachedKeys = [];
  online = true;
  Object.assign(globalThis, {
    self: { location: { origin: 'https://page.example' }, clients: { claim: () => Promise.resolve() }, skipWaiting: () => Promise.resolve(), addEventListener: (type: string, l: Listener) => listeners.set(type, l) },
    caches: fakeCaches,
    fetch: () => (online ? Promise.resolve(new Response('fresh', { status: 200 })) : Promise.reject(new Error('offline'))),
  });
  vi.resetModules();
  await import('../src/sw.ts');
});

async function request(url: string, method = 'GET'): Promise<{ handled: boolean; response?: Response }> {
  let out: Promise<Response> | undefined;
  listeners.get('fetch')?.({ request: new Request(url, { method }), respondWith: (p: Promise<Response>) => { out = p; } });
  if (out === undefined) return { handled: false };
  await new Promise((r) => setTimeout(r, 0));
  return { handled: true, response: await out };
}

describe('the service worker', () => {
  it('stores the shell under the address without a query, so a sign-in return is never stored', async () => {
    await request('https://page.example/?code=abc&state=xyz');
    await request('https://page.example/app.js?v=3');
    expect(cachedKeys).toEqual(['https://page.example/', 'https://page.example/app.js']);
    expect([...store.keys()].join(' ')).not.toMatch(/code=|state=/);
  });

  it('answers an offline reload from the cache whatever query the address carries', async () => {
    await request('https://page.example/');
    online = false;
    const hit = await request('https://page.example/?code=abc&state=xyz');
    expect(await hit.response?.text()).toBe('fresh');
  });

  it('caches config.json, and leaves the API, other origins and non-GET requests alone', async () => {
    await request('https://page.example/config.json');
    expect(cachedKeys).toContain('https://page.example/config.json');
    expect((await request('https://abc.execute-api.eu-central-1.amazonaws.com/admin/audit')).handled).toBe(false);
    expect((await request('https://page.example/admin/audit')).handled).toBe(false);
    expect((await request('https://page.example/app.js', 'POST')).handled).toBe(false);
  });

  it('does not store an error answer', async () => {
    (globalThis as { fetch: unknown }).fetch = () => Promise.resolve(new Response('no', { status: 500 }));
    await request('https://page.example/app.css');
    expect(cachedKeys).toEqual([]);
  });
});
