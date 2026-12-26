// The screen "Coffees" (ADR 0118): every Cupmark coffee in one table, a card per row on a phone.
// All pages of GET /admin/coffees are loaded when the view opens; filters and sorting are selects
// that work on the loaded rows, so nothing is typed here. Every text of a coffee is set as text.
import type { AdminApi, AdminCoffee, AdminMaker, Page, ReadResult } from '../api.ts';
import { write } from '../coffees/write.ts';
import { el } from '../dom.ts';
import { idsOf, label } from '../labels.ts';
import { makerOf, nameOf, noFilters, pictureOf, REVIEW_LABELS, reviewOf, REVIEWS, select, SORTS } from '../coffees/rows.ts';
import type { Filters, Sourced } from '../coffees/rows.ts';
import { createThumbs } from '../coffees/thumbs.ts';
import type { ThumbEnv } from '../coffees/thumbs.ts';
import type { Encoder } from '../capture/images.ts';
import { photoText } from '../coffees/photo-strings.ts';
import { coffeePhoto } from './coffee-photo.ts';
import type { CoffeePhoto } from './coffee-photo.ts';
import { coffeeForm } from './coffee-form.ts';
import { problemText } from './health.ts';
import { beanStateButtons, reasonSelect } from './moderation.ts';
import type { Hooks } from './moderation.ts';

/** A stop for a server that never ends its list; far above the number of coffees. */
const MAX_PAGES = 500;

/** What the view needs from the browser: picture URLs, and the encoder of a chosen photo. */
export interface CoffeesEnv extends ThumbEnv {
  readonly encode: Encoder;
}

export interface CoffeesView {
  /** Stops loading and gives the picture URLs back; called when another view opens. */
  readonly dispose: () => void;
}

async function loadAll<T>(fetch: (cursor: string | undefined) => Promise<ReadResult<Page<T>>>, stillWanted: () => boolean): Promise<ReadResult<readonly T[]>> {
  const rows: T[] = [];
  let cursor: string | undefined;
  for (let page = 0; page < MAX_PAGES && stillWanted(); page++) {
    const result = await fetch(cursor);
    if (result.kind !== 'ok') return result;
    rows.push(...result.value.items);
    cursor = result.value.next_cursor;
    if (cursor === undefined) return { kind: 'ok', value: rows };
  }
  return { kind: 'error' };
}

function sourced(value: Sourced): HTMLElement {
  const box = el('span', {}, value.text);
  if (value.source !== undefined) box.append(el('span', { class: 'coffee-source' }, value.source === 'CoffeeDB' ? 'Data by coffeeDB' : `Source: ${value.source}`));
  return box;
}

function cell(name: string, content: Node | string): HTMLElement {
  return el('td', { 'data-label': name }, typeof content === 'string' ? el('span', {}, content) : content);
}

