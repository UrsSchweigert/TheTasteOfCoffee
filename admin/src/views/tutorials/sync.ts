// What follows from the texts typed and not saved: which steps are unsaved, and the state of Save, Discard and Publish, kept up to
// date while the operator types without drawing the fields again.
import type { TutorialMethod } from '../../api.ts';
import { el } from '../../dom.ts';
import { publishProblems, shownOf } from '../../tutorials/model.ts';
import { tt } from '../../tutorials/strings.ts';
import type { Ctx } from './state.ts';

export function unsavedSteps(ctx: Ctx, m: TutorialMethod): string[] {
  const shown = shownOf(m).steps;
  const out: string[] = [];
  for (const step of shown) {
    const t = ctx.s.typed.get(step.step_id);
    if (t !== undefined && (t.en !== step.text_en || t.de !== step.text_de)) out.push(step.step_id);
  }
  return out;
}

/** Save, Discard and Publish follow what was typed, without drawing the fields again. */
export function syncButtons(ctx: Ctx): void {
  const { host, method, busy } = ctx.s;
  const m = method;
  if (host === undefined || m === undefined) return;
  const unsaved = unsavedSteps(ctx, m).length;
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
