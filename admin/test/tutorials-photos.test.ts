import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createTutorialsView } from '../src/views/tutorials.ts';
import { setLanguage } from '../src/labels.ts';
import { MAX_EDGE, FALLBACK_EDGE, SOFT_LIMIT_BYTES } from '../src/capture/images.ts';
import type { Encoder } from '../src/capture/images.ts';
import { MAX_UPLOAD_BYTES, prepareTutorialPhoto } from '../src/tutorials/photo.ts';
import { FakeServer, seedOf } from './tutorials-helpers.ts';
import { settle } from './helpers.ts';

const jpeg = (size: number, type = 'image/jpeg'): Blob => new Blob([new Uint8Array(size)], { type });
const source = new Blob(['x'], { type: 'image/heic' });

describe('the picture made before an upload', () => {
  it('is a JPEG with a long edge of at most 1600 px', async () => {
    const edges: number[] = [];
    const encode: Encoder = (_s, edge) => {
      edges.push(edge);
      return Promise.resolve(jpeg(1000));
    };
    const out = await prepareTutorialPhoto(source, encode);
    expect(out?.type).toBe('image/jpeg');
    expect(edges).toEqual([MAX_EDGE]);
    expect(MAX_EDGE).toBe(1600);
  });

  it('falls back to 1280 px when the first picture is too big, and stays under the 8 MiB upload limit', async () => {
    const edges: number[] = [];
    const encode: Encoder = (_s, edge) => {
      edges.push(edge);
      return Promise.resolve(edge === MAX_EDGE ? jpeg(SOFT_LIMIT_BYTES + 1) : jpeg(2000));
    };
    const out = await prepareTutorialPhoto(source, encode);
    expect(edges).toEqual([MAX_EDGE, FALLBACK_EDGE]);
    expect(out?.size).toBe(2000);
    expect(SOFT_LIMIT_BYTES).toBeLessThan(MAX_UPLOAD_BYTES);
    expect(MAX_UPLOAD_BYTES).toBe(8 * 1024 * 1024);
  });

  it('gives nothing when no JPEG within the limit can be made (empty, too big, not a JPEG, no encoder result)', async () => {
    expect(await prepareTutorialPhoto(source, () => Promise.resolve(jpeg(0)))).toBeUndefined();
    expect(await prepareTutorialPhoto(source, () => Promise.resolve(jpeg(SOFT_LIMIT_BYTES + 1)))).toBeUndefined();
    expect(await prepareTutorialPhoto(source, () => Promise.resolve(jpeg(10, 'image/png')))).toBeUndefined();
    expect(await prepareTutorialPhoto(source, () => Promise.resolve(undefined))).toBeUndefined();
  });
});

const V60 = seedOf('v60');
const STEP = V60[2]?.step_id ?? '';
const OTHER = V60[3]?.step_id ?? '';

interface Setup {
  readonly server: FakeServer;
  readonly root: HTMLElement;
  readonly unauthorized: ReturnType<typeof vi.fn>;
}

async function open(encode: Encoder = () => Promise.resolve(jpeg(1000)), server = new FakeServer()): Promise<Setup> {
  document.body.replaceChildren();
  const root = document.createElement('div');
  document.body.append(root);
  const unauthorized = vi.fn();
  const view = createTutorialsView({
    api: server.api,
    encode,
    objectUrl: (blob) => `blob:fake/${String(blob.size)}`,
    revokeUrl: () => undefined,
    onUnauthorized: unauthorized,
  });
  view.show(root);
  await settle();
  root.querySelector<HTMLButtonElement>('[data-method="v60"] .open-method')?.click();
  await settle();
  return { server, root, unauthorized };
}

const areaOf = (s: Setup, step: string | 'hero'): HTMLElement | null => s.root.querySelector(`[data-photo-area="${step}"]`);

async function choose(s: Setup, step: string | 'hero', file: Blob = source): Promise<void> {
  const input = areaOf(s, step)?.querySelector<HTMLInputElement>('input[type="file"]');
  if (input === null || input === undefined) throw new Error('no file input');
  Object.defineProperty(input, 'files', { value: [file], configurable: true });
  input.dispatchEvent(new Event('change'));
  await settle();
}

