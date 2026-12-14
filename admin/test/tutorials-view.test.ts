import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createTutorialsView } from '../src/views/tutorials.ts';
import type { TutorialsView } from '../src/views/tutorials.ts';
import { setLanguage } from '../src/labels.ts';
import { FakeServer, METHODS, seedOf, ulid } from './tutorials-helpers.ts';
import type { Encoder } from '../src/capture/images.ts';
import { settle } from './helpers.ts';

const JPEG = (size = 1000): Blob => new Blob([new Uint8Array(size)], { type: 'image/jpeg' });
const okEncoder: Encoder = () => Promise.resolve(JPEG());

interface Setup {
  readonly server: FakeServer;
  readonly root: HTMLElement;
  readonly view: TutorialsView;
  readonly unauthorized: ReturnType<typeof vi.fn>;
  readonly encodes: { edge: number }[];
}

async function open(options: { encode?: Encoder; server?: FakeServer } = {}): Promise<Setup> {
  const server = options.server ?? new FakeServer();
  document.body.replaceChildren();
  const root = document.createElement('div');
  document.body.append(root);
  const unauthorized = vi.fn();
  const encodes: { edge: number }[] = [];
  const base = options.encode ?? okEncoder;
  const view = createTutorialsView({
    api: server.api,
    encode: (source, edge, quality) => {
      encodes.push({ edge });
      return base(source, edge, quality);
    },
    objectUrl: (blob) => `blob:fake/${String(blob.size)}`,
    revokeUrl: () => undefined,
    onUnauthorized: unauthorized,
  });
  view.show(root);
  await settle();
  return { server, root, view, unauthorized, encodes };
}

const click = async (el: Element | null | undefined): Promise<void> => {
  (el as HTMLElement | null | undefined)?.click();
  await settle();
};

const type = async (field: HTMLTextAreaElement | null | undefined, value: string): Promise<void> => {
  if (field === null || field === undefined) throw new Error('no field');
  field.value = value;
  field.dispatchEvent(new Event('input', { bubbles: true }));
  await settle();
};

const openMethod = async (s: Setup, id: string): Promise<void> => {
  await click(s.root.querySelector(`[data-method="${id}"] .open-method`));
};
const field = (s: Setup, step: string, lang: 'en' | 'de'): HTMLTextAreaElement | null => s.root.querySelector(`#tut-${step}-${lang}`);
const button = (s: Setup, cls: string): HTMLButtonElement | null => s.root.querySelector(`button.${cls}`);

const V60 = seedOf('v60');
const FIRST = V60[0]?.step_id ?? '';
const SECOND = V60[1]?.step_id ?? '';
// A step that is not a safety step, so a plain text passes the checker.
const EDIT = SECOND;
const NEW_EN = 'Pour slowly in small circles and keep the kettle low.';
const NEW_DE = 'Gieße langsam in kleinen Kreisen und halte den Kessel tief.';

beforeEach(() => {
  setLanguage('en');
});

