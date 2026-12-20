// Placements and their counters (GET /admin/placements, GET /admin/placement_counters, POST
// /admin/placements with its dry run; ADR 0039, ADR 0043). One card per registered placement with
// its anonymous counters for the chosen range, and buttons to change it: switch it on or off,
// change its kind, move it to another region that the registry already has. Nothing is typed, so
// a new placement id cannot be made here (a free id would be free text). Every change goes through
// the shared confirm flow (dry run, dialog, confirmation id).
import type { AdminApi, DryRun, Placement, PlacementCounterDay, ReadResult } from '../api.ts';
import { PLACEMENT_KINDS } from '../api.ts';
import { el } from '../dom.ts';
import { label } from '../labels.ts';
import { confirmedWrite } from './confirm.ts';
import { problemText } from './health.ts';

export const RANGES: readonly { readonly days: number; readonly name: string }[] = [
  { days: 7, name: 'Last 7 days' },
  { days: 30, name: 'Last 30 days' },
];

export interface Totals {
  readonly shown: number;
  readonly tapped: number;
  readonly opened_in_store: number;
}

export function totalsOf(rows: readonly PlacementCounterDay[]): Totals {
  return rows.reduce<Totals>(
    (sum, row) => ({
      shown: sum.shown + row.counts.shown,
      tapped: sum.tapped + row.counts.tapped,
      opened_in_store: sum.opened_in_store + row.counts.opened_in_store,
    }),
    { shown: 0, tapped: 0, opened_in_store: 0 },
  );
}

/** `YYYY-MM-DD` of the UTC day `back` days before `now`. */
export function dayBefore(now: Date, back: number): string {
  return new Date(now.getTime() - back * 86_400_000).toISOString().slice(0, 10);
}

const same = (a: Placement, b: Placement): boolean => a.kind === b.kind && a.active === b.active && a.region_id === b.region_id;

function change(placement: Placement, edit: { kind?: Placement['kind']; active?: boolean; region?: string | undefined }): Placement {
  const region = 'region' in edit ? edit.region : placement.region_id;
  return {
    placement_id: placement.placement_id,
    kind: edit.kind ?? placement.kind,
    active: edit.active ?? placement.active,
    ...(region === undefined ? {} : { region_id: region }),
  };
}

export function describePlacement(placement: Placement): string {
  return `${placement.placement_id}: ${label(placement.kind)}, ${placement.active ? 'on' : 'off'}, ${placement.region_id === undefined ? 'no region' : `region ${placement.region_id}`}`;
}

export function renderCounterLines(rows: readonly PlacementCounterDay[]): HTMLElement {
  const list = el('ul', { class: 'days' });
  for (const row of rows) {
    list.append(el('li', {}, `${row.day}: shown ${String(row.counts.shown)}, tapped ${String(row.counts.tapped)}, opened in store ${String(row.counts.opened_in_store)}`));
  }
  return list;
}

export function renderPlacement(
  placement: Placement,
  rows: readonly PlacementCounterDay[],
  regions: readonly string[],
  onEdit: (next: Placement) => void,
): HTMLElement {
  const total = totalsOf(rows);
  const facts = el('dl', { class: 'facts' });
  const add = (name: string, value: string): void => {
    facts.append(el('div', { class: 'fact' }, el('dt', {}, name), el('dd', {}, value)));
  };
  add('Kind', label(placement.kind));
  add('Region', placement.region_id ?? 'None');
  add('State', placement.active ? 'On' : 'Off');
  add('Shown', String(total.shown));
  add('Tapped', String(total.tapped));
  add('Opened in store', String(total.opened_in_store));

  const toggle = el('button', { type: 'button', class: 'button' }, placement.active ? 'Switch off' : 'Switch on');
  toggle.addEventListener('click', () => onEdit(change(placement, { active: !placement.active })));
  const kinds = el('div', { class: 'kinds', role: 'group', 'aria-label': 'Kind' });
  for (const kind of PLACEMENT_KINDS) {
    const b = el('button', { type: 'button', class: 'button', 'aria-pressed': String(kind === placement.kind) }, label(kind));
    b.addEventListener('click', () => {
      if (kind !== placement.kind) onEdit(change(placement, { kind }));
    });
    kinds.append(b);
  }
  const region = el('select', { 'aria-label': `Region of ${placement.placement_id}` });
  region.append(el('option', { value: '' }, 'No region'));
  for (const id of regions) region.append(el('option', { value: id }, id));
  region.value = placement.region_id ?? '';
  region.addEventListener('change', () => {
    const next = change(placement, { region: region.value === '' ? undefined : region.value });
    if (same(next, placement)) return;
    onEdit(next);
  });
  const card = el('article', { class: 'card', 'data-active': String(placement.active) }, el('h3', {}, placement.placement_id), facts, toggle, kinds, region);
  if (rows.length > 0) card.append(el('details', {}, el('summary', {}, `Days (${String(rows.length)})`), renderCounterLines(rows)));
  else card.append(el('p', { class: 'note' }, 'No counts in this range.'));
  return el('li', { 'data-placement': placement.placement_id }, card);
}

