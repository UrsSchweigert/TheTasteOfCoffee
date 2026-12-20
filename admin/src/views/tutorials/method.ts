// The method screen of the Tutorials view: the title, the revision, the preview language, the hero area, every step, the
// Save / Discard / Publish buttons with the reasons a publish is not possible, and the confirmations (discard, withdraw, publish).
import type { TutorialMethod } from '../../api.ts';
import { el } from '../../dom.ts';
import { baselineOf, publishProblems, revisionOf, shownOf } from '../../tutorials/model.ts';
import type { PublishProblem } from '../../tutorials/model.ts';
import { reasonText, tt } from '../../tutorials/strings.ts';
import { heroArea } from './photos.ts';
import { button, methodName } from './state.ts';
import type { Ctx } from './state.ts';
import { stepCard } from './step.ts';
import { unsavedSteps } from './sync.ts';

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

/** The header: back, title, the unpublished badge, the revision, the reminders, the stale notice and the preview language toggle. */
function header(ctx: Ctx, m: TutorialMethod): Node[] {
  const { s } = ctx;
  const parts: Node[] = [];
  parts.push(
    button('back', () => {
      void ctx.actions.openList();
    }, 'back'),
    el('h2', {}, methodName(m.method_id)),
  );
  if (m.draft !== undefined) parts.push(el('p', { class: 'badge unpublished' }, tt('unpublished')));
  parts.push(el('p', { class: 'note' }, `${tt('revision')}: ${String(revisionOf(m))}`));
  parts.push(el('p', { class: 'note reminder' }, tt('brandReminder')), el('p', { class: 'note' }, tt('hintLive')));
  if (s.stale) {
    parts.push(el('p', { role: 'alert', class: 'stale' }, tt('stale')), button('reload', () => void ctx.actions.openMethod(m.method_id), 'reload'));
  }

  // Preview language toggle.
  const toggle = el('div', { class: 'kinds', role: 'group', 'aria-label': tt('previewLang') });
  for (const lang of ['en', 'de'] as const) {
    const b = el('button', { type: 'button', class: 'button', 'aria-pressed': String(s.previewLang === lang), 'data-lang': lang }, lang === 'en' ? tt('langEn') : tt('langDe'));
    b.addEventListener('click', () => {
      s.previewLang = lang;
      ctx.render.drawMethod();
    });
    toggle.append(b);
  }
  parts.push(toggle);
  return parts;
}

/** The Save, Discard and Publish buttons, the unsaved notice and the reasons a publish is blocked. */
function actionBar(ctx: Ctx, m: TutorialMethod): Node[] {
  const { s } = ctx;
  const parts: Node[] = [];
  const unsaved = unsavedSteps(ctx, m);
  const problems = publishProblems(m);
  const actions = el('div', { class: 'shot-actions tutorial-actions' });
  actions.append(
    button('save', () => void ctx.actions.saveDraft(), 'primary save-draft', s.busy || unsaved.length === 0),
    button('discard', () => {
      s.discarding = true;
      ctx.render.drawMethod();
    }, 'discard-draft', s.busy || (m.draft === undefined && unsaved.length === 0)),
    button('publish', () => void ctx.actions.startPublish(), 'primary publish', s.busy || problems.length > 0 || unsaved.length > 0),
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
  return parts;
}

/** The questions the operator answers with Yes or Cancel: discard the draft, withdraw a picture, publish. */
function confirmations(ctx: Ctx): Node[] {
  const { s } = ctx;
  const parts: Node[] = [];
  if (s.discarding) {
    parts.push(
      el(
        'section',
        { class: 'card confirm', role: 'alertdialog', 'aria-label': tt('discardAsk') },
        el('p', {}, tt('discardAsk')),
        button('publishConfirm', () => void ctx.actions.discardDraft(), 'primary confirm-yes', s.busy),
        button('cancel', () => {
          s.discarding = false;
          ctx.render.drawMethod();
        }, 'confirm-no'),
      ),
    );
  }
  if (s.withdrawing !== undefined) {
    const { dry } = s.withdrawing;
    const ask = dry.effect.to_revision === undefined ? tt('withdrawAsk') : tt('withdrawAskRevision', { a: dry.effect.to_revision });
    parts.push(
      el(
        'section',
        { class: 'card confirm withdraw-confirm', role: 'alertdialog', 'aria-label': ask, 'data-withdraw': s.withdrawing.photoId },
        el('p', { class: 'effect' }, tt('withdrawEffect', { a: dry.effect.photos_changed, b: dry.effect.heroes_changed })),
        el('p', {}, ask),
        button('withdrawConfirm', () => void ctx.actions.confirmWithdraw(), 'primary danger confirm-yes', s.busy),
        button('cancel', () => {
          s.withdrawing = undefined;
          ctx.render.drawMethod();
        }, 'confirm-no'),
      ),
    );
  }
  if (s.confirming !== undefined) {
    const { dry } = s.confirming;
    parts.push(
      el(
        'section',
        { class: 'card confirm publish-confirm', role: 'alertdialog', 'aria-label': tt('publishAsk', { a: dry.effect.to_revision }) },
        el('p', { class: 'effect' }, tt('publishEffect', { a: dry.effect.items_affected, b: dry.effect.texts_changed, c: dry.effect.photos_changed, d: dry.effect.heroes_changed })),
        el('p', {}, tt('publishAsk', { a: dry.effect.to_revision })),
        button('publishConfirm', () => void ctx.actions.confirmPublish(), 'primary confirm-yes', s.busy),
        button('cancel', () => {
          s.confirming = undefined;
          ctx.render.drawMethod();
        }, 'confirm-no'),
      ),
    );
  }
  return parts;
}

export function drawMethod(ctx: Ctx): void {
  const { host, method: m } = ctx.s;
  if (host === undefined || m === undefined) return;
  const shown = shownOf(m);
  const base = baselineOf(m);
  const total = m.seed.length;
  const parts: Node[] = header(ctx, m);

  // Hero picture.
  parts.push(heroArea(ctx, shown.heroPhotoId, base.heroPhotoId));

  const stepList = el('ol', { class: 'tutorial-steps' });
  shown.steps.forEach((step, index) => {
    const seed = m.seed[index];
    if (seed === undefined) return;
    stepList.append(stepCard(ctx, m, step, seed, index, total, shown.heroPhotoId, base.steps[index]?.photo_id));
  });
  parts.push(stepList);
  parts.push(...actionBar(ctx, m), ...confirmations(ctx));
  host.replaceChildren(...parts);
}
