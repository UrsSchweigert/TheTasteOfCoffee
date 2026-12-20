// One step of a method: the two text fields (English and German) with the live counter and the shared checker's hints, the
// preview as the app shows the card, and the step's photo area (M10-T19 and M10-T20). The typed texts are the operator's (seventh
// exception to invariant 1); every text is put on the page as a field value or with textContent, never as markup.
import type { TutorialMethod } from '../../api.ts';
import { el } from '../../dom.ts';
import { label } from '../../labels.ts';
import { seedInOneLanguage } from '../../tutorials/model.ts';
import { MAX_LENGTH, checkStep, lengthOf } from '../../tutorials/rules.ts';
import { reasonText, tt } from '../../tutorials/strings.ts';
import { photoArea } from './photos.ts';
import { button, methodName, picture } from './state.ts';
import type { Ctx, Lang, Typed } from './state.ts';

const LANGS: readonly Lang[] = ['en', 'de'];

/** Draws the card as the app shows it, from the texts in the fields. */
function previewCard(ctx: Ctx, m: TutorialMethod, stepId: string, index: number, total: number, safety: boolean, texts: Typed, photoId: string | undefined, heroId: string | undefined): HTMLElement {
  const card = el('div', { class: 'tutorial-preview', 'data-preview': stepId, role: 'group', 'aria-label': tt('previewTitle') });
  card.append(el('p', { class: 'note' }, tt('previewTitle')));
  // The first card shows the hero when the step has no photo of its own; the other cards draw a photo only when they have one.
  const shownPhoto = photoId ?? (index === 0 ? heroId : undefined);
  if (shownPhoto !== undefined) card.append(picture(ctx, shownPhoto, `${methodName(m.method_id)} ${String(index + 1)}`, 'preview-photo'));
  else if (index === 0) card.append(el('p', { class: 'note preview-photo placeholder' }, tt('previewHero')));
  card.append(el('p', { class: 'preview-text' }, ctx.s.previewLang === 'en' ? texts.en : texts.de));
  if (safety) card.append(el('p', { class: 'badge safety' }, tt('safetyMark')));
  card.append(el('p', { class: 'note' }, tt('stepOf', { a: index + 1, b: total })));
  return card;
}

export interface StepShown {
  readonly step_id: string;
  readonly text_en: string;
  readonly text_de: string;
  readonly photo_id?: string | undefined;
}

export interface StepSeed {
  readonly step_id: string;
  readonly safety: boolean;
  readonly text_en: string;
  readonly text_de: string;
}

export function stepCard(ctx: Ctx, m: TutorialMethod, step: StepShown, seed: StepSeed, index: number, total: number, heroId: string | undefined, publishedPhoto: string | undefined): HTMLElement {
  const { s } = ctx;
  const id = step.step_id;
  const card = el('li', {}, el('article', { class: 'card tutorial-step', 'data-step': id }));
  const article = card.firstElementChild as HTMLElement;
  article.append(el('h3', {}, `${tt('stepOf', { a: index + 1, b: total })}: ${label(id)}`));
  if (seed.safety) article.append(el('p', { class: 'badge safety', 'data-safety': 'true' }, tt('safetyMark')), el('p', { class: 'note' }, tt('safetyStep')));

  // What the fields hold: what was typed, else the shown (draft over published over seed) text.
  const initial: Typed = s.typed.get(id) ?? { en: step.text_en, de: step.text_de };
  const fields: Record<Lang, HTMLTextAreaElement> = { en: ctx.textArea(id, 'en'), de: ctx.textArea(id, 'de') };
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
    for (const lang of LANGS) {
      const length = lengthOf(texts[lang]);
      counters[lang].textContent = tt('counter', { a: length, b: MAX_LENGTH });
      counters[lang].setAttribute('data-over', String(length > MAX_LENGTH));
      const refused = s.refusals.get(id)?.[lang] ?? [];
      const ids = [...new Set([...problems[lang], ...refused])];
      hints[lang].replaceChildren(...ids.map((r) => el('li', { 'data-reason': r }, reasonText(r))));
      fields[lang].setAttribute('aria-invalid', String(ids.length > 0));
      fields[lang].setAttribute('aria-describedby', `tut-${id}-${lang}-hints`);
      hints[lang].id = `tut-${id}-${lang}-hints`;
    }
    const pair = [...new Set([...problems.pair, ...(s.refusals.get(id)?.pair ?? [])])];
    const lines = pair.map((r) => el('li', { 'data-reason': r }, reasonText(r)));
    if (seedInOneLanguage(seed.text_en, seed.text_de, texts.en, texts.de) !== undefined) lines.push(el('li', { 'data-reason': 'one_language_seed' }, tt('oneLanguageHint')));
    pairHints.replaceChildren(...lines);
    previewHolder.replaceChildren(previewCard(ctx, m, id, index, total, seed.safety, texts, step.photo_id, heroId));
  };

  for (const lang of LANGS) {
    fields[lang].addEventListener('input', () => {
      s.typed.set(id, current());
      s.refusals.delete(id);
      refresh();
      ctx.render.syncButtons();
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
      s.typed.set(id, current());
      s.refusals.delete(id);
      refresh();
      ctx.render.syncButtons();
    }, 'reset-step', s.busy),
  );
  article.append(previewHolder);
  article.append(photoArea(ctx, id, step.photo_id, publishedPhoto));
  refresh();
  return card;
}