const sequence = (s: Setup): string[] => s.server.calls.filter((c) => c.method !== 'GET' || c.path.startsWith('/admin/photos')).map((c) => `${c.method} ${c.path.replace(/[0-9A-Z]{26}/g, '<id>')}`);

beforeEach(() => {
  setLanguage('en');
});

describe('a step photo', () => {
  it('shows "no photo" and draws no picture for a step without a photo', async () => {
    const s = await open();
    const area = areaOf(s, STEP);
    expect(area?.querySelector('.photo-status')?.textContent).toBe('Photo: no');
    expect(area?.querySelector('img')).toBeNull();
    expect(area?.querySelector('.remove-photo')).toBeNull();
    expect(area?.querySelector('.choose-photo')?.textContent).toBe('Choose or take a photo');
    expect(area?.textContent).toContain('No faces, no brand marks, no text on screens.');
  });

  it('uses a file input without a live stream (no capture attribute, no media access)', async () => {
    const s = await open();
    const input = areaOf(s, STEP)?.querySelector('input[type="file"]');
    expect(input?.getAttribute('accept')).toBe('image/*');
    expect(input?.hasAttribute('capture')).toBe(false);
  });

  it('uploads in order: target, post to storage, complete; then shows the picture through the operator route and "in draft"', async () => {
    const s = await open();
    await choose(s, STEP);
    expect(sequence(s)).toEqual([
      'POST /admin/tutorials/v60/photos',
      'POST storage/',
      'POST /admin/tutorials/v60/photos/<id>/complete',
      'GET /admin/photos/<id>',
    ]);
    const target = s.server.calls.find((c) => c.path === '/admin/tutorials/v60/photos');
    expect(target?.body).toEqual({ step_id: STEP });
    const area = areaOf(s, STEP);
    expect(area?.querySelector('.photo-status')?.textContent).toBe('Photo: yes, in draft, not published yet');
    expect(area?.querySelector('img.tutorial-picture')?.getAttribute('src')).toBe('blob:fake/4');
    expect(area?.querySelector('.choose-photo')?.textContent).toBe('Replace photo');
    expect(area?.querySelector('.remove-photo')).not.toBeNull();
    // The preview of the card shows the photo too, and the other step still shows none.
    expect(s.root.querySelector(`[data-preview="${STEP}"] img`)).not.toBeNull();
    expect(s.root.querySelector(`[data-preview="${OTHER}"] img`)).toBeNull();
    expect(s.root.querySelector('[role="status"]')?.textContent).toBe('Photo set in the draft.');
    expect(s.server.stored.get('v60')?.draft?.steps.find((x) => x.step_id === STEP)?.photo_id).toBeDefined();
  });

  it('replaces a photo with a new picture id, and removes it again', async () => {
    const s = await open();
    await choose(s, STEP);
    const first = s.server.stored.get('v60')?.draft?.steps.find((x) => x.step_id === STEP)?.photo_id;
    await choose(s, STEP);
    const second = s.server.stored.get('v60')?.draft?.steps.find((x) => x.step_id === STEP)?.photo_id;
    expect(second).toBeDefined();
    expect(second).not.toBe(first);
    expect(areaOf(s, STEP)?.querySelector('figure')?.getAttribute('data-photo')).toBe(second);
    await (areaOf(s, STEP)?.querySelector<HTMLButtonElement>('.remove-photo'))?.click();
    await settle();
    expect(s.server.calls.at(-1)?.method).toBe('DELETE');
    expect(s.server.calls.at(-1)?.path).toBe(`/admin/tutorials/v60/steps/${STEP}/photo`);
    expect(areaOf(s, STEP)?.querySelector('.photo-status')?.textContent).toBe('Photo: no');
    expect(areaOf(s, STEP)?.querySelector('img')).toBeNull();
    expect(s.root.querySelector(`[data-preview="${STEP}"] img`)).toBeNull();
    expect(s.root.querySelector('[role="status"]')?.textContent).toBe('Photo removed from the draft.');
  });

  it('keeps the previous photo when an upload fails (storage refuses)', async () => {
    const s = await open();
    await choose(s, STEP);
    const before = s.server.stored.get('v60')?.draft?.steps.find((x) => x.step_id === STEP)?.photo_id;
    s.server.storageStatus = 403;
    await choose(s, STEP);
    expect(s.root.querySelector('[role="alert"]')?.textContent).toBe('The upload to storage failed. The draft is unchanged.');
    expect(s.server.stored.get('v60')?.draft?.steps.find((x) => x.step_id === STEP)?.photo_id).toBe(before);
    expect(areaOf(s, STEP)?.querySelector('figure')?.getAttribute('data-photo')).toBe(before);
    expect(s.server.calls.at(-1)?.path).toBe('storage/');
  });

  it('keeps the draft when the server will not give a target, or will not complete', async () => {
    const s = await open();
    s.server.failNext.push({ match: /POST \/admin\/tutorials\/v60\/photos$/, status: 500 });
    await choose(s, STEP);
    expect(s.root.querySelector('[role="alert"]')?.textContent).toBe('The server did not give an upload target. The draft is unchanged.');
    expect(s.server.calls.some((c) => c.path === 'storage/')).toBe(false);
    s.server.failNext.push({ match: /complete$/, status: 409 });
    await choose(s, STEP);
    expect(s.root.querySelector('[role="alert"]')?.textContent).toContain('The server could not accept the photo');
    expect(s.server.stored.get('v60')?.draft).toBeUndefined();
    expect(areaOf(s, STEP)?.querySelector('.photo-status')?.textContent).toBe('Photo: no');
  });

  it('calls nothing when the browser cannot make a JPEG of the picture', async () => {
    const s = await open(() => Promise.resolve(undefined));
    const before = s.server.calls.length;
    await choose(s, STEP);
    expect(s.server.calls.length).toBe(before);
    expect(s.root.querySelector('[role="alert"]')?.textContent).toContain('could not be read');
  });

  it('shows the sign-in again on a 401', async () => {
    const s = await open();
    s.server.failNext.push({ match: /POST \/admin\/tutorials\/v60\/photos$/, status: 401 });
    await choose(s, STEP);
    expect(s.unauthorized).toHaveBeenCalledTimes(1);
  });

  it('says in plain words when the stored picture cannot be loaded for the preview', async () => {
    const server = new FakeServer();
    const photoId = '01HZX3K9Q7M2N4P5R6S8T0V1WX';
    server.stored.set('v60', { draft: { base_revision: 0, steps: V60.map((x) => ({ step_id: x.step_id, text_en: x.text_en, text_de: x.text_de, ...(x.step_id === STEP ? { photo_id: photoId } : {}) })) } });
    const s = await open(undefined, server);
    const area = areaOf(s, STEP);
    expect(area?.querySelector('.photo-status')?.textContent).toBe('Photo: yes, in draft, not published yet');
    expect(area?.querySelector('figcaption')?.textContent).toBe('The picture could not be loaded.');
    expect(area?.querySelector('img')).toBeNull();
  });
});

