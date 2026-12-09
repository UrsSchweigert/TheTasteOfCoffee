import { beforeEach, describe, expect, it } from 'vitest';
import { gs1Valid, normaliseCode } from '../src/capture/barcode.ts';
import { setLanguage } from '../src/labels.ts';
import { parseBarcodeLookup } from '../src/api.ts';
import { createCaptureView } from '../src/views/capture.ts';
import { makeServer, rig } from './capture-helpers.ts';
import type { Rig, Server } from './capture-helpers.ts';
import { settle } from './helpers.ts';

// Valid codes: an EAN-13, its UPC-A form without the leading zero, an EAN-8.
const EAN13 = '4006381333931';
const UPC12 = '036000291452';
const EAN8 = '73513537';

beforeEach(() => {
  window.sessionStorage.clear();
  setLanguage('en');
});

describe('the check digit and the stored form', () => {
  it('accepts valid EAN-13, UPC-A and EAN-8 codes', () => {
    expect(gs1Valid(EAN13)).toBe(true);
    expect(gs1Valid(UPC12)).toBe(true);
    expect(gs1Valid(EAN8)).toBe(true);
  });
  it('refuses a wrong check digit, letters and lengths GS1 does not define', () => {
    expect(normaliseCode('4006381333932')).toBeUndefined();
    expect(normaliseCode('40063813339A1')).toBeUndefined();
    expect(normaliseCode('123456789')).toBeUndefined();
    expect(normaliseCode('1234567890')).toBeUndefined();
    expect(normaliseCode('12345678901')).toBeUndefined();
    expect(normaliseCode('')).toBeUndefined();
  });
  it('stores a 12 digit code in the 13 digit form and keeps the others', () => {
    expect(normaliseCode(UPC12)).toBe(`0${UPC12}`);
    expect(normaliseCode(EAN13)).toBe(EAN13);
    expect(normaliseCode(EAN8)).toBe(EAN8);
  });
});

describe('the lookup answer', () => {
  it('is checked against the contract', () => {
    expect(parseBarcodeLookup({ known: false })).toEqual({ known: false });
    expect(parseBarcodeLookup({ known: true, source: 'curated', name: 'Name' })).toEqual({ known: true, source: 'curated', name: 'Name' });
    expect(parseBarcodeLookup({ known: true, source: 'coffeedb', name: 'Name' })).toBeUndefined();
    expect(parseBarcodeLookup({ known: true, source: 'curated' })).toBeUndefined();
    expect(parseBarcodeLookup({ known: false, name: 'x' })).toBeUndefined();
    expect(parseBarcodeLookup({ known: true, source: 'curated', name: 'x'.repeat(151) })).toBeUndefined();
    expect(parseBarcodeLookup({ known: false, extra: 1 })).toBeUndefined();
  });
});

