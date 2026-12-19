import { beforeEach, describe, expect, it } from 'vitest';
import { COACH_ANSWER_RULES, COACH_CHANGES, COACH_OUTCOMES, COACH_TOPICS, parseCoachSession, parseCoachSessionPage } from '../src/api.ts';
import { setLanguage } from '../src/labels.ts';
import { AI_LABEL, filterDays, renderSession } from '../src/views/coach-sessions.ts';
import { settle, signedIn } from './helpers.ts';
import type { Handler } from './helpers.ts';

const ID = (n: number): string => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const TEXT = 'A finer grind slows the water down, so more of the sweet parts dissolve.';
const request = {
  vocabulary_version: 7,
  language: 'en',
  parameters: { method: 'espresso', dose_dg: 180, water_g: 36, water_temp_c: 93, brew_time_s: 28, grind_normalised: 3, grinder: 'niche_zero' },
  criteria: [{ criterion: 'acidity', direction: 'too_high', score: 4 }],
  intensities: [{ dimension: 'bitterness', direction: 'too_low' }],
  change_ids: ['grind_finer', 'water_hotter'],
  roast_level: 'light',
  days_since_roast: 12,
};
const answered = { record_id: ID(1), day: '2026-12-08', expires_on: '2027-01-07', outcome: 'answered', request, topic: 'preparation', change_ids: ['grind_finer'], text: TEXT, units: 640 };
const dropped = { record_id: ID(2), day: '2026-12-07', expires_on: '2027-01-06', outcome: 'unusable_answer', request, answer_rule: 'link', units: 700 };
const notCoffee = { record_id: ID(3), day: '2026-12-07', expires_on: '2027-01-06', outcome: 'not_coffee', request, topic: 'not_coffee', change_ids: [], units: 300 };
const page = { enabled: true, items: [answered, dropped, notCoffee] };

beforeEach(() => {
  setLanguage('en');
  window.sessionStorage.clear();
});

const NAV = 5;
function routes(body: (url: URL) => unknown, status = 200): Handler {
  return (url) => (url.pathname === '/admin/coach_sessions' ? { status, body: body(url) } : { status: 404 });
}
async function open(handler: Handler): ReturnType<typeof signedIn> {
  const harness = await signedIn(handler);
  harness.root.querySelectorAll<HTMLButtonElement>('nav button')[NAV]?.click();
  await settle();
  return harness;
}
const sessionCalls = (calls: { url: string }[]): URL[] => calls.map((call) => new URL(call.url)).filter((url) => url.pathname === '/admin/coach_sessions');

