// A read-only list of cards with the server's cursor: the part the T40d views share. A newer
// load wins over an older one (a filter change while a page is on its way), 401 ends the session,
// and an empty or failed answer says so in words. Nothing here is typed.
import type { Page, ReadResult } from '../api.ts';
import { el } from '../dom.ts';
import { label } from '../labels.ts';
import { problemText } from './health.ts';

export interface PagedOptions<T> {
  readonly title: string;
  readonly note: string;
  readonly empty: string;
  /** Selects and other closed controls shown above the list. */
  readonly controls?: readonly HTMLElement[];
  readonly fetch: (cursor: string | undefined) => Promise<ReadResult<Page<T>>>;
  readonly card: (item: T) => HTMLElement;
  readonly onUnauthorized: () => void;
}

export interface Paged {
  /** Loads the first page again (after a filter changed). */
  readonly reload: () => void;
}

export function showPaged<T>(into: HTMLElement, options: PagedOptions<T>): Paged {
  let cursor: string | undefined;
  let load = 0;
  const list = el('ul', { class: 'cards' });
  const status = el('p', { class: 'note', role: 'status' });
  const more = el('button', { type: 'button', class: 'button', hidden: '' }, 'Load more');

  const fetchPage = async (append: boolean): Promise<void> => {
    const mine = ++load;
    status.setAttribute('role', 'status');
    status.textContent = 'Loading';
    more.hidden = true;
    const result = await options.fetch(append ? cursor : undefined);
    if (mine !== load) return;
    if (result.kind === 'unauthorized') {
      options.onUnauthorized();
      return;
    }
    if (result.kind !== 'ok') {
      status.setAttribute('role', 'alert');
      status.textContent = problemText(result);
      return;
    }
    if (!append) list.replaceChildren();
    for (const item of result.value.items) list.append(options.card(item));
    cursor = result.value.next_cursor;
    more.hidden = cursor === undefined;
    status.textContent = list.children.length === 0 ? options.empty : '';
  };

  more.addEventListener('click', () => void fetchPage(true));
  into.replaceChildren(
    el('h2', {}, options.title),
    el('p', { class: 'note' }, options.note),
    ...(options.controls === undefined || options.controls.length === 0 ? [] : [el('form', { class: 'filters', 'aria-label': 'Filters' }, ...options.controls)]),
    list,
    status,
    more,
  );
  void fetchPage(false);
  return { reload: () => void fetchPage(false) };
}

/** One labelled line of a card. The value is set as text. */
export function fact(name: string, value: string): HTMLElement {
  return el('div', { class: 'fact' }, el('dt', {}, name), el('dd', {}, value));
}

/** A select of a closed list: the first option is "any" (empty value), the rest are ids shown as labels. */
export function closedSelect(name: string, any: string, ids: readonly string[], onChange: (value: string) => void, text: (id: string) => string = label): HTMLSelectElement {
  const select = el('select', { name, 'aria-label': name }, el('option', { value: '' }, any));
  for (const id of ids) select.append(el('option', { value: id }, text(id)));
  select.addEventListener('change', () => {
    onChange(select.value);
  });
  return select;
}
