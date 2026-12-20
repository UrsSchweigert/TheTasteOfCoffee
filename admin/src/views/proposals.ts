// Open rules proposals (GET /admin/proposals): one card per proposal, newest first, with its kind,
// reason id, rule version and the ids of what it is about. Approve and reject go through
// POST /admin/proposal_decisions (dry run, dialog, confirmation id). A brand-link proposal can only
// be rejected here (the link is made from the brand register), so it has no Approve button. For a
// bean, the card also holds the bean state buttons. Paged with the server's cursor.
import type { AdminApi, AuditRecord } from '../api.ts';
import { el } from '../dom.ts';
import { auditLabel, label } from '../labels.ts';
import { confirmedWrite } from './confirm.ts';
import { problemText } from './health.ts';
import { beanStateButtons, recordCard, reasonSelect, stateLines } from './moderation.ts';
import type { Hooks } from './moderation.ts';

export function showProposals(api: AdminApi, into: HTMLElement, onUnauthorized: () => void): void {
  const list = el('ul', { class: 'cards' });
  const status = el('p', { class: 'note', role: 'status' });
  const more = el('button', { type: 'button', class: 'button', hidden: '' }, 'Load more');
  const dialogs = el('div', { class: 'dialogs' });
  let cursor: string | undefined;
  let load = 0;

  const hooks: Hooks = { api, dialogs, onApplied: () => void fetchPage(false), onUnauthorized };

  const decide = (record: AuditRecord, confirm: boolean, reasonId: string): void => {
    const decision = { proposal_id: record.audit_id, confirm, reason_id: reasonId };
    void confirmedWrite(dialogs, {
      title: `${confirm ? 'Approve' : 'Reject'} ${auditLabel(record.decision_id)}`,
      dryRun: () => api.dryRunProposalDecision(decision),
      apply: (id) => api.decideProposal(decision, id),
      describe: (dry) => [
        `Proposal: ${auditLabel(record.decision_id)} (${label(record.reason_id)}, rule version ${record.version})`,
        `${label(record.subject_kind)} ${record.subject_id}`,
        ...stateLines(dry),
        `Reason: ${label(reasonId)}`,
      ],
      onApplied: () => void fetchPage(false),
      onUnauthorized,
    });
  };

  const card = (record: AuditRecord): HTMLElement => {
    const reason = reasonSelect(auditLabel(record.decision_id));
    const reject = el('button', { type: 'button', class: 'button' }, 'Reject');
    reject.addEventListener('click', () => decide(record, false, reason.value));
    const actions: Node[] = [reason];
    if (record.decision_id === 'suggest_roaster_link') {
      actions.push(el('p', { class: 'note' }, 'A brand link is made from the brand register. A proposal can only be rejected here.'));
    } else {
      const approve = el('button', { type: 'button', class: 'button primary' }, 'Approve');
      approve.addEventListener('click', () => decide(record, true, reason.value));
      actions.push(approve);
    }
    actions.push(reject);
    if (record.subject_kind === 'bean') {
      actions.push(el('details', {}, el('summary', {}, 'Set bean state'), beanStateButtons(hooks, record.subject_id, reason)));
    }
    return recordCard(record, ...actions);
  };

  const fetchPage = async (append: boolean): Promise<void> => {
    const mine = ++load;
    status.setAttribute('role', 'status');
    status.textContent = 'Loading';
    more.hidden = true;
    const result = await api.proposals(append ? cursor : undefined);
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
    status.textContent = list.children.length === 0 ? 'No open proposals.' : '';
  };

  more.addEventListener('click', () => void fetchPage(true));
  into.replaceChildren(
    el('h2', {}, 'Proposals'),
    el('p', { class: 'note' }, 'What the rules suggest, newest first. Nothing changes until you approve it and confirm. The record of a proposal is never changed: a decision is a new record.'),
    list,
    status,
    more,
    dialogs,
  );
  void fetchPage(false);
}
