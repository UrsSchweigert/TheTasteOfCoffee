// The page: signed out it shows only the sign-in; signed in it shows a bottom menu and
// one read-only view at a time (nightly health, audit log).
import { AdminApi } from './api.ts';
import { beginSignIn, completeSignIn, isOperatorAccessToken, secondsLeft, signOut } from './auth.ts';
import type { AuthDeps } from './auth.ts';
import { loadConfig } from './config.ts';
import { clear, el } from './dom.ts';
import { showAudit } from './views/audit.ts';
import { showHealth } from './views/health.ts';

export interface AppDeps {
  readonly root: HTMLElement;
  readonly fetchFn: typeof fetch;
  readonly storage: Storage;
  readonly crypto: Crypto;
  readonly pageUrl: string;
  readonly search: string;
  readonly now: () => number;
  readonly navigate: (url: string) => void;
  /** Removes `?code=...` from the address after a sign-in. */
  readonly clearSearch: () => void;
}

type ViewName = 'health' | 'audit';
const VIEWS: readonly { readonly name: ViewName; readonly title: string }[] = [
  { name: 'health', title: 'Health' },
  { name: 'audit', title: 'Audit' },
];

export async function startApp(deps: AppDeps): Promise<void> {
  const { root } = deps;
  const showMessage = (text: string, withSignIn: boolean, auth?: AuthDeps): void => {
    const card = el('section', { class: 'card sign-in' }, el('h1', {}, 'Cupmark admin'), el('p', { role: 'status' }, text));
    if (withSignIn && auth !== undefined) {
      const button = el('button', { type: 'button', class: 'button primary' }, 'Sign in');
      button.addEventListener('click', () => void beginSignIn(auth));
      card.append(button);
    }
    root.replaceChildren(el('main', { class: 'page' }, card));
  };

  const config = await loadConfig(deps.fetchFn);
  if (config === undefined) {
    showMessage('The page is not configured.', false);
    return;
  }
  const auth: AuthDeps = {
    config,
    fetchFn: deps.fetchFn,
    storage: deps.storage,
    crypto: deps.crypto,
    pageUrl: deps.pageUrl,
    now: deps.now,
    navigate: deps.navigate,
  };

  const result = await completeSignIn(auth, deps.search);
  if (result !== undefined) deps.clearSearch();
  if (result === undefined) {
    showMessage('Sign in with your admin account.', true, auth);
    return;
  }
  if (result.kind === 'failed') {
    showMessage('Sign-in did not work. Try again with an admin account.', true, auth);
    return;
  }

  const token = result.accessToken;
  const api = new AdminApi(deps.fetchFn, token, config.apiUrl);
  const expired = (): void => {
    showMessage('Your session ended. Sign in again.', true, auth);
  };

  const content = el('div', { class: 'content', id: 'view' });
  const nav = el('nav', { class: 'menu', 'aria-label': 'Views' });
  const buttons = new Map<ViewName, HTMLButtonElement>();
  const open = (name: ViewName): void => {
    if (!isOperatorAccessToken(token, config, deps.now()) || secondsLeft(token, deps.now()) === 0) {
      expired();
      return;
    }
    for (const [key, button] of buttons) {
      if (key === name) button.setAttribute('aria-current', 'page');
      else button.removeAttribute('aria-current');
    }
    clear(content);
    if (name === 'health') void showHealth(api, content).then((outcome) => outcome === 'unauthorized' && expired());
    else showAudit(api, content, expired);
  };
  for (const view of VIEWS) {
    const button = el('button', { type: 'button', class: 'menu-item' }, view.title);
    button.addEventListener('click', () => {
      open(view.name);
    });
    buttons.set(view.name, button);
    nav.append(button);
  }
  const out = el('button', { type: 'button', class: 'menu-item' }, 'Sign out');
  out.addEventListener('click', () => {
    signOut(auth);
  });
  nav.append(out);

  root.replaceChildren(el('main', { class: 'page' }, content), nav);
  open('health');
}