describe('the queue keeps the code with the bag', () => {
  it('sends it with a new visit and capture, and stores the 13 digit form', async () => {
    const r = rig();
    await r.queue.startVisit('cafe');
    const bag = (await r.queue.snapshot()).bags[0]?.bag.id ?? '';
    await r.queue.setEan(bag, normaliseCode(UPC12) ?? '');
    await r.queue.pump();
    expect([...r.server.eans.values()]).toEqual([`0${UPC12}`]);
    expect((await r.queue.snapshot()).bags[0]?.bag).toMatchObject({ ean: `0${UPC12}`, eanSent: true });
    // Nothing is sent a second time.
    const puts = r.server.log.filter((k) => k === 'PUT /admin/captures/:id/ean').length;
    await r.queue.pump();
    expect(r.server.log.filter((k) => k === 'PUT /admin/captures/:id/ean')).toHaveLength(puts);
  });

  it('waits while the connection is down, sends when it is back, and loses nothing', async () => {
    const server = makeServer();
    server.forced.set('POST /admin/visits', ['throw', 'throw']);
    const r = rig({ server });
    await r.queue.startVisit('cafe');
    const bag = (await r.queue.snapshot()).bags[0]?.bag.id ?? '';
    await r.queue.setEan(bag, EAN13);
    const first = await r.queue.pump();
    expect(server.eans.size).toBe(0);
    expect(first.nextAt).toBeGreaterThan(server.clock.now);
    expect((await r.queue.snapshot()).bags[0]?.bag.ean).toBe(EAN13);
    await r.queue.resume();
    await r.queue.pump();
    await r.queue.resume();
    await r.queue.pump();
    expect([...server.eans.values()]).toEqual([EAN13]);
  });

  it('goes on with the photos of the bag on the same capture', async () => {
    const r = rig();
    await r.queue.startVisit('cafe');
    const bag = (await r.queue.snapshot()).bags[0]?.bag.id ?? '';
    await r.queue.setEan(bag, EAN13);
    await r.queue.addPhoto(new Blob(['x']), bag);
    await r.queue.releaseHeld();
    await r.queue.pump();
    expect(r.server.captures.size).toBe(1);
    expect(r.server.completed).toHaveLength(1);
    expect(r.server.eans.size).toBe(1);
  });

  it('drops a code the server refuses (400) and keeps asking nothing more', async () => {
    const server = makeServer();
    const r = rig({ server });
    await r.queue.startVisit('cafe');
    const bag = (await r.queue.snapshot()).bags[0]?.bag.id ?? '';
    server.forced.set('PUT /admin/captures/:id/ean', [400]);
    await r.queue.setEan(bag, EAN13);
    await r.queue.pump();
    expect((await r.queue.snapshot()).bags[0]?.bag.ean).toBeUndefined();
    expect(server.log.filter((k) => k === 'PUT /admin/captures/:id/ean')).toHaveLength(1);
  });

  it('drops a code when the bag is gone on the server (404)', async () => {
    const server = makeServer();
    const r = rig({ server });
    await r.queue.startVisit('cafe');
    const bag = (await r.queue.snapshot()).bags[0]?.bag.id ?? '';
    server.forced.set('PUT /admin/captures/:id/ean', [404]);
    await r.queue.setEan(bag, EAN13);
    await r.queue.pump();
    expect((await r.queue.snapshot()).bags[0]?.bag.ean).toBeUndefined();
    expect(server.log.filter((k) => k === 'PUT /admin/captures/:id/ean')).toHaveLength(1);
  });

  it('drops a code when the visit or capture cannot be made for good (hard failure)', async () => {
    const server = makeServer();
    const r = rig({ server });
    await r.queue.startVisit('cafe');
    const bag = (await r.queue.snapshot()).bags[0]?.bag.id ?? '';
    server.forced.set('POST /admin/visits', [400]);
    await r.queue.setEan(bag, EAN13);
    await r.queue.pump();
    expect((await r.queue.snapshot()).bags[0]?.bag.ean).toBeUndefined();
    expect(server.eans.size).toBe(0);
  });

  it('drops a code whose visit record is gone instead of asking again', async () => {
    const r = rig();
    await r.queue.startVisit('cafe');
    const bag = (await r.queue.snapshot()).bags[0]?.bag;
    await r.queue.setEan(bag?.id ?? '', EAN13);
    const visits = await r.store.all('visits');
    for (const v of visits) await r.store.remove('visits', v.id);
    await r.queue.pump();
    expect((await r.store.get('bags', bag?.id ?? ''))?.ean).toBeUndefined();
    expect(r.server.log).not.toContain('PUT /admin/captures/:id/ean');
  });

  it('pauses on a rejected token and keeps the code', async () => {
    const server = makeServer();
    const r = rig({ server });
    await r.queue.startVisit('cafe');
    const bag = (await r.queue.snapshot()).bags[0]?.bag.id ?? '';
    server.forced.set('POST /admin/visits', [401]);
    await r.queue.setEan(bag, EAN13);
    expect((await r.queue.pump()).unauthorized).toBe(true);
    expect((await r.queue.snapshot()).bags[0]?.bag.ean).toBe(EAN13);
  });

  it('sends a newer scan that replaced the first one', async () => {
    const r = rig();
    await r.queue.startVisit('cafe');
    const bag = (await r.queue.snapshot()).bags[0]?.bag.id ?? '';
    await r.queue.setEan(bag, EAN13);
    await r.queue.pump();
    await r.queue.setEan(bag, EAN8);
    await r.queue.pump();
    expect([...r.server.eans.values()]).toEqual([EAN8]);
  });
});

