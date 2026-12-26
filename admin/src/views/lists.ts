// The editorial lists (ADR 0083 point j, ADR 0084): the lists with their state, and one form to
// make or change a list: title and blurb (list-fields.ts), and its coffees in order. Coffees are
// picked with selects from the loaded rows of GET /admin/coffees, only those the app can show.
// Saving and publishing are a dry run, then a confirmation. Every text is set as text.
import { LIST_BEANS_MAX } from '../api.ts';
import type { AdminApi, AdminCoffee, AdminList, ListEntry } from '../api.ts';
import { makerOf, nameOf } from '../coffees/rows.ts';
import { write } from '../coffees/write.ts';
import { el } from '../dom.ts';
import { isListable } from '../lists/listable.ts';
import { listText as tx } from '../lists/strings.ts';
import { loadAll } from './coffees.ts';
import { problemText } from './health.ts';
import { listFields } from './list-fields.ts';
import { fact } from './paged.ts';

const same = (a: AdminList, b: AdminList): boolean => a.title === b.title && a.blurb === b.blurb && a.bean_ids.join() === b.bean_ids.join() && a.published === b.published;

export function showLists(api: AdminApi, into: HTMLElement, onUnauthorized: () => void): void {
  let lists: readonly AdminList[] = [];
  let coffees = new Map<string, AdminCoffee>();
  let load = 0;

  const overview = el('div', {});
  const editor = el('div', { class: 'list-editor', hidden: '' });
  const dialogs = el('div', { class: 'dialogs' });
  const status = el('p', { class: 'note', role: 'status' });
  const cards = el('ul', { class: 'cards' });
  const create = el('button', { type: 'button', class: 'button primary', disabled: '' }, tx('create'));
  into.replaceChildren(el('h2', {}, tx('menu')), el('p', { class: 'note' }, tx('note')), status, overview, editor, dialogs);
  overview.append(create, cards);

  const say = (message: string, alert = false): void => {
    status.setAttribute('role', alert ? 'alert' : 'status');
    status.textContent = message;
  };

  const goneOf = (list: AdminList): number => list.bean_ids.filter((id) => !isListable(coffees.get(id))).length;

  /**
   * Loads again after a write was sent. The old cards go first and "New list" waits for the answer,
   * so that nothing can be made twice from a stale page when the loading fails.
   */
  const reloadAfterWrite = (): Promise<boolean> => {
    cards.replaceChildren();
    create.disabled = true;
    return reload();
  };

  const publication = async (list: AdminList, published: boolean): Promise<void> => {
    say('');
    let sent = false;
    let lost = false;
    const outcome = await write(dialogs, {
      title: `${tx(published ? 'publish' : 'unpublish')}: ${list.title}`,
      dryRun: () => api.dryRunListPublication(list.list_id, published),
      apply: async (id) => {
        const result = await api.publishList(list.list_id, published, id);
        lost = result.kind === 'error';
        return result;
      },
      lost: tx('lost'),
      onApplied: () => {
        sent = true;
      },
      describe: (dry) => [tx(published ? 'publishEffect' : 'unpublishEffect'), `${tx('affected')}: ${String(dry.effect.items_affected)}`],
      conflict: tx('conflict'),
      invalid: tx('invalidPublish'),
      onUnauthorized,
    });
    if (sent) {
      if ((await reloadAfterWrite()) && lost) say(tx('checkLists'), true);
    } else if (outcome.kind !== 'none') await reload();
  };

  const card = (list: AdminList): HTMLElement => {
    const facts = el('dl', { class: 'facts' }, fact(tx('count'), String(list.bean_ids.length)));
    const gone = goneOf(list);
    if (gone > 0) facts.append(el('div', { class: 'fact list-warning' }, el('dt', {}, tx('gone')), el('dd', {}, String(gone))));
    const article = el('article', { class: 'card' }, el('h3', {}, list.title), el('p', {}, list.blurb), el('p', { class: 'badge' }, tx(list.published ? 'published' : 'draft')));
    if (list.free) article.append(' ', el('p', { class: 'badge' }, tx('free')));
    const edit = el('button', { type: 'button', class: 'button' }, tx('edit'));
    edit.addEventListener('click', () => {
      openForm(list);
    });
    const toggle = el('button', { type: 'button', class: 'button' }, tx(list.published ? 'unpublish' : 'publish'));
    toggle.addEventListener('click', () => void publication(list, !list.published));
    article.append(facts, edit, toggle);
    return el('li', { 'data-list': list.list_id }, article);
  };

  /** True when this load's lists are on screen. */
  async function reload(): Promise<boolean> {
    const mine = ++load;
    const stillWanted = (): boolean => mine === load && into.contains(overview);
    say(tx('loading'));
    const [stored, rows] = await Promise.all([api.lists(), loadAll((cursor) => api.coffees(cursor), stillWanted)]);
    if (!stillWanted()) return false;
    if (stored.kind === 'unauthorized' || rows.kind === 'unauthorized') {
      onUnauthorized();
      return false;
    }
    if (stored.kind !== 'ok' || rows.kind !== 'ok') {
      say(problemText(stored.kind !== 'ok' ? stored : rows), true);
      return false;
    }
    lists = stored.value;
    coffees = new Map(rows.value.map((row) => [row.bean_id, row]));
    cards.replaceChildren(...lists.map(card));
    create.disabled = false;
    say(lists.length === 0 ? tx('empty') : '');
    return true;
  }

  const close = (): void => {
    editor.replaceChildren();
    editor.hidden = true;
    overview.hidden = false;
  };

  function openForm(stored?: AdminList): void {
    say('');
    const ids: string[] = [...(stored?.bean_ids ?? [])];
    const fields = listFields({ title: tx('title'), blurb: tx('blurb') }, stored);
    const chosen = el('ol', { class: 'list-coffees' });
    const problem = el('p', { class: 'note', role: 'alert' });
    const full = el('p', { class: 'note' });
    const maker = el('select', { name: 'maker', 'aria-label': tx('maker') });
    const pick = el('select', { name: 'coffee', 'aria-label': tx('coffee') });
    const add = el('button', { type: 'button', class: 'button' }, tx('add'));

    const button = (text: string, disabled: boolean, onClick: () => void): HTMLButtonElement => {
      const node = el('button', { type: 'button', class: 'button' }, text);
      node.disabled = disabled;
      node.addEventListener('click', onClick);
      return node;
    };
    const move = (from: number, to: number): void => {
      ids.splice(to, 0, ...ids.splice(from, 1));
      draw();
    };

    const row = (beanId: string, at: number): HTMLElement => {
      const coffee = coffees.get(beanId);
      const item = el('li', { class: 'card', 'data-bean': beanId });
      if (coffee === undefined) item.append(el('h3', {}, tx('unknown')), el('p', { class: 'note' }, beanId));
      else {
        const name = nameOf(coffee);
        const by = makerOf(coffee);
        item.append(el('h3', {}, name.text), el('p', {}, by.text));
        const sources = new Set([name.source, by.source]);
        if (sources.has('CoffeeDB')) item.append(el('span', { class: 'coffee-source' }, 'Data by coffeeDB'));
        if (sources.has('Open Food Facts')) item.append(el('span', { class: 'coffee-source' }, 'Source: Open Food Facts'));
      }
      if (!isListable(coffee)) {
        item.setAttribute('data-unavailable', '');
        item.append(el('p', { class: 'list-warning' }, tx('unavailable')));
      }
      item.append(
        el(
          'div',
          { class: 'list-buttons' },
          button(tx('up'), at === 0, () => {
            move(at, at - 1);
          }),
          button(tx('down'), at === ids.length - 1, () => {
            move(at, at + 1);
          }),
          button(tx('remove'), false, () => {
            ids.splice(at, 1);
            draw();
          }),
        ),
      );
      return item;
    };

    /** The coffees that can still be added: shown by the app and not on the list, by name. */
    const addable = (): AdminCoffee[] =>
      [...coffees.values()].filter((coffee) => isListable(coffee) && !ids.includes(coffee.bean_id)).sort((a, b) => nameOf(a).text.localeCompare(nameOf(b).text));

    const drawPick = (): void => {
      const open = addable();
      const makers = [...new Set(open.map((coffee) => makerOf(coffee).text))].sort((a, b) => a.localeCompare(b));
      const wanted = makers.includes(maker.value) ? maker.value : '';
      maker.replaceChildren(el('option', { value: '' }, tx('anyMaker')), ...makers.map((name) => el('option', { value: name }, name)));
      maker.value = wanted;
      const shown = open.filter((coffee) => wanted === '' || makerOf(coffee).text === wanted);
      const labels = shown.map((coffee) => `${nameOf(coffee).text}, ${makerOf(coffee).text}`);
      pick.replaceChildren(
        el('option', { value: '' }, tx('chooseCoffee')),
        // Two coffees with the same words are told apart by the end of their id.
        ...shown.map((coffee, i) => {
          const text = labels[i] ?? '';
          return el('option', { value: coffee.bean_id }, labels.indexOf(text) === labels.lastIndexOf(text) ? text : `${text} (${coffee.bean_id.slice(-4)})`);
        }),
      );
      add.disabled = ids.length >= LIST_BEANS_MAX;
      full.textContent = ids.length >= LIST_BEANS_MAX ? tx('full') : '';
    };

    function draw(): void {
      chosen.replaceChildren(...ids.map(row));
      drawPick();
    }

    maker.addEventListener('change', drawPick);
    add.addEventListener('click', () => {
      if (pick.value === '' || ids.length >= LIST_BEANS_MAX) return;
      ids.push(pick.value);
      draw();
    });

    const save = async (): Promise<void> => {
      problem.textContent = '';
      say('');
      const texts = fields.read();
      if (texts === undefined || ids.length === 0) {
        problem.textContent = tx(texts === undefined ? 'needText' : 'needCoffee');
        return;
      }
      const entry: ListEntry = { ...(stored === undefined ? {} : { list_id: stored.list_id }), ...texts, bean_ids: [...ids] };
      const effect = stored === undefined ? 'createdEffect' : stored.published ? 'liveEffect' : 'savedEffect';
      let sent = false;
      let lost = false;
      let refused = false;
      const outcome = await write(dialogs, {
        title: stored === undefined ? tx('newTitle') : `${tx('save')}: ${texts.title}`,
        dryRun: async () => {
          const result = await api.dryRunListEdit(entry);
          refused = result.kind === 'bad';
          return result;
        },
        apply: async (id) => {
          const result = await api.saveList(entry, id);
          refused = result.kind === 'bad';
          lost = result.kind === 'error';
          return result;
        },
        lost: tx('lost'),
        onApplied: () => {
          sent = true;
        },
        describe: (dry) => [tx(effect), `${tx('count')}: ${String(entry.bean_ids.length)}`, `${tx('affected')}: ${String(dry.effect.items_affected)}`],
        conflict: tx('conflict'),
        invalid: tx('invalidSave'),
        onUnauthorized,
      });
      if (outcome.kind === 'applied') {
        close();
        if (await reloadAfterWrite()) say(tx('saved'));
      } else if (lost) {
        // The list may have been made or changed: the form goes, so a second Save cannot make it twice.
        close();
        if (await reloadAfterWrite()) say(tx('checkLists'), true);
      } else if (refused) {
        // A coffee may have been dropped since the rows were loaded: they are marked, the entries stay.
        if (await (sent ? reloadAfterWrite() : reload())) draw();
      } else if (sent || outcome.kind === 'conflict') {
        // Only a list that moved fills the form again; anything else keeps what was entered.
        if (!(await (sent ? reloadAfterWrite() : reload()))) return;
        const now = lists.find((list) => list.list_id === stored?.list_id);
        if (stored !== undefined && now !== undefined && !same(stored, now)) {
          openForm(now);
          say(tx('changed'), true);
        }
      }
    };

    const saveButton = button(tx('save'), false, () => void save());
    saveButton.classList.add('primary');
    editor.replaceChildren(
      button(tx('back'), false, () => {
        close();
        void reload();
      }),
      el('div', { class: 'card' }, ...fields.nodes),
      el('h3', {}, tx('coffees')),
      chosen,
      el(
        'div',
        { class: 'card' },
        el('label', { class: 'coffee-field' }, el('span', {}, tx('maker')), maker),
        el('label', { class: 'coffee-field' }, el('span', {}, tx('coffee')), pick),
        add,
        full,
        el('p', { class: 'note' }, tx('catalogue')),
      ),
      saveButton,
      problem,
    );
    draw();
    overview.hidden = true;
    editor.hidden = false;
  }

  create.addEventListener('click', () => {
    openForm();
  });
  void reload();
}
