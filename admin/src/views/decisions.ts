// The automated decisions (GET /admin/audit filtered by actor): one card per decision with its
// reason id, rule version and an Override button that goes through POST /admin/overrides (dry run,
// dialog, confirmation id). The filter is three buttons of the closed actor list, never typed.
// A brand-link decision has no override button: the contract refuses it (400); a link changes only
// from the brand register. Paged with the server's cursor.
import type { AdminApi, AuditRecord } from '../api.ts';
import { el } from '../dom.ts';
import { label } from '../labels.ts';
import { problemText } from './health.ts';
import { overrideRecord, reasonSelect, recordCard, ROASTER_LINK_DECISIONS } from './moderation.ts';
import type { Hooks } from './moderation.ts';

/** The actors of automated decisions (ids of the closed `actors` list). */
export const AUTOMATED_ACTORS: readonly string[] = ['rule', 'job', 'payload'];

export function showDecisions(api: AdminApi, into: HTMLElement, onUnauthorized: () => void): void {
  let actor = AUTOMATED_ACTORS[0] ?? 'rule';
  let cursor: string | undefined;
  let load = 0;
  const list = el('ul', { class: 'cards' });
  const status = el('p', { class: 'note', role: 'status' });
  const more = el('button', { type: 'button', class: 'button', hidden: '' }, 'Load more');
  const dialogs = el('div', { class: 'dialogs' });
  const actors = el('div', { class: 'kinds', role: 'group', 'aria-label': 'Actor' });
  const buttons: [string, HTMLButtonElement][] = [];
  const hooks: Hooks = { api, dialogs, onApplied: () => void fetchPage(false), onUnauthorized };

  const card = (record: AuditRecord): HTMLElement => {
    if (ROASTER_LINK_DECISIONS.includes(record.decision_id)) {
      return recordCard(record, el('p', { class: 'note' }, 'A brand link changes only from the brand register, so this cannot be overridden here.'));
    }
    const reason = reasonSelect(label(record.decision_id));
    const override = el('button', { type: 'button', class: 'button primary' }, 'Override');
    override.addEventListener('click', () => overrideRecord(hooks, record, reason.value));
    return recordCard(record, reason, override);
  };

  const fetchPage = async (append: boolean): Promise<void> => {
    const mine = ++load;
    status.setAttribute('role', 'status');
    status.textContent = 'Loading';
    more.hidden = true;
    const result = await api.audit({ actor }, append ? cursor : undefined);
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
    for (const record of result.value.items) list.append(card(record));
    cursor = result.value.next_cursor;
    more.hidden = cursor === undefined;
    status.textContent = list.children.length === 0 ? 'No decisions.' : '';
  };

  for (const id of AUTOMATED_ACTORS) {
    const b = el('button', { type: 'button', class: 'button', 'aria-pressed': String(id === actor) }, label(id));
    b.addEventListener('click', () => {
      actor = id;
      for (const [other, button] of buttons) button.setAttribute('aria-pressed', String(other === actor));
      void fetchPage(false);
    });
    buttons.push([id, b]);
    actors.append(b);
  }
  more.addEventListener('click', () => void fetchPage(true));
  into.replaceChildren(
    el('h2', {}, 'Decisions and overrides'),
    el('p', { class: 'note' }, 'Every automated decision with its reason and rule version. An override is a new record that points at the original; the original is never changed.'),
    actors,
    list,
    status,
    more,
    dialogs,
  );
  void fetchPage(false);
}
