import { startApp } from './app.ts';
import { canvasEncoder } from './capture/images.ts';
import { browserDecoder } from './capture/decoder.ts';
import { setLanguage } from './labels.ts';

const root = document.getElementById('app');
setLanguage(navigator.language);
if ('serviceWorker' in navigator) void navigator.serviceWorker.register('sw.js').catch(() => undefined);
if (root !== null) {
  const pageUrl = `${window.location.origin}/`;
  void startApp({
    root,
    capture: {
      indexedDB: window.indexedDB,
      encode: canvasEncoder,
      events: window,
      isOnline: () => navigator.onLine,
      setTimer: (run, ms) => window.setTimeout(run, ms),
      clearTimer: (handle) => {
        window.clearTimeout(handle as number);
      },
      objectUrl: (blob) => URL.createObjectURL(blob),
      newId: () => crypto.randomUUID(),
      decode: browserDecoder,
      ...(navigator.geolocation === undefined ? {} : { position: navigator.geolocation }),
    },
    fetchFn: (input, init) => fetch(input, init),
    storage: window.sessionStorage,
    crypto: window.crypto,
    pageUrl,
    search: window.location.search,
    now: () => Date.now(),
    navigate: (url) => {
      window.location.assign(url);
    },
    clearSearch: () => {
      window.history.replaceState(null, '', pageUrl);
    },
  });
}
