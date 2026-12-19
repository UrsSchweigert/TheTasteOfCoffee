// The coach session review list (GET /admin/coach_sessions, ADR 0078 addendum section 7): the
// records of people who switched the review on, newest first, read-only. Nothing in it names or
// reaches a person: the answer has no user id, and the page shows no id of a person (each card carries only the record's own random id). The answer
// text is written by a model; it is shown only through textContent, next to the label "Written by
// AI", with the day the record is deleted. Filters are selects of closed lists (no typed field);
// the day is one of the last 31 UTC days. The menu entry and the view show only while the stage
// switch is on.
import { COACH_OUTCOMES, COACH_TOPICS } from '../api.ts';
import type { AdminApi, CoachOutcome, CoachRequestView, CoachSession, CoachSessionFilter, CoachSessionPage, CoachTopic, ReadResult } from '../api.ts';
import { el } from '../dom.ts';
import { label } from '../labels.ts';
import { problemText } from './health.ts';

/** The label that stands next to every model-written text. */
export const AI_LABEL = 'Written by AI';
/** How many days back the day filter reaches: a record is kept 30 days, so a record of today and of the 30 days before it. */
export const DAYS_BACK = 30;

/** Reads the first page; the menu entry shows only when the page says the feature is on. */
export function probeCoachSessions(api: AdminApi): Promise<ReadResult<CoachSessionPage>> {
  return api.coachSessions({});
}

/** The UTC days of the day filter, today first. */
export function filterDays(now: Date): string[] {
  const today = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  return Array.from({ length: DAYS_BACK + 1 }, (_, back) => new Date(today - back * 86_400_000).toISOString().slice(0, 10));
}

function facts(rows: readonly (readonly [string, string])[]): HTMLElement {
  const list = el('dl', { class: 'facts' });
  for (const [name, value] of rows) list.append(el('div', { class: 'fact' }, el('dt', {}, name), el('dd', {}, value)));
  return list;
}

/** What the phone sent, as ids and numbers in plain words. */
export function requestFacts(request: CoachRequestView): HTMLElement {
  const rows: (readonly [string, string])[] = [
    ['Language', request.language.toUpperCase()],
    ['Vocabulary version', String(request.vocabulary_version)],
    ...request.parameters.map(([name, value]): readonly [string, string] => [label(name), /^[a-z]/.test(value) ? label(value) : value]),
    ...request.criteria.map((c): readonly [string, string] => [`Rating ${label(c.criterion).toLowerCase()}`, `${label(c.direction)}${c.score === undefined ? '' : `, score ${String(c.score)}`}`]),
    ...request.intensities.map((i): readonly [string, string] => [`Intensity ${label(i.dimension).toLowerCase()}`, label(i.direction)]),
    ...request.bean.map(([name, value]): readonly [string, string] => [label(name), /^[a-z]/.test(value) ? label(value) : value]),
    ['Changes offered', request.change_ids.map(label).join(', ')],
  ];
  return facts(rows);
}

export function renderSession(session: CoachSession): HTMLElement {
  const rows: (readonly [string, string])[] = [['Outcome', label(session.outcome)]];
  if (session.topic !== undefined) rows.push(['Topic', label(session.topic)]);
  if (session.change_ids !== undefined) rows.push(['Changes in the answer', session.change_ids.length === 0 ? 'None' : session.change_ids.map(label).join(', ')]);
  if (session.answer_rule !== undefined) rows.push(['Dropped by the rule', label(session.answer_rule)]);
  rows.push(['Units', String(session.units)]);
  const card = el(
    'article',
    { class: 'card' },
    el('h3', {}, session.day),
    el('p', { class: 'when expiry' }, `Deleted on ${session.expires_on}`),
    facts(rows),
  );
  if (session.text !== undefined) {
    card.append(el('div', { class: 'ai-answer' }, el('p', { class: 'ai-label' }, AI_LABEL), el('p', { class: 'ai-text' }, session.text)));
  }
  card.append(el('details', { class: 'request' }, el('summary', {}, 'What the phone sent'), requestFacts(session.request)));
  return el('li', { 'data-record': session.record_id }, card);
}

export function showCoachSessions(api: AdminApi, into: HTMLElement, onUnauthorized: () => void, first?: CoachSessionPage, now: () => Date = () => new Date()): void {
  const filter: { day?: string; topic?: CoachTopic; outcome?: CoachOutcome } = {};
  const controls = el('form', { class: 'filters', 'aria-label': 'Filters' });
  const list = el('ul', { class: 'cards' });
  const status = el('p', { class: 'note', role: 'status' });
  const more = el('button', { type: 'button', class: 'button', hidden: '' }, 'Load more');
  let cursor: string | undefined;
  let load = 0;

  const accept = (page: CoachSessionPage, append: boolean): void => {
    if (!append) list.replaceChildren();
    for (const session of page.items) list.append(renderSession(session));
    cursor = page.next_cursor;
    more.hidden = cursor === undefined;
    status.setAttribute('role', 'status');
    status.textContent = list.children.length === 0 ? 'No sessions match.' : '';
  };

  const fetchPage = async (append: boolean): Promise<void> => {
    const mine = ++load;
    status.setAttribute('role', 'status');
    status.textContent = 'Loading';
    more.hidden = true;
    const asked: CoachSessionFilter = { ...filter };
    const result = await api.coachSessions(asked, append ? cursor : undefined);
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
    // The switch went off while the page was open: the view disappears.
    if (!result.value.enabled) {
      into.replaceChildren();
      return;
    }
    accept(result.value, append);
  };

  const addSelect = (key: keyof CoachSessionFilter, name: string, ids: readonly string[], show: (id: string) => string): void => {
    const select = el('select', { name: key, 'aria-label': name }, el('option', { value: '' }, `${name}: any`));
    for (const id of ids) select.append(el('option', { value: id }, show(id)));
    select.addEventListener('change', () => {
      if (select.value === '') delete filter[key];
      else (filter as Record<string, string>)[key] = select.value;
      void fetchPage(false);
    });
    controls.append(select);
  };
  addSelect('day', 'Day', filterDays(now()), (id) => id);
  addSelect('topic', 'Topic', COACH_TOPICS, label);
  addSelect('outcome', 'Outcome', COACH_OUTCOMES, label);
  controls.addEventListener('submit', (event) => {
    event.preventDefault();
  });
  more.addEventListener('click', () => void fetchPage(true));

  into.replaceChildren(
    el('h2', {}, 'Coach sessions'),
    el(
      'p',
      { class: 'note privacy' },
      'Sessions of people who switched on the coach session review. There are no names or accounts here, and nothing on this page can identify or contact a person. Do not share or export it.',
    ),
    el('p', { class: 'note' }, `Each record is deleted 30 days after its day, or at once when the person switches the review off or deletes the account. Texts marked "${AI_LABEL}" were written by the model; the person was shown them too.`),
    controls,
    list,
    status,
    more,
  );
  if (first?.enabled === true) accept(first, false);
  else void fetchPage(false);
}