interface Mounted {
  readonly r: Rig;
  readonly host: HTMLElement;
  readonly events: EventTarget;
  readonly lookups: string[];
  readonly decoded: Blob[];
  state: { online: boolean; read: string | undefined | 'throw' };
}

async function mount(options: { server?: Server; online?: boolean; read?: string } = {}): Promise<Mounted> {
  const r = rig({ acknowledged: false, ...(options.server === undefined ? {} : { server: options.server }) });
  const events = new EventTarget();
  const state: Mounted['state'] = { online: options.online ?? true, read: options.read };
  const lookups: string[] = [];
  const decoded: Blob[] = [];
  const view = createCaptureView({
    queue: r.queue,
    storage: window.sessionStorage,
    events,
    isOnline: () => state.online,
    now: () => r.server.clock.now,
    setTimer: () => 0,
    clearTimer: () => undefined,
    objectUrl: () => undefined,
    onUnauthorized: () => undefined,
    decode: (photo) => {
      decoded.push(photo);
      if (state.read === 'throw') return Promise.reject(new Error('decoder'));
      return Promise.resolve(state.read);
    },
    lookup: async (code) => {
      lookups.push(code);
      const found = r.server.barcodes.get(code);
      return Promise.resolve({ kind: 'ok' as const, value: found === undefined ? { known: false } : { known: true, ...found } });
    },
  });
  const host = document.createElement('div');
  document.body.replaceChildren(host);
  view.show(host);
  await settle();
  host.querySelector<HTMLButtonElement>('.notice button')?.click();
  await settle();
  [...host.querySelectorAll('button')].find((b) => b.textContent === 'Cafe')?.click();
  await settle();
  return { r, host, events, lookups, decoded, state };
}

const press = async (m: Mounted, text: string): Promise<void> => {
  const found = [...m.host.querySelectorAll('button')].find((b) => b.textContent === text);
  if (found === undefined) throw new Error(`no button ${text}`);
  found.click();
  await settle();
};

async function pick(m: Mounted): Promise<void> {
  const input = m.host.querySelector<HTMLInputElement>('input[type="file"]');
  if (input === null) throw new Error('no file input');
  Object.defineProperty(input, 'files', { configurable: true, value: [new File([new Uint8Array(40)], 'x.jpg', { type: 'image/jpeg' })] });
  input.dispatchEvent(new Event('change'));
  await settle();
}

