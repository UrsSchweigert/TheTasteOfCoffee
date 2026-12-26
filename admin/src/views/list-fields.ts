// The only typed inputs of the Lists view: a list's title and its one-line blurb, operator text
// (ADR 0084; contract `ListTitle` and `ListBlurb`). No app user types them.
import { LIST_BLURB_MAX, LIST_TITLE_MAX } from '../api.ts';
import { el } from '../dom.ts';
import { typedText } from './coffee-form.ts';

export interface ListFields {
  readonly nodes: readonly HTMLElement[];
  /** Both as the server stores them; undefined when one is empty, too long or has a control character. */
  readonly read: () => { readonly title: string; readonly blurb: string } | undefined;
}

export function listFields(titles: { readonly title: string; readonly blurb: string }, stored?: { readonly title: string; readonly blurb: string }): ListFields {
  const title = el('input', { type: 'text', name: 'title', autocomplete: 'off' });
  const blurb = el('input', { type: 'text', name: 'blurb', autocomplete: 'off' });
  title.value = stored?.title ?? '';
  blurb.value = stored?.blurb ?? '';
  return {
    nodes: [el('label', { class: 'coffee-field' }, el('span', {}, titles.title), title), el('label', { class: 'coffee-field' }, el('span', {}, titles.blurb), blurb)],
    read: () => {
      const first = typedText(title.value, LIST_TITLE_MAX);
      const second = typedText(blurb.value, LIST_BLURB_MAX);
      return first === undefined || second === undefined ? undefined : { title: first, blurb: second };
    },
  };
}
