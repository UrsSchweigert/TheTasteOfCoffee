// Plausibility thresholds (GET /admin/thresholds, POST /admin/thresholds with its dry run;
// ADR 0048). One card per setting with its value and bounds. The value is changed with minus and
// plus buttons in the setting's own step (from audit/v10/audit.json), clamped to the bounds the
// server sent, and a reason chosen from a short closed list. Review opens the shared confirm
// flow. The nightly run does not read stored values yet (M4-T51), so a change has no effect on its results until then; the copy says so.
import audit from '../../../contracts/audit/v10/audit.json';
import type { AdminApi, DryRun, Threshold } from '../api.ts';
import { el } from '../dom.ts';
import { label } from '../labels.ts';
import { confirmedWrite } from './confirm.ts';
import { problemText } from './health.ts';

/** The reasons the operator may give for a change: ids of the closed `reasons` list. */
export const THRESHOLD_REASONS: readonly string[] = ['owner_decision', 'data_error', 'false_positive'];

export function stepOf(settingId: string): number {
  return audit.lists.settings.find((s) => s.id === settingId)?.step ?? 1;
}

export function clamp(value: number, threshold: Threshold): number {
  return Math.min(threshold.maximum, Math.max(threshold.minimum, value));
}

export function renderThreshold(threshold: Threshold, onReview: (value: number, reason: string) => void): HTMLElement {
  const step = stepOf(threshold.setting_id);
  let pending = threshold.value;
  const shown = el('output', { class: 'stepper-value', 'aria-live': 'polite' }, String(pending));
  const less = el('button', { type: 'button', class: 'button', 'aria-label': `Lower ${label(threshold.setting_id)}` }, '−');
  const more = el('button', { type: 'button', class: 'button', 'aria-label': `Raise ${label(threshold.setting_id)}` }, '+');
  const reason = el('select', { 'aria-label': `Reason for ${label(threshold.setting_id)}` });
  for (const id of THRESHOLD_REASONS) reason.append(el('option', { value: id }, label(id)));
  const review = el('button', { type: 'button', class: 'button primary' }, 'Review change');
  const refresh = (): void => {
    shown.textContent = String(pending);
    less.disabled = pending <= threshold.minimum;
    more.disabled = pending >= threshold.maximum;
    review.disabled = pending === threshold.value;
  };
  less.addEventListener('click', () => {
    pending = clamp(pending - step, threshold);
    refresh();
  });
  more.addEventListener('click', () => {
    pending = clamp(pending + step, threshold);
    refresh();
  });
  review.addEventListener('click', () => onReview(pending, reason.value));
  refresh();
  const facts = el('dl', { class: 'facts' });
  const add = (name: string, value: string): void => {
    facts.append(el('div', { class: 'fact' }, el('dt', {}, name), el('dd', {}, value)));
  };
  add('Now', String(threshold.value));
  add('Lowest', String(threshold.minimum));
  add('Highest', String(threshold.maximum));
  add('Step', String(step));
  return el(
    'li',
    { 'data-setting': threshold.setting_id },
    el('article', { class: 'card' }, el('h3', {}, label(threshold.setting_id)), facts, el('div', { class: 'stepper' }, less, shown, more), reason, review),
  );
}

export function showThresholds(api: AdminApi, into: HTMLElement, onUnauthorized: () => void): void {
  let load = 0;
  const list = el('ul', { class: 'cards' });
  const status = el('p', { class: 'note', role: 'status' });
  const dialogs = el('div', { class: 'dialogs' });

  const review = (threshold: Threshold, value: number, reasonId: string): void => {
    const change = { setting_id: threshold.setting_id, value, reason_id: reasonId };
    void confirmedWrite(dialogs, {
      title: `Change ${label(threshold.setting_id)} to ${String(value)}`,
      dryRun: () => api.dryRunThreshold(change),
      apply: (id) => api.changeThreshold(change, id),
      describe: (dry: DryRun) => [
        `${label(threshold.setting_id)}: ${String(dry.effect.from_value ?? threshold.value)} to ${String(dry.effect.to_value ?? value)}`,
        `Reason: ${label(reasonId)}`,
        `Items affected: ${String(dry.effect.items_affected)}`,
        'The new value is stored and audited. The nightly run does not use stored values yet, so it does not change what the run excludes until that is built (M4-T51).',
      ],
      onApplied: () => void fetchAll(),
      onUnauthorized,
    });
  };

  const fetchAll = async (): Promise<void> => {
    const mine = ++load;
    status.setAttribute('role', 'status');
    status.textContent = 'Loading';
    const result = await api.thresholds();
    if (mine !== load) return;
    if (result.kind === 'unauthorized') {
      onUnauthorized();
      return;
    }
    if (result.kind !== 'ok') {
      list.replaceChildren();
      status.setAttribute('role', 'alert');
      status.textContent = problemText(result);
      return;
    }
    list.replaceChildren(...result.value.map((t) => renderThreshold(t, (value, reason) => review(t, value, reason))));
    status.textContent = `${String(result.value.length)} ${result.value.length === 1 ? 'threshold' : 'thresholds'}`;
  };

  into.replaceChildren(
    el('h2', {}, 'Thresholds'),
    el('p', { class: 'note' }, 'The limits the nightly run is meant to use to find implausible brews. A change is checked first and stored. Until M4-T51 is done the nightly run still uses its built-in values, so a change here has no effect on the results yet.'),
    list,
    status,
    dialogs,
  );
  void fetchAll();
}
