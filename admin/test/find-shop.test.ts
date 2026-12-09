import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AdminApi } from '../src/api.ts';
import { CHAIN_LABELS, setLanguage } from '../src/labels.ts';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { LAT_MILLI, LON_MILLI, createCaptureView } from '../src/views/capture.ts';
import type { PositionSource } from '../src/views/capture.ts';
import { jpeg, rig } from './capture-helpers.ts';
import type { Rig } from './capture-helpers.ts';
import { CONFIG, fakeFetch, settle } from './helpers.ts';

const ADMIN = join(dirname(fileURLToPath(import.meta.url)), '..');

beforeEach(() => {
  window.sessionStorage.clear();
  window.localStorage.clear();
  setLanguage('en');
});

type Answer = { status: number; body?: unknown } | 'throw';
type Geo = { kind: 'pending' } | { kind: 'ok'; lat: number; lon: number } | { kind: 'error'; code: number } | { kind: 'throws' };

interface Setup {
  readonly r: Rig;
  readonly host: HTMLElement;
  readonly getCurrentPosition: ReturnType<typeof vi.fn>;
  readonly nearbyCalls: URL[];
  readonly online: { value: boolean };
  readonly view: ReturnType<typeof createCaptureView>;
  readonly answerPosition: (lat: number, lon: number) => void;
  readonly timers: (() => void)[];
  readonly unauthorized: number[];
}

async function mount(geo: Geo, answer: Answer): Promise<Setup> {
  const r = rig();
  const nearbyCalls: URL[] = [];
  const { fetchFn } = fakeFetch((url) => {
    nearbyCalls.push(url);
    if (answer === 'throw') throw new Error('network');
    return answer;
  });
  const api = new AdminApi(fetchFn, 'token.token.token', CONFIG.apiUrl);
  let pendingOk: PositionCallback | undefined;
  const timers: (() => void)[] = [];
  const unauthorized: number[] = [];
  const getCurrentPosition = vi.fn((ok: PositionCallback, bad: PositionErrorCallback) => {
    if (geo.kind === 'pending') pendingOk = ok;
    else if (geo.kind === 'throws') throw new Error('blocked');
    else if (geo.kind === 'ok') ok({ coords: { latitude: geo.lat, longitude: geo.lon } } as GeolocationPosition);
    else if (geo.kind === 'error') bad({ code: geo.code } as GeolocationPositionError);
  });
  const position: PositionSource = { getCurrentPosition: getCurrentPosition as unknown as Geolocation['getCurrentPosition'] };
  const online = { value: true };
  const view = createCaptureView({
    queue: r.queue,
    storage: window.sessionStorage,
    events: new EventTarget(),
    isOnline: () => online.value,
    now: () => r.server.clock.now,
    setTimer: (run) => timers.push(run),
    clearTimer: () => undefined,
    objectUrl: () => undefined,
    onUnauthorized: () => unauthorized.push(1),
    position,
    nearby: (lat, lon) => api.nearbyShops(lat, lon),
  });
  const host = document.createElement('div');
  document.body.replaceChildren(host);
  view.show(host);
  await settle();
  const answerPosition = (lat: number, lon: number): void => pendingOk?.({ coords: { latitude: lat, longitude: lon } } as GeolocationPosition);
  return { r, host, getCurrentPosition, nearbyCalls, online, view, answerPosition, timers, unauthorized };
}

const tap = async (host: HTMLElement, text: string): Promise<void> => {
  const b = [...host.querySelectorAll('button')].find((x) => x.textContent === text);
  if (b === undefined) throw new Error(`no button ${text}: ${host.textContent ?? ''}`);
  b.click();
  await settle();
};
const sentence = (host: HTMLElement): string => host.querySelector('.find-note')?.textContent ?? '';
const HERE: Geo = { kind: 'ok', lat: 52.52049, lon: 13.40501 };
const ok = (candidates: unknown[]): Answer => ({ status: 200, body: { available: true, candidates } });
/** The body the server got for the visit: the visit reaches it with the first photo of the queue. */
const visitBody = async (s: Setup): Promise<unknown> => {
  await s.r.queue.addPhoto(jpeg());
  await s.r.queue.releaseHeld();
  await s.r.queue.pump();
  const call = s.r.calls.find((c) => c.init?.method === 'POST' && c.url.endsWith('/admin/visits'));
  return JSON.parse(String(call?.init?.body));
};

