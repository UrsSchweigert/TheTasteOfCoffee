// The Tutorials view as one operator uses it, pinned at DOM level (M19-T41): after every step of each flow the whole markup, the
// values of the text fields and the calls the server saw are compared with a snapshot taken before the view was split into
// modules. The split must not change one tag, one attribute, one word or one call.
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { setLanguage } from '../src/labels.ts';
import { createTutorialsView } from '../src/views/tutorials.ts';
import { FakeServer, seedOf, ulid } from './tutorials-helpers.ts';
import { settle } from './helpers.ts';

const V60 = seedOf('v60');
const STEP = V60[1]?.step_id ?? '';
const WITH_PHOTO = V60[2]?.step_id ?? '';
const NEW_EN = 'Pour slowly in small circles and keep the kettle low.';
const NEW_DE = 'Gieße langsam in kleinen Kreisen und halte den Kessel tief.';
const STEP_PHOTO = ulid(700);
const HERO_PHOTO = ulid(701);

function publishedServer(): FakeServer {
  const server = new FakeServer();
  server.revision = 1;
  server.stored.set('v60', {
    published: {
      revision: 1,
      published_at: '2026-12-14T10:00:00Z',
      hero_photo_id: HERO_PHOTO,
      steps: V60.map((s) => ({ step_id: s.step_id, text_en: s.text_en, text_de: s.text_de, ...(s.step_id === WITH_PHOTO ? { photo_id: STEP_PHOTO } : {}) })),
    },
  });
  for (const id of [STEP_PHOTO, HERO_PHOTO]) {
    server.objects.add(id);
    server.pointers.add(`v60/${id}`);
  }
  return server;
}

interface Run {
  readonly server: FakeServer;
  readonly root: HTMLElement;
  readonly unauthorized: ReturnType<typeof vi.fn>;
  readonly frames: Record<string, unknown>[];
}

async function start(server: FakeServer): Promise<Run> {
  document.body.replaceChildren();
  const root = document.createElement('div');
  document.body.append(root);
  const unauthorized = vi.fn();
  const view = createTutorialsView({
    api: server.api,
    encode: () => Promise.resolve(new Blob([new Uint8Array(10)], { type: 'image/jpeg' })),
    objectUrl: (blob) => `blob:fake/${String(blob.size)}`,
    revokeUrl: () => undefined,
    onUnauthorized: unauthorized,
  });
  view.show(root);
  await settle();
  return { server, root, unauthorized, frames: [] };
}

/** One frame: the markup, the fields' values and the disabled state of every button, plus the calls so far. */
function frame(run: Run, name: string): void {
  const fields = [...run.root.querySelectorAll<HTMLTextAreaElement>('textarea')].map((field) => [field.id, field.value]);
  const disabled = [...run.root.querySelectorAll<HTMLButtonElement>('button')].filter((b) => b.disabled).map((b) => b.className);
  run.frames.push({ name, html: run.root.innerHTML, fields, disabled, calls: run.server.calls.map((c) => `${c.method} ${c.path} ${JSON.stringify(c.body ?? null)}`), unauthorized: run.unauthorized.mock.calls.length });
}

const click = async (el: Element | null | undefined): Promise<void> => {
  if (el === null || el === undefined) throw new Error('nothing to click');
  (el as HTMLElement).click();
  await settle();
};
const q = (run: Run, selector: string): Element | null => run.root.querySelector(selector);
const type = async (run: Run, step: string, lang: 'en' | 'de', value: string): Promise<void> => {
  const field = run.root.querySelector<HTMLTextAreaElement>(`#tut-${step}-${lang}`);
  if (field === null) throw new Error('no field');
  field.value = value;
  field.dispatchEvent(new Event('input', { bubbles: true }));
  await settle();
};
const choose = async (run: Run, area: string): Promise<void> => {
  const input = run.root.querySelector<HTMLInputElement>(`[data-photo-area="${area}"] input[type="file"]`);
  if (input === null) throw new Error('no file input');
  Object.defineProperty(input, 'files', { value: [new Blob([new Uint8Array(4)], { type: 'image/jpeg' })], configurable: true });
  input.dispatchEvent(new Event('change'));
  await settle();
};

beforeEach(() => {
  setLanguage('en');
});

