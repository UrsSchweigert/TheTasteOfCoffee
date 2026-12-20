// Nightly health (GET /admin/rebuild_status): the last run and whether it is healthy.
import type { AdminApi, RebuildStatus, ReadResult } from '../api.ts';
import { el } from '../dom.ts';
import { formatTime, label } from '../labels.ts';

export function problemText(result: ReadResult<unknown>): string {
  switch (result.kind) {
    case 'forbidden':
      return 'This account may not read this.';
    case 'not_found':
      return 'No account with this id.';
    case 'limited':
      return 'Too many requests. Try again in a moment.';
    default:
      return 'The answer could not be read. Try again.';
  }
}

function fact(name: string, value: string): HTMLElement {
  return el('div', { class: 'fact' }, el('dt', {}, name), el('dd', {}, value));
}

export function renderHealth(status: RebuildStatus): HTMLElement {
  const run = status.last_run;
  const card = el('article', { class: 'card', 'data-state': status.healthy ? 'healthy' : 'unhealthy' });
  card.append(el('h2', {}, status.healthy ? 'Nightly run is healthy' : 'Nightly run needs a look'));
  if (run === undefined) {
    card.append(el('p', {}, 'No run recorded yet.'));
    return card;
  }
  const facts = el('dl', { class: 'facts' });
  facts.append(
    fact('Outcome', label(run.outcome)),
    fact('Finished', formatTime(run.at)),
    fact('Duration', `${String(run.duration_s)} s`),
    fact('Alarm', run.alarm ? 'Raised' : 'Quiet'),
  );
  for (const [key, count] of Object.entries(run.counts)) facts.append(fact(label(key), String(count)));
  card.append(facts);
  return card;
}

export async function showHealth(api: AdminApi, into: HTMLElement): Promise<'unauthorized' | 'done'> {
  into.replaceChildren(el('p', { class: 'note', role: 'status' }, 'Loading'));
  const result = await api.rebuildStatus();
  if (result.kind === 'unauthorized') return 'unauthorized';
  if (result.kind === 'ok') into.replaceChildren(renderHealth(result.value));
  else into.replaceChildren(el('p', { class: 'note', role: 'alert' }, problemText(result)));
  return 'done';
}
