// A same-origin service worker that keeps the page shell (index.html, app.css, app.js) so the
// page opens without a connection (ADR 0088 point 5). It caches nothing else: not config.json,
// not an API answer, not a photo, not a token. No third-party code.
const CACHE = 'cupmark-admin-shell-v1';
const SHELL = ['./', 'index.html', 'app.css', 'app.js'];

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
  event.waitUntil(caches.open(CACHE).then((cache) => cache.addAll(SHELL)).then(() => worker.skipWaiting()));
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
  const path = url.pathname.slice(url.pathname.lastIndexOf('/') + 1);
  if (path !== '' && !SHELL.includes(path)) return;
  // Network first so a new build shows at once; the cached shell answers only when offline.
  event.respondWith(
    fetch(event.request)
      .then((response) => {
        if (response.ok) void caches.open(CACHE).then((cache) => cache.put(event.request, response.clone()));
        return response;
      })
      .catch(() => caches.match(event.request).then((hit) => hit ?? Response.error())),
  );
});