describe('Find my shop: asking for the position', () => {
  it('does not touch geolocation or the route before the tap', async () => {
    const s = await mount(HERE, ok([]));
    expect(s.getCurrentPosition).not.toHaveBeenCalled();
    expect(s.nearbyCalls).toEqual([]);
    expect(s.host.querySelectorAll('.kind').length).toBe(5);
    await settle();
    expect(s.getCurrentPosition).not.toHaveBeenCalled();
  });

  it('reads once, low accuracy and short timeout, and sends only the rounded integers', async () => {
    const s = await mount(HERE, ok([]));
    await tap(s.host, 'Find my shop');
    expect(s.getCurrentPosition).toHaveBeenCalledTimes(1);
    const options = s.getCurrentPosition.mock.calls[0]?.[2] as PositionOptions;
    expect(options.enableHighAccuracy).toBe(false);
    expect(options.timeout).toBeLessThanOrEqual(10000);
    expect(s.nearbyCalls.length).toBe(1);
    expect(s.nearbyCalls[0]?.pathname).toBe('/admin/nearby_shops');
    expect([...(s.nearbyCalls[0]?.searchParams ?? [])]).toEqual([['lat_milli', '52520'], ['lon_milli', '13405']]);
    expect(s.nearbyCalls[0]?.href).not.toMatch(/52\.52|13\.40/);
  });

  it('leaves no position in the local store, the queue, the storages or the console', async () => {
    const spies = (['log', 'info', 'warn', 'error', 'debug'] as const).map((m) => vi.spyOn(console, m));
    const s = await mount(HERE, ok([{ shop_kind: 'discounter', chain_id: 'lidl', distance_band: 'under_50m' }]));
    await tap(s.host, 'Find my shop');
    await tap(s.host, 'Lidl · Discounter · about 50 m');
    const dump = JSON.stringify([await s.r.store.all('visits'), await s.r.store.all('bags'), await s.r.store.all('photos'), { ...window.localStorage }, { ...window.sessionStorage }]);
    expect(dump).not.toMatch(/52\.?52|13\.?40|latitude|longitude|lat_milli|lon_milli/);
    for (const spy of spies) expect(spy).not.toHaveBeenCalled();
    expect(JSON.stringify(s.r.calls.map((c) => [c.url, c.init?.body]))).not.toMatch(/52\.?52|13\.?40/);
    vi.restoreAllMocks();
  });
});