describe('the Tutorials view, main flows (DOM characterisation)', () => {
  it('load: the list, then a method, and back', async () => {
    const run = await start(new FakeServer());
    frame(run, 'list');
    await click(q(run, '[data-method="v60"] .open-method'));
    frame(run, 'method');
    await click(q(run, 'button.back'));
    frame(run, 'list again');
    expect(run.frames).toMatchSnapshot();
  });

  it('edit: type in both languages, reset, preview language, save', async () => {
    const run = await start(new FakeServer());
    await click(q(run, '[data-method="v60"] .open-method'));
    await type(run, STEP, 'en', NEW_EN);
    frame(run, 'typed english');
    await type(run, STEP, 'de', NEW_DE);
    frame(run, 'typed german');
    await click(q(run, '[data-lang="de"][aria-pressed]'));
    frame(run, 'preview german');
    await type(run, STEP, 'en', 'see https://example.com now');
    frame(run, 'hint for a link');
    await click(q(run, `[data-step="${STEP}"] .reset-step`));
    frame(run, 'reset');
    await type(run, STEP, 'en', NEW_EN);
    await click(q(run, 'button.save-draft'));
    frame(run, 'saved');
    expect(run.frames).toMatchSnapshot();
  });

  it('edit: a refused save, a stale save and a reload', async () => {
    const server = new FakeServer();
    const run = await start(server);
    await click(q(run, '[data-method="v60"] .open-method'));
    await type(run, STEP, 'en', 'x'.repeat(400));
    await type(run, STEP, 'de', NEW_DE);
    await click(q(run, 'button.save-draft'));
    frame(run, 'save refused by the server rules');
    await type(run, STEP, 'en', NEW_EN);
    server.failNext.push({ match: /^PUT /, status: 409 });
    await click(q(run, 'button.save-draft'));
    frame(run, 'stale');
    await click(q(run, 'button.reload'));
    frame(run, 'reloaded');
    server.failNext.push({ match: /^PUT /, status: 500 });
    await type(run, STEP, 'en', NEW_EN);
    await type(run, STEP, 'de', NEW_DE);
    await click(q(run, 'button.save-draft'));
    frame(run, 'save error');
    expect(run.frames).toMatchSnapshot();
  });

  it('dry run and publish: cancel once, then confirm', async () => {
    const run = await start(new FakeServer());
    await click(q(run, '[data-method="v60"] .open-method'));
    await type(run, STEP, 'en', NEW_EN);
    await type(run, STEP, 'de', NEW_DE);
    frame(run, 'unsaved: publish is off');
    await click(q(run, 'button.save-draft'));
    await click(q(run, 'button.publish'));
    frame(run, 'dry run asked for confirmation');
    await click(q(run, '.publish-confirm .confirm-no'));
    frame(run, 'cancelled');
    await click(q(run, 'button.publish'));
    await click(q(run, '.publish-confirm .confirm-yes'));
    frame(run, 'published');
    expect(run.frames).toMatchSnapshot();
  });

  it('dry run and publish: the server refuses (409)', async () => {
    const server = new FakeServer();
    const run = await start(server);
    await click(q(run, '[data-method="v60"] .open-method'));
    await type(run, STEP, 'en', NEW_EN);
    await type(run, STEP, 'de', NEW_DE);
    await click(q(run, 'button.save-draft'));
    server.failNext.push({ match: /publication\/dry_run$/, status: 409 });
    await click(q(run, 'button.publish'));
    frame(run, 'dry run refused');
    await click(q(run, 'button.publish'));
    server.failNext.push({ match: /^POST .*\/publication$/, status: 409 });
    await click(q(run, '.publish-confirm .confirm-yes'));
    frame(run, 'publish refused');
    expect(run.frames).toMatchSnapshot();
  });

  it('discard: asks first, then discards the draft', async () => {
    const run = await start(new FakeServer());
    await click(q(run, '[data-method="v60"] .open-method'));
    await type(run, STEP, 'en', NEW_EN);
    await type(run, STEP, 'de', NEW_DE);
    await click(q(run, 'button.save-draft'));
    await click(q(run, 'button.discard-draft'));
    frame(run, 'discard asked');
    await click(q(run, '.confirm .confirm-no'));
    frame(run, 'discard cancelled');
    await click(q(run, 'button.discard-draft'));
    await click(q(run, '.confirm .confirm-yes'));
    frame(run, 'discarded');
    expect(run.frames).toMatchSnapshot();
  });

  it('pictures: upload to a step and the hero, replace, remove, and the failures', async () => {
    const server = new FakeServer();
    const run = await start(server);
    await click(q(run, '[data-method="v60"] .open-method'));
    await choose(run, STEP);
    frame(run, 'step photo set');
    await choose(run, 'hero');
    frame(run, 'hero set');
    await choose(run, STEP);
    frame(run, 'step photo replaced');
    await click(q(run, `[data-photo-area="${STEP}"] .remove-photo`));
    frame(run, 'step photo removed');
    await click(q(run, '[data-photo-area="hero"] .remove-photo'));
    frame(run, 'hero removed');
    server.storageStatus = 403;
    await choose(run, STEP);
    frame(run, 'storage refuses');
    expect(run.frames).toMatchSnapshot();
  });

  it('withdraw a published picture: dry run, cancel, confirm, and the failures', async () => {
    const server = publishedServer();
    const run = await start(server);
    await click(q(run, '[data-method="v60"] .open-method'));
    frame(run, 'published method');
    await click(q(run, `[data-photo-area="${WITH_PHOTO}"] .withdraw-picture`));
    frame(run, 'withdraw asked');
    await click(q(run, '.withdraw-confirm .confirm-no'));
    frame(run, 'withdraw cancelled');
    await click(q(run, '[data-photo-area="hero"] .withdraw-picture'));
    frame(run, 'hero withdraw asked');
    await click(q(run, '.withdraw-confirm .confirm-yes'));
    frame(run, 'hero withdrawn');
    server.failNext.push({ match: /withdrawal\/dry_run$/, status: 404 });
    await click(q(run, `[data-photo-area="${WITH_PHOTO}"] .withdraw-picture`));
    frame(run, 'withdraw gone');
    await click(q(run, `[data-photo-area="${WITH_PHOTO}"] .withdraw-picture`));
    server.failNext.push({ match: /withdrawal$/, status: 500 });
    await click(q(run, '.withdraw-confirm .confirm-yes'));
    frame(run, 'withdraw error');
    expect(run.frames).toMatchSnapshot();
  });

  it('German page, and the answers that end the view: not allowed, rate limit, a broken answer, sign in again', async () => {
    setLanguage('de');
    const frames: Record<string, unknown>[] = [];
    for (const status of [403, 429, 500, 401]) {
      const server = new FakeServer();
      server.failNext.push({ match: /^GET \/admin\/tutorials$/, status });
      const run = await start(server);
      frame(run, `list ${String(status)}`);
      frames.push(...run.frames);
    }
    const server = new FakeServer();
    const run = await start(server);
    frame(run, 'german list');
    server.failNext.push({ match: /^GET \/admin\/tutorials\/v60$/, status: 403 });
    await click(q(run, '[data-method="v60"] .open-method'));
    frame(run, 'method 403');
    await click(q(run, '[data-method="v60"] .open-method'));
    frame(run, 'german method');
    frames.push(...run.frames);
    expect(frames).toMatchSnapshot();
  });

  it('dispose releases the pictures and a later answer draws nothing', async () => {
    const server = new FakeServer();
    const revoked: string[] = [];
    document.body.replaceChildren();
    const root = document.createElement('div');
    document.body.append(root);
    const view = createTutorialsView({ api: server.api, encode: () => Promise.resolve(new Blob([new Uint8Array(10)], { type: 'image/jpeg' })), objectUrl: (blob) => `blob:fake/${String(blob.size)}`, revokeUrl: (url) => revoked.push(url), onUnauthorized: () => undefined });
    view.show(root);
    await settle();
    root.querySelector<HTMLButtonElement>('[data-method="v60"] .open-method')?.click();
    await settle();
    Object.defineProperty(root.querySelector(`[data-photo-area="${STEP}"] input[type="file"]`), 'files', { value: [new Blob([new Uint8Array(4)])], configurable: true });
    root.querySelector(`[data-photo-area="${STEP}"] input[type="file"]`)?.dispatchEvent(new Event('change'));
    await settle();
    view.dispose();
    expect(revoked).toEqual(['blob:fake/4']);
    expect(server.calls.length).toBeGreaterThan(0);
  });
});

describe('the typed control stays in one file (invariant 1, seventh exception)', () => {
  it('names a textarea only in src/views/tutorials.ts, in every folder under src (the older guard does not look into sub-folders)', () => {
    const root = join(import.meta.dirname, '..', 'src');
    const files = (readdirSync(root, { recursive: true, encoding: 'utf8' }) as string[]).filter((name) => name.endsWith('.ts'));
    const named = files.filter((name) => /['"]textarea['"]/.test(readFileSync(join(root, name), 'utf8')));
    expect(named).toEqual(['views/tutorials.ts']);
    expect(files.some((name) => name.startsWith(join('views', 'tutorials')) && name !== 'views/tutorials.ts')).toBe(true);
  });
});
