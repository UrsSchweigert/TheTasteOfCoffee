// Parts the three moderation views share (proposals, decisions and overrides, bean states): the
// reason choice (a closed list, never typed), the plain lines of a dry run, the bean state flow
// and a card for an audit record. Every write goes through the one confirm flow.
import type { AdminApi, AuditRecord, DryRun } from '../api.ts';
import { el } from '../dom.ts';
import { auditLabel, formatTime, idsOf, label } from '../labels.ts';
import { confirmedWrite } from './confirm.ts';

/** The reasons the operator may give for a write: ids of the closed `reasons` list. */
export const DECISION_REASONS: readonly string[] = ['owner_decision', 'false_positive', 'confirmed_abuse', 'data_error', 'restored'];

/** Decisions about a brand link: changed only from the brand register, never overridden here. */
export const ROASTER_LINK_DECISIONS: readonly string[] = ['suggest_roaster_link', 'link_roaster', 'unlink_roaster'];

export function reasonSelect(name: string): HTMLSelectElement {
  const select = el('select', { 'aria-label': `Reason for ${name}` });
  for (const id of DECISION_REASONS) select.append(el('option', { value: id }, label(id)));
  return select;
}

export function stateLines(dry: DryRun): string[] {
  const { from_state: from, to_state: to } = dry.effect;
  return [
    ...(from !== undefined && to !== undefined ? [`Bean state: ${label(from)} to ${label(to)}`] : []),
    `Items affected: ${String(dry.effect.items_affected)}`,
  ];
}

export function recordFacts(record: AuditRecord): HTMLElement {
  const facts = el('dl', { class: 'facts' });
  const add = (name: string, value: string): void => {
    facts.append(el('div', { class: 'fact' }, el('dt', {}, name), el('dd', {}, value)));
  };
  add('Kind', auditLabel(record.decision_id));
  add('Mode', label(record.mode));
  add('Reason', label(record.reason_id));
  add('Rule version', record.version);
  add('Actor', label(record.actor));
  add('Subject', `${label(record.subject_kind)} ${record.subject_id}`);
  if (record.overrides !== undefined) add('Overrides', record.overrides);
  return facts;
}

export function recordCard(record: AuditRecord, ...actions: readonly Node[]): HTMLElement {
  return el(
    'li',
    { 'data-audit': record.audit_id },
    el('article', { class: 'card' }, el('h3', {}, auditLabel(record.decision_id)), el('p', { class: 'when' }, formatTime(record.at)), recordFacts(record), ...actions),
  );
}

export interface Hooks {
  readonly api: AdminApi;
  /** Where the dialog opens. */
  readonly dialogs: HTMLElement;
  readonly onApplied: () => void;
  readonly onUnauthorized: () => void;
}

/** Hide, block or show one bean: dry run, dialog, confirmation. */
export function changeBeanState(hooks: Hooks, beanId: string, state: string, reasonId: string): void {
  const change = { bean_id: beanId, state, reason_id: reasonId };
  void confirmedWrite(hooks.dialogs, {
    title: `Set bean ${beanId} to ${label(state)}`,
    dryRun: () => hooks.api.dryRunBeanState(change),
    apply: (id) => hooks.api.setBeanState(change, id),
    describe: (dry) => [...stateLines(dry), `Reason: ${label(reasonId)}`],
    onApplied: hooks.onApplied,
    onUnauthorized: hooks.onUnauthorized,
  });
}

/** One button per state the contract allows (except `skip`), each opening the flow with the chosen reason. */
export function beanStateButtons(hooks: Hooks, beanId: string, reason: HTMLSelectElement, skip?: string): HTMLElement {
  const group = el('div', { class: 'kinds', role: 'group', 'aria-label': `Bean state of ${beanId}` });
  for (const state of idsOf('bean_states')) {
    if (state === skip) continue;
    const text = state === 'visible' ? 'Show bean' : state === 'hidden' ? 'Hide bean' : 'Block bean';
    const b = el('button', { type: 'button', class: 'button', 'data-state': state }, text);
    b.addEventListener('click', () => changeBeanState(hooks, beanId, state, reason.value));
    group.append(b);
  }
  return group;
}

/** Override an automated decision: dry run, dialog, confirmation. */
export function overrideRecord(hooks: Hooks, record: AuditRecord, reasonId: string): void {
  const request = { overrides: record.audit_id, reason_id: reasonId };
  void confirmedWrite(hooks.dialogs, {
    title: `Override ${auditLabel(record.decision_id)}`,
    dryRun: () => hooks.api.dryRunOverride(request),
    apply: (id) => hooks.api.overrideDecision(request, id),
    describe: (dry) => [
      `Decision: ${auditLabel(record.decision_id)} (${label(record.reason_id)}, rule version ${record.version})`,
      ...stateLines(dry),
      `Reason: ${label(reasonId)}`,
      'The original record stays as it is. The override is a new record.',
    ],
    onApplied: hooks.onApplied,
    onUnauthorized: hooks.onUnauthorized,
  });
}