describe('Find my shop: what the operator sees', () => {
  it('one match: one chip with chain, kind and "about" distance, and the credit line; one tap starts the visit with the chain', async () => {
    const s = await mount(HERE, ok([{ shop_kind: 'discounter', chain_id: 'lidl', distance_band: 'under_50m' }]));
    await tap(s.host, 'Find my shop');
    const chips = [...s.host.querySelectorAll('.suggestion')];
    expect(chips.map((c) => c.textContent)).toEqual(['Lidl · Discounter · about 50 m']);
    expect(s.host.querySelectorAll('.kind').length).toBe(5);
    expect(s.host.querySelector('.credit')?.textContent).toBe('© OpenStreetMap contributors');
    (chips[0] as HTMLButtonElement).click();
    await settle();
    expect(await visitBody(s)).toEqual({ shop_kind: 'discounter', chain_id: 'lidl' });
    expect((await s.r.store.all('visits'))[0]?.chainId).toBe('lidl');
    expect(s.host.querySelector('.kind')).toBeNull();
  });

  it('a candidate without a chain shows kind and band only and sends no chain_id', async () => {
    const s = await mount(HERE, ok([{ shop_kind: 'cafe', distance_band: 'under_250m' }]));
    await tap(s.host, 'Find my shop');
    expect(s.host.querySelector('.suggestion')?.textContent).toBe('Cafe · about 250 m');
    await tap(s.host, 'Cafe · about 250 m');
    expect(await visitBody(s)).toEqual({ shop_kind: 'cafe' });
  });

  it('three matches show three chips, nearest first', async () => {
    const s = await mount(HERE, ok([
      { shop_kind: 'discounter', chain_id: 'aldi', distance_band: 'under_50m' },
      { shop_kind: 'supermarket', chain_id: 'rewe', distance_band: 'under_100m' },
      { shop_kind: 'other', chain_id: 'dm', distance_band: 'under_250m' },
    ]));
    await tap(s.host, 'Find my shop');
    expect([...s.host.querySelectorAll('.suggestion')].map((c) => c.textContent)).toEqual([
      'Aldi · Discounter · about 50 m',
      'Rewe · Supermarket · about 100 m',
      'dm · Other shop · about 250 m',
    ]);
  });

  it('shows German labels when the phone speaks German', async () => {
    setLanguage('de');
    const s = await mount(HERE, ok([{ shop_kind: 'roaster_shop', chain_id: 'other', distance_band: 'under_100m' }]));
    await tap(s.host, 'Meinen Laden finden');
    expect(s.host.querySelector('.suggestion')?.textContent).toBe(`${CHAIN_LABELS.other?.de ?? ''} · Rösterei-Laden · etwa 100 m`);
  });

  it('the override sends the kind and no chain_id', async () => {
    const s = await mount(HERE, ok([{ shop_kind: 'discounter', chain_id: 'lidl', distance_band: 'under_50m' }]));
    await tap(s.host, 'Find my shop');
    await tap(s.host, 'Supermarket');
    expect(await visitBody(s)).toEqual({ shop_kind: 'supermarket' });
    expect((await s.r.store.all('visits'))[0]?.chainId).toBeUndefined();
  });

  it('a hostile answer cannot put server text on the page: only ids of the closed lists survive', async () => {
    const evil = '<img src=x onerror=alert(1)>Evil Shop';
    const s = await mount(HERE, ok([
      { shop_kind: 'discounter', chain_id: 'lidl', distance_band: 'under_50m', name: evil, address: evil },
      { shop_kind: evil, chain_id: 'lidl', distance_band: 'under_50m' },
      { shop_kind: 'cafe', chain_id: evil, distance_band: 'under_50m' },
      { shop_kind: 'cafe', distance_band: evil },
    ]));
    await tap(s.host, 'Find my shop');
    expect([...s.host.querySelectorAll('.suggestion')].map((c) => c.textContent)).toEqual(['Lidl · Discounter · about 50 m']);
    expect(s.host.innerHTML).not.toMatch(/Evil|onerror/);
    expect(s.host.querySelector('img')).toBeNull();
  });

  it('a hostile answer with only bad candidates counts as no match', async () => {
    const s = await mount(HERE, ok([{ shop_kind: 'Evil Shop', distance_band: 'under_50m' }]));
    await tap(s.host, 'Find my shop');
    expect(sentence(s.host)).toBe('No shop found nearby. Pick the kind yourself.');
  });
});