export function showPlacements(api: AdminApi, into: HTMLElement, onUnauthorized: () => void, now: () => Date): void {
  let range = RANGES[0]?.days ?? 7;
  let load = 0;
  const list = el('ul', { class: 'cards' });
  const status = el('p', { class: 'note', role: 'status' });
  const dialogs = el('div', { class: 'dialogs' });
  const ranges = el('div', { class: 'kinds', role: 'group', 'aria-label': 'Range' });
  const rangeButtons: [number, HTMLButtonElement][] = [];

  const edit = (next: Placement): void => {
    void confirmedWrite(dialogs, {
      title: `Change placement ${next.placement_id}`,
      dryRun: () => api.dryRunPlacement(next),
      apply: (id) => api.editPlacement(next, id),
      describe: (dry: DryRun) => [`New state: ${describePlacement(next)}`, `Items affected: ${String(dry.effect.items_affected)}`],
      onApplied: () => void fetchAll(),
      onUnauthorized,
    });
  };

  const fetchAll = async (): Promise<void> => {
    const mine = ++load;
    status.setAttribute('role', 'status');
    status.textContent = 'Loading';
    const today = now();
    const [placements, counters]: [ReadResult<readonly Placement[]>, ReadResult<readonly PlacementCounterDay[]>] = await Promise.all([
      api.placements(),
      api.placementCounters(dayBefore(today, range - 1), dayBefore(today, 0)),
    ]);
    if (mine !== load) return;
    if (placements.kind === 'unauthorized' || counters.kind === 'unauthorized') {
      onUnauthorized();
      return;
    }
    if (placements.kind !== 'ok' || counters.kind !== 'ok') {
      list.replaceChildren();
      status.setAttribute('role', 'alert');
      status.textContent = problemText(placements.kind !== 'ok' ? placements : counters);
      return;
    }
    const regions = [...new Set(placements.value.flatMap((p) => (p.region_id === undefined ? [] : [p.region_id])))].sort();
    list.replaceChildren(
      ...placements.value.map((p) =>
        renderPlacement(
          p,
          counters.value.filter((row) => row.placement_id === p.placement_id),
          regions,
          edit,
        ),
      ),
    );
    status.textContent = placements.value.length === 0 ? 'No placements registered yet.' : `${String(placements.value.length)} ${placements.value.length === 1 ? 'placement' : 'placements'}`;
  };

  for (const { days, name } of RANGES) {
    const b = el('button', { type: 'button', class: 'button', 'aria-pressed': String(days === range) }, name);
    b.addEventListener('click', () => {
      range = days;
      for (const [d, other] of rangeButtons) other.setAttribute('aria-pressed', String(d === range));
      void fetchAll();
    });
    rangeButtons.push([days, b]);
    ranges.append(b);
  }
  into.replaceChildren(
    el('h2', {}, 'Placements'),
    el('p', { class: 'note' }, 'Counters are anonymous counts per placement and day (UTC). No person or device is behind them. New placements are not added here because nothing is typed on this page.'),
    ranges,
    list,
    status,
    dialogs,
  );
  void fetchAll();
}
