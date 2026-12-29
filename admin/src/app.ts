// The page: signed out it shows only the sign-in; signed in it shows a bottom menu and
// one read-only view at a time (nightly health, audit log).
import { AdminApi } from './api.ts';
import { beginSignIn, completeSignIn, isOperatorAccessToken, secondsLeft, signOut } from './auth.ts';
import type { AuthDeps } from './auth.ts';
import { loadConfig } from './config.ts';
import { clear, el } from './dom.ts';
import { showAudit } from './views/audit.ts';
import { showHighlight } from './views/highlight.ts';
import { showPlacements } from './views/placements.ts';
import { showDeals } from './views/deals.ts';
import { dealText } from './deals/strings.ts';
import { showProposals } from './views/proposals.ts';
import { showDecisions } from './views/decisions.ts';
import { showPeople } from './views/people.ts';
import { showContributors } from './views/contributors.ts';
import { showContributions } from './views/contributions.ts';
import type { ContributionsView } from './views/contributions.ts';
import { contributionText } from './contributions/strings.ts';
import { contributorText } from './contributors/strings.ts';
import { listText } from './lists/strings.ts';
import { showLists } from './views/lists.ts';
import { showCoffees } from './views/coffees.ts';
import type { CoffeesView } from './views/coffees.ts';
import { showBeanStates } from './views/bean-states.ts';
import { showThresholds } from './views/thresholds.ts';
import { showFeedback } from './views/feedback.ts';
import { showCoachRatings } from './views/coach-ratings.ts';
import { showBrands, showRoasters, showUnverifiedBeans } from './views/catalogue.ts';
import { showHealth } from './views/health.ts';
import { probeShelfStats, showShelfStats } from './views/shelf-stats.ts';
import type { ShelfStatsPage } from './api.ts';
import { createCaptureView } from './views/capture.ts';
import { createTutorialsView } from './views/tutorials.ts';
import type { TutorialsView } from './views/tutorials.ts';
import { tt } from './tutorials/strings.ts';
import type { CaptureView, PositionSource } from './views/capture.ts';
import { CaptureQueue } from './capture/queue.ts';
import { IdbStore } from './capture/store.ts';
import type { BarcodeDecoder } from './capture/decoder.ts';
import type { Encoder } from './capture/images.ts';
import { t } from './capture/strings.ts';

/** What the shop visit view needs from the browser; absent in tests of the other views. */
export interface CaptureEnv {
  readonly indexedDB: IDBFactory | undefined;
  readonly encode: Encoder;
  readonly events: EventTarget;
  readonly isOnline: () => boolean;
  readonly setTimer: (run: () => void, ms: number) => unknown;
  readonly clearTimer: (handle: unknown) => void;
  readonly objectUrl: (blob: Blob) => string | undefined;
  readonly newId: () => string;
  /** Reads a barcode from a still photo (BarcodeDetector or the bundled ZXing port); optional in tests. */
  readonly decode?: BarcodeDecoder;
  /** The browser's position (`navigator.geolocation`); optional in tests. Never read before a tap. */
  readonly position?: PositionSource;
}

