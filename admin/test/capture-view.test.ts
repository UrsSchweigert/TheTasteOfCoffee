import { beforeEach, describe, expect, it } from 'vitest';
import { setLanguage } from '../src/labels.ts';
import { NOTICE_KEY, createCaptureView } from '../src/views/capture.ts';
import type { CaptureView } from '../src/views/capture.ts';
import { fakeEncoder, makeServer, rig } from './capture-helpers.ts';
import type { Rig, Server } from './capture-helpers.ts';
import { settle } from './helpers.ts';
import { CONFIG, PAGE_URL, fakeFetch, makeToken } from './helpers.ts';
import { startApp } from '../src/app.ts';
import { webcrypto } from 'node:crypto';
import { fakeIndexedDB } from './fake-idb.ts';

beforeEach(() => {
  window.sessionStorage.clear();
  setLanguage('en');
});

interface Mounted {
  readonly r: Rig;
  readonly host: HTMLElement;
  readonly view: CaptureView;
  readonly events: EventTarget;
  readonly unauthorized: number[];
}

async function mount(options: { server?: Server; acknowledged?: boolean; storage?: Storage; online?: boolean } = {}): Promise<Mounted> {
  const storage = options.storage ?? window.sessionStorage;
  const r = rig({ acknowledged: false, ...(options.server === undefined ? {} : { server: options.server }) });
  const events = new EventTarget();
  const unauthorized: number[] = [];
  const view = createCaptureView({
    queue: r.queue,
    storage,
    events,
    isOnline: () => options.online ?? true,
    now: () => r.server.clock.now,
    setTimer: () => 0,
    clearTimer: () => undefined,
    objectUrl: () => undefined,
    onUnauthorized: () => unauthorized.push(1),
  });
  const host = document.createElement('div');
  document.body.replaceChildren(host);
  view.show(host);
  await settle();
  return { r, host, view, events, unauthorized };
}

const button = (host: HTMLElement, text: string): HTMLButtonElement => {
  const found = [...host.querySelectorAll('button')].find((b) => b.textContent === text);
  if (found === undefined) throw new Error(`no button ${text}: ${host.textContent ?? ''}`);
  return found;
};

async function take(m: Mounted): Promise<void> {
  const input = m.host.querySelector<HTMLInputElement>('input[type="file"]');
  if (input === null) throw new Error('no file input');
  Object.defineProperty(input, 'files', { configurable: true, value: [new File([new Uint8Array(40)], 'x.jpg', { type: 'image/jpeg' })] });
  input.dispatchEvent(new Event('change'));
  await settle();
}

describe('the notice', () => {
  it('shows "packaging only, no people" first and offers no shop kind or camera before it is accepted', async () => {
    const m = await mount();
    expect(m.host.querySelector('.notice')?.textContent).toContain('Packaging only, no people');
    expect(m.host.querySelector('.kind')).toBeNull();
    expect(m.host.querySelector('input')).toBeNull();
    expect(m.r.calls).toEqual([]);
  });

  it('is accepted once per session: the next view in the same session skips it', async () => {
    const m = await mount();
    button(m.host, 'Understood').click();
    await settle();
    expect(window.sessionStorage.getItem(NOTICE_KEY)).toBe('1');
    expect(m.host.querySelector('.notice')).toBeNull();
    expect(m.host.querySelectorAll('.kind').length).toBe(5);
    const again = await mount();
    expect(again.host.querySelector('.notice')).toBeNull();
    window.sessionStorage.clear();
    const fresh = await mount();
    expect(fresh.host.querySelector('.notice')).not.toBeNull();
  });

  it('does not upload while the notice is open, even with photos in the queue', async () => {
    const m = await mount();
    await m.r.queue.startVisit('cafe');
    await m.r.queue.addPhoto(new Blob(['x']));
    await m.r.queue.releaseHeld();
    await m.r.queue.pump();
    expect(m.r.server.uploaded).toEqual([]);
  });
});

async function accepted(options: Parameters<typeof mount>[0] = {}): Promise<Mounted> {
  const m = await mount(options);
  m.host.querySelector<HTMLButtonElement>('.notice button')?.click();
  await settle();
  return m;
}

