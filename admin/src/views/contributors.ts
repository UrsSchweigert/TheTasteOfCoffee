// The contributor switch (ADR 0069 point 4): look one contributor code up, see its role and
// consent, and give or take back the role (dry run, then confirmation). The code is the only
// typed input: it is normalised and only the contract's pattern is ever sent. A person is named
// by the code alone; no account id is read or shown.
import { CONTRIBUTOR_CODE } from '../api.ts';
import type { AdminApi, AdminContributor, AdminContributorState, ReadResult, WriteResult } from '../api.ts';
import { contributorText as tx } from '../contributors/strings.ts';
import { el } from '../dom.ts';
import { formatTime } from '../labels.ts';
import { confirmedWrite } from './confirm.ts';
import { reasonSelect } from './moderation.ts';
import { fact } from './paged.ts';

/** What the admin typed as the contract's code (Crockford base32), or undefined when it is none. */
export function normaliseCode(typed: string): string | undefined {
  const code = typed
    .replace(/[\s\-‐-―]/g, '')
    .toUpperCase()
    .replace(/[IL]/g, '1')
    .replaceAll('O', '0');
  return CONTRIBUTOR_CODE.test(code) ? code : undefined;
}

type Problem = Exclude<ReadResult<unknown>, { kind: 'ok' } | { kind: 'unauthorized' }>;

function problem(result: Problem): string {
  switch (result.kind) {
    case 'forbidden':
      return tx('forbidden');
    case 'limited':
      return tx('limited');
    case 'not_found':
      return tx('unavailable');
    default:
      return tx('failed');
  }
}

function refusal(result: Exclude<WriteResult<unknown>, { kind: 'ok' }>): string {
  switch (result.kind) {
    case 'bad':
      return tx('unchanged');
    case 'conflict':
      return tx('stale');
    case 'notfound':
      return `${tx('unknown')} ${tx('refused')}`;
    case 'forbidden':
      return tx('forbidden');
    case 'limited':
      return tx('limited');
    default:
      return tx('refused');
  }
}

const yesNo = (value: boolean): string => tx(value ? 'yes' : 'no');

export function showContributors(api: AdminApi, into: HTMLElement, onUnauthorized: () => void): void {
  const input = el('input', { type: 'text', name: 'contributor_code', 'aria-label': tx('code'), maxlength: '32', autocomplete: 'off', autocapitalize: 'characters', spellcheck: 'false' });
  const form = el('form', { class: 'filters' }, el('label', { class: 'coffee-field' }, tx('code'), input), el('button', { type: 'submit', class: 'button primary' }, tx('show')));
  const detail = el('div', { class: 'detail' });
  const list = el('ul', { class: 'cards' });
  const listStatus = el('p', { class: 'note', role: 'status' });
  const more = el('button', { type: 'button', class: 'button', hidden: '' }, tx('more'));
  let lookup = 0;
  let load = 0;
  let cursor: string | undefined;
  /** Set by the list read: the routes answer 404 where they are not on the server yet. */
  let unavailable = false;
  let listed: Promise<void> = Promise.resolve();

  const say = (text: string, alert: boolean): void => {
    detail.replaceChildren(el('p', { class: 'note', role: alert ? 'alert' : 'status' }, text));
  };

  const stateCard = (state: AdminContributorState): HTMLElement => {
    const facts = el(
      'dl',
      { class: 'facts' },
      fact(tx('role'), yesNo(state.contributor)),
      fact(tx('consent'), yesNo(state.publication_consent)),
      fact(tx('pending'), String(state.pending)),
    );
    if (state.since !== undefined) facts.append(fact(tx('since'), formatTime(state.since)));
    const grant = !state.contributor;
    const action = tx(grant ? 'give' : 'take');
    const reason = reasonSelect(state.contributor_code);
    reason.setAttribute('aria-label', tx('reason'));
    const button = el('button', { type: 'button', class: 'button' }, action);
    button.addEventListener('click', () => {
      const change = { contributor_code: state.contributor_code, grant, reason_id: reason.value };
      void confirmedWrite(into, {
        title: `${action}: ${state.contributor_code}`,
        dryRun: () => api.dryRunContributor(change),
        apply: (confirmationId) => api.setContributor(change, confirmationId),
        describe: (dry) => [tx(grant ? 'giveEffect' : 'takeEffect'), `${tx('pending')}: ${String(dry.effect.items_affected)}`],
        refusal,
        onApplied: () => {
          void open(state.contributor_code);
          listed = fetchList(false);
        },
        onUnauthorized,
      });
    });
    return el('section', { class: 'card', 'data-code': state.contributor_code }, el('h3', {}, state.contributor_code), facts, el('label', {}, tx('reason'), reason), button);
  };

  const open = async (code: string): Promise<void> => {
    const mine = ++lookup;
    say(tx('loading'), false);
    const result = await api.contributor(code);
    // A 404 is an unknown code only where the routes exist, which the list read tells.
    if (result.kind === 'not_found') await listed;
    if (mine !== lookup) return;
    if (result.kind === 'unauthorized') onUnauthorized();
    else if (result.kind === 'ok') detail.replaceChildren(stateCard(result.value));
    else if (result.kind === 'not_found') say(tx(unavailable ? 'unavailable' : 'unknown'), true);
    else say(problem(result), true);
  };

  const card = (item: AdminContributor): HTMLElement => {
    const button = el('button', { type: 'button', class: 'button' }, tx('open'));
    button.addEventListener('click', () => {
      input.value = item.contributor_code;
      void open(item.contributor_code);
    });
    const facts = el('dl', { class: 'facts' }, fact(tx('since'), formatTime(item.since)), fact(tx('consent'), yesNo(item.publication_consent)), fact(tx('pending'), String(item.pending)));
    return el('li', { 'data-contributor': item.contributor_code }, el('article', { class: 'card' }, el('h4', {}, item.contributor_code), facts, button));
  };

  const fetchList = async (append: boolean): Promise<void> => {
    const mine = ++load;
    listStatus.setAttribute('role', 'status');
    listStatus.textContent = tx('loading');
    more.hidden = true;
    const result = await api.contributors(append ? cursor : undefined);
    if (mine !== load) return;
    if (result.kind === 'unauthorized') {
      onUnauthorized();
      return;
    }
    if (result.kind !== 'ok') {
      unavailable = result.kind === 'not_found';
      listStatus.setAttribute('role', 'alert');
      listStatus.textContent = problem(result);
      return;
    }
    unavailable = false;
    if (!append) list.replaceChildren();
    for (const item of result.value.items) list.append(card(item));
    cursor = result.value.next_cursor;
    more.hidden = cursor === undefined;
    listStatus.textContent = list.children.length === 0 ? tx('empty') : '';
  };

  form.addEventListener('submit', (event) => {
    event.preventDefault();
    const code = normaliseCode(input.value);
    if (code === undefined) {
      lookup++;
      say(tx('badCode'), true);
      return;
    }
    input.value = code;
    void open(code);
  });
  more.addEventListener('click', () => {
    listed = fetchList(true);
  });
  into.replaceChildren(el('h2', {}, tx('menu')), el('p', { class: 'note' }, tx('note')), form, detail, el('h3', {}, tx('list')), list, listStatus, more);
  listed = fetchList(false);
}
