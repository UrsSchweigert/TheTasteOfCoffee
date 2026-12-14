// The Tutorials view (ADR 0092 point 6, M10-T19 and M10-T20): the 13 methods with the status of every step; one method
// with a text field per language and step, the shared checker's hints live, a preview as the app shows the card, photos
// and the hero picture, Save draft, Discard draft and Publish (after a dry run), and the withdrawal of a published picture
// at once (M10-T26a, after a dry run and a confirmation; closed choices only). The typed text fields are the operator's
// (seventh exception to invariant 1). Every text is put on the page with textContent or as a field value, never as
// markup, and nothing is kept in localStorage or IndexedDB.
import type { AdminApi, TutorialList, TutorialMethod, WriteResult } from '../api.ts';
import type { PublishDryRun, WithdrawDryRun } from '../api.ts';
import { el } from '../dom.ts';
import { label, language } from '../labels.ts';
import type { Encoder } from '../capture/images.ts';
import { baselineOf, publishProblems, revisionOf, seedInOneLanguage, shownOf } from '../tutorials/model.ts';
import type { PublishProblem } from '../tutorials/model.ts';
import { prepareTutorialPhoto } from '../tutorials/photo.ts';
import { MAX_LENGTH, checkStep, lengthOf } from '../tutorials/rules.ts';
import type { StepProblems } from '../tutorials/rules.ts';
import { METHOD_TEXTS, reasonText, tt } from '../tutorials/strings.ts';
import type { Key } from '../tutorials/strings.ts';

export interface TutorialsViewDeps {
  readonly api: AdminApi;
  readonly encode: Encoder;
  /** Makes an address for a picture; undefined when the browser cannot. */
  readonly objectUrl: (blob: Blob) => string | undefined;
  readonly revokeUrl: (url: string) => void;
  readonly onUnauthorized: () => void;
}

export interface TutorialsView {
  show(into: HTMLElement): void;
  dispose(): void;
}

type Route = { readonly kind: 'list' } | { readonly kind: 'method'; readonly id: string };
type Lang = 'en' | 'de';
interface Typed {
  en: string;
  de: string;
}

export const methodName = (id: string): string => METHOD_TEXTS[id]?.[language()] ?? label(id);

function problemKey(kind: 'forbidden' | 'limited' | 'other'): Key {
  return kind === 'forbidden' ? 'forbidden' : kind === 'limited' ? 'limited' : 'loadError';
}