describe('the list', () => {
  it('shows the 13 methods, the status of every step and the totals', async () => {
    const s = await open();
    expect(s.root.querySelectorAll('[data-method]')).toHaveLength(13);
    expect(METHODS).toHaveLength(13);
    const steps = s.root.querySelectorAll('[data-method="v60"] li[data-step]');
    expect(steps).toHaveLength(V60.length);
    expect(steps[0]?.textContent).toContain('Text edited no');
    expect(steps[0]?.textContent).toContain('Photo no');
    expect(s.root.querySelector('[data-total="photos"]')?.textContent).toMatch(/^0 of 97 steps with a photo$/);
  });

  it('shows text edited and the Unpublished changes marker from the server', async () => {
    const server = new FakeServer();
    await server.api.saveTutorialStep('v60', EDIT, 0, NEW_EN, NEW_DE);
    const s = await open({ server });
    const card = s.root.querySelector('[data-method="v60"]');
    expect(card?.querySelector('.unpublished')?.textContent).toBe('Unpublished changes');
    expect(card?.querySelector(`li[data-step="${EDIT}"]`)?.getAttribute('data-text-edited')).toBe('true');
    expect(card?.querySelector(`li[data-step="${FIRST}"]`)?.getAttribute('data-text-edited')).toBe('false');
    expect(s.root.querySelector('[data-method="espresso"] .unpublished')).toBeNull();
    expect(s.root.querySelector('[data-total="edited"]')?.textContent).toContain('1 of 97');
  });

  it('shows German labels when the page is German', async () => {
    setLanguage('de');
    const s = await open();
    expect(s.root.querySelector('[data-total="photos"]')?.textContent).toBe('0 von 97 Schritten mit Foto');
    expect(s.root.querySelector('[data-method="chemex"] h3')?.textContent).toBe('Chemex');
  });

  it('shows the sign-in again on a 401', async () => {
    const server = new FakeServer();
    server.failNext.push({ match: /GET \/admin\/tutorials$/, status: 401 });
    const s = await open({ server });
    expect(s.unauthorized).toHaveBeenCalledTimes(1);
  });

  it('says so in plain words when the answer cannot be read', async () => {
    const server = new FakeServer();
    server.failNext.push({ match: /GET \/admin\/tutorials$/, status: 500 });
    const s = await open({ server });
    expect(s.root.querySelector('[role="alert"]')?.textContent).toBe('The answer could not be read. Try again.');
  });
});