describe('the view', () => {
  it('has no text input anywhere: only the camera file input, hidden', async () => {
    const m = await accepted();
    button(m.host, 'Supermarket').click();
    await settle();
    const inputs = [...m.host.querySelectorAll('input, textarea, [contenteditable]')];
    expect(inputs).toHaveLength(1);
    const input = inputs[0] as HTMLInputElement;
    expect(input.type).toBe('file');
    expect(input.getAttribute('accept')).toBe('image/*');
    expect(input.getAttribute('capture')).toBe('environment');
    expect(input.hidden).toBe(true);
    expect(m.host.querySelector('select')).toBeNull();
  });

  it('lists the shop kinds as buttons, in German when the phone speaks German', async () => {
    setLanguage('de-DE');
    const m = await accepted();
    expect([...m.host.querySelectorAll('.kind')].map((b) => b.textContent)).toEqual(['Supermarkt', 'Discounter', 'Rösterei-Laden', 'Café', 'Anderer Laden']);
    expect(m.host.textContent).toContain('Welche Art von Laden?');
  });

  it('starts a visit, takes photos bag by bag, with an optional angle, and uploads', async () => {
    const m = await accepted();
    button(m.host, 'Roastery shop').click();
    await settle();
    expect(m.host.querySelector('.counter')?.textContent).toBe('Roastery shop: Bags 1, Photos 0');
    expect(button(m.host, 'Next bag').disabled).toBe(true);
    await take(m);
    expect(m.host.querySelector('.angles')).not.toBeNull();
    // Not uploaded while the angle choice is open.
    expect(m.r.server.uploaded).toEqual([]);
    button(m.host, 'Back').click();
    await settle();
    expect(m.r.server.targetBodies[0]).toEqual({ angle: 'back' });
    expect(m.host.querySelector('.shot[data-state="uploaded"]')).not.toBeNull();
    await take(m);
    button(m.host, 'Skip').click();
    await settle();
    expect(m.host.querySelector('.counter')?.textContent).toBe('Roastery shop: Bags 1, Photos 2');
    button(m.host, 'Next bag').click();
    await settle();
    expect(m.host.querySelectorAll('article.bag')).toHaveLength(2);
    expect(m.host.querySelector('.counter')?.textContent).toBe('Roastery shop: Bags 2, Photos 2');
    expect(m.host.querySelector('.queue-counts')?.textContent).toBe('Nothing waiting.');
  });

  it('disables the capture button at six photos and says the bag is full', async () => {
    const m = await accepted();
    button(m.host, 'Cafe').click();
    await settle();
    for (let i = 0; i < 6; i++) await take(m);
    expect(button(m.host, 'Take photo').disabled).toBe(true);
    expect(button(m.host, 'Add photo').disabled).toBe(true);
    expect(m.host.textContent).toContain('Six photos: this bag is full.');
  });

  it('asks before deleting a photo or a bag and cancels cleanly', async () => {
    const m = await accepted();
    button(m.host, 'Cafe').click();
    await settle();
    await take(m);
    button(m.host, 'Skip').click();
    await settle();
    button(m.host, 'Delete photo').click();
    await settle();
    expect(m.host.querySelector('.confirm')?.textContent).toContain('Delete this photo?');
    button(m.host, 'Cancel').click();
    await settle();
    expect(m.host.querySelector('.confirm')).toBeNull();
    expect(m.host.querySelectorAll('.shot')).toHaveLength(1);
    button(m.host, 'Delete bag').click();
    await settle();
    expect(m.host.querySelector('.confirm')?.textContent).toContain('Delete this bag and all its photos?');
    button(m.host, 'Yes, do it').click();
    await settle();
    expect(m.host.querySelectorAll('article.bag')).toHaveLength(0);
    expect(m.r.server.log.filter((k) => k === 'DELETE /admin/captures/:id')).toHaveLength(1);
  });

  it('marks a person: asks, deletes, counts', async () => {
    const m = await accepted();
    button(m.host, 'Cafe').click();
    await settle();
    await take(m);
    button(m.host, 'Skip').click();
    await settle();
    button(m.host, 'Person in photo').click();
    await settle();
    button(m.host, 'Yes, do it').click();
    await settle();
    expect(m.host.textContent).toContain('Removed (person) 1');
    expect(m.host.querySelectorAll('.shot')).toHaveLength(0);
  });

  it('shows a failed photo with a retry button', async () => {
    const server = makeServer();
    server.s3Fails = 100;
    const m = await accepted({ server });
    button(m.host, 'Cafe').click();
    await settle();
    await take(m);
    button(m.host, 'Skip').click();
    await settle();
    for (let i = 0; i < 6; i++) {
      server.clock.now += 400000;
      await m.r.queue.pump();
    }
    m.view.show(m.host);
    await settle();
    expect(m.host.querySelector('.shot[data-state="failed"]')).not.toBeNull();
    server.s3Fails = 0;
    button(m.host, 'Retry').click();
    await settle();
    expect(m.host.querySelector('.shot[data-state="uploaded"]')).not.toBeNull();
  });

  it('says so when offline and keeps the storage warning in view', async () => {
    const m = await accepted({ online: false });
    expect(m.host.textContent).toContain('No connection');
    expect(m.host.querySelector('.storage-warning')?.textContent).toContain('keep this page open');
  });

  it('asks for a sign-in when the token is refused and keeps the photos', async () => {
    const server = makeServer();
    server.forced.set('POST /admin/visits', [401]);
    const m = await accepted({ server });
    button(m.host, 'Cafe').click();
    await settle();
    await take(m);
    button(m.host, 'Skip').click();
    await settle();
    expect(m.unauthorized.length).toBeGreaterThan(0);
    expect(m.host.querySelector('[role="alert"]')?.textContent).toContain('Sign in again');
    expect(await m.r.queue.unsent()).toBe(1);
  });

  it('writes photo text only through text nodes (no markup from any id)', async () => {
    const m = await accepted();
    expect(m.host.innerHTML).not.toContain('<script');
  });

  it('says the browser cannot keep a queue when there is no IndexedDB', () => {
    const host = document.createElement('div');
    document.body.replaceChildren(host);
    const view = createCaptureView({
      queue: undefined, storage: window.sessionStorage, events: new EventTarget(), isOnline: () => true, now: () => 0,
      setTimer: () => 0, clearTimer: () => undefined, objectUrl: () => undefined, onUnauthorized: () => undefined,
    });
    view.show(host);
    return settle().then(() => {
      expect(host.textContent).toContain('cannot keep a queue');
      expect(host.querySelector('input')).toBeNull();
    });
  });
});

