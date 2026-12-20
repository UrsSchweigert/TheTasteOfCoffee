// The Highlight pool (GET /admin/highlight_pool, PUT /admin/highlight_pool/{coffee_id}, ADR 0095):
// one card per flagged coffee, filtered with buttons (quality) and a select (countries taken
// from the answers, named in the page's language from their codes; the filter sends the id), paged with the server's cursor. Good and Poor set the operator's override.
import type { AdminApi, HighlightFilter, HighlightItem, HighlightQuality } from '../api.ts';
import { el } from '../dom.ts';
import { formatTime, label, language } from '../labels.ts';
import { problemText } from './health.ts';

const QUALITY_FILTERS: readonly { readonly value: HighlightQuality | undefined; readonly name: string }[] = [
  { value: undefined, name: 'All' },
  { value: 'good', name: 'Good' },
  { value: 'poor', name: 'Poor' },
];

/** The country's name in the page's language, from its code; the id only when no name can be built. */
export function countryName(item: { readonly country_id?: string; readonly country_code?: string }): string | undefined {
  if (item.country_id === undefined) return undefined;
  if (item.country_code === undefined) return item.country_id;
  try {
    return new Intl.DisplayNames([language()], { type: 'region' }).of(item.country_code.toUpperCase()) ?? item.country_id;
  } catch {
    return item.country_id;
  }
}

type SetQuality = (coffeeId: string, quality: HighlightQuality) => void;

export function renderHighlight(item: HighlightItem, onSet: SetQuality): HTMLElement {
  const facts = el('dl', { class: 'facts' });
  const add = (name: string, value: string): void => {
    facts.append(el('div', { class: 'fact' }, el('dt', {}, name), el('dd', {}, value)));
  };
  add('Country', countryName(item) ?? 'Unknown');
  add('Quality', label(item.quality));
  add('Source', label(item.source));
  add('Set', formatTime(item.set_at));
  const good = el('button', { type: 'button', class: 'button', 'aria-pressed': String(item.quality === 'good') }, 'Good');
  const poor = el('button', { type: 'button', class: 'button', 'aria-pressed': String(item.quality === 'poor') }, 'Poor');
  good.addEventListener('click', () => onSet(item.catalogue_coffee_id, 'good'));
  poor.addEventListener('click', () => onSet(item.catalogue_coffee_id, 'poor'));
  return el(
    'li',
    { 'data-coffee': item.catalogue_coffee_id },
    el(
      'article',
      { class: 'card', 'data-quality': item.quality },
      el('h3', {}, item.name ?? item.catalogue_coffee_id),
      facts,
      el('div', { class: 'shot-actions' }, good, poor),
    ),
  );
}

export function showHighlight(api: AdminApi, into: HTMLElement, onUnauthorized: () => void): void {
  let quality: HighlightQuality | undefined;
  let countryId: string | undefined;
  let cursor: string | undefined;
  let load = 0;
  let save = 0;
  let loading = false;
  const countries = new Map<string, string>();
  const list = el('ul', { class: 'cards' });
  const status = el('p', { class: 'note', role: 'status' });
  const more = el('button', { type: 'button', class: 'button', hidden: '' }, 'Load more');
  const qualityRow = el('div', { class: 'kinds', role: 'group', 'aria-label': 'Quality' });
  const countrySelect = el('select', { name: 'country_id', 'aria-label': 'Country' }, el('option', { value: '' }, 'Country: any'));
  const controls = el('form', { class: 'filters', 'aria-label': 'Filters' }, qualityRow, countrySelect);
  const qualityButtons: [HighlightQuality | undefined, HTMLButtonElement][] = [];

  const syncCountries = (): void => {
    const chosen = countrySelect.value;
    countrySelect.replaceChildren(el('option', { value: '' }, 'Country: any'));
    const byName = [...countries].sort(([idA, a], [idB, b]) => a.localeCompare(b, language()) || (idA < idB ? -1 : idA > idB ? 1 : 0));
    for (const [id, name] of byName) countrySelect.append(el('option', { value: id }, name));
    countrySelect.value = chosen;
  };

  const applyFilter = (next: { readonly quality: HighlightQuality | undefined; readonly countryId: string | undefined }): void => {
    quality = next.quality;
    countryId = next.countryId;
    for (const [value, button] of qualityButtons) button.setAttribute('aria-pressed', String(value === quality));
    cursor = undefined;
    void fetchPage(false);
  };

  const setQuality: SetQuality = (coffeeId, wanted) => {
    const mine = ++save;
    for (const button of list.querySelectorAll('button')) button.disabled = true;
    status.setAttribute('role', 'status');
    status.textContent = 'Saving';
    void api.setHighlightQuality(coffeeId, wanted).then((result) => {
      if (mine !== save) return;
      if (result.kind === 'unauthorized') {
        onUnauthorized();
        return;
      }
      if (result.kind !== 'ok') {
        status.setAttribute('role', 'alert');
        status.textContent = result.kind === 'forbidden' ? problemText(result) : 'The flag could not be saved. Try again.';
        for (const button of list.querySelectorAll('button')) button.disabled = false;
        return;
      }
      const row = list.querySelector(`li[data-coffee="${coffeeId}"]`);
      const leaves = quality !== undefined && result.value.quality !== quality;
      if (leaves) row?.remove();
      else row?.replaceWith(renderHighlight(result.value, setQuality));
      for (const button of list.querySelectorAll('button')) button.disabled = false;
      status.setAttribute('role', 'status');
      if (loading) return;
      if (leaves) showCount();
      else status.textContent = 'Saved';
    });
  };

  const showCount = (): void => {
    const shown = list.children.length;
    status.textContent = shown === 0 ? 'No coffees match.' : `${shown} ${shown === 1 ? 'coffee' : 'coffees'} shown${cursor === undefined ? '' : ', more to load'}`;
  };

  const fetchPage = async (append: boolean): Promise<void> => {
    const mine = ++load;
    loading = true;
    status.setAttribute('role', 'status');
    status.textContent = 'Loading';
    more.hidden = true;
    const filter: HighlightFilter = {
      ...(quality === undefined ? {} : { quality }),
      ...(countryId === undefined ? {} : { country_id: countryId }),
    };
    const result = await api.highlightPool(filter, append ? cursor : undefined);
    if (mine !== load) return;
    loading = false;
    if (result.kind === 'unauthorized') {
      onUnauthorized();
      return;
    }
    if (!append) list.replaceChildren();
    if (result.kind !== 'ok') {
      status.setAttribute('role', 'alert');
      status.textContent = problemText(result);
      return;
    }
    for (const item of result.value.items) {
      if (item.country_id !== undefined) countries.set(item.country_id, countryName(item) ?? item.country_id);
      list.append(renderHighlight(item, setQuality));
    }
    syncCountries();
    cursor = result.value.next_cursor;
    more.hidden = cursor === undefined;
    showCount();
  };

  for (const { value, name } of QUALITY_FILTERS) {
    const button = el('button', { type: 'button', class: 'button', 'aria-pressed': String(value === quality) }, name);
    qualityButtons.push([value, button]);
    button.addEventListener('click', () => applyFilter({ quality: value, countryId }));
    qualityRow.append(button);
  }
  countrySelect.addEventListener('change', () => {
    applyFilter({ quality, countryId: countrySelect.value === '' ? undefined : countrySelect.value });
  });
  controls.addEventListener('submit', (event) => {
    event.preventDefault();
  });
  more.addEventListener('click', () => void fetchPage(true));

  into.replaceChildren(el('h2', {}, 'Highlight pool'), controls, list, status, more);
  void fetchPage(false);
}
