// The Tutorials view (ADR 0092 point 6, M10-T19 and M10-T20): the 13 methods with the status of every step; one method
// with a text field per language and step, the shared checker's hints live, a preview as the app shows the card, photos
// and the hero picture, Save draft, Discard draft and Publish (after a dry run), and the withdrawal of a published picture
// at once (M10-T26a, after a dry run and a confirmation; closed choices only). The typed text fields are the operator's
// (seventh exception to invariant 1). Every text is put on the page with textContent or as a field value, never as
// markup, and nothing is kept in localStorage or IndexedDB.
import { el } from '../dom.ts';
import { createActions } from './tutorials/actions.ts';
import { drawList } from './tutorials/list.ts';
import { drawMethod } from './tutorials/method.ts';
import { methodName, newState, releasePictures } from './tutorials/state.ts';
import type { Ctx, Lang, TutorialsView, TutorialsViewDeps } from './tutorials/state.ts';
import { syncButtons } from './tutorials/sync.ts';

export { methodName };
export type { TutorialsView, TutorialsViewDeps };

/**
 * The one typed control of the page: a field for one step text, one language, one line (Enter ends the edit). Made here and nowhere
 * else, so the guard of built-page.test.ts that names this file stays exact. The step module takes it through the context.
 */
const textArea = (id: string, lang: Lang): HTMLTextAreaElement =>
  el('textarea', { id: `tut-${id}-${lang}`, rows: '3', lang, spellcheck: 'true', enterkeyhint: 'done', 'data-lang': lang });

export function createTutorialsView(deps: TutorialsViewDeps): TutorialsView {
  const s = newState();
  const ctx: Ctx = {
    deps,
    s,
    textArea,
    render: { drawList: () => drawList(ctx), drawMethod: () => drawMethod(ctx), syncButtons: () => syncButtons(ctx) },
    actions: createActions(() => ctx),
  };
  return {
    show(into: HTMLElement): void {
      s.host = el('div', { class: 'tutorials-view' });
      into.replaceChildren(el('div', {}, s.status, s.host));
      s.route = { kind: 'list' };
      void ctx.actions.openList();
    },
    dispose(): void {
      s.load++;
      s.host = undefined;
      releasePictures(ctx);
    },
  };
}
