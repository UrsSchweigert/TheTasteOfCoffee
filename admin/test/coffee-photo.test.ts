import { afterEach, describe, expect, it, vi } from 'vitest';
import { canvasEncoder } from '../src/capture/images.ts';
import type { Encoder } from '../src/capture/images.ts';
import { MAX_PHOTO_BYTES, PHOTO_STEPS, preparePackagePhoto } from '../src/coffees/photo.ts';
import { setLanguage } from '../src/labels.ts';
import { coffee, coffeeServer, entry, id, openCoffees, press, rowsOf } from './coffees-helpers.ts';
import type { CoffeeServer, Opened } from './coffees-helpers.ts';
import { settle } from './helpers.ts';

const jpeg = (size = 100): Blob => new Blob([new Uint8Array(size)], { type: 'image/jpeg' });
const BUCKET = 'cupmark-dev-photos';
const PHOTO = id('F1');
const IMAGE = id('F2');
const MAKER = { maker_id: id('M1'), name: 'Kaffeehaus', entries: 1, published: 0 };

const stored = (extra: Record<string, unknown> = {}): Record<string, unknown> => entry('B1', { published_revision: 2, barcode: '4006381333931', ...extra });
const row = (extra: Record<string, unknown> = {}): Record<string, unknown> => coffee('B1', { curated: stored(extra), maker_name: 'Kaffeehaus' });

const target = {
  photo_id: PHOTO,
  expires_at: '2026-12-26T12:00:00Z',
  max_bytes: 8388608,
  upload: {
    url: `https://${BUCKET}.s3.eu-central-1.amazonaws.com/`,
    fields: {
      key: `uploads/operator/${PHOTO}.jpg`,
      bucket: BUCKET,
      content_type: 'image/jpeg',
      policy: 'cG9saWN5',
      x_amz_algorithm: 'AWS4-HMAC-SHA256',
      x_amz_credential: 'ASIAEXAMPLEEXAMPLE1/20261226/eu-central-1/s3/aws4_request',
      x_amz_date: '20261226T100000Z',
      x_amz_signature: 'a'.repeat(64),
    },
  },
};

interface PhotoServer {
  server: CoffeeServer;
  /** Method and path of every photo call, the upload as `S3`. */
  readonly calls: string[];
  readonly bodies: unknown[];
  status: { target: number; upload: number; complete: number };
  /** Run when the completion is asked for, before it answers. */
  onComplete: () => void;
}

function photoServer(initial: Record<string, unknown> = row()): PhotoServer {
  const server = coffeeServer([initial], [MAKER]);
  const inner = server.handler;
  const photos: PhotoServer = { server, calls: [], bodies: [], status: { target: 201, upload: 204, complete: 200 }, onComplete: () => undefined };
  server.handler = (url, init) => {
    if (url.hostname.startsWith(BUCKET)) {
      photos.calls.push('S3');
      return { status: photos.status.upload };
    }
    if (url.pathname.startsWith('/admin/photos/')) return { status: 200, body: 'jpg' };
    if (url.pathname.includes('/photos')) {
      photos.calls.push(`${init?.method ?? 'GET'} ${url.pathname}`);
      photos.bodies.push(JSON.parse(String(init?.body)));
      if (!url.pathname.endsWith('/complete')) return { status: photos.status.target, body: target };
      photos.onComplete();
      if (photos.status.complete !== 200) return { status: photos.status.complete };
      const next = stored({ revision: 3, image_id: IMAGE });
      server.coffees = [coffee('B1', { curated: next, maker_name: 'Kaffeehaus' })];
      return { status: 200, body: next };
    }
    return inner(url, init);
  };
  return photos;
}

const section = (root: ParentNode): HTMLElement => root.querySelector('.coffee-photo') as HTMLElement;
const text = (root: ParentNode): string => section(root).textContent;
const message = (root: ParentNode): string => section(root).querySelector('[role="alert"]')?.textContent ?? '';
const button = (root: ParentNode, name: string): HTMLButtonElement | undefined => [...section(root).querySelectorAll('button')].find((b) => b.textContent === name);

async function openEdit(photos: PhotoServer, encode: Encoder = () => Promise.resolve(jpeg())): Promise<Opened> {
  const opened = await openCoffees(photos.server.handler, encode);
  await press(rowsOf(opened.root)[0] as HTMLElement, 'Edit');
  return opened;
}

