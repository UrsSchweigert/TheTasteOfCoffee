// Shelf statistics per coffee (GET /admin/shelf_stats, ADR 0086): counts and a boxplot of the
// days bags stayed on the shelf. Read-only, no typed input; sorting is done with buttons on the
// rows already loaded, and more rows come with the server's cursor. The page shows nothing
// while the stage switch is off (the menu entry stays hidden). The coffee is shown by its
// catalogue name when the answer has one (set as text, never parsed), with its id under it.
import type { AdminApi, ReadResult, ShelfDaysBoxplot, ShelfStatsItem, ShelfStatsPage } from '../api.ts';
import { el } from '../dom.ts';
import { formatTime } from '../labels.ts';
import { problemText } from './health.ts';

const SVG_NS = 'http://www.w3.org/2000/svg';
/** Below this many bags the box is only indicative (ADR 0086 point 1). */
export const FEW_BAGS = 5;
/** Below this many people the numbers describe real people (ADR 0086). */
export const FEW_PEOPLE = 3;

export type SortKey = 'bean' | 'people' | 'bags' | 'finished' | 'median' | 'n';
const SORTS: readonly { readonly key: SortKey; readonly name: string }[] = [
  { key: 'bean', name: 'Coffee' },
  { key: 'people', name: 'People' },
  { key: 'bags', name: 'Bags' },
  { key: 'finished', name: 'Finished' },
  { key: 'median', name: 'Median days' },
  { key: 'n', name: 'n' },
];

/** The five numbers as the page writes them: at most one decimal, no trailing zero. */
export function days(value: number): string {
  return String(Math.round(value * 10) / 10);
}

export function boxplotText(box: ShelfDaysBoxplot): string {
  if (box.n === 0 || box.p50 === undefined) return 'No finished bags with a date yet';
  const parts = [
    `p5 ${days(box.p5 ?? 0)}`,
    `p25 ${days(box.p25 ?? 0)}`,
    `p50 ${days(box.p50)}`,
    `p75 ${days(box.p75 ?? 0)}`,
    `p95 ${days(box.p95 ?? 0)}`,
  ];
  return `Days on the shelf: ${parts.join(', ')}; n ${String(box.n)}${box.n < FEW_BAGS ? '; few bags' : ''}`;
}

function svg<K extends keyof SVGElementTagNameMap>(tag: K, attrs: Readonly<Record<string, string>>, ...children: readonly Node[]): SVGElementTagNameMap[K] {
  const node = document.createElementNS(SVG_NS, tag);
  for (const [name, value] of Object.entries(attrs)) node.setAttribute(name, value);
  node.append(...children);
  return node;
}

const WIDTH = 240;
const HEIGHT = 28;
const PAD = 4;

/** The boxplot as SVG on a scale from 0 to `max` days; null when there is nothing to draw (n = 0). */
export function renderBoxplot(box: ShelfDaysBoxplot, max: number): SVGSVGElement | null {
  const { p5, p25, p50, p75, p95 } = box;
  if (box.n === 0 || p5 === undefined || p25 === undefined || p50 === undefined || p75 === undefined || p95 === undefined) return null;
  const scale = max > 0 ? max : 1;
  const x = (value: number): string => String(Math.round((PAD + (value / scale) * (WIDTH - 2 * PAD)) * 10) / 10);
  const few = box.n < FEW_BAGS;
  const mid = String(HEIGHT / 2);
  const ink = { stroke: 'currentColor', 'stroke-width': '1.5', fill: 'none' };
  const text = boxplotText(box);
  return svg(
    'svg',
    { class: 'boxplot', viewBox: `0 0 ${String(WIDTH)} ${String(HEIGHT)}`, role: 'img', 'aria-label': text, 'data-few': String(few) },
    svg('title', {}, document.createTextNode(text)),
    svg('line', { ...ink, x1: x(p5), x2: x(p95), y1: mid, y2: mid, class: 'whisker' }),
    svg('line', { ...ink, x1: x(p5), x2: x(p5), y1: '8', y2: '20', class: 'cap' }),
    svg('line', { ...ink, x1: x(p95), x2: x(p95), y1: '8', y2: '20', class: 'cap' }),
    svg('rect', {
      ...ink,
      class: 'box',
      x: x(p25),
      y: '5',
      width: String(Math.max(0, Math.round((Number(x(p75)) - Number(x(p25))) * 10) / 10)),
      height: '18',
      ...(few ? { 'stroke-dasharray': '4 3' } : {}),
    }),
    svg('line', { ...ink, 'stroke-width': '3', x1: x(p50), x2: x(p50), y1: '5', y2: '23', class: 'median' }),
  );
}

export function renderStatsRow(item: ShelfStatsItem, max: number): HTMLElement {
  const box = item.days_until_finished;
  const facts = el('dl', { class: 'facts' });
  const add = (name: string, value: string): void => {
    facts.append(el('div', { class: 'fact' }, el('dt', {}, name), el('dd', {}, value)));
  };
  add('People', String(item.people));
  add('Bags', String(item.bags));
  add('Finished', String(item.finished_bags));
  add('Finished with a date', String(item.finished_with_date));
  if (item.left_out > 0) add('Left out (date before the day added)', String(item.left_out));
  const card = el(
    'article',
    { class: 'card', 'data-few-people': String(item.people < FEW_PEOPLE) },
    ...(item.name === undefined ? [el('h3', {}, item.bean_id)] : [el('h3', {}, item.name), el('p', { class: 'note bean-id' }, item.bean_id)]),
    facts,
  );
  const plot = renderBoxplot(box, max);
  if (plot !== null) card.append(plot);
  card.append(el('p', { class: 'note boxplot-text' }, boxplotText(box)));
  if (box.n > 0 && box.n < FEW_BAGS) card.append(el('p', { class: 'note few-bags' }, 'Few bags: the box is only indicative.'));
  return el('li', { 'data-bean': item.bean_id }, card);
}

