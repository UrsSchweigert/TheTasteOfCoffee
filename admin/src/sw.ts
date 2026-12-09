// A same-origin service worker that keeps the page shell (index.html, app.css, app.js) so the
// page opens without a connection (ADR 0088 point 5). It caches nothing else: not config.json,
// not an API answer, not a photo, not a token. No third-party code.
export {};

const CACHE = 'cupmark-admin-shell-v1';
// The shell and config.json (not secret: the client id and addresses, ADR 0048).
const SHELL = ['index.html', 'app.css', 'app.js', 'config.json'];

// The DOM library has no service worker types; only what this file uses is declared.
interface WorkerEvent extends Event {
  waitUntil(work: Promise<unknown>): void;
}
interface FetchWorkerEvent extends WorkerEvent {
  readonly request: Request;
  respondWith(response: Promise<Response>): void;
}
interface WorkerScope {
  readonly location: Location;
  readonly clients: { claim(): Promise<void> };
  skipWaiting(): Promise<void>;
  addEventListener(type: 'install' | 'activate', listener: (event: WorkerEvent) => void): void;
  addEventListener(type: 'fetch', listener: (event: FetchWorkerEvent) => void): void;
}

const worker = self as unknown as WorkerScope;

worker.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(CACHE)
      // One by one: a missing config.json (a page not yet configured) must not stop the install.
      .then((cache) => Promise.all(SHELL.map((file) => cache.add(file).catch(() => undefined))))
      .then(() => worker.skipWaiting()),
  );
});

worker.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((key) => key !== CACHE).map((key) => caches.delete(key))))
      .then(() => worker.clients.claim()),
  );
});

worker.addEventListener('fetch', (event) => {
  const url = new URL(event.request.url);
  if (event.request.method !== 'GET' || url.origin !== worker.location.origin) return;
  const name = url.pathname.slice(url.pathname.lastIndexOf('/') + 1);
  if (name !== '' && !SHELL.includes(name)) return;
  // Stored under the address without its query: a sign-in return (`/?code=...&state=...`) is
  // never stored as such, and an offline reload finds the page whatever query it carries.
  const key = new Request(`${url.origin}${url.pathname}`);
  // Network first so a new build shows at once; the cache answers only when offline.
  event.respondWith(
    fetch(event.request)
      .then((response) => {
        if (response.ok && response.status === 200 && !response.redirected) void caches.open(CACHE).then((cache) => cache.put(key, response.clone()));
        return response;
      })
      .catch(() => caches.match(key, { ignoreSearch: true }).then((hit) => hit ?? Response.error())),
  );
});