async function chooseFile(root: ParentNode, file: File = new File(['x'], 'bag.jpg', { type: 'image/jpeg' })): Promise<void> {
  const input = section(root).querySelector('input[type="file"]') as HTMLInputElement;
  Object.defineProperty(input, 'files', { value: [file], configurable: true });
  input.dispatchEvent(new Event('change'));
  await settle();
  await settle();
}

const PHOTOS = `/admin/curated_entries/${id('B1')}/photos`;

afterEach(() => {
  setLanguage('en');
  vi.unstubAllGlobals();
});

describe('the package photo before the upload', () => {
  it('takes the first step when the picture is at most 1600 px and 1 MiB', async () => {
    const encode = vi.fn<Encoder>(() => Promise.resolve(jpeg(MAX_PHOTO_BYTES)));
    expect((await preparePackagePhoto(jpeg(), encode))?.size).toBe(MAX_PHOTO_BYTES);
    expect(encode.mock.calls.map((c) => c.slice(1))).toEqual([[1600, 0.85]]);
  });

  it('lowers the quality, then the size, until it fits', async () => {
    const encode = vi.fn<Encoder>((_, edge) => Promise.resolve(jpeg(edge > 1280 ? MAX_PHOTO_BYTES + 1 : 500)));
    expect((await preparePackagePhoto(jpeg(), encode))?.size).toBe(500);
    expect(encode.mock.calls.map((c) => c.slice(1))).toEqual([[1600, 0.85], [1600, 0.7], [1600, 0.55], [1280, 0.7]]);
    expect(PHOTO_STEPS.every(([edge]) => edge <= 1600)).toBe(true);
  });

  it.each([
    ['nothing', undefined],
    ['another type', new Blob(['x'], { type: 'image/png' })],
    ['an empty file', jpeg(0)],
    ['always too much', jpeg(MAX_PHOTO_BYTES + 1)],
  ])('gives up when the browser makes %s', async (_, result) => {
    expect(await preparePackagePhoto(jpeg(), () => Promise.resolve(result))).toBeUndefined();
  });

  it('turns a phone photo as its orientation says and draws it at the turned size', async () => {
    const drawn: unknown[] = [];
    const decode = vi.fn(() => Promise.resolve({ width: 3000, height: 4000, close: () => undefined }));
    vi.stubGlobal('createImageBitmap', decode);
    const canvas = { width: 0, height: 0, getContext: () => ({ drawImage: (...args: unknown[]) => drawn.push(args.slice(1)) }), toBlob: (done: (b: Blob) => void) => done(jpeg()) };
    vi.spyOn(document, 'createElement').mockReturnValueOnce(canvas as unknown as HTMLCanvasElement);
    const source = jpeg();
    await canvasEncoder(source, 1600, 0.85);
    expect(decode).toHaveBeenCalledWith(source, { imageOrientation: 'from-image' });
    expect(drawn).toEqual([[0, 0, 1200, 1600]]);
  });
});

