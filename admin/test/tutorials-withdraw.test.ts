// Withdrawing a published tutorial picture on the page (M10-T26a; admin contract 0.11.0): a button on a published picture,
// the dry run first, a confirmation with closed choices only (Yes or Cancel), then the write and a fresh read.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { parseWithdrawDryRun } from '../src/api.ts';
import { setLanguage } from '../src/labels.ts';
import { tt } from '../src/tutorials/strings.ts';
import { createTutorialsView } from '../src/views/tutorials.ts';
import { FakeServer, seedOf, ulid } from './tutorials-helpers.ts';
import { settle } from './helpers.ts';

const V60 = seedOf('v60');
const STEP = V60[2]?.step_id ?? '';
const OTHER = V60[3]?.step_id ?? '';
const STEP_PHOTO = ulid(700);
const HERO_PHOTO = ulid(701);

/** A server where v60 is published at revision 1 with a photo on STEP and a hero picture. */
function publishedServer(): FakeServer {
  const server = new FakeServer();
  server.revision = 1;
  server.stored.set('v60', {
    published: {
      revision: 1,
      published_at: '2026-12-14T10:00:00Z',
      hero_photo_id: HERO_PHOTO,
      steps: V60.map((s) => ({ step_id: s.step_id, text_en: s.text_en, text_de: s.text_de, ...(s.step_id === STEP ? { photo_id: STEP_PHOTO } : {}) })),
    },
  });
  for (const id of [STEP_PHOTO, HERO_PHOTO]) {
    server.objects.add(id);
    server.pointers.add(`v60/${id}`);
  }
  return server;
}

interface Setup {
  readonly server: FakeServer;
  readonly root: HTMLElement;
  readonly unauthorized: ReturnType<typeof vi.fn>;
}

async function open(server = publishedServer()): Promise<Setup> {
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
  root.querySelector<HTMLButtonElement>('[data-method="v60"] .open-method')?.click();
  await settle();
  return { server, root, unauthorized };
}

const areaOf = (s: Setup, step: string): HTMLElement | null => s.root.querySelector(`[data-photo-area="${step}"]`);
const click = async (el: Element | null | undefined): Promise<void> => {
  if (el === null || el === undefined) throw new Error('nothing to click');
  (el as HTMLElement).click();
  await settle();
};
const writes = (s: Setup): string[] => s.server.calls.filter((c) => c.method === 'POST').map((c) => `${c.method} ${c.path.replace(/[0-9A-Z]{26}/g, '<id>')}`);
const statusText = (s: Setup): string => s.root.querySelector('p.note[role]')?.textContent ?? '';

beforeEach(() => {
  setLanguage('en');
});

describe('the withdraw button', () => {
  it('is on a published picture only: the step with a photo and the hero, not a step without one', async () => {
    const s = await open();
    expect(areaOf(s, STEP)?.querySelector('.withdraw-picture')?.textContent).toBe('Withdraw published picture now');
    expect(areaOf(s, 'hero')?.querySelector('.withdraw-picture')).not.toBeNull();
    expect(areaOf(s, OTHER)?.querySelector('.withdraw-picture')).toBeNull();
    expect(areaOf(s, STEP)?.textContent).toContain('a face or a brand mark by mistake');
  });

  it('is not shown before anything is published', async () => {
    const s = await open(new FakeServer());
    expect(s.root.querySelector('.withdraw-picture')).toBeNull();
  });
});