function sortValue(item: ShelfStatsItem, key: SortKey): number | string | undefined {
  switch (key) {
    case 'bean':
      // By name; a coffee without one goes last in both directions, then by id.
      return item.name?.toLowerCase();
    case 'people':
      return item.people;
    case 'bags':
      return item.bags;
    case 'finished':
      return item.finished_bags;
    case 'median':
      return item.days_until_finished.p50;
    case 'n':
      return item.days_until_finished.n;
  }
}

/** Rows ordered by one column; a missing value (no median at n = 0, no name) goes last in both directions; ties keep the id order. */
export function sortRows(items: readonly ShelfStatsItem[], key: SortKey, descending: boolean): ShelfStatsItem[] {
  const direction = descending ? -1 : 1;
  return [...items].sort((a, b) => {
    const left = sortValue(a, key);
    const right = sortValue(b, key);
    if (left === undefined || right === undefined) {
      if (left === right) return a.bean_id < b.bean_id ? -1 : 1;
      return left === undefined ? 1 : -1;
    }
    if (left !== right) return (left < right ? -1 : 1) * direction;
    return a.bean_id < b.bean_id ? -1 : a.bean_id > b.bean_id ? 1 : 0;
  });
}

/** Reads the first page; the menu entry shows only when the page says the feature is on. */
export function probeShelfStats(api: AdminApi): Promise<ReadResult<ShelfStatsPage>> {
  return api.shelfStats();
}

export function showShelfStats(api: AdminApi, into: HTMLElement, onUnauthorized: () => void, first?: ShelfStatsPage): void {
  const rows: ShelfStatsItem[] = [];
  let sortKey: SortKey = 'bean';
  let descending = false;
  let cursor: string | undefined;
  let computedAt: string | undefined;
  let load = 0;
  const list = el('ul', { class: 'cards' });
  const status = el('p', { class: 'note', role: 'status' });
  const stamp = el('p', { class: 'when' });
  const more = el('button', { type: 'button', class: 'button', hidden: '' }, 'Load more');
  const sorts = el('div', { class: 'kinds', role: 'group', 'aria-label': 'Sort by' });
  const sortButtons: [SortKey, HTMLButtonElement][] = [];

  const draw = (): void => {
    const max = rows.reduce((top, row) => Math.max(top, row.days_until_finished.p95 ?? 0), 0);
    list.replaceChildren(...sortRows(rows, sortKey, descending).map((row) => renderStatsRow(row, max)));
    for (const [key, button] of sortButtons) {
      const active = key === sortKey;
      button.setAttribute('aria-pressed', String(active));
      if (active) button.setAttribute('aria-label', `${SORTS.find((s) => s.key === key)?.name ?? ''}, ${descending ? 'descending' : 'ascending'}`);
      else button.removeAttribute('aria-label');
      const base = SORTS.find((s) => s.key === key)?.name ?? '';
      button.textContent = active ? `${base} ${descending ? '↓' : '↑'}` : base;
    }
    stamp.textContent = computedAt === undefined ? 'Not computed yet.' : `Last computed ${formatTime(computedAt)}`;
  };

  const accept = (page: ShelfStatsPage, append: boolean): void => {
    if (!append) rows.length = 0;
    rows.push(...page.items);
    computedAt = page.computed_at ?? computedAt;
    cursor = page.next_cursor;
    more.hidden = cursor === undefined;
    draw();
    status.setAttribute('role', 'status');
    status.textContent = rows.length === 0 ? 'No coffees counted yet.' : `${String(rows.length)} ${rows.length === 1 ? 'coffee' : 'coffees'} shown${cursor === undefined ? '' : ', more to load'}`;
  };

  const fetchPage = async (append: boolean): Promise<void> => {
    const mine = ++load;
    status.setAttribute('role', 'status');
    status.textContent = 'Loading';
    more.hidden = true;
    const result = await api.shelfStats(append ? cursor : undefined);
    if (mine !== load) return;
    if (result.kind === 'unauthorized') {
      onUnauthorized();
      return;
    }
    if (result.kind !== 'ok') {
      status.setAttribute('role', 'alert');
      status.textContent = problemText(result);
      more.hidden = !append || cursor === undefined;
      return;
    }
    if (!result.value.enabled) {
      into.replaceChildren();
      return;
    }
    accept(result.value, append);
  };

  for (const { key, name } of SORTS) {
    const button = el('button', { type: 'button', class: 'button', 'aria-pressed': String(key === sortKey) }, name);
    button.addEventListener('click', () => {
      descending = key === sortKey ? !descending : false;
      sortKey = key;
      draw();
    });
    sortButtons.push([key, button]);
    sorts.append(button);
  }
  more.addEventListener('click', () => void fetchPage(true));

  into.replaceChildren(
    el('h2', {}, 'Shelf statistics'),
    el(
      'p',
      { class: 'note privacy' },
      'Below 3 people the numbers describe real people. Read them as personal data, and do not share or export them.',
    ),
    el(
      'p',
      { class: 'note' },
      'Days from the day a bag was added to the day it was finished. Box: p25 to p75, line: median, whiskers: p5 and p95. Only people who switched on sharing their shelf are counted.',
    ),
    stamp,
    sorts,
    list,
    status,
    more,
  );
  if (first?.enabled === true) accept(first, false);
  else void fetchPage(false);
}