describe('the package photo on the coffee form', () => {
  it('asks to save first for a new coffee and for a coffee without a draft', async () => {
    const fresh = await openCoffees(photoServer().server.handler);
    await press(fresh.root, 'Add coffee');
    expect(text(fresh.root)).toContain('Save the coffee first');
    const without = await openEdit(photoServer(coffee('B1')));
    expect(text(without.root)).toContain('Save the coffee first');
    expect(section(without.root).querySelector('button, input')).toBeNull();
  });

  it('offers the upload with the line about own photos, camera or file, and no Remove without a picture', async () => {
    const { root } = await openEdit(photoServer());
    expect(text(root)).toContain('Only your own photo of the package, with no people in it');
    const input = section(root).querySelector('input') as HTMLInputElement;
    expect([input.type, input.accept, input.hasAttribute('capture')]).toEqual(['file', 'image/*', false]);
    expect(button(root, 'Upload photo')).toBeDefined();
    expect(button(root, 'Remove picture')?.hidden).toBe(true);
    expect(button(root, 'Try again')?.hidden).toBe(true);
  });

  it('uploads, completes at the entry revision, previews the draft picture and keeps what was typed', async () => {
    const photos = photoServer();
    const { root, calls } = await openEdit(photos);
    const name = root.querySelector<HTMLInputElement>('form.coffee-form [name="name"]') as HTMLInputElement;
    name.value = 'Typed';
    await chooseFile(root);
    expect(photos.calls).toEqual([`POST ${PHOTOS}`, 'S3', `POST ${PHOTOS}/${PHOTO}/complete`]);
    expect(photos.bodies).toEqual([{}, { expected_revision: 2 }]);
    expect(calls.some((c) => c.url.endsWith(`/admin/photos/${IMAGE}`))).toBe(true);
    expect(section(root).querySelector('img')?.getAttribute('src')).toMatch(/^blob:/);
    expect(text(root)).toContain('Users see a change of the photo only after “Publish”.');
    expect(message(root)).toContain('in the draft');
    expect(button(root, 'Remove picture')?.hidden).toBe(false);
    expect(name.value).toBe('Typed');
    await press(root, 'Save');
    expect(photos.server.posts.at(-1)?.body).toMatchObject({ name: 'Typed', expected_revision: 3 });
  });

  it('gives the preview URL back when the form closes', async () => {
    const { root, revoked } = await openEdit(photoServer(row({ image_id: IMAGE })));
    const src = section(root).querySelector('img')?.getAttribute('src');
    await press(root, 'Cancel');
    expect(revoked).toContain(src);
  });

  it.each([
    ['a file that is no picture', new File(['x'], 'a.pdf', { type: 'application/pdf' }), 'not a photo'],
    ['a huge file', Object.defineProperty(new File(['x'], 'a.jpg', { type: 'image/jpeg' }), 'size', { value: 41 * 1024 * 1024 }), 'too large'],
  ])('refuses %s before any call', async (_, file, words) => {
    const photos = photoServer();
    const { root } = await openEdit(photos);
    await chooseFile(root, file);
    expect(message(root)).toContain(words);
    expect(photos.calls).toEqual([]);
  });

  it('says in plain words that a photo cannot be read', async () => {
    const photos = photoServer();
    const { root } = await openEdit(photos, () => Promise.resolve(undefined));
    await chooseFile(root);
    expect(message(root)).toContain('could not be read');
    expect(photos.calls).toEqual([]);
  });

  it('retries a failed upload with the same photo id', async () => {
    const photos = photoServer();
    photos.status.upload = 500;
    const { root } = await openEdit(photos);
    await chooseFile(root);
    expect(message(root)).toContain('could not be sent');
    photos.status.upload = 204;
    await press(root, 'Try again');
    expect(photos.bodies[1]).toEqual({ photo_id: PHOTO });
    expect(message(root)).toContain('in the draft');
    expect(button(root, 'Try again')?.hidden).toBe(true);
  });

  it('completes again when only the answer of the completion was lost', async () => {
    const photos = photoServer();
    photos.status.complete = 500;
    const { root } = await openEdit(photos);
    await chooseFile(root);
    photos.status.complete = 200;
    photos.status.target = 409;
    await press(root, 'Try again');
    expect(photos.calls.filter((c) => c === 'S3')).toHaveLength(1);
    expect(photos.calls.at(-1)).toBe(`POST ${PHOTOS}/${PHOTO}/complete`);
    expect(message(root)).toContain('in the draft');
  });

  it('says the picture was not accepted on a 409 while the revision stands', async () => {
    const photos = photoServer();
    photos.status.complete = 409;
    const { root } = await openEdit(photos);
    await chooseFile(root);
    expect(message(root)).toContain('not accepted');
    expect(button(root, 'Try again')?.hidden).toBe(true);
  });

  it('says the coffee was changed on a 409 after the revision moved, and fills the form again', async () => {
    const photos = photoServer();
    photos.status.complete = 409;
    photos.onComplete = () => {
      photos.server.coffees = [row({ revision: 5, name: 'Renamed' })];
    };
    const { root } = await openEdit(photos);
    await chooseFile(root);
    expect(root.querySelector('form.coffee-form [role="alert"]')?.textContent).toContain('changed in the meantime');
    expect(root.querySelector<HTMLInputElement>('form.coffee-form [name="name"]')?.value).toBe('Renamed');
  });

  it('says an unknown coffee', async () => {
    const photos = photoServer();
    photos.status.target = 404;
    const { root } = await openEdit(photos);
    await chooseFile(root);
    expect(message(root)).toContain('not found');
  });

  it('removes the picture through the entry save, dry run then confirm', async () => {
    const photos = photoServer(row({ image_id: IMAGE }));
    photos.server.onApply = () => {
      photos.server.coffees = [row({ revision: 3 })];
    };
    const { root } = await openEdit(photos);
    await press(root, 'Remove picture');
    const edit = { bean_id: id('B1'), barcode: '4006381333931', maker_id: id('M1'), name: 'House blend', vocabulary_version: 8, attributes: {}, expected_revision: 2, remove_picture: true };
    expect(photos.server.posts).toEqual([{ path: '/admin/curated_entries/dry_run', body: edit }]);
    await press(root.querySelector('[role="dialog"]') as HTMLElement, 'Confirm');
    await press(root.querySelector('[role="dialog"]') as HTMLElement, 'Close');
    await settle();
    expect(photos.server.posts[1]).toEqual({ path: '/admin/curated_entries', body: { ...edit, confirmation_id: id('C1') } });
    expect(section(root).querySelector('img')).toBeNull();
    expect(button(root, 'Remove picture')?.hidden).toBe(true);
    expect(message(root)).toContain('removed');
  });

  it('keeps Save and Cancel off while the photo is being sent', async () => {
    const photos = photoServer();
    let finish: (blob: Blob) => void = () => undefined;
    const { root } = await openEdit(photos, () => new Promise<Blob>((resolve) => (finish = resolve)));
    const formButtons = (): HTMLButtonElement[] => [...root.querySelectorAll<HTMLButtonElement>('form.coffee-form button')];
    await chooseFile(root);
    expect(formButtons().map((b) => [b.textContent, b.disabled])).toEqual([['Save', true], ['Cancel', true]]);
    root.querySelector('form.coffee-form')?.dispatchEvent(new Event('submit', { cancelable: true }));
    await settle();
    expect(photos.server.posts).toEqual([]);
    finish(jpeg());
    await settle();
    await settle();
    expect(formButtons().map((b) => b.disabled)).toEqual([false, false]);
    expect(message(root)).toContain('in the draft');
  });

  const formLine = (root: ParentNode): string => root.querySelector('form.coffee-form [role="alert"]')?.textContent ?? '';
  const typedName = (root: ParentNode): string | undefined => root.querySelector<HTMLInputElement>('form.coffee-form [name="name"]')?.value;

  it.each([
    ['en', 'The photo is in the draft. This coffee was also changed in the meantime. It was loaded again; check it.'],
    ['de', 'Das Foto ist im Entwurf. Dieser Kaffee wurde inzwischen auch geändert. Er wurde neu geladen. Prüfe ihn.'],
  ])('says in %s that the photo was added when the answer also holds another change', async (lang, line) => {
    setLanguage(lang);
    const photos = photoServer();
    const inner = photos.server.handler;
    photos.server.handler = (url, init) => {
      if (!url.pathname.endsWith('/complete')) return inner(url, init);
      const next = stored({ revision: 6, image_id: IMAGE, name: 'Renamed' });
      photos.server.coffees = [coffee('B1', { curated: next, maker_name: 'Kaffeehaus' })];
      return { status: 200, body: next };
    };
    const { root } = await openEdit(photos);
    await chooseFile(root);
    expect(formLine(root)).toBe(line);
    expect(typedName(root)).toBe('Renamed');
  });

  it('fills the form again after a removal when someone else changed the coffee too', async () => {
    const photos = photoServer(row({ image_id: IMAGE }));
    photos.server.onApply = () => {
      photos.server.coffees = [row({ revision: 4, name: 'Renamed' })];
    };
    const { root } = await openEdit(photos);
    await press(root, 'Remove picture');
    await press(root.querySelector('[role="dialog"]') as HTMLElement, 'Confirm');
    await press(root.querySelector('[role="dialog"]') as HTMLElement, 'Close');
    await settle();
    expect(formLine(root)).toContain('removed from the draft. This coffee was also changed');
    expect(typedName(root)).toBe('Renamed');
    await press(root, 'Save');
    expect(photos.server.posts.at(-1)?.body).toMatchObject({ name: 'Renamed', expected_revision: 4 });
  });

  it('speaks German with du', async () => {
    setLanguage('de-DE');
    const { root } = await openEdit(photoServer(row({ image_id: IMAGE })));
    expect(text(root)).toContain('Nur dein eigenes Foto der Packung, ohne Personen darauf');
    expect(button(root, 'Foto hochladen')).toBeDefined();
    expect(button(root, 'Bild entfernen')).toBeDefined();
    expect(text(root)).not.toMatch(/\bSie\b/);
  });
});