describe('the withdrawal', () => {
  it('asks the dry run first and shows its counts and the new revision, writing nothing yet', async () => {
    const s = await open();
    await click(areaOf(s, STEP)?.querySelector('.withdraw-picture'));
    expect(writes(s)).toEqual(['POST /admin/tutorials/v60/pictures/<id>/withdrawal/dry_run']);
    expect(s.server.calls.at(-1)?.path).toBe(`/admin/tutorials/v60/pictures/${STEP_PHOTO}/withdrawal/dry_run`);
    expect(s.server.calls.at(-1)?.body).toEqual({ expected_revision: 1 });
    const dialog = s.root.querySelector('.withdraw-confirm');
    expect(dialog?.getAttribute('role')).toBe('alertdialog');
    expect(dialog?.getAttribute('data-withdraw')).toBe(STEP_PHOTO);
    expect(dialog?.textContent).toContain('Changes: 1 published steps lose the picture, 0 hero pictures.');
    expect(dialog?.textContent).toContain('from revision 2');
    // Closed choices only: a yes and a cancel, no field.
    expect(dialog?.querySelectorAll('button')).toHaveLength(2);
    expect(dialog?.querySelector('input, textarea, select')).toBeNull();
    expect(s.server.pointers.has(`v60/${STEP_PHOTO}`)).toBe(true);
  });

  it('withdraws on yes with the confirmation, reads the method again and shows the step without the picture', async () => {
    const s = await open();
    await click(areaOf(s, STEP)?.querySelector('.withdraw-picture'));
    await click(s.root.querySelector('.withdraw-confirm .confirm-yes'));
    const write = s.server.calls.find((c) => c.path === `/admin/tutorials/v60/pictures/${STEP_PHOTO}/withdrawal`);
    expect(write?.body).toEqual({ expected_revision: 1, confirmation_id: ulid(950) });
    expect(s.server.pointers.has(`v60/${STEP_PHOTO}`)).toBe(false);
    expect(statusText(s)).toBe('Picture withdrawn. The app no longer shows it.');
    expect(s.root.querySelector('.withdraw-confirm')).toBeNull();
    expect(areaOf(s, STEP)?.querySelector('.photo-status')?.textContent).toBe('Photo: no');
    expect(areaOf(s, STEP)?.querySelector('.withdraw-picture')).toBeNull();
    // The hero is untouched and can still be withdrawn on its own.
    expect(areaOf(s, 'hero')?.querySelector('.withdraw-picture')).not.toBeNull();
    expect(s.root.textContent).toContain('Published revision: 2');
  });

  it('writes nothing on cancel', async () => {
    const s = await open();
    await click(areaOf(s, 'hero')?.querySelector('.withdraw-picture'));
    expect(s.root.querySelector('.withdraw-confirm')?.textContent).toContain('0 published steps lose the picture, 1 hero pictures.');
    await click(s.root.querySelector('.withdraw-confirm .confirm-no'));
    expect(s.root.querySelector('.withdraw-confirm')).toBeNull();
    expect(writes(s)).toEqual(['POST /admin/tutorials/v60/pictures/<id>/withdrawal/dry_run']);
    expect(s.server.pointers.has(`v60/${HERO_PHOTO}`)).toBe(true);
  });

  it('says so when the picture is not published any more (404), and when the method changed (409)', async () => {
    const s = await open();
    s.server.failNext.push({ match: /withdrawal\/dry_run$/, status: 404 });
    await click(areaOf(s, STEP)?.querySelector('.withdraw-picture'));
    expect(statusText(s)).toBe(tt('withdrawGone'));
    expect(s.root.querySelector('.withdraw-confirm')).toBeNull();
    s.server.failNext.push({ match: /withdrawal$/, status: 409 });
    await click(areaOf(s, STEP)?.querySelector('.withdraw-picture'));
    await click(s.root.querySelector('.withdraw-confirm .confirm-yes'));
    expect(s.root.querySelector('.stale')).not.toBeNull();
    expect(s.server.pointers.has(`v60/${STEP_PHOTO}`)).toBe(true);
  });

  it('sends the operator to sign in again on 401', async () => {
    const s = await open();
    s.server.failNext.push({ match: /withdrawal\/dry_run$/, status: 401 });
    await click(areaOf(s, STEP)?.querySelector('.withdraw-picture'));
    expect(s.unauthorized).toHaveBeenCalled();
  });

  it('speaks German with du', async () => {
    setLanguage('de');
    const s = await open();
    expect(areaOf(s, STEP)?.querySelector('.withdraw-picture')?.textContent).toBe('Veröffentlichtes Bild sofort zurückziehen');
    await click(areaOf(s, STEP)?.querySelector('.withdraw-picture'));
    expect(s.root.querySelector('.withdraw-confirm')?.textContent).toContain('lädst du ein neues hoch');
    expect(s.root.querySelector('.withdraw-confirm .confirm-yes')?.textContent).toBe('Ja, zurückziehen');
  });
});

describe('the dry-run answer', () => {
  it('is read strictly: counts, an optional revision, a ULID', () => {
    const id = ulid(5);
    expect(parseWithdrawDryRun({ confirmation_id: id, expires_at: 'x', effect: { items_affected: 1, photos_changed: 0, heroes_changed: 0 } })).toEqual({ confirmation_id: id, effect: { items_affected: 1, photos_changed: 0, heroes_changed: 0 } });
    expect(parseWithdrawDryRun({ confirmation_id: id, effect: { items_affected: 2, photos_changed: 1, heroes_changed: 0, to_revision: 3 } })?.effect.to_revision).toBe(3);
    expect(parseWithdrawDryRun({ confirmation_id: 'nope', effect: { items_affected: 1, photos_changed: 0, heroes_changed: 0 } })).toBeUndefined();
    expect(parseWithdrawDryRun({ confirmation_id: id, effect: { items_affected: -1, photos_changed: 0, heroes_changed: 0 } })).toBeUndefined();
    expect(parseWithdrawDryRun({ confirmation_id: id, effect: { items_affected: 1, photos_changed: 0, heroes_changed: 0, to_revision: 'x' } })).toBeUndefined();
  });
});
