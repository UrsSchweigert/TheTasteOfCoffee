// The audit log (GET /admin/audit): newest first, one card per record, filtered by closed
// ids with selects (no typed field), paged with the server's cursor.
import type { AdminApi, AuditFilter, AuditRecord } from '../api.ts';
import { el } from '../dom.ts';
import { auditLabel as label, formatTime, idsOf } from '../labels.ts';
import type { AuditList } from '../labels.ts';
import { problemText } from './health.ts';

const FILTERS: readonly { readonly key: keyof AuditFilter; readonly list: AuditList; readonly name: string }[] = [
  { key: 'process_id', list: 'processes', name: 'Process' },
  { key: 'decision_id', list: 'decisions', name: 'Decision' },
  { key: 'actor', list: 'actors', name: 'Actor' },
  { key: 'subject_kind', list: 'subject_kinds', name: 'Subject' },
];

export function renderRecord(record: AuditRecord): HTMLElement {
  const facts = el('dl', { class: 'facts' });
  const add = (name: string, value: string): void => {
    facts.append(el('div', { class: 'fact' }, el('dt', {}, name), el('dd', {}, value)));
  };
  add('Process', label(record.process_id));
  add('Actor', label(record.actor));
  add('Mode', label(record.mode));
  add('Reason', label(record.reason_id));
  add('Subject', `${label(record.subject_kind)} ${record.subject_id}`);
  add('Version', record.version);
  for (const [key, count] of Object.entries(record.counts ?? {})) add(label(key), String(count));
  return el(
    'li',
    {},
    el('article', { class: 'card' }, el('h3', {}, label(record.decision_id)), el('p', { class: 'when' }, formatTime(record.at)), facts),
  );
}

export function showAudit(api: AdminApi, into: HTMLElement, onUnauthorized: () => void): void {
  const filter: Record<string, string> = {};
  const controls = el('form', { class: 'filters', 'aria-label': 'Filters' });
  const list = el('ul', { class: 'cards' });
  const status = el('p', { class: 'note', role: 'status' });
  const more = el('button', { type: 'button', class: 'button', hidden: '' }, 'Load more');
  let cursor: string | undefined;
  let load = 0;

  const fetchPage = async (append: boolean): Promise<void> => {
    const mine = ++load;
    status.removeAttribute('role');
    status.setAttribute('role', 'status');
    status.textContent = 'Loading';
    more.hidden = true;
    const result = await api.audit(filter, append ? cursor : undefined);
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
    for (const record of result.value.items) list.append(renderRecord(record));
    cursor = result.value.next_cursor;
    more.hidden = cursor === undefined;
    status.textContent = list.children.length === 0 ? 'No records match.' : '';
  };

  for (const { key, list: ids, name } of FILTERS) {
    const select = el('select', { name: key, 'aria-label': name }, el('option', { value: '' }, `${name}: any`));
    for (const id of idsOf(ids)) select.append(el('option', { value: id }, label(id)));
    select.addEventListener('change', () => {
      if (select.value === '') delete filter[key];
      else filter[key] = select.value;
      void fetchPage(false);
    });
    controls.append(select);
  }
  controls.addEventListener('submit', (event) => {
    event.preventDefault();
  });
  more.addEventListener('click', () => void fetchPage(true));

  into.replaceChildren(el('h2', {}, 'Audit log'), controls, list, status, more);
  void fetchPage(false);
}