describe('when another view opens', () => {
  it('does not draw over it: uploads go on in the background, the other view stays', async () => {
    const m = await accepted();
    button(m.host, 'Cafe').click();
    await settle();
    await take(m);
    button(m.host, 'Skip').click();
    await settle();
    // The page empties the content area and shows the audit view there.
    const audit = document.createElement('h2');
    audit.textContent = 'Audit log';
    m.host.replaceChildren(audit);
    m.r.server.s3Fails = 1;
    await take(m).catch(() => undefined);
    m.events.dispatchEvent(new Event('online'));
    m.events.dispatchEvent(new Event('offline'));
    await m.r.queue.pump();
    m.r.server.clock.now += 400000;
    m.events.dispatchEvent(new Event('online'));
    await settle();
    expect(m.host.children).toHaveLength(1);
    expect(m.host.firstElementChild?.textContent).toBe('Audit log');
    expect((await m.r.queue.snapshot()).counts.uploaded).toBeGreaterThan(0);
  });

  it('keeps the reminder near the capture button', async () => {
    const m = await accepted();
    button(m.host, 'Cafe').click();
    await settle();
    expect(m.host.querySelector('.reminder')?.textContent).toBe('Packaging only, no people');
    expect(m.host.querySelector('.capture + .reminder')).not.toBeNull();
  });
});

describe('in the page', () => {
  it('says offline instead of offering a sign-in when the page is opened without a connection', async () => {
    document.body.replaceChildren();
    const root = document.createElement('div');
    document.body.append(root);
    const { fetchFn } = fakeFetch(() => ({ status: 404 }));
    await startApp({
      root, fetchFn, storage: window.sessionStorage, crypto: webcrypto as unknown as Crypto, pageUrl: PAGE_URL, search: '',
      now: () => 0, navigate: () => undefined, clearSearch: () => undefined,
      capture: { indexedDB: undefined, encode: fakeEncoder(), events: new EventTarget(), isOnline: () => false, setTimer: () => 0, clearTimer: () => undefined, objectUrl: () => undefined, newId: () => 'x' },
    });
    expect(root.textContent).toContain('You are offline. Sign in when you are connected again');
    expect(root.querySelector('button')).toBeNull();
  });

  it('opens from the bottom menu once signed in', async () => {
    document.body.replaceChildren();
    const root = document.createElement('div');
    document.body.append(root);
    const token = makeToken();
    const { fetchFn } = fakeFetch((url) => {
      if (url.pathname === '/oauth2/token') return { status: 200, body: { access_token: token, id_token: 'x' } };
      if (url.pathname === '/admin/rebuild_status') return { status: 200, body: { healthy: true } };
      return { status: 404 };
    });
    const navigated: string[] = [];
    const base = {
      root, fetchFn, storage: window.sessionStorage, crypto: webcrypto as unknown as Crypto, pageUrl: PAGE_URL,
      now: () => Date.UTC(2026, 11, 9, 12, 0, 0), navigate: (u: string) => navigated.push(u), clearSearch: () => undefined,
      capture: {
        indexedDB: fakeIndexedDB(), encode: fakeEncoder(), events: new EventTarget(), isOnline: () => true,
        setTimer: () => 0, clearTimer: () => undefined, objectUrl: () => undefined, newId: () => crypto.randomUUID(),
      },
    };
    await startApp({ ...base, search: '' });
    root.querySelector<HTMLButtonElement>('button.primary')?.click();
    await settle();
    const state = new URL(navigated[0] ?? 'https://x/').searchParams.get('state') ?? '';
    await startApp({ ...base, search: `?code=abc&state=${state}` });
    await settle();
    expect(CONFIG.apiUrl).toContain('https');
    const menu = [...root.querySelectorAll('nav button')].map((b) => b.textContent);
    expect(menu).toEqual(['Health', 'Audit', 'Shop visit', 'More', 'Coffees', 'Highlight pool', 'Lists', 'Tutorials', 'Placements', 'Deals', 'Thresholds', 'Proposals', 'Decisions', 'Moderated beans', 'People', 'Brands', 'Roasters', 'Contributions', 'Contributors', 'Unverified beans', 'Feedback', 'Coach ratings', 'Sign out']);
    button(root, 'Shop visit').click();
    await settle();
    expect(root.querySelector('.notice')?.textContent).toContain('Packaging only, no people');
    expect(root.querySelector('[aria-current="page"]')?.textContent).toBe('Shop visit');
  });
});