describe('Find my shop: every failure leaves the kind buttons and one plain sentence', () => {
  const cases: { name: string; geo: Geo; answer: Answer; text: string; asked: boolean; offline?: boolean }[] = [
    { name: 'denied', geo: { kind: 'error', code: 1 }, answer: ok([]), text: 'The position was not allowed. Pick the kind yourself.', asked: false },
    { name: 'timed out', geo: { kind: 'error', code: 3 }, answer: ok([]), text: 'The position took too long. Pick the kind yourself.', asked: false },
    { name: 'unavailable', geo: { kind: 'error', code: 2 }, answer: ok([]), text: 'No position available here. Pick the kind yourself.', asked: false },
    { name: 'a browser that throws', geo: { kind: 'throws' }, answer: ok([]), text: 'No position available here. Pick the kind yourself.', asked: false },
    { name: 'outside the contract range', geo: { kind: 'ok', lat: 10, lon: 13 }, answer: ok([]), text: 'No position available here. Pick the kind yourself.', asked: false },
    { name: 'offline', geo: HERE, answer: ok([]), text: 'No connection, so no shop lookup. Pick the kind yourself.', asked: false, offline: true },
    { name: 'switched off', geo: HERE, answer: { status: 200, body: { available: false, candidates: [] } }, text: 'The shop lookup is switched off. Pick the kind yourself.', asked: true },
    { name: 'an empty list', geo: HERE, answer: ok([]), text: 'No shop found nearby. Pick the kind yourself.', asked: true },
    { name: 'a server error', geo: HERE, answer: { status: 500 }, text: 'The shop lookup failed. Pick the kind yourself.', asked: true },
    { name: 'a network failure', geo: HERE, answer: 'throw', text: 'The shop lookup failed. Pick the kind yourself.', asked: true },
    { name: 'a malformed answer', geo: HERE, answer: { status: 200, body: { nope: 1 } }, text: 'The shop lookup failed. Pick the kind yourself.', asked: true },
  ];
  for (const c of cases) {
    it(`${c.name}: one sentence, no chip, the visit can still be started`, async () => {
      const s = await mount(c.geo, c.answer);
      if (c.offline === true) s.online.value = false;
      await tap(s.host, 'Find my shop');
      expect(sentence(s.host)).toBe(c.text);
      expect(s.host.querySelector('.suggestion')).toBeNull();
      expect(s.nearbyCalls.length).toBe(c.asked ? 1 : 0);
      if (c.offline === true) expect(s.getCurrentPosition).not.toHaveBeenCalled();
      await tap(s.host, 'Cafe');
      expect(await visitBody(s)).toEqual({ shop_kind: 'cafe' });
    });
  }

  it('shows no Find my shop button when the browser has no position source', async () => {
    const r = rig();
    const view = createCaptureView({ queue: r.queue, storage: window.sessionStorage, events: new EventTarget(), isOnline: () => true, now: () => 0, setTimer: () => 0, clearTimer: () => undefined, objectUrl: () => undefined, onUnauthorized: () => undefined });
    const host = document.createElement('div');
    document.body.replaceChildren(host);
    view.show(host);
    await settle();
    expect(host.querySelector('.find-shop')).toBeNull();
    expect(host.querySelectorAll('.kind').length).toBe(5);
  });
});

describe('Find my shop: an old answer never starts or decorates a later visit', () => {
  const lidl = ok([{ shop_kind: 'discounter', chain_id: 'lidl', distance_band: 'under_50m' }]);

  it('tapping a kind button while the lookup is busy drops the late answer', async () => {
    const s = await mount({ kind: 'pending' }, lidl);
    await tap(s.host, 'Find my shop');
    expect(s.host.querySelector('.find-note')?.textContent).toBe('Looking for shops nearby...');
    await tap(s.host, 'Cafe');
    s.answerPosition(52.52, 13.405);
    await settle();
    expect(s.nearbyCalls).toEqual([]);
    expect(s.host.querySelector('.suggestion')).toBeNull();
    expect(s.host.querySelector('.credit')).toBeNull();
  });

  it('a lookup answer that arrives after a kind button was tapped is dropped', async () => {
    const s = await mount(HERE, lidl);
    await tap(s.host, 'Find my shop');
    await tap(s.host, 'Cafe');
    expect(s.host.querySelector('.suggestion')).toBeNull();
    await s.r.queue.finishVisit();
    s.view.show(s.host);
    await settle();
    expect(s.host.querySelector('.suggestion')).toBeNull();
    expect(s.host.querySelector('.credit')).toBeNull();
  });

  it('finishing a visit shows no old chip and no credit line', async () => {
    const s = await mount(HERE, lidl);
    await tap(s.host, 'Find my shop');
    await tap(s.host, 'Lidl · Discounter · about 50 m');
    await tap(s.host, 'Finish visit');
    await tap(s.host, 'Yes, do it');
    expect(s.host.querySelectorAll('.kind').length).toBe(5);
    expect(s.host.querySelector('.suggestion')).toBeNull();
    expect(s.host.querySelector('.credit')).toBeNull();
    expect(s.host.querySelector('.find-note')?.textContent).toBe('');
  });

  it('showing the view again forgets a chip', async () => {
    const s = await mount(HERE, lidl);
    await tap(s.host, 'Find my shop');
    expect(s.host.querySelector('.suggestion')).not.toBeNull();
    s.view.show(s.host);
    await settle();
    expect(s.host.querySelector('.suggestion')).toBeNull();
  });
});

