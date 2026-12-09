import { startApp } from './app.ts';

const root = document.getElementById('app');
if (root !== null) {
  const pageUrl = `${window.location.origin}/`;
  void startApp({
    root,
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
