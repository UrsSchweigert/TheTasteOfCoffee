// Hidden and blocked beans (GET /admin/moderated_beans): one card per bean with its state and
// since when, and buttons to set another state (POST /admin/bean_states, dry run, dialog,
// confirmation id). The filter is a select of the closed state list. No aggregate is shown here.
import type { AdminApi, ModeratedBean } from '../api.ts';
import { el } from '../dom.ts';
import { formatTime, idsOf, label } from '../labels.ts';
import { problemText } from './health.ts';
import { beanStateButtons, reasonSelect } from './moderation.ts';
import type { Hooks } from './moderation.ts';

export function showBeanStates(api: AdminApi, into: HTMLElement, onUnauthorized: () => void): void {
  let filter = '';
  let cursor: string | undefined;
  let load = 0;
  const list = el('ul', { class: 'cards' });
  const status = el('p', { class: 'note', role: 'status' });
  const more = el('button', { type: 'button', class: 'button', hidden: '' }, 'Load more');
  const dialogs = el('div', { class: 'dialogs' });
  const hooks: Hooks = { api, dialogs, onApplied: () => void fetchPage(false), onUnauthorized };

  const card = (bean: ModeratedBean): HTMLElement => {
    const facts = el('dl', { class: 'facts' });
    facts.append(
      el('div', { class: 'fact' }, el('dt', {}, 'State'), el('dd', {}, label(bean.state))),
      el('div', { class: 'fact' }, el('dt', {}, 'Since'), el('dd', {}, formatTime(bean.since))),
      el('div', { class: 'fact' }, el('dt', {}, 'Audit record'), el('dd', {}, bean.audit_id)),
    );
    const reason = reasonSelect(bean.bean_id);
    return el(
      'li',
      { 'data-bean': bean.bean_id },
      el('article', { class: 'card' }, el('h3', {}, `Bean ${bean.bean_id}`), facts, reason, beanStateButtons(hooks, bean.bean_id, reason, bean.state)),
    );
  };

  const fetchPage = async (append: boolean): Promise<void> => {
    const mine = ++load;
    status.setAttribute('role', 'status');
    status.textContent = 'Loading';
    more.hidden = true;
    const result = await api.moderatedBeans(filter === '' ? undefined : filter, append ? cursor : undefined);
    if (mine !== load) return;
    if (result.kind === 'unauthorized') {
      onUnauthorized();
      return;
    }
    if (result.kind !== 'ok') {
      status.setAttribute('role', 'alert');
      status.textContent = problemText(result);
      return;
    }
    if (!append) list.replaceChildren();
    for (const bean of result.value.items) list.append(card(bean));
    cursor = result.value.next_cursor;
    more.hidden = cursor === undefined;
    status.textContent = list.children.length === 0 ? 'No hidden or blocked beans.' : '';
  };

  const select = el('select', { name: 'state', 'aria-label': 'State' }, el('option', { value: '' }, 'State: any'));
  for (const id of idsOf('bean_states')) select.append(el('option', { value: id }, label(id)));
  select.addEventListener('change', () => {
    filter = select.value;
    void fetchPage(false);
  });
  more.addEventListener('click', () => void fetchPage(true));
  into.replaceChildren(
    el('h2', {}, 'Moderated beans'),
    el('p', { class: 'note' }, 'Hiding takes a bean out of rankings and community reads and deletes no user data. Blocking also stops new shelf entries.'),
    el('form', { class: 'filters', 'aria-label': 'Filters' }, select),
    list,
    status,
    more,
    dialogs,
  );
  void fetchPage(false);
}