describe('a method', () => {
  it('shows every step in order with an English and a German field, the counter and the safety marker', async () => {
    const s = await open();
    await openMethod(s, 'v60');
    const cards = s.root.querySelectorAll('.tutorial-step');
    expect([...cards].map((c) => c.getAttribute('data-step'))).toEqual(V60.map((x) => x.step_id));
    expect(field(s, FIRST, 'en')?.value).toBe(V60[0]?.text_en);
    expect(field(s, FIRST, 'de')?.value).toBe(V60[0]?.text_de);
    const length = [...(V60[0]?.text_en ?? '')].length;
    expect(s.root.querySelector(`[data-step="${FIRST}"] [data-counter="en"]`)?.textContent).toBe(`${String(length)} of 160 characters`);
    const flagged = V60.filter((x) => x.safety).length;
    expect(s.root.querySelectorAll('.tutorial-step [data-safety]')).toHaveLength(flagged);
    expect(flagged).toBeGreaterThan(0);
  });

  it('keeps the safety flag read-only: no control for it', async () => {
    const s = await open();
    await openMethod(s, 'v60');
    expect(s.root.querySelectorAll('input[type="checkbox"]')).toHaveLength(0);
    const sent = s.server.calls.filter((c) => c.method === 'PUT');
    expect(sent).toHaveLength(0);
  });

  it('counts the length in code points and flags a text over the limit, live', async () => {
    const s = await open();
    await openMethod(s, 'v60');
    await type(field(s, FIRST, 'en'), '😀'.repeat(160));
    expect(s.root.querySelector(`[data-step="${FIRST}"] [data-counter="en"]`)?.textContent).toBe('160 of 160 characters');
    expect(s.root.querySelector(`[data-step="${FIRST}"] [data-hints="en"] [data-reason="too_long"]`)).toBeNull();
    await type(field(s, FIRST, 'en'), '😀'.repeat(161));
    expect(s.root.querySelector(`[data-step="${FIRST}"] [data-hints="en"] [data-reason="too_long"]`)?.textContent).toBe('The text is too long.');
  });

  it('shows the checker\'s hints in plain words, in the page language (link, line break, number)', async () => {
    const s = await open();
    await openMethod(s, 'v60');
    await type(field(s, FIRST, 'en'), 'See www.example.com for 5 minutes');
    const reasons = [...s.root.querySelectorAll(`[data-step="${FIRST}"] [data-hints="en"] li`)].map((li) => li.getAttribute('data-reason'));
    expect(reasons).toContain('forbidden_pattern');
    expect(reasons).toContain('number_shape');
    setLanguage('de');
    await type(field(s, FIRST, 'de'), 'Zeile eins\nZeile zwei');
    const de = s.root.querySelector(`[data-step="${FIRST}"] [data-hints="de"] [data-reason="line_break"]`);
    expect(de?.textContent).toBe('Der Text hat einen Zeilenumbruch. Er ist eine Zeile.');
  });

  it('refuses the safety rule live: a safety step without a safety word', async () => {
    const s = await open();
    await openMethod(s, 'v60');
    const safetyStep = V60.find((x) => x.safety)?.step_id ?? '';
    await type(field(s, safetyStep, 'en'), 'Take your time with this step.');
    expect(s.root.querySelector(`[data-step="${safetyStep}"] [data-hints="en"] [data-reason="safety_word_missing"]`)).not.toBeNull();
  });

  it('warns live when a step keeps the shipped text in one language only', async () => {
    const s = await open();
    await openMethod(s, 'v60');
    expect(s.root.querySelector(`[data-step="${FIRST}"] [data-reason="one_language_seed"]`)).toBeNull();
    await type(field(s, FIRST, 'en'), NEW_EN);
    expect(s.root.querySelector(`[data-step="${FIRST}"] [data-hints="pair"] [data-reason="one_language_seed"]`)?.textContent).toContain('one language only');
    await type(field(s, FIRST, 'de'), NEW_DE);
    expect(s.root.querySelector(`[data-step="${FIRST}"] [data-reason="one_language_seed"]`)).toBeNull();
  });

  it('shows a markup string as text, never as markup', async () => {
    const s = await open();
    await openMethod(s, 'v60');
    const markup = '<img src=x onerror="window.pwned=1"><b>bold</b>';
    await type(field(s, FIRST, 'en'), markup);
    const preview = s.root.querySelector(`[data-preview="${FIRST}"] .preview-text`);
    expect(preview?.textContent).toBe(markup);
    expect(preview?.children).toHaveLength(0);
    expect(s.root.querySelector('b')).toBeNull();
    expect(s.root.querySelector('img[src="x"]')).toBeNull();
    expect(s.root.querySelector(`[data-step="${FIRST}"] [data-hints="en"] [data-reason="forbidden_pattern"]`)).not.toBeNull();
    expect((window as unknown as { pwned?: number }).pwned).toBeUndefined();
  });

  it('shows a markup string that came from the server as text too', async () => {
    const server = new FakeServer();
    const markup = '<b>bold</b> text';
    // The server's draft carries the markup (as a hostile or broken answer would).
    server.stored.set('v60', {
      draft: { base_revision: 0, steps: V60.map((x, i) => ({ step_id: x.step_id, text_en: i === 0 ? markup : x.text_en, text_de: x.text_de })) },
    });
    const s = await open({ server });
    await openMethod(s, 'v60');
    expect(field(s, FIRST, 'en')?.value).toBe(markup);
    expect(s.root.querySelector(`[data-preview="${FIRST}"] .preview-text`)?.textContent).toBe(markup);
    expect(s.root.querySelector('b')).toBeNull();
  });

  it('draws a preview as the app shows the card: text, safety marker, step n of N, en or de toggle', async () => {
    const s = await open();
    await openMethod(s, 'v60');
    const safetyIndex = V60.findIndex((x) => x.safety);
    const id = V60[safetyIndex]?.step_id ?? '';
    const preview = s.root.querySelector(`[data-preview="${id}"]`);
    expect(preview?.querySelector('.preview-text')?.textContent).toBe(V60[safetyIndex]?.text_en);
    expect(preview?.querySelector('.badge.safety')).not.toBeNull();
    expect(preview?.textContent).toContain(`Step ${String(safetyIndex + 1)} of ${String(V60.length)}`);
    await click(s.root.querySelector('button[data-lang="de"]'));
    expect(s.root.querySelector(`[data-preview="${id}"] .preview-text`)?.textContent).toBe(V60[safetyIndex]?.text_de);
  });

  it('draws no photo area in the preview for a step without a photo (only the first card carries the shipped hero)', async () => {
    const s = await open();
    await openMethod(s, 'v60');
    expect(s.root.querySelector(`[data-preview="${SECOND}"] .preview-photo`)).toBeNull();
    expect(s.root.querySelector(`[data-preview="${SECOND}"] img`)).toBeNull();
    expect(s.root.querySelector(`[data-preview="${FIRST}"] .preview-photo`)?.textContent).toContain('AI placeholder');
  });

  it('resets a step to the shipped text, in the fields, until saved', async () => {
    const s = await open();
    await openMethod(s, 'v60');
    await type(field(s, EDIT, 'en'), NEW_EN);
    await type(field(s, EDIT, 'de'), NEW_DE);
    expect(button(s, 'save-draft')?.disabled).toBe(false);
    await click(s.root.querySelector(`[data-step="${EDIT}"] .reset-step`));
    expect(field(s, EDIT, 'en')?.value).toBe(V60[1]?.text_en);
    expect(field(s, EDIT, 'de')?.value).toBe(V60[1]?.text_de);
    expect(button(s, 'save-draft')?.disabled).toBe(true);
  });
});