describe('the coach sessions view', () => {
  it('shows each record with the label "Written by AI" next to the text and the day it is deleted', async () => {
    const { root } = await open(routes(() => page));
    expect(root.querySelector('nav button[aria-current="page"]')?.textContent).toBe('Coach sessions');
    const rows = root.querySelectorAll('ul.cards > li');
    expect(rows).toHaveLength(3);
    const first = rows[0];
    expect(first?.querySelector('h3')?.textContent).toBe('2026-12-08');
    expect(first?.querySelector('.expiry')?.textContent).toBe('Deleted on 2027-01-07');
    expect(first?.querySelector('.ai-answer .ai-label')?.textContent).toBe(AI_LABEL);
    expect(first?.querySelector('.ai-answer .ai-text')?.textContent).toBe(TEXT);
    expect(first?.querySelector('.ai-label')?.nextElementSibling?.className).toBe('ai-text');
    expect(first?.textContent).toContain('TopicPreparation');
    expect(first?.textContent).toContain('Changes in the answerGrind finer');
    expect(first?.textContent).toContain('Units640');
    // Only a record with a text has the AI label.
    expect(rows[1]?.querySelector('.ai-label')).toBeNull();
    expect(rows[1]?.textContent).toContain('Dropped by the ruleLink');
    expect(rows[2]?.querySelector('.ai-label')).toBeNull();
    expect(rows[2]?.textContent).toContain('Changes in the answerNone');
    expect(rows[0]?.getAttribute('data-record')).toBe(ID(1));
  });

  it('shows what the phone sent: ids and numbers in words', async () => {
    const { root } = await open(routes(() => page));
    const sent = root.querySelector('li details.request')?.textContent ?? '';
    for (const part of ['MethodEspresso', 'Dose dg180', 'Water temp c93', 'Rating acidityToo high, score 4', 'Intensity bitternessToo low', 'Changes offeredGrind finer, Water hotter', 'Days since roast12', 'Roast levelLight', 'GrinderNiche zero']) {
      expect(sent, part).toContain(part);
    }
  });

  it('has nothing that names or reaches a person: no user, account or key field, no link, no input', async () => {
    const { root } = await open(routes(() => page));
    const html = root.querySelector('main')?.innerHTML ?? '';
    expect(html).not.toMatch(/user_id|review_key|COACH_REVIEW|mailto:|href=|<a /i);
    expect(root.querySelectorAll('a, input, textarea')).toHaveLength(0);
    expect(root.querySelector('.privacy')?.textContent).toContain('nothing on this page can identify or contact a person');
  });

  it('sets the answer text as text, never as markup', () => {
    const row = renderSession({ ...(parseCoachSession(answered) as NonNullable<ReturnType<typeof parseCoachSession>>), text: '<img src=x onerror=alert(1)><b>Hello</b>' });
    expect(row.querySelector('img, b, script')).toBeNull();
    expect(row.querySelector('.ai-text')?.textContent).toBe('<img src=x onerror=alert(1)><b>Hello</b>');
  });

  it('is hidden while enabled is false: no menu entry and nothing to read', async () => {
    const { root } = await signedIn(routes(() => ({ enabled: false, items: [] })));
    const names = [...root.querySelectorAll('nav button')].map((b) => b.textContent);
    expect(names).not.toContain('Coach sessions');
    expect(names.at(-1)).toBe('Sign out');
  });

  it('shows the menu entry when enabled, before Sign out', async () => {
    const { root } = await signedIn(routes(() => page));
    expect([...root.querySelectorAll('nav button')].map((b) => b.textContent).slice(-2)).toEqual(['Coach sessions', 'Sign out']);
  });

  it('puts the shelf statistics entry before the coach entry when both are on', async () => {
    const both: Handler = (url) => {
      if (url.pathname === '/admin/coach_sessions') return { status: 200, body: page };
      if (url.pathname === '/admin/shelf_stats') return { status: 200, body: { enabled: true, items: [] } };
      return { status: 404 };
    };
    const { root } = await signedIn(both);
    expect([...root.querySelectorAll('nav button')].map((b) => b.textContent).slice(-3)).toEqual(['Shelf stats', 'Coach sessions', 'Sign out']);
  });

  it('keeps the entry hidden when the answer fails or does not fit the contract', async () => {
    const failed = await signedIn(() => ({ status: 403 }));
    expect([...failed.root.querySelectorAll('nav button')].map((b) => b.textContent)).not.toContain('Coach sessions');
    const odd = await signedIn(routes(() => ({ enabled: true, items: [{ ...answered, user_id: 'x' }] })));
    expect([...odd.root.querySelectorAll('nav button')].map((b) => b.textContent)).not.toContain('Coach sessions');
  });

  it('filters with selects of closed lists and asks the server again with the filter', async () => {
    const { root, calls } = await open(routes(() => page));
    const select = (name: string): HTMLSelectElement => root.querySelector<HTMLSelectElement>(`select[name="${name}"]`) as HTMLSelectElement;
    expect([...select('topic').options].map((o) => o.value)).toEqual(['', ...COACH_TOPICS]);
    expect([...select('outcome').options].map((o) => o.value)).toEqual(['', ...COACH_OUTCOMES]);
    // The day list: today (the page clock is 2026-12-09) and the 30 days before it.
    const days = [...select('day').options].map((o) => o.value);
    expect(days).toHaveLength(32);
    expect(days[1]).toBe('2026-12-09');
    expect(days[31]).toBe('2026-11-09');
    select('topic').value = 'tasting';
    select('topic').dispatchEvent(new Event('change'));
    await settle();
    select('outcome').value = 'answered';
    select('outcome').dispatchEvent(new Event('change'));
    select('day').value = '2026-12-08';
    select('day').dispatchEvent(new Event('change'));
    await settle();
    const last = sessionCalls(calls).at(-1);
    expect(last?.searchParams.get('topic')).toBe('tasting');
    expect(last?.searchParams.get('outcome')).toBe('answered');
    expect(last?.searchParams.get('day')).toBe('2026-12-08');
    select('topic').value = '';
    select('topic').dispatchEvent(new Event('change'));
    await settle();
    expect(sessionCalls(calls).at(-1)?.searchParams.has('topic')).toBe(false);
  });

  it('loads more with the server cursor and says when nothing matches', async () => {
    const handler = routes((url) => (url.searchParams.get('cursor') === 'abc' ? { enabled: true, items: [notCoffee] } : { enabled: true, items: [answered], next_cursor: 'abc' }));
    const { root, calls } = await open(handler);
    const more = root.querySelector<HTMLButtonElement>('button.button:not([hidden])');
    expect(more?.textContent).toBe('Load more');
    more?.click();
    await settle();
    expect(root.querySelectorAll('ul.cards > li')).toHaveLength(2);
    expect(sessionCalls(calls).at(-1)?.searchParams.get('cursor')).toBe('abc');
    const empty = await open(routes(() => ({ enabled: true, items: [] })));
    expect(empty.root.textContent).toContain('No sessions match.');
  });

  it('says so when the read fails, without a record', async () => {
    const handler: Handler = (url) => (url.pathname === '/admin/coach_sessions' ? (url.searchParams.size === 0 ? { status: 200, body: page } : { status: 403 }) : { status: 404 });
    const { root } = await open(handler);
    const select = root.querySelector<HTMLSelectElement>('select[name="outcome"]') as HTMLSelectElement;
    select.value = 'answered';
    select.dispatchEvent(new Event('change'));
    await settle();
    expect(root.querySelector('[role="alert"]')?.textContent).toBe('This account may not read this.');
  });

  it('sends the operator token and nothing else with the request', async () => {
    const { calls } = await open(routes(() => page));
    const call = calls.find((c) => new URL(c.url).pathname === '/admin/coach_sessions');
    expect(call?.init?.method).toBe('GET');
    expect(call?.init?.body).toBeUndefined();
  });
});