export function createTutorialsView(deps: TutorialsViewDeps): TutorialsView {
  const { api } = deps;
  let host: HTMLElement | undefined;
  let route: Route = { kind: 'list' };
  let list: TutorialList | undefined;
  let method: TutorialMethod | undefined;
  // What the operator typed and has not saved, by step id. Survives a redraw (a photo change, for example).
  let typed = new Map<string, Typed>();
  // Reasons the server gave for the last refused save, by step id; cleared when the step is typed in again.
  let refusals = new Map<string, StepProblems>();
  let previewLang: Lang = language();
  let busy = false;
  let confirming: { readonly dry: PublishDryRun; readonly revision: number } | undefined;
  let discarding = false;
  // The withdrawal the operator is asked to confirm: the published picture, its dry run and the revision it was made for.
  let withdrawing: { readonly photoId: string; readonly dry: WithdrawDryRun; readonly revision: number } | undefined;
  let stale = false;
  let load = 0;
  const urls = new Map<string, string>();
  const pending = new Map<string, Promise<string | undefined>>();
  const status = el('p', { class: 'note', role: 'status' });

  const say = (text: string, alert = false): void => {
    status.setAttribute('role', alert ? 'alert' : 'status');
    status.textContent = text;
  };

  const unauthorized = (kind: string): boolean => {
    if (kind !== 'unauthorized') return false;
    deps.onUnauthorized();
    return true;
  };

  const button = (key: Key, onClick: () => void, extra = '', disabled = false): HTMLButtonElement => {
    const b = el('button', { type: 'button', class: `button${extra === '' ? '' : ` ${extra}`}` }, tt(key));
    b.disabled = disabled;
    b.addEventListener('click', onClick);
    return b;
  };

  const releasePictures = (): void => {
    for (const url of urls.values()) deps.revokeUrl(url);
    urls.clear();
    pending.clear();
  };

  /** The address of a stored picture (draft or published), fetched once through the operator route. */
  const pictureUrl = (photoId: string): Promise<string | undefined> => {
    const known = urls.get(photoId);
    if (known !== undefined) return Promise.resolve(known);
    let inFlight = pending.get(photoId);
    if (inFlight === undefined) {
      inFlight = api.photo(photoId).then((result) => {
        if (unauthorized(result.kind) || result.kind !== 'ok') return undefined;
        const url = deps.objectUrl(result.value);
        if (url !== undefined) urls.set(photoId, url);
        return url;
      });
      pending.set(photoId, inFlight);
      void inFlight.then(() => pending.delete(photoId));
    }
    return inFlight;
  };

  /** A picture element that fills in when the stored picture arrives, or says it could not be loaded. */
  const picture = (photoId: string, alt: string, cls: string): HTMLElement => {
    const holder = el('figure', { class: cls, 'data-photo': photoId });
    const ready = urls.get(photoId);
    if (ready !== undefined) {
      holder.append(el('img', { class: 'thumb tutorial-picture', src: ready, alt }));
      return holder;
    }
    const note = el('figcaption', { class: 'note' }, tt('loading'));
    holder.append(note);
    void pictureUrl(photoId).then((url) => {
      if (url === undefined) {
        note.textContent = tt('photoLoadError');
        return;
      }
      const img = el('img', { class: 'thumb tutorial-picture', src: url, alt });
      holder.replaceChildren(img);
    });
    return holder;
  };

  const show = (into: HTMLElement): void => {
    host = el('div', { class: 'tutorials-view' });
    into.replaceChildren(el('div', {}, status, host));
    route = { kind: 'list' };
    void openList();
  };

  async function openList(): Promise<void> {
    const mine = ++load;
    route = { kind: 'list' };
    method = undefined;
    say(tt('loading'));
    const result = await api.tutorials();
    if (mine !== load) return;
    if (unauthorized(result.kind)) return;
    if (result.kind !== 'ok') {
      say(tt(problemKey(result.kind === 'forbidden' ? 'forbidden' : result.kind === 'limited' ? 'limited' : 'other')), true);
      host?.replaceChildren();
      return;
    }
    say('');
    list = result.value;
    drawList();
  }

  async function openMethod(id: string, keepTyped = false): Promise<void> {
    const mine = ++load;
    route = { kind: 'method', id };
    if (!keepTyped) {
      typed = new Map();
      refusals = new Map();
    }
    confirming = undefined;
    discarding = false;
    withdrawing = undefined;
    stale = false;
    say(tt('loading'));
    const result = await api.tutorial(id);
    if (mine !== load) return;
    if (unauthorized(result.kind)) return;
    if (result.kind !== 'ok') {
      say(tt(problemKey(result.kind === 'forbidden' ? 'forbidden' : result.kind === 'limited' ? 'limited' : 'other')), true);
      return;
    }
    say('');
    method = result.value;
    drawMethod();
  }

  // ---- the list ----

  function drawList(): void {
    if (host === undefined || list === undefined) return;
    const data = list;
    const parts: Node[] = [el('h2', {}, tt('title'))];
    const totals = el('ul', { class: 'tutorial-totals' });
    totals.append(
      el('li', { 'data-total': 'photos' }, tt('totalPhotos', { a: data.totals.steps_with_photo, b: data.totals.steps })),
      el('li', { 'data-total': 'edited' }, tt('totalEdited', { a: data.totals.steps_text_edited, b: data.totals.steps })),
      el('li', { 'data-total': 'heroes' }, tt('totalHeroes', { a: data.totals.heroes, b: data.totals.methods })),
      el('li', { 'data-total': 'changes' }, tt('totalChanges', { a: data.totals.methods_with_changes })),
    );
    parts.push(totals);
    const cards = el('ul', { class: 'cards' });
    for (const m of data.methods) {
      const card = el('article', { class: 'card', 'data-method': m.method_id });
      card.append(el('h3', {}, methodName(m.method_id)));
      if (m.unpublished_changes) card.append(el('p', { class: 'badge unpublished', role: 'status' }, tt('unpublished')));
      const facts = el('dl', { class: 'facts' });
      const fact = (name: string, value: string): void => {
        facts.append(el('div', { class: 'fact' }, el('dt', {}, name), el('dd', {}, value)));
      };
      fact(tt('revision'), String(m.revision));
      fact(tt('hero'), m.hero_present ? tt('yes') : tt('no'));
      card.append(facts);
      const steps = el('ul', { class: 'step-status' });
      m.steps.forEach((s, i) => {
        steps.append(
          el(
            'li',
            { 'data-step': s.step_id, 'data-text-edited': String(s.text_edited), 'data-photo': String(s.photo_present) },
            `${String(i + 1)}. ${label(s.step_id)}: ${tt('textEdited')} ${s.text_edited ? tt('yes') : tt('no')}, ${tt('photo')} ${s.photo_present ? tt('yes') : tt('no')}`,
          ),
        );
      });
      card.append(el('details', {}, el('summary', {}, `${tt('statusSteps')} (${String(m.steps.length)})`), steps));
      card.append(button('open', () => void openMethod(m.method_id), 'primary open-method'));
      cards.append(el('li', {}, card));
    }
    parts.push(cards);
    host.replaceChildren(...parts);
  }

  // ---- the method ----

  /** The texts a step's fields hold: what was typed, else the shown (draft over published over seed) text. */
  function fieldsOf(stepId: string, fallback: Typed): Typed {
    return typed.get(stepId) ?? fallback;
  }

  const unsavedSteps = (m: TutorialMethod): string[] => {
    const shown = shownOf(m).steps;
    const out: string[] = [];
    for (const step of shown) {
      const t = typed.get(step.step_id);
      if (t !== undefined && (t.en !== step.text_en || t.de !== step.text_de)) out.push(step.step_id);
    }
    return out;
  };

  function problemSentence(p: PublishProblem, m: TutorialMethod): string {
    const n = (stepId: string): number => m.seed.findIndex((s) => s.step_id === stepId) + 1;
    switch (p.kind) {
      case 'no_draft':
        return tt('pbNoDraft');
      case 'no_change':
        return tt('pbNoChange');
      case 'stale':
        return tt('pbStale');
      case 'one_language_seed':
        return tt('pbOneLanguage', { a: n(p.stepId), b: p.seedLanguage === 'en' ? tt('langEn') : tt('langDe') });
      case 'text_refused':
        return tt('pbText', { a: n(p.stepId), b: [...p.problems.en, ...p.problems.de, ...p.problems.pair].map(reasonText).join(' ') });
    }
  }

  function drawMethod(): void {
    const m = method;
    if (host === undefined || m === undefined) return;
    const shown = shownOf(m);
    const base = baselineOf(m);
    const total = m.seed.length;
    const parts: Node[] = [];
    parts.push(
      button('back', () => {
        void openList();
      }, 'back'),
      el('h2', {}, methodName(m.method_id)),
    );
    if (m.draft !== undefined) parts.push(el('p', { class: 'badge unpublished' }, tt('unpublished')));
    parts.push(el('p', { class: 'note' }, `${tt('revision')}: ${String(revisionOf(m))}`));
    parts.push(el('p', { class: 'note reminder' }, tt('brandReminder')), el('p', { class: 'note' }, tt('hintLive')));
    if (stale) {
      parts.push(el('p', { role: 'alert', class: 'stale' }, tt('stale')), button('reload', () => void openMethod(m.method_id), 'reload'));
    }

    // Preview language toggle.
    const toggle = el('div', { class: 'kinds', role: 'group', 'aria-label': tt('previewLang') });
    for (const lang of ['en', 'de'] as const) {
      const b = el('button', { type: 'button', class: 'button', 'aria-pressed': String(previewLang === lang), 'data-lang': lang }, lang === 'en' ? tt('langEn') : tt('langDe'));
      b.addEventListener('click', () => {
        previewLang = lang;
        drawMethod();
      });
      toggle.append(b);
    }
    parts.push(toggle);

    // Hero picture.
    parts.push(heroArea(m, shown.heroPhotoId, base.heroPhotoId));

    const stepList = el('ol', { class: 'tutorial-steps' });
    shown.steps.forEach((step, index) => {
      const seed = m.seed[index];
      if (seed === undefined) return;
      stepList.append(stepCard(m, step, seed, index, total, shown.heroPhotoId, base.steps[index]?.photo_id));
    });
    parts.push(stepList);

    // Buttons.
    const unsaved = unsavedSteps(m);
    const problems = publishProblems(m);
    const actions = el('div', { class: 'shot-actions tutorial-actions' });
    actions.append(
      button('save', () => void saveDraft(), 'primary save-draft', busy || unsaved.length === 0),
      button('discard', () => {
        discarding = true;
        drawMethod();
      }, 'discard-draft', busy || (m.draft === undefined && unsaved.length === 0)),
      button('publish', () => void startPublish(), 'primary publish', busy || problems.length > 0 || unsaved.length > 0),
    );
    parts.push(actions);
    if (unsaved.length > 0) parts.push(el('p', { class: 'note unsaved', role: 'status' }, tt('unsavedFirst')));
    if (problems.length > 0) {
      const box = el('div', { class: 'publish-problems' }, el('p', {}, tt('publishBlocked')));
      const ul = el('ul', {});
      for (const p of problems) ul.append(el('li', { 'data-problem': p.kind }, problemSentence(p, m)));
      box.append(ul);
      parts.push(box);
    }
    if (discarding) {
      parts.push(
        el(
          'section',
          { class: 'card confirm', role: 'alertdialog', 'aria-label': tt('discardAsk') },
          el('p', {}, tt('discardAsk')),
          button('publishConfirm', () => void discardDraft(), 'primary confirm-yes', busy),
          button('cancel', () => {
            discarding = false;
            drawMethod();
          }, 'confirm-no'),
        ),
      );
    }
    if (withdrawing !== undefined) {
      const { dry } = withdrawing;
      const ask = dry.effect.to_revision === undefined ? tt('withdrawAsk') : tt('withdrawAskRevision', { a: dry.effect.to_revision });
      parts.push(
        el(
          'section',
          { class: 'card confirm withdraw-confirm', role: 'alertdialog', 'aria-label': ask, 'data-withdraw': withdrawing.photoId },
          el('p', { class: 'effect' }, tt('withdrawEffect', { a: dry.effect.photos_changed, b: dry.effect.heroes_changed })),
          el('p', {}, ask),
          button('withdrawConfirm', () => void confirmWithdraw(), 'primary danger confirm-yes', busy),
          button('cancel', () => {
            withdrawing = undefined;
            drawMethod();
          }, 'confirm-no'),
        ),
      );
    }
    if (confirming !== undefined) {
      const { dry } = confirming;
      parts.push(
        el(
          'section',
          { class: 'card confirm publish-confirm', role: 'alertdialog', 'aria-label': tt('publishAsk', { a: dry.effect.to_revision }) },
          el('p', { class: 'effect' }, tt('publishEffect', { a: dry.effect.items_affected, b: dry.effect.texts_changed, c: dry.effect.photos_changed, d: dry.effect.heroes_changed })),
          el('p', {}, tt('publishAsk', { a: dry.effect.to_revision })),
          button('publishConfirm', () => void confirmPublish(), 'primary confirm-yes', busy),
          button('cancel', () => {
            confirming = undefined;
            drawMethod();
          }, 'confirm-no'),
        ),
      );
    }
    host.replaceChildren(...parts);
  }

  /** Draws the card as the app shows it, from the texts in the fields. */
  function previewCard(m: TutorialMethod, stepId: string, index: number, total: number, safety: boolean, texts: Typed, photoId: string | undefined, heroId: string | undefined): HTMLElement {
    const card = el('div', { class: 'tutorial-preview', 'data-preview': stepId, role: 'group', 'aria-label': tt('previewTitle') });
    card.append(el('p', { class: 'note' }, tt('previewTitle')));
    // The first card shows the hero when the step has no photo of its own; the other cards draw a photo only when they have one.
    const shownPhoto = photoId ?? (index === 0 ? heroId : undefined);
    if (shownPhoto !== undefined) card.append(picture(shownPhoto, `${methodName(m.method_id)} ${String(index + 1)}`, 'preview-photo'));
    else if (index === 0) card.append(el('p', { class: 'note preview-photo placeholder' }, tt('previewHero')));
    card.append(el('p', { class: 'preview-text' }, previewLang === 'en' ? texts.en : texts.de));
    if (safety) card.append(el('p', { class: 'badge safety' }, tt('safetyMark')));
    card.append(el('p', { class: 'note' }, tt('stepOf', { a: index + 1, b: total })));
    return card;
  }

  function stepCard(
    m: TutorialMethod,
    step: { readonly step_id: string; readonly text_en: string; readonly text_de: string; readonly photo_id?: string | undefined },
    seed: { readonly step_id: string; readonly safety: boolean; readonly text_en: string; readonly text_de: string },
    index: number,
    total: number,
    heroId: string | undefined,
    publishedPhoto: string | undefined,
  ): HTMLElement {
    const id = step.step_id;
    const card = el('li', {}, el('article', { class: 'card tutorial-step', 'data-step': id }));
    const article = card.firstElementChild as HTMLElement;
    article.append(el('h3', {}, `${tt('stepOf', { a: index + 1, b: total })}: ${label(id)}`));
    if (seed.safety) article.append(el('p', { class: 'badge safety', 'data-safety': 'true' }, tt('safetyMark')), el('p', { class: 'note' }, tt('safetyStep')));

    const initial: Typed = fieldsOf(id, { en: step.text_en, de: step.text_de });
    const fields: Record<Lang, HTMLTextAreaElement> = {
      en: el('textarea', { id: `tut-${id}-en`, rows: '3', lang: 'en', spellcheck: 'true', enterkeyhint: 'done', 'data-lang': 'en' }),
      de: el('textarea', { id: `tut-${id}-de`, rows: '3', lang: 'de', spellcheck: 'true', enterkeyhint: 'done', 'data-lang': 'de' }),
    };
    fields.en.value = initial.en;
    fields.de.value = initial.de;
    const counters: Record<Lang, HTMLElement> = { en: el('p', { class: 'note counter-line', 'data-counter': 'en' }), de: el('p', { class: 'note counter-line', 'data-counter': 'de' }) };
    const hints: Record<Lang, HTMLElement> = { en: el('ul', { class: 'hints', 'data-hints': 'en' }), de: el('ul', { class: 'hints', 'data-hints': 'de' }) };
    const pairHints = el('ul', { class: 'hints', 'data-hints': 'pair' });
    const previewHolder = el('div', { class: 'preview-holder' });

    const current = (): Typed => ({ en: fields.en.value, de: fields.de.value });

    const refresh = (): void => {
      const texts = current();
      const problems = checkStep(m.method_id, seed.safety, texts.en, texts.de);
      for (const lang of ['en', 'de'] as const) {
        const length = lengthOf(texts[lang]);
        counters[lang].textContent = tt('counter', { a: length, b: MAX_LENGTH });
        counters[lang].setAttribute('data-over', String(length > MAX_LENGTH));
        const refused = refusals.get(id)?.[lang] ?? [];
        const ids = [...new Set([...problems[lang], ...refused])];
        hints[lang].replaceChildren(...ids.map((r) => el('li', { 'data-reason': r }, reasonText(r))));
        fields[lang].setAttribute('aria-invalid', String(ids.length > 0));
        fields[lang].setAttribute('aria-describedby', `tut-${id}-${lang}-hints`);
        hints[lang].id = `tut-${id}-${lang}-hints`;
      }
      const pair = [...new Set([...problems.pair, ...(refusals.get(id)?.pair ?? [])])];
      const lines = pair.map((r) => el('li', { 'data-reason': r }, reasonText(r)));
      if (seedInOneLanguage(seed.text_en, seed.text_de, texts.en, texts.de) !== undefined) lines.push(el('li', { 'data-reason': 'one_language_seed' }, tt('oneLanguageHint')));
      pairHints.replaceChildren(...lines);
      previewHolder.replaceChildren(previewCard(m, id, index, total, seed.safety, texts, step.photo_id, heroId));
    };

    for (const lang of ['en', 'de'] as const) {
      fields[lang].addEventListener('input', () => {
        typed.set(id, current());
        refusals.delete(id);
        refresh();
        syncButtons();
      });
      // One line only: Enter ends the edit instead of adding a line break.
      fields[lang].addEventListener('keydown', (event) => {
        if (event.key === 'Enter') event.preventDefault();
      });
      article.append(
        el('label', { for: `tut-${id}-${lang}` }, lang === 'en' ? tt('langEn') : tt('langDe')),
        fields[lang],
        counters[lang],
        hints[lang],
      );
    }
    article.append(pairHints);
    article.append(
      button('reset', () => {
        fields.en.value = seed.text_en;
        fields.de.value = seed.text_de;
        typed.set(id, current());
        refusals.delete(id);
        refresh();
        syncButtons();
      }, 'reset-step', busy),
    );
    article.append(previewHolder);
    article.append(photoArea(id, step.photo_id, publishedPhoto));
    refresh();
    return card;
  }

  /** Save, Discard and Publish follow what was typed, without drawing the fields again. */
  function syncButtons(): void {
    const m = method;
    if (host === undefined || m === undefined) return;
    const unsaved = unsavedSteps(m).length;
    const problems = publishProblems(m).length;
    const save = host.querySelector<HTMLButtonElement>('.save-draft');
    const publish = host.querySelector<HTMLButtonElement>('.publish');
    const discard = host.querySelector<HTMLButtonElement>('.discard-draft');
    if (save !== null) save.disabled = busy || unsaved === 0;
    if (publish !== null) publish.disabled = busy || problems > 0 || unsaved > 0;
    if (discard !== null) discard.disabled = busy || (m.draft === undefined && unsaved === 0);
    const note = host.querySelector('.unsaved');
    if (unsaved > 0 && note === null) {
      host.querySelector('.tutorial-actions')?.after(el('p', { class: 'note unsaved', role: 'status' }, tt('unsavedFirst')));
    } else if (unsaved === 0 && note !== null) {
      note.remove();
    }
  }

  // ---- photos ----

  const fileInput = (onFile: (file: File) => void): HTMLInputElement => {
    // The camera or the library, the browser asks; no live stream (ADR 0088 point 3).
    const input = el('input', { type: 'file', accept: 'image/*', hidden: '', 'aria-hidden': 'true', tabindex: '-1' });
    input.addEventListener('change', () => {
      const file = input.files?.[0];
      input.value = '';
      if (file !== undefined) onFile(file);
    });
    return input;
  };

  function area(kind: 'step' | 'hero', stepId: string | undefined, photoId: string | undefined, publishedId: string | undefined): HTMLElement {
    const m = method;
    const box = el('div', { class: `photo-area ${kind}-photo`, 'data-photo-area': stepId ?? 'hero' });
    box.append(el('h4', {}, kind === 'hero' ? tt('heroArea') : tt('photoArea')));
    const inDraft = photoId !== publishedId && m?.draft !== undefined;
    if (kind === 'hero') {
      box.append(el('p', { class: 'photo-status', 'data-has-photo': String(photoId !== undefined) }, photoId === undefined ? tt('heroPlaceholder') : `${tt('heroOwn')}${inDraft ? `, ${tt('inDraft')}` : ''}`));
    } else {
      box.append(el('p', { class: 'photo-status', 'data-has-photo': String(photoId !== undefined) }, `${photoId === undefined ? tt('photoNo') : tt('photoYes')}${inDraft ? `, ${tt('inDraft')}` : ''}`));
    }
    if (photoId !== undefined) box.append(picture(photoId, kind === 'hero' ? tt('heroArea') : tt('photoArea'), 'stored-photo'));
    const input = fileInput((file) => void upload(file, stepId));
    box.append(
      el('p', { class: 'note reminder' }, tt('photoReminder')),
      button(photoId === undefined ? 'choose' : 'replace', () => input.click(), 'choose-photo', busy),
    );
    if (photoId !== undefined) {
      box.append(button(kind === 'hero' ? 'removeHero' : 'remove', () => void removePhoto(stepId), 'remove-photo', busy));
    }
    // The published picture of this place can be taken down at once, whatever the draft holds (M10-T26a).
    if (publishedId !== undefined) {
      box.append(el('p', { class: 'note withdraw-hint' }, tt('withdrawHint')), button('withdraw', () => void startWithdraw(publishedId), 'danger withdraw-picture', busy));
    }
    box.append(input);
    return box;
  }

  const photoArea = (stepId: string, photoId: string | undefined, publishedId: string | undefined): HTMLElement => area('step', stepId, photoId, publishedId);
  const heroArea = (m: TutorialMethod, photoId: string | undefined, publishedId: string | undefined): HTMLElement => area('hero', undefined, photoId, publishedId);

  async function upload(file: Blob, stepId: string | undefined): Promise<void> {
    const m = method;
    if (m === undefined || busy) return;
    busy = true;
    syncButtons();
    say(tt('photoWorking'));
    try {
      const prepared = await prepareTutorialPhoto(file, deps.encode);
      if (prepared === undefined) return say(tt('photoUnreadable'), true);
      const target = await api.createTutorialPhotoTarget(m.method_id, stepId);
      if (unauthorized(target.kind)) return;
      if (target.kind !== 'ok') return say(tt('photoTarget'), true);
      if (!(await api.uploadToTarget(target.value, prepared))) return say(tt('photoUpload'), true);
      const done = await api.completeTutorialPhoto(m.method_id, target.value.photo_id);
      if (unauthorized(done.kind)) return;
      if (done.kind !== 'ok') return say(tt('photoComplete'), true);
      method = done.value;
      say(tt('photoDone'));
    } finally {
      busy = false;
      if (route.kind === 'method' && method !== undefined) drawMethod();
    }
  }

  async function removePhoto(stepId: string | undefined): Promise<void> {
    const m = method;
    if (m === undefined || busy) return;
    busy = true;
    syncButtons();
    try {
      const result = await (stepId === undefined ? api.removeTutorialHeroPhoto(m.method_id) : api.removeTutorialStepPhoto(m.method_id, stepId));
      if (unauthorized(result.kind)) return;
      if (result.kind !== 'ok') return say(tt('photoRemoveError'), true);
      method = result.value;
      say(tt('photoRemoved'));
    } finally {
      busy = false;
      if (route.kind === 'method' && method !== undefined) drawMethod();
    }
  }

  // ---- save, discard, publish ----

  /** What a failed write says; true when the write is over (a stale draft, a sign-in). */
  function writeFailed(result: Exclude<WriteResult<unknown>, { readonly kind: 'ok' }>): boolean {
    if (unauthorized(result.kind)) return true;
    if (result.kind === 'conflict') {
      stale = true;
      say(tt('stale'), true);
      return true;
    }
    return false;
  }

  async function saveDraft(): Promise<void> {
    let m = method;
    if (m === undefined || busy) return;
    busy = true;
    syncButtons();
    say(tt('saving'));
    try {
      for (const stepId of unsavedSteps(m)) {
        const t = typed.get(stepId);
        if (t === undefined) continue;
        const result: WriteResult<TutorialMethod> = await api.saveTutorialStep(m.method_id, stepId, revisionOf(m), t.en, t.de);
        if (result.kind === 'ok') {
          m = result.value;
          method = m;
          typed.delete(stepId);
          refusals.delete(stepId);
          continue;
        }
        if (result.kind === 'refused') {
          refusals.set(stepId, result.value);
          say(tt('textsRefused', { a: m.seed.findIndex((s) => s.step_id === stepId) + 1 }), true);
          return;
        }
        if (writeFailed(result)) return;
        say(tt('saveError'), true);
        return;
      }
      say(tt('saved'));
    } finally {
      busy = false;
      if (route.kind === 'method' && method !== undefined) drawMethod();
    }
  }

  async function discardDraft(): Promise<void> {
    const m = method;
    if (m === undefined || busy) return;
    busy = true;
    discarding = false;
    try {
      const result = await api.discardTutorialDraft(m.method_id);
      if (result.kind !== 'ok') {
        if (!writeFailed(result)) say(tt('saveError'), true);
        return;
      }
      method = result.value;
      typed = new Map();
      refusals = new Map();
      say(tt('discarded'));
    } finally {
      busy = false;
      if (route.kind === 'method' && method !== undefined) drawMethod();
    }
  }

  async function startPublish(): Promise<void> {
    const m = method;
    if (m === undefined || busy || publishProblems(m).length > 0 || unsavedSteps(m).length > 0) return;
    withdrawing = undefined;
    busy = true;
    syncButtons();
    say(tt('publishChecking'));
    try {
      const revision = revisionOf(m);
      const dry = await api.publishTutorialDryRun(m.method_id, revision);
      if (dry.kind !== 'ok') {
        // A 409 here is the server's rule (nothing to publish, the shipped text in one language only, ...), not a stale method.
        if (dry.kind === 'conflict') say(tt('publishRefused'), true);
        else if (!writeFailed(dry)) say(tt('saveError'), true);
        return;
      }
      say('');
      confirming = { dry: dry.value, revision };
    } finally {
      busy = false;
      if (route.kind === 'method' && method !== undefined) drawMethod();
    }
  }

  async function confirmPublish(): Promise<void> {
    const m = method;
    const pendingConfirm = confirming;
    if (m === undefined || pendingConfirm === undefined || busy) return;
    busy = true;
    confirming = undefined;
    try {
      const result = await api.publishTutorial(m.method_id, pendingConfirm.revision, pendingConfirm.dry.confirmation_id);
      if (result.kind === 'ok') {
        say(tt('published'));
        const fresh = await api.tutorial(m.method_id);
        if (fresh.kind === 'ok') method = fresh.value;
        else unauthorized(fresh.kind);
        return;
      }
      if (unauthorized(result.kind)) return;
      say(result.kind === 'conflict' ? tt('publishRefused') : tt('saveError'), true);
    } finally {
      busy = false;
      if (route.kind === 'method' && method !== undefined) drawMethod();
    }
  }

  // ---- withdrawing a published picture (M10-T26a) ----

  async function startWithdraw(photoId: string): Promise<void> {
    const m = method;
    if (m === undefined || busy) return;
    busy = true;
    confirming = undefined;
    discarding = false;
    syncButtons();
    say(tt('withdrawChecking'));
    try {
      const revision = revisionOf(m);
      const dry = await api.withdrawTutorialPictureDryRun(m.method_id, photoId, revision);
      if (dry.kind === 'ok') {
        say('');
        withdrawing = { photoId, dry: dry.value, revision };
        return;
      }
      if (unauthorized(dry.kind)) return;
      if (dry.kind === 'notfound') say(tt('withdrawGone'), true);
      else if (!writeFailed(dry)) say(tt('withdrawError'), true);
    } finally {
      busy = false;
      if (route.kind === 'method' && method !== undefined) drawMethod();
    }
  }

  async function confirmWithdraw(): Promise<void> {
    const m = method;
    const pendingWithdraw = withdrawing;
    if (m === undefined || pendingWithdraw === undefined || busy) return;
    busy = true;
    withdrawing = undefined;
    try {
      const result = await api.withdrawTutorialPicture(m.method_id, pendingWithdraw.photoId, pendingWithdraw.revision, pendingWithdraw.dry.confirmation_id);
      if (result.kind === 'ok') {
        say(tt('withdrawn'));
        const fresh = await api.tutorial(m.method_id);
        if (fresh.kind === 'ok') method = fresh.value;
        else unauthorized(fresh.kind);
        return;
      }
      if (unauthorized(result.kind)) return;
      if (result.kind === 'notfound') say(tt('withdrawGone'), true);
      else if (!writeFailed(result)) say(tt('withdrawError'), true);
    } finally {
      busy = false;
      if (route.kind === 'method' && method !== undefined) drawMethod();
    }
  }

  return {
    show,
    dispose(): void {
      load++;
      host = undefined;
      releasePictures();
    },
  };
}