describe('the hero picture', () => {
  it('is marked as the AI placeholder until the operator replaces it', async () => {
    const s = await open();
    const area = areaOf(s, 'hero');
    expect(area?.querySelector('.photo-status')?.textContent).toBe('AI placeholder (shipped in the app) until you replace it');
    expect(area?.querySelector('img')).toBeNull();
    await choose(s, 'hero');
    expect(s.server.calls.find((c) => c.path === '/admin/tutorials/v60/photos')?.body).toEqual({});
    expect(areaOf(s, 'hero')?.querySelector('.photo-status')?.textContent).toBe('Your own picture, in draft, not published yet');
    expect(areaOf(s, 'hero')?.querySelector('img')).not.toBeNull();
    // The first card of the preview shows the operator's hero when the step has no photo of its own.
    const first = V60[0]?.step_id ?? '';
    expect(s.root.querySelector(`[data-preview="${first}"] img`)).not.toBeNull();
    await (areaOf(s, 'hero')?.querySelector<HTMLButtonElement>('.remove-photo'))?.click();
    await settle();
    expect(s.server.calls.at(-1)?.path).toBe('/admin/tutorials/v60/hero_photo');
    expect(areaOf(s, 'hero')?.querySelector('.photo-status')?.textContent).toBe('AI placeholder (shipped in the app) until you replace it');
  });

  it('shows the German words when the page is German', async () => {
    setLanguage('de');
    const s = await open();
    expect(areaOf(s, 'hero')?.querySelector('.photo-status')?.textContent).toContain('KI-Platzhalter');
    expect(areaOf(s, STEP)?.querySelector('.photo-status')?.textContent).toBe('Foto: nein');
  });
});