describe('the day filter', () => {
  it('lists today and the 30 days before it, in UTC', () => {
    const days = filterDays(new Date('2026-12-09T23:59:00Z'));
    expect(days).toHaveLength(31);
    expect(days[0]).toBe('2026-12-09');
    expect(days[30]).toBe('2026-11-09');
  });
});

describe('the strict parser', () => {
  it('accepts the three outcomes as the contract shapes them', () => {
    expect(parseCoachSessionPage(page)?.items).toHaveLength(3);
    expect(parseCoachSessionPage({ enabled: false, items: [] })).toEqual({ enabled: false, items: [] });
    expect(parseCoachSession(answered)).toMatchObject({ record_id: ID(1), expires_on: '2027-01-07', text: TEXT });
  });

  it('refuses a property the contract does not have, in the page, the record or the request', () => {
    expect(parseCoachSessionPage({ ...page, computed_at: '2026-12-09T00:00:00Z' })).toBeUndefined();
    for (const extra of [{ user_id: 'x' }, { review_key: ID(9) }, { pk: 'COACH_REVIEW#x' }, { gsi1sk: 'x' }, { type: 'COACH_REVIEW' }, { expires_at: 1 }]) {
      expect(parseCoachSession({ ...answered, ...extra }), JSON.stringify(extra)).toBeUndefined();
    }
    expect(parseCoachSession({ ...answered, request: { ...request, user_id: 'x' } })).toBeUndefined();
    expect(parseCoachSession({ ...answered, request: { ...request, parameters: { ...request.parameters, shelf_id: 'x' } } })).toBeUndefined();
  });

  it('refuses values outside the closed lists, ids and ranges', () => {
    const bad: Record<string, unknown>[] = [
      { outcome: 'maybe' },
      { topic: 'cooking' },
      { change_ids: ['grind_sideways'] },
      { change_ids: ['grind_finer', 'grind_finer'] },
      { record_id: 'not-a-uuid' },
      { record_id: ID(1).replace('0000', 'ABCD') },
      { day: '2026-02-30' },
      { day: '2026-12-08T10:00:00Z' },
      { units: -1 },
      { units: 1.5 },
      { text: '' },
      { text: 'x'.repeat(601) },
      { text: 7 },
      // The expiry is the day plus 30 days.
      { expires_on: '2027-01-08' },
      { expires_on: '2026-12-08' },
    ];
    for (const change of bad) expect(parseCoachSession({ ...answered, ...change }), JSON.stringify(change)).toBeUndefined();
    for (const change of [{ language: 'fr' }, { vocabulary_version: 0 }, { change_ids: [] }, { change_ids: ['nope'] }, { days_since_roast: 366 }, { roast_level: 'Light roast' }, { criteria: [{ criterion: 'acidity', direction: 'sideways' }] }, { criteria: [{ criterion: 'acidity', direction: 'too_high', score: 4.3 }] }, { intensities: [{ dimension: 'body', direction: 'too_low' }, { dimension: 'body', direction: 'too_high' }] }]) {
      expect(parseCoachSession({ ...answered, request: { ...request, ...change } }), JSON.stringify(change)).toBeUndefined();
    }
    for (const change of [{ method: 'Espresso' }, { dose_dg: 49 }, { water_temp_c: 101 }, { grind_normalised: 3.2 }, { grind_setting: 241 }, { milk: 'Oat milk' }]) {
      expect(parseCoachSession({ ...answered, request: { ...request, parameters: { ...request.parameters, ...change } } }), JSON.stringify(change)).toBeUndefined();
    }
  });

  it('refuses a record whose fields do not belong to its outcome', () => {
    expect(parseCoachSession({ ...dropped, text: TEXT })).toBeUndefined();
    expect(parseCoachSession({ ...dropped, topic: 'tasting' })).toBeUndefined();
    expect(parseCoachSession({ ...dropped, answer_rule: undefined })).toBeUndefined();
    expect(parseCoachSession({ ...dropped, answer_rule: 'invented' })).toBeUndefined();
    expect(parseCoachSession({ ...notCoffee, text: TEXT })).toBeUndefined();
    expect(parseCoachSession({ ...notCoffee, topic: 'tasting' })).toBeUndefined();
    expect(parseCoachSession({ ...answered, text: undefined })).toBeUndefined();
    expect(parseCoachSession({ ...answered, topic: 'not_coffee' })).toBeUndefined();
    expect(parseCoachSession({ ...answered, answer_rule: 'link' })).toBeUndefined();
  });

  it('refuses a page that lists records while it says it is off, more than 100 items and a cursor that is not a cursor', () => {
    expect(parseCoachSessionPage({ enabled: false, items: [answered] })).toBeUndefined();
    expect(parseCoachSessionPage({ enabled: true, items: Array.from({ length: 101 }, (_, n) => ({ ...answered, record_id: ID(n + 1) })) })).toBeUndefined();
    expect(parseCoachSessionPage({ ...page, next_cursor: 'a b' })).toBeUndefined();
    expect(parseCoachSessionPage({ enabled: 'yes', items: [] })).toBeUndefined();
    expect(parseCoachSessionPage({ enabled: true })).toBeUndefined();
    expect(parseCoachSessionPage(null)).toBeUndefined();
  });
});

describe('the lists match the admin contract', () => {
  it('outcomes, topics, answer rules and changes are the contract\'s', async () => {
    const admin = await import('../../backend/src/generated/admin.ts');
    expect([...COACH_OUTCOMES]).toEqual(admin.CoachSessionOutcomeSchema.options);
    expect([...COACH_TOPICS]).toEqual(admin.CoachTopicSchema.options);
    expect([...COACH_ANSWER_RULES]).toEqual(admin.CoachAnswerRuleSchema.options);
    expect([...COACH_CHANGES]).toEqual(admin.DialinChangeSchema.options);
  });

  it('a record the contract accepts is a record the page accepts, and the other way', async () => {
    const admin = await import('../../backend/src/generated/admin.ts');
    for (const item of page.items) {
      expect(admin.AdminCoachSessionSchema.safeParse(item).success).toBe(true);
      expect(parseCoachSession(item)).toBeDefined();
    }
    expect(admin.AdminCoachSessionSchema.safeParse({ ...answered, user_id: 'x' }).success).toBe(false);
    expect(parseCoachSession({ ...answered, user_id: 'x' })).toBeUndefined();
  });
});