describe('scanning in the view', () => {
  it('uses the one camera file input and has no text or number control', async () => {
    const m = await mount();
    const inputs = [...m.host.querySelectorAll('input, textarea, select, [contenteditable]')];
    expect(inputs).toHaveLength(1);
    expect((inputs[0] as HTMLInputElement).type).toBe('file');
    expect(m.host.querySelector('button.scan-barcode')?.textContent).toBe('Scan barcode');
    // No live stream is ever asked for.
    expect(Object.keys(navigator)).not.toContain('mediaDevices');
  });

  it('a known code shows the coffee, its source and says the front photo is not needed', async () => {
    const server = makeServer();
    server.barcodes.set(EAN13, { source: 'curated', name: 'Finca <b>Nueva</b>' });
    const m = await mount({ server, read: EAN13 });
    await press(m, 'Scan barcode');
    await pick(m);
    expect(m.lookups).toEqual([EAN13]);
    const known = m.host.querySelector('.known-coffee');
    expect(known?.textContent).toBe('Known coffee: Finca <b>Nueva</b> (curated entry)');
    // The name is text, never markup.
    expect(known?.querySelector('b')).toBeNull();
    expect(m.host.textContent).toContain('The front photo is not needed');
    expect(m.host.textContent).toContain('the bag may be closed with none');
    // The code reached the server on the bag's own route.
    expect([...server.eans.values()]).toEqual([EAN13]);
    // The bag may be closed with no photo: "Next bag" is available.
    expect([...m.host.querySelectorAll('button')].find((b) => b.textContent === 'Next bag')?.disabled).toBe(false);
    // The scan picture was decoded, not queued as a photo.
    expect(m.decoded).toHaveLength(1);
    expect((await m.r.queue.snapshot()).counts.photos).toBe(0);
  });

  it('an unknown code shows nothing different and is still stored', async () => {
    const m = await mount({ read: EAN13 });
    await press(m, 'Scan barcode');
    await pick(m);
    expect(m.lookups).toEqual([EAN13]);
    expect(m.host.querySelector('.known-coffee')).toBeNull();
    expect(m.host.textContent).not.toContain('front photo');
    expect(m.host.querySelector('[role="alert"]')).toBeNull();
    expect([...m.r.server.eans.values()]).toEqual([EAN13]);
  });

  it('shows 12 digit codes in the 13 digit form', async () => {
    const m = await mount({ read: UPC12 });
    await press(m, 'Scan barcode');
    await pick(m);
    expect(m.host.querySelector('.barcode')?.textContent).toBe(`Barcode: 0${UPC12}`);
    expect(m.lookups).toEqual([`0${UPC12}`]);
  });

  it('an unreadable photo changes nothing and asks to photograph as usual', async () => {
    const m = await mount();
    await press(m, 'Scan barcode');
    await pick(m);
    expect(m.host.querySelector('[role="alert"]')?.textContent).toContain('could not be read');
    expect(m.host.querySelector('.barcode')).toBeNull();
    expect(m.lookups).toEqual([]);
    expect(m.r.server.eans.size).toBe(0);
    // A decoder that throws is the same as unreadable.
    m.state.read = 'throw';
    await press(m, 'Scan barcode');
    await pick(m);
    expect(m.host.querySelector('.barcode')).toBeNull();
    expect(m.host.querySelector('[role="alert"]')?.textContent).toContain('could not be read');
  });

  it('a code with a wrong check digit is refused on the phone and never sent', async () => {
    const m = await mount({ read: '4006381333932' });
    await press(m, 'Scan barcode');
    await pick(m);
    expect(m.host.querySelector('[role="alert"]')?.textContent).toContain('check digit');
    expect(m.host.querySelector('.barcode')).toBeNull();
    expect(m.lookups).toEqual([]);
    expect(m.r.server.log).not.toContain('PUT /admin/captures/:id/ean');
  });

  it('offline: the code is queued with the bag, sent and looked up once the connection is back', async () => {
    const server = makeServer();
    server.barcodes.set(EAN13, { source: 'catalogue', name: 'Known Bean' });
    server.forced.set('POST /admin/visits', ['throw']);
    const m = await mount({ server, online: false, read: EAN13 });
    await press(m, 'Scan barcode');
    await pick(m);
    expect(m.host.querySelector('.barcode')?.textContent).toBe(`Barcode: ${EAN13}`);
    expect(m.host.textContent).toContain('sent, and looked up, when the connection is back');
    expect(m.lookups).toEqual([]);
    expect(m.host.querySelector('.known-coffee')).toBeNull();
    expect(server.eans.size).toBe(0);
    m.state.online = true;
    m.events.dispatchEvent(new Event('online'));
    await settle();
    expect([...server.eans.values()]).toEqual([EAN13]);
    expect(m.lookups).toEqual([EAN13]);
    expect(m.host.querySelector('.known-coffee')?.textContent).toBe('Known coffee: Known Bean (catalogue)');
  });

  it('a new scan on the same bag replaces the old one', async () => {
    const server = makeServer();
    server.barcodes.set(EAN8, { source: 'open_food_facts', name: 'Second' });
    const m = await mount({ server, read: EAN13 });
    await press(m, 'Scan barcode');
    await pick(m);
    m.state.read = EAN8;
    await press(m, 'Scan barcode');
    await pick(m);
    expect(m.host.querySelector('.barcode')?.textContent).toBe(`Barcode: ${EAN8}`);
    expect(m.host.querySelector('.known-coffee')?.textContent).toBe('Known coffee: Second (Open Food Facts)');
    expect([...server.eans.values()]).toEqual([EAN8]);
  });

  it('a photo taken after a scan is a normal photo again', async () => {
    const m = await mount({ read: EAN13 });
    await press(m, 'Scan barcode');
    await pick(m);
    await press(m, 'Add photo');
    await pick(m);
    expect(m.decoded).toHaveLength(1);
    expect((await m.r.queue.snapshot()).counts.photos).toBe(1);
  });
});
