// People (M4-T40c, read only): the trial and subscription state of one account
// (GET /admin/subscriptions/{lookup_id}) and its data requests (GET /admin/data_requests/{lookup_id}).
// The lookup id is the opaque account id, which nobody types here: the list is the audit log's
// records of subject kind user (GET /admin/audit?subject_kind=user), one card per account, and a
// tap on a card loads both answers. There is no input, no search and no write button.
import { OPAQUE_ID } from '../api.ts';
import type { AccountSummary, AdminApi, AuditRecord, ReadResult, SubscriptionState } from '../api.ts';
import { el } from '../dom.ts';
import { auditLabel, formatTime, label } from '../labels.ts';
import { problemText } from './health.ts';
import { renderRecord } from './audit.ts';

const fact = (name: string, value: string): HTMLElement => el('div', { class: 'fact' }, el('dt', {}, name), el('dd', {}, value));
const yesNo = (value: boolean): string => (value ? 'Yes' : 'No');

export function renderSubscription(state: SubscriptionState): HTMLElement {
  const facts = el('dl', { class: 'facts' }, fact('State', label(state.state)));
  if (state.trial_ends_on !== undefined) facts.append(fact('Trial ends on', state.trial_ends_on));
  if (state.profile_created_at !== undefined) facts.append(fact('Profile created', formatTime(state.profile_created_at)));
  const sub = state.subscription;
  if (sub !== undefined) {
    facts.append(fact('Product', label(sub.product)), fact('Expires', formatTime(sub.expires_at)), fact('Environment', label(sub.environment)), fact('Source', label(sub.source)));
    if (sub.revoked_at !== undefined) facts.append(fact('Revoked', formatTime(sub.revoked_at)));
  }
  const recent = el('ul', { class: 'cards' });
  for (const record of state.recent) recent.append(renderRecord(record));
  return el('section', { class: 'card' }, el('h3', {}, 'Subscription'), facts, el('h4', {}, 'Recent records'), state.recent.length === 0 ? el('p', { class: 'note' }, 'None.') : recent);
}

export function renderRequests(summary: AccountSummary): HTMLElement {
  const facts = el('dl', { class: 'facts' }, fact('Profile', summary.profile_exists ? 'Exists' : 'Deleted or never made'));
  if (summary.locale !== undefined) facts.append(fact('Language', summary.locale.toUpperCase()));
  if (summary.consent !== undefined) facts.append(fact('Consent given', yesNo(summary.consent)));
  for (const [key, count] of Object.entries(summary.item_counts ?? {})) facts.append(fact(label(key), String(count)));
  const requests = el('ul', { class: 'cards' });
  for (const record of summary.requests) requests.append(renderRecord(record));
  return el('section', { class: 'card' }, el('h3', {}, 'Data requests'), facts, summary.requests.length === 0 ? el('p', { class: 'note' }, 'No deletion, export or consent records.') : requests);
}

/** One account per card, newest record first; a later record of the same account adds nothing. */
function accountCard(record: AuditRecord, open: (id: string) => void): HTMLElement {
  // Only an opaque account id can be looked up; a record about anything else gets no button.
  const button = el('button', { type: 'button', class: 'button' }, 'Open this account');
  button.addEventListener('click', () => {
    open(record.subject_id);
  });
  if (!OPAQUE_ID.test(record.subject_id)) button.hidden = true;
  const facts = el('dl', { class: 'facts' }, fact('Last record', auditLabel(record.decision_id)), fact('When', formatTime(record.at)));
  return el('li', { 'data-account': record.subject_id }, el('article', { class: 'card' }, el('h3', {}, `Account ${record.subject_id}`), facts, button));
}

export function showPeople(api: AdminApi, into: HTMLElement, onUnauthorized: () => void): void {
  const list = el('ul', { class: 'cards' });
  const status = el('p', { class: 'note', role: 'status' });
  const more = el('button', { type: 'button', class: 'button', hidden: '' }, 'Load more');
  const detail = el('div', { class: 'detail', hidden: '' });
  const picker = el('div', { class: 'picker' }, el('p', { class: 'note' }, 'Accounts that appear in the audit log. Pick one.'), list, status, more);
  const seen = new Set<string>();
  let cursor: string | undefined;
  let load = 0;

  const fetchPage = async (append: boolean): Promise<void> => {
    const mine = ++load;
    status.setAttribute('role', 'status');
    status.textContent = 'Loading';
    more.hidden = true;
    const result = await api.audit({ subject_kind: 'user' }, append ? cursor : undefined);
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
    if (!append) {
      list.replaceChildren();
      seen.clear();
    }
    for (const record of result.value.items) {
      if (seen.has(record.subject_id)) continue;
      seen.add(record.subject_id);
      list.append(accountCard(record, openAccount));
    }
    cursor = result.value.next_cursor;
    more.hidden = cursor === undefined;
    status.textContent = list.children.length === 0 ? 'No accounts in the audit log yet.' : '';
  };

  // Each section fills in on its own; a missing account is said in plain words in both.
  const section = async <T>(title: string, call: Promise<ReadResult<T>>, render: (value: T) => HTMLElement, into2: HTMLElement): Promise<boolean> => {
    const result = await call;
    if (result.kind === 'unauthorized') return true;
    into2.replaceChildren(result.kind === 'ok' ? render(result.value) : el('section', { class: 'card' }, el('h3', {}, title), el('p', { class: 'note', role: 'alert' }, problemText(result))));
    return false;
  };

  const openAccount = (id: string): void => {
    picker.hidden = true;
    detail.hidden = false;
    const back = el('button', { type: 'button', class: 'button' }, 'Back to the list');
    back.addEventListener('click', () => {
      detail.hidden = true;
      detail.replaceChildren();
      picker.hidden = false;
    });
    const subscription = el('div', {}, el('p', { class: 'note', role: 'status' }, 'Loading'));
    const requests = el('div', {}, el('p', { class: 'note', role: 'status' }, 'Loading'));
    detail.replaceChildren(el('h3', {}, `Account ${id}`), subscription, requests, back);
    void Promise.all([
      section('Subscription', api.subscription(id), renderSubscription, subscription),
      section('Data requests', api.dataRequests(id), renderRequests, requests),
    ]).then((outcomes) => {
      if (outcomes.includes(true)) onUnauthorized();
    });
  };

  more.addEventListener('click', () => void fetchPage(true));
  into.replaceChildren(el('h2', {}, 'People'), picker, detail);
  void fetchPage(false);
}
