// The list screen of the Tutorials view: the totals and one card per method with the status of every step (M10-T19).
import { el } from '../../dom.ts';
import { label } from '../../labels.ts';
import { tt } from '../../tutorials/strings.ts';
import { button, methodName } from './state.ts';
import type { Ctx } from './state.ts';

export function drawList(ctx: Ctx): void {
  const { host, list } = ctx.s;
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
    card.append(button('open', () => void ctx.actions.openMethod(m.method_id), 'primary open-method'));
    cards.append(el('li', {}, card));
  }
  parts.push(cards);
  host.replaceChildren(...parts);
}