export function showCoffees(api: AdminApi, into: HTMLElement, onUnauthorized: () => void, env: CoffeesEnv): CoffeesView {
  let rows: readonly AdminCoffee[] = [];
  const filters: Filters = noFilters();
  let load = 0;
  let disposed = false;

  const thumbs = createThumbs(api, env, onUnauthorized);
  const body = el('tbody', {});
  const status = el('p', { class: 'note', role: 'status' });

  const dialogs = el('div', { class: 'dialogs' });
  const hooks: Hooks = { api, dialogs, onApplied: () => void reload(), onUnauthorized };

  /** Publish the draft or take the published entry back: dry run, dialog, confirmation. */
  const publication = async (coffee: AdminCoffee, revision: number, publish: boolean, reasonId: string): Promise<void> => {
    const change = { bean_id: coffee.bean_id, publish, expected_revision: revision, reason_id: reasonId };
    const outcome = await write(dialogs, {
      title: `${publish ? 'Publish' : 'Unpublish'} ${nameOf(coffee).text}`,
      dryRun: () => api.dryRunPublication(change),
      apply: (id) => api.publishEntry(change, id),
      describe: (dry) => [
        publish ? 'Every user sees the saved entry, and the coffee counts as verified.' : 'Unpublishing keeps the properties of the coffee. Hiding it is a separate action.',
        `Items affected: ${String(dry.effect.items_affected)}`,
        `Reason: ${label(reasonId)}`,
      ],
      conflict: 'Nothing was changed: the entry was changed elsewhere, its barcode belongs to another coffee, or the confirmation ran out. The list is loaded again.',
      onUnauthorized,
    });
    if (outcome.kind !== 'none') await reload();
  };

  /** The row's actions, folded so the table stays short. No delete: coffees are hidden or blocked. */
  const actions = (coffee: AdminCoffee): HTMLElement => {
    const reason = reasonSelect(coffee.bean_id);
    const box = el('details', { class: 'coffee-actions' }, el('summary', {}, 'Actions'));
    // A coffee from CoffeeDB has no curated entry, so nothing to edit.
    if (coffee.coffeedb === undefined) {
      const edit = el('button', { type: 'button', class: 'button' }, 'Edit');
      edit.addEventListener('click', () => void openForm(coffee));
      box.append(edit);
    }
    const entry = coffee.curated;
    if (entry !== undefined && coffee.coffeedb === undefined) {
      const offer = (title: string, publish: boolean): void => {
        const button = el('button', { type: 'button', class: 'button' }, title);
        button.addEventListener('click', () => void publication(coffee, entry.revision, publish, reason.value));
        box.append(button);
      };
      if (reviewOf(coffee) !== 'published') offer('Publish', true);
      if (entry.published_revision !== undefined) offer('Unpublish', false);
    }
    box.append(reason, beanStateButtons(hooks, coffee.bean_id, reason, coffee.state));
    return box;
  };

  const row = (coffee: AdminCoffee): HTMLElement => {
    const picture = pictureOf(coffee);
    const box = el('span', { class: 'coffee-picture' }, thumbs.box(picture?.id));
    if (picture?.source !== undefined) box.append(el('span', { class: 'coffee-source' }, `Source: ${picture.source}`));
    const count = (value: number | undefined): string =>
      coffee.counts === undefined || value === undefined ? 'fewer than 5' : `${String(value)} (run of ${coffee.counts.day})`;
    return el(
      'tr',
      { 'data-bean': coffee.bean_id },
      cell('Picture', box),
      cell('Name', sourced(nameOf(coffee))),
      cell('Maker', sourced(makerOf(coffee))),
      cell('Shown', label(coffee.state)),
      cell('Review', REVIEW_LABELS[reviewOf(coffee)]),
      cell('Brews', count(coffee.counts?.brews)),
      cell('Testers', count(coffee.counts?.testers)),
      cell('Actions', actions(coffee)),
    );
  };

  const draw = (): void => {
    const chosen = select(rows, filters);
    thumbs.reset();
    body.replaceChildren(...chosen.map(row));
    status.textContent = rows.length === 0 ? 'No coffees yet.' : `${String(chosen.length)} of ${String(rows.length)} coffees.`;
  };

  const choice = (name: keyof Filters, title: string, options: readonly (readonly [string, string])[]): HTMLSelectElement => {
    const node = el('select', { name, 'aria-label': title });
    for (const [value, text] of options) node.append(el('option', { value }, text));
    node.value = filters[name];
    node.addEventListener('change', () => {
      filters[name] = node.value;
      draw();
    });
    return node;
  };

  const maker = choice('maker', 'Maker', [['', 'Maker: any']]);
  const makerOptions = (): void => {
    const names = [...new Set(rows.map((c) => makerOf(c).text))].sort((a, b) => a.localeCompare(b));
    if (!names.includes(filters.maker)) filters.maker = '';
    maker.replaceChildren(el('option', { value: '' }, 'Maker: any'), ...names.map((name) => el('option', { value: name }, name)));
    maker.value = filters.maker;
  };

  /** True when this load's rows are on screen. */
  async function reload(): Promise<boolean> {
    const mine = ++load;
    const stillWanted = (): boolean => mine === load && !disposed;
    status.setAttribute('role', 'status');
    status.textContent = 'Loading';
    const result = await loadAll((cursor) => api.coffees(cursor), stillWanted);
    if (!stillWanted()) return false;
    if (result.kind === 'unauthorized') {
      onUnauthorized();
      return false;
    }
    if (result.kind !== 'ok') {
      status.setAttribute('role', 'alert');
      status.textContent = problemText(result);
      return false;
    }
    rows = result.value;
    makerOptions();
    draw();
    return true;
  }

  const list = el('div', {});
  const editor = el('div', { class: 'coffee-editor', hidden: '' });
  let opening = 0;
  let photo: CoffeePhoto | undefined;

  const closeForm = (): void => {
    opening++;
    photo?.dispose();
    photo = undefined;
    editor.replaceChildren();
    editor.hidden = true;
    list.hidden = false;
  };

  /** Loads the makers, then shows the form in place of the table. */
  async function openForm(coffee?: AdminCoffee, message?: string): Promise<void> {
    const mine = ++opening;
    const stillWanted = (): boolean => mine === opening && !disposed;
    const makers = await loadAll<AdminMaker>((cursor) => api.curatedMakers(cursor), stillWanted);
    if (!stillWanted()) return;
    if (makers.kind === 'unauthorized') {
      onUnauthorized();
      return;
    }
    if (makers.kind !== 'ok') {
      status.setAttribute('role', 'alert');
      status.textContent = problemText(makers);
      return;
    }
    const form = coffeeForm({
      api,
      dialogs,
      makers: makers.value,
      ...(coffee === undefined ? {} : { coffee }),
      ...(message === undefined ? {} : { message }),
      onCancel: closeForm,
      onSaved: () => {
        closeForm();
        void reload();
      },
      onConflict: (sentRevision) => void afterConflict(coffee, sentRevision, form.say),
      onUnauthorized,
    });
    photo?.dispose();
    photo = coffeePhoto({
      api,
      env,
      dialogs,
      ...(coffee === undefined ? {} : { coffee }),
      reload: async () => {
        const loaded = await reload();
        return loaded ? { row: rows.find((r) => r.bean_id === coffee?.bean_id) } : undefined;
      },
      onEntry: form.setEntry,
      onChanged: (row) => void openForm(row, photoText('changed')),
      onUnauthorized,
    });
    editor.replaceChildren(form.node, photo.node);
    editor.hidden = false;
    list.hidden = true;
  }

  /** After a refused save: a changed entry fills the form again, anything else keeps what was entered. */
  async function afterConflict(coffee: AdminCoffee | undefined, sentRevision: number | undefined, say: (text: string) => void): Promise<void> {
    await reload();
    const now = rows.find((r) => r.bean_id === coffee?.bean_id);
    if (now !== undefined && now.curated?.revision !== sentRevision) {
      await openForm(now, 'This entry was changed in the meantime. It was loaded again; check it and save.');
    } else say('Not saved. The barcode may belong to another coffee, or this coffee comes from CoffeeDB.');
  }

  const add = el('button', { type: 'button', class: 'button primary' }, 'Add coffee');
  add.addEventListener('click', () => void openForm());

  const sortLabels: Readonly<Record<(typeof SORTS)[number], string>> = { newest: 'Sort: newest', name: 'Sort: name', testers: 'Sort: testers' };
  const controls = el(
    'form',
    { class: 'filters', 'aria-label': 'Filters' },
    choice('shown', 'Shown', [['', 'Shown: any'], ...idsOf('bean_states').map((id) => [id, label(id)] as const)]),
    choice('review', 'Review', [['', 'Review: any'], ...REVIEWS.map((id) => [id, REVIEW_LABELS[id]] as const)]),
    maker,
    choice('testers', 'Testers', [['', 'Testers: any'], ['five', '5 or more testers']]),
    choice('picture', 'Picture', [['', 'Picture: any'], ['yes', 'Has a picture'], ['no', 'No picture']]),
    choice('sort', 'Sort', SORTS.map((id) => [id, sortLabels[id]] as const)),
  );

  const head = el('tr', {});
  for (const name of ['Picture', 'Name', 'Maker', 'Shown', 'Review', 'Brews', 'Testers', 'Actions']) head.append(el('th', { scope: 'col' }, name));
  into.replaceChildren(
    el('h2', {}, 'Coffees'),
    el('p', { class: 'note' }, 'Every Cupmark coffee, newest first. Brews are the counted brews of people who share; brews and testers show from 5 testers.'),
    list,
    editor,
    dialogs,
  );
  list.append(add, controls, status, el('table', { class: 'coffees' }, el('thead', {}, head), body));
  void reload();

  return {
    dispose: () => {
      disposed = true;
      photo?.dispose();
      thumbs.dispose();
    },
  };
}