describe('Find my shop: other guards', () => {
  it('the page gives up after its own timer when the browser never answers', async () => {
    const s = await mount({ kind: 'pending' }, ok([]));
    await tap(s.host, 'Find my shop');
    expect(s.host.querySelector<HTMLButtonElement>('.find-shop')?.disabled).toBe(true);
    s.timers.at(-1)?.();
    await settle();
    expect(sentence(s.host)).toBe('The position took too long. Pick the kind yourself.');
    expect(s.host.querySelector<HTMLButtonElement>('.find-shop')?.disabled).toBe(false);
    expect(s.host.querySelector('.credit')).toBeNull();
    s.answerPosition(52.52, 13.405);
    await settle();
    expect(s.nearbyCalls).toEqual([]);
  });

  for (const status of [401, 403]) {
    it(`${String(status)} signs out through the handler and shows no "lookup failed" sentence`, async () => {
      const s = await mount(HERE, { status });
      await tap(s.host, 'Find my shop');
      expect(s.unauthorized.length).toBe(1);
      expect(s.host.textContent).not.toContain('lookup failed');
    });
  }

  it('the status container stays and keeps the focus on the button; the credit line only follows a real lookup', async () => {
    const s = await mount({ kind: 'error', code: 1 }, ok([]));
    await tap(s.host, 'Find my shop');
    expect(s.host.querySelectorAll('[role="status"].find-note').length).toBe(1);
    expect(document.activeElement).toBe(s.host.querySelector('.find-shop'));
    expect(s.host.querySelector('.credit')).toBeNull();
    const looked = await mount(HERE, ok([]));
    await tap(looked.host, 'Find my shop');
    expect(looked.host.querySelector('.credit')?.textContent).toBe('© OpenStreetMap contributors');
  });

  it('the position range is the contract range', () => {
    const spec = readFileSync(join(ADMIN, '..', 'contracts', 'admin.openapi.yaml'), 'utf8');
    const range = (name: string): { min: number; max: number } => {
      const block = spec.split(`\n    ${name}:\n      description`)[1]?.split('\n\n')[0] ?? '';
      return { min: Number(/minimum: (-?\d+)/.exec(block)?.[1]), max: Number(/maximum: (-?\d+)/.exec(block)?.[1]) };
    };
    expect(LAT_MILLI).toEqual(range('LatMilli'));
    expect(LON_MILLI).toEqual(range('LonMilli'));
  });

  it('a chain id that is no longer valid is left out of the visit start', async () => {
    const r = rig();
    await r.queue.startVisit('cafe', 'not_a_chain');
    await r.queue.addPhoto(jpeg());
    await r.queue.releaseHeld();
    await r.queue.pump();
    const call = r.calls.find((c) => c.init?.method === 'POST' && c.url.endsWith('/admin/visits'));
    expect(JSON.parse(String(call?.init?.body))).toEqual({ shop_kind: 'cafe' });
  });

  it('focus moves to the button when the lookup ends, not while it is busy; the status element is never rebuilt', async () => {
    const s = await mount({ kind: 'pending' }, ok([]));
    const status = s.host.querySelector('[role="status"].find-note');
    await tap(s.host, 'Find my shop');
    expect(document.activeElement).not.toBe(s.host.querySelector('.find-shop'));
    expect(s.host.querySelector('[role="status"].find-note')).toBe(status);
    expect(status?.textContent).toBe('Looking for shops nearby...');
    s.answerPosition(52.52, 13.405);
    await settle();
    expect(s.host.querySelector('[role="status"].find-note')).toBe(status);
    expect(status?.textContent).toBe('No shop found nearby. Pick the kind yourself.');
    expect(s.host.querySelector<HTMLButtonElement>('.find-shop')?.disabled).toBe(false);
    expect(document.activeElement).toBe(s.host.querySelector('.find-shop'));
  });
});