describe('save, discard and publish', () => {
  it('saves only the steps that changed, with the published revision, and then shows the draft', async () => {
    const s = await open();
    await openMethod(s, 'v60');
    expect(button(s, 'save-draft')?.disabled).toBe(true);
    await type(field(s, EDIT, 'en'), NEW_EN);
    await type(field(s, EDIT, 'de'), NEW_DE);
    await click(button(s, 'save-draft'));
    const puts = s.server.calls.filter((c) => c.method === 'PUT');
    expect(puts).toHaveLength(1);
    expect(puts[0]?.path).toBe(`/admin/tutorials/v60/steps/${EDIT}`);
    expect(puts[0]?.body).toEqual({ base_revision: 0, text_en: NEW_EN, text_de: NEW_DE });
    expect(s.root.querySelector('.badge.unpublished')?.textContent).toBe('Unpublished changes');
    expect(s.root.querySelector('[role="status"]')?.textContent).toContain('Draft saved.');
    expect(field(s, EDIT, 'en')?.value).toBe(NEW_EN);
  });

  it('shows the reasons of a refused save and changes nothing', async () => {
    const s = await open();
    await openMethod(s, 'v60');
    // Over the limit on purpose, so the server answers 422 with the reason ids.
    await type(field(s, EDIT, 'en'), 'x'.repeat(170));
    await type(field(s, EDIT, 'de'), NEW_DE);
    await click(button(s, 'save-draft'));
    expect(s.root.querySelector('[role="alert"]')?.textContent).toBe('The server refused the texts of step 2. Nothing was changed.');
    expect(s.server.stored.get('v60')?.draft).toBeUndefined();
    expect(s.root.querySelector(`[data-step="${EDIT}"] [data-hints="en"] [data-reason="too_long"]`)).not.toBeNull();
    // What was typed stays in the field.
    expect(field(s, EDIT, 'en')?.value).toBe('x'.repeat(170));
  });

  it('shows a plain message for a stale revision (409) and reloads on request', async () => {
    const s = await open();
    await openMethod(s, 'v60');
    await type(field(s, EDIT, 'en'), NEW_EN);
    await type(field(s, EDIT, 'de'), NEW_DE);
    // Published in another tab meanwhile.
    s.server.stored.set('v60', { published: { revision: 5, published_at: '2026-12-14T09:00:00Z', steps: V60.map((x) => ({ step_id: x.step_id, text_en: x.text_en, text_de: x.text_de })) } });
    await click(button(s, 'save-draft'));
    expect(s.root.querySelector('[role="alert"]')?.textContent).toContain('This method changed since you opened it');
    await click(s.root.querySelector('button.reload'));
    expect(s.root.querySelector('.stale')).toBeNull();
    expect(s.root.textContent).toContain('Published revision: 5');
    expect(field(s, EDIT, 'en')?.value).toBe(V60[1]?.text_en);
  });

  it('asks before it discards the draft, then discards it', async () => {
    const s = await open();
    await openMethod(s, 'v60');
    await type(field(s, EDIT, 'en'), NEW_EN);
    await type(field(s, EDIT, 'de'), NEW_DE);
    await click(button(s, 'save-draft'));
    await click(button(s, 'discard-draft'));
    expect(s.server.calls.some((c) => c.method === 'DELETE')).toBe(false);
    expect(s.root.querySelector('.confirm')?.textContent).toContain('Discard the whole draft');
    await click(s.root.querySelector('.confirm .confirm-yes'));
    expect(s.server.stored.get('v60')?.draft).toBeUndefined();
    expect(field(s, EDIT, 'en')?.value).toBe(V60[1]?.text_en);
  });

  it('says why a publish is not possible, live: nothing to publish', async () => {
    const s = await open();
    await openMethod(s, 'v60');
    expect(button(s, 'publish')?.disabled).toBe(true);
    expect(s.root.querySelector('[data-problem="no_draft"]')?.textContent).toBe('Nothing to publish: there is no draft.');
    // A draft that equals the published state: nothing to publish either.
    await type(field(s, EDIT, 'en'), NEW_EN);
    await type(field(s, EDIT, 'de'), NEW_DE);
    await click(button(s, 'save-draft'));
    await click(s.root.querySelector(`[data-step="${EDIT}"] .reset-step`));
    await click(button(s, 'save-draft'));
    expect(s.server.stored.get('v60')?.draft).toBeDefined();
    expect(button(s, 'publish')?.disabled).toBe(true);
    expect(s.root.querySelector('[data-problem="no_change"]')?.textContent).toBe('Nothing to publish: the draft is the same as the published version.');
  });

  it('says why a publish is not possible, live: the shipped text in one language only', async () => {
    const s = await open();
    await openMethod(s, 'v60');
    await type(field(s, EDIT, 'en'), NEW_EN);
    await click(button(s, 'save-draft'));
    // The server saved it (it only checks texts one by one); the page says why a publish would be a bare 409.
    expect(s.server.stored.get('v60')?.draft?.steps[1]?.text_en).toBe(NEW_EN);
    expect(button(s, 'publish')?.disabled).toBe(true);
    const line = s.root.querySelector('[data-problem="one_language_seed"]');
    expect(line?.textContent).toBe('Step 2: the text in German is still the shipped text but the other language is changed. Change both languages or reset both to the shipped text.');
    setLanguage('de');
    await click(s.root.querySelector('button[data-lang="en"]'));
    expect(s.root.querySelector('[data-problem="one_language_seed"]')?.textContent).toContain('Der Text auf Deutsch ist noch der mitgelieferte');
  });

  it('asks to save first when there are typed texts that are not saved', async () => {
    const s = await open();
    await openMethod(s, 'v60');
    await type(field(s, EDIT, 'en'), NEW_EN);
    await type(field(s, EDIT, 'de'), NEW_DE);
    expect(button(s, 'publish')?.disabled).toBe(true);
    expect(s.root.querySelector('.unsaved')?.textContent).toContain('Save the draft first');
  });

  it('shows the dry run first, then asks for a confirmation, then publishes', async () => {
    const s = await open();
    await openMethod(s, 'v60');
    await type(field(s, EDIT, 'en'), NEW_EN);
    await type(field(s, EDIT, 'de'), NEW_DE);
    await click(button(s, 'save-draft'));
    expect(button(s, 'publish')?.disabled).toBe(false);
    await click(button(s, 'publish'));
    const paths = s.server.calls.map((c) => `${c.method} ${c.path}`);
    expect(paths).toContain('POST /admin/tutorials/v60/publication/dry_run');
    expect(paths).not.toContain('POST /admin/tutorials/v60/publication');
    const panel = s.root.querySelector('.publish-confirm');
    expect(panel?.querySelector('.effect')?.textContent).toBe('Changes: 1 steps, 2 texts, 0 photos, 0 hero pictures.');
    expect(panel?.textContent).toContain('as revision 1');
    await click(panel?.querySelector('.confirm-yes'));
    expect(s.server.calls.find((c) => c.path === '/admin/tutorials/v60/publication')?.body).toEqual({ expected_revision: 0, confirmation_id: ulid(900) });
    expect(s.server.stored.get('v60')?.published?.revision).toBe(1);
    expect(s.root.querySelector('[role="status"]')?.textContent).toBe('Published.');
    expect(s.root.querySelector('.badge.unpublished')).toBeNull();
  });

  it('does not publish when the confirmation is cancelled', async () => {
    const s = await open();
    await openMethod(s, 'v60');
    await type(field(s, EDIT, 'en'), NEW_EN);
    await type(field(s, EDIT, 'de'), NEW_DE);
    await click(button(s, 'save-draft'));
    await click(button(s, 'publish'));
    await click(s.root.querySelector('.publish-confirm .confirm-no'));
    expect(s.root.querySelector('.publish-confirm')).toBeNull();
    expect(s.server.calls.map((c) => c.path)).not.toContain('/admin/tutorials/v60/publication');
  });

  it('explains a bare 409 of the server when the page could not see the reason', async () => {
    const s = await open();
    await openMethod(s, 'v60');
    await type(field(s, EDIT, 'en'), NEW_EN);
    await type(field(s, EDIT, 'de'), NEW_DE);
    await click(button(s, 'save-draft'));
    s.server.failNext.push({ match: /dry_run$/, status: 409 });
    await click(button(s, 'publish'));
    expect(s.root.querySelector('[role="alert"]')?.textContent).toContain('The server refused to publish');
  });

  it('does not call a 409 of the dry run a stale method: only the rule message shows', async () => {
    const s = await open();
    await openMethod(s, 'v60');
    await type(field(s, EDIT, 'en'), NEW_EN);
    await type(field(s, EDIT, 'de'), NEW_DE);
    await click(button(s, 'save-draft'));
    s.server.failNext.push({ match: /dry_run$/, status: 409 });
    await click(button(s, 'publish'));
    expect(s.root.querySelector('[role="alert"]')?.textContent).toContain('The server refused to publish');
    expect(s.root.querySelector('.stale')).toBeNull();
    expect(s.root.querySelector('button.reload')).toBeNull();
    expect(s.root.textContent).not.toContain('This method changed since you opened it');
  });

  it('shows the sign-in again on a 401 while saving', async () => {
    const s = await open();
    await openMethod(s, 'v60');
    await type(field(s, EDIT, 'en'), NEW_EN);
    await type(field(s, EDIT, 'de'), NEW_DE);
    s.server.failNext.push({ match: /PUT /, status: 401 });
    await click(button(s, 'save-draft'));
    expect(s.unauthorized).toHaveBeenCalledTimes(1);
  });
});

describe('storage', () => {
  it('keeps nothing in localStorage, sessionStorage or IndexedDB', async () => {
    const before = [JSON.stringify({ ...localStorage }), JSON.stringify({ ...sessionStorage })];
    const s = await open();
    await openMethod(s, 'v60');
    await type(field(s, EDIT, 'en'), NEW_EN);
    expect([JSON.stringify({ ...localStorage }), JSON.stringify({ ...sessionStorage })]).toEqual(before);
    expect((window as unknown as { indexedDB?: unknown }).indexedDB).toBeUndefined();
  });
});