export interface AppDeps {
  readonly capture?: CaptureEnv;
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

type ViewName = 'coffees' | 'health' | 'audit' | 'highlight' | 'lists' | 'capture' | 'tutorials' | 'shelf' | 'placements' | 'thresholds' | 'proposals' | 'decisions' | 'beanstates' | 'people' | 'brands' | 'roasters' | 'contributions' | 'contributors' | 'unverified' | 'feedback' | 'coachratings' | 'deals';
/**
 * The one list of views. `bar` entries sit in the fixed bottom row (at most MAX_BAR, the More button
 * included); every other entry is a large row in the sheet behind More. A later view adds one line
 * with `where: 'more'`. `gated` entries are added to the sheet only while their stage switch is on.
 */
interface ViewEntry {
  readonly name: ViewName;
  readonly title: () => string;
  readonly where: 'bar' | 'more';
  readonly gated?: true;
}
export const MAX_BAR = 4;
const VIEWS: readonly ViewEntry[] = [
  { name: 'health', title: () => 'Health', where: 'bar' },
  { name: 'audit', title: () => 'Audit', where: 'bar' },
  { name: 'capture', title: () => t('menu'), where: 'bar' },
  { name: 'coffees', title: () => 'Coffees', where: 'more' },
  { name: 'highlight', title: () => 'Highlight pool', where: 'more' },
  { name: 'lists', title: () => listText('menu'), where: 'more' },
  { name: 'tutorials', title: () => tt('menu'), where: 'more' },
  { name: 'placements', title: () => 'Placements', where: 'more' },
  { name: 'deals', title: () => dealText('menu'), where: 'more' },
  { name: 'thresholds', title: () => 'Thresholds', where: 'more' },
  { name: 'proposals', title: () => 'Proposals', where: 'more' },
  { name: 'decisions', title: () => 'Decisions', where: 'more' },
  { name: 'beanstates', title: () => 'Moderated beans', where: 'more' },
  { name: 'people', title: () => 'People', where: 'more' },
  { name: 'brands', title: () => 'Brands', where: 'more' },
  { name: 'roasters', title: () => 'Roasters', where: 'more' },
  { name: 'contributions', title: () => contributionText('menu'), where: 'more' },
  { name: 'contributors', title: () => contributorText('menu'), where: 'more' },
  { name: 'unverified', title: () => 'Unverified beans', where: 'more' },
  { name: 'feedback', title: () => 'Feedback', where: 'more' },
  { name: 'coachratings', title: () => 'Coach ratings', where: 'more' },
  { name: 'shelf', title: () => 'Shelf stats', where: 'more', gated: true },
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
    // Offline at a reload the token is gone (it is kept in memory only) and sign-in needs the network.
    showMessage(deps.capture?.isOnline() === false ? t('offlineSignIn') : 'The page is not configured.', false);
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
  if (result === undefined && deps.capture?.isOnline() === false) {
    showMessage(t('offlineSignIn'), false);
    return;
  }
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
  const sheet = el('div', { class: 'more-sheet', id: 'more', hidden: '' });
  const moreButton = el('button', { type: 'button', class: 'menu-item', 'aria-expanded': 'false', 'aria-controls': 'more' }, 'More');
  const setSheet = (visible: boolean): void => {
    sheet.hidden = !visible;
    moreButton.setAttribute('aria-expanded', String(visible));
  };
  moreButton.addEventListener('click', () => {
    setSheet(sheet.hasAttribute('hidden'));
  });
  const buttons = new Map<ViewName, HTMLButtonElement>();
  let captureView: Promise<CaptureView> | undefined;
  const openCapture = (into: HTMLElement): void => {
    const env = deps.capture;
    captureView ??= (async () => {
      const store = env?.indexedDB === undefined ? undefined : await IdbStore.open(env.indexedDB).catch(() => undefined);
      const queue =
        env === undefined || store === undefined
          ? undefined
          : new CaptureQueue({ store, api, encode: env.encode, now: deps.now, newId: env.newId });
      return createCaptureView({
        queue,
        storage: deps.storage,
        events: env?.events ?? new EventTarget(),
        isOnline: env?.isOnline ?? (() => true),
        now: deps.now,
        setTimer: env?.setTimer ?? (() => undefined),
        clearTimer: env?.clearTimer ?? (() => undefined),
        objectUrl: env?.objectUrl ?? (() => undefined),
        onUnauthorized: expired,
        ...(env?.decode === undefined ? {} : { decode: env.decode }),
        lookup: (code) => api.lookupBarcode(code),
        ...(env?.position === undefined ? {} : { position: env.position, nearby: (lat: number, lon: number) => api.nearbyShops(lat, lon) }),
      });
    })();
    void captureView.then((view) => {
      if (into.isConnected) view.show(into);
    });
  };
  let shelfFirst: ShelfStatsPage | undefined;
  let tutorialsView: TutorialsView | undefined;
  const openTutorials = (into: HTMLElement): void => {
    const env = deps.capture;
    tutorialsView = createTutorialsView({
      api,
      encode: env?.encode ?? (() => Promise.resolve(undefined)),
      objectUrl: env?.objectUrl ?? (() => undefined),
      revokeUrl: (url) => {
        URL.revokeObjectURL?.(url);
      },
      onUnauthorized: expired,
    });
    tutorialsView.show(into);
  };
  let coffeesView: CoffeesView | undefined;
  const openCoffees = (into: HTMLElement): void => {
    const env = deps.capture;
    coffeesView = showCoffees(api, into, expired, {
      objectUrl: env?.objectUrl ?? (() => undefined),
      revokeUrl: (url) => {
        URL.revokeObjectURL?.(url);
      },
      encode: env?.encode ?? (() => Promise.resolve(undefined)),
    });
  };
  let contributionsView: ContributionsView | undefined;
  const openContributions = (into: HTMLElement): void => {
    contributionsView = showContributions(api, into, expired, {
      objectUrl: deps.capture?.objectUrl ?? (() => undefined),
      revokeUrl: (url) => {
        URL.revokeObjectURL?.(url);
      },
    });
  };
  const open = (name: ViewName): void => {
    if (!isOperatorAccessToken(token, config, deps.now()) || secondsLeft(token, deps.now()) === 0) {
      expired();
      return;
    }
    for (const [key, button] of buttons) {
      if (key === name) button.setAttribute('aria-current', 'page');
      else button.removeAttribute('aria-current');
    }
    setSheet(false);
    moreButton.toggleAttribute('data-active', VIEWS.some((v) => v.name === name && v.where === 'more'));
    clear(content);
    tutorialsView?.dispose();
    tutorialsView = undefined;
    coffeesView?.dispose();
    coffeesView = undefined;
    contributionsView?.dispose();
    contributionsView = undefined;
    if (name === 'health') void showHealth(api, content).then((outcome) => outcome === 'unauthorized' && expired());
    else if (name === 'capture') openCapture(content);
    else if (name === 'tutorials') openTutorials(content);
    else if (name === 'coffees') openCoffees(content);
    else if (name === 'shelf') {
      const first = shelfFirst;
      shelfFirst = undefined;
      showShelfStats(api, content, expired, first);
    } else if (name === 'placements') showPlacements(api, content, expired, () => new Date(deps.now()));
    else if (name === 'deals') showDeals(api, content, expired, () => new Date(deps.now()));
    else if (name === 'thresholds') showThresholds(api, content, expired);
    else if (name === 'proposals') showProposals(api, content, expired);
    else if (name === 'decisions') showDecisions(api, content, expired);
    else if (name === 'beanstates') showBeanStates(api, content, expired);
    else if (name === 'people') showPeople(api, content, expired);
    else if (name === 'brands') showBrands(api, content, expired);
    else if (name === 'roasters') showRoasters(api, content, expired);
    else if (name === 'contributions') openContributions(content);
    else if (name === 'contributors') showContributors(api, content, expired);
    else if (name === 'unverified') showUnverifiedBeans(api, content, expired);
    else if (name === 'feedback') showFeedback(api, content, expired);
    else if (name === 'coachratings') showCoachRatings(api, content, expired);
    else if (name === 'lists') showLists(api, content, expired);
    else if (name === 'highlight') showHighlight(api, content, expired);
    else showAudit(api, content, expired);
  };
  for (const view of VIEWS) {
    const button = el('button', { type: 'button', class: view.where === 'bar' ? 'menu-item' : 'more-item' }, view.title());
    button.addEventListener('click', () => {
      open(view.name);
    });
    buttons.set(view.name, button);
    // The gated entry (shelf statistics) is added later, only while its stage switch is on.
    if (view.gated !== true) (view.where === 'bar' ? nav : sheet).append(button);
  }
  const out = el('button', { type: 'button', class: 'more-item' }, 'Sign out');
  out.addEventListener('click', () => {
    signOut(auth);
  });
  sheet.append(out);
  // The fixed row: its entries, then More. The sheet is a child of the nav so it follows the bar.
  nav.append(moreButton, sheet);

  root.replaceChildren(el('main', { class: 'page' }, content), nav);
  open('health');
  // The shelf statistics entry shows only while the stage switch is on.
  void probeShelfStats(api).then((result) => {
    if (result.kind !== 'ok' || !result.value.enabled) return;
    shelfFirst = result.value;
    const entry = buttons.get('shelf');
    if (entry !== undefined) out.before(entry);
  });
}
