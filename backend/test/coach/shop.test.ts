// The shop explanation route (ADR 0078 addendum of 2026-12-19): the same checks in the same order as
// the dial-in route, its own request rules, prompt and answer form, credits spent once, and no
// content in any output. Real coach repository on an in-memory table, in-memory profiles and a fake
// model client.
import { describe, expect, it } from 'vitest';
import { createCoachApi } from '../../src/coach/api.ts';
import type { CoachDependencies } from '../../src/coach/api.ts';
import { ANSWER_RULES, checkShopAnswer } from '../../src/coach/answer.ts';
import { CoachModelError } from '../../src/coach/model-client.ts';
import type { CoachModelClient, CoachModelRequest, CoachModelResponse } from '../../src/coach/model-client.ts';
import { buildShopPrompt, shopRulesHold } from '../../src/coach/shop.ts';
import { PromptTooLargeError } from '../../src/coach/prompt.ts';
import { CoachErrorSchema, CoachShopExplanationSchema, CoachShopRequestSchema } from '../../src/generated/contract.ts';
import type { CoachShopRequest } from '../../src/generated/contract.ts';
import { CoachRepository, userPk } from '../../src/repository/index.ts';
import { verifiedUserId } from '../events.ts';
import { FakeStore } from '../api/fake-store.ts';
import { ALICE_SUB, BOB_SUB, apiEvent, harness } from '../api/helpers.ts';
import type { Response } from '../api/helpers.ts';
import { FakeReviewRecords } from './fake-review.ts';
import { FakeTable } from './fake-table.ts';
import { answerText, captureOutput, testConfig } from './support.ts';

const T0 = new Date('2026-12-19T10:00:00.000Z');
const ALICE = verifiedUserId(ALICE_SUB);

const SHOP_TEXT_EN =
  'Bag 2 is ranked first because its medium roast and its washed process are close to the coffees you rated well, and bag 1 follows because it shares the fruity side. The order stays as the rules gave it, with bag 3 last.';
const SHOP_TEXT_DE =
  'Beutel 2 steht auf Platz eins, weil die mittlere Röstung und die gewaschene Aufbereitung zu den Kaffees passen, die du gut bewertet hast. Beutel 1 folgt, weil er auch fruchtig ist, und Beutel 3 steht auf dem letzten Platz.';

/** Three bags the catalogue knows (positions 1 to 3, in the order scanned) and two more the catalogue did not know. */
function shopRequest(overrides: Partial<CoachShopRequest> = {}): CoachShopRequest {
  return {
    vocabulary_version: 7,
    language: 'en',
    candidates: [
      { position: 1, rank: 2, fit_percent: 71, roast_level: 'light', process: 'natural', origin: 'ethiopia', species: 'arabica', flavour_categories: ['fruity'] },
      { position: 2, rank: 1, fit_percent: 88, roast_level: 'medium', process: 'washed', origin: 'kenya', variety: 'typica' },
      { position: 3, rank: 3, fit_percent: 40 },
    ],
    unknown_bags: 2,
    taste: { rated_brews: 12, well_rated_brews: 5, roast_levels: ['medium'], processes: ['washed'], origins: ['kenya'], flavour_categories: ['fruity'] },
    ...overrides,
  };
}

function shopAnswer(overrides: Record<string, unknown> = {}): string {
  return answerText({ topic: 'tasting', candidate_positions: [2, 1, 3], text: SHOP_TEXT_EN, ...overrides });
}

class FakeModel implements CoachModelClient {
  public readonly calls: CoachModelRequest[] = [];
  public reply: (request: CoachModelRequest) => Promise<CoachModelResponse> = () => Promise.resolve(answered(shopAnswer()));
  public explain(request: CoachModelRequest): Promise<CoachModelResponse> {
    this.calls.push(request);
    return this.reply(request);
  }
}

function answered(text: string, inputTokens = 1200, outputTokens = 300, stopReason = 'end_turn'): CoachModelResponse {
  return { text, stopReason, usage: { inputTokens, outputTokens } };
}

type Access = 'paid' | 'trial' | 'free' | 'expired';

function profile(store: FakeStore, sub: string, access: Access, consent: { ai_coach?: boolean; coach_review?: boolean } = { ai_coach: true }): void {
  const pk = userPk(verifiedUserId(sub));
  store.profiles.set(pk, { locale: 'en', consent: { contribute_to_aggregates: false, ...consent } });
  const subscription = { product_id: 'explore_annual' as const, source: 'apple_transaction' as const, environment: 'production' as const };
  store.profileMeta.set(pk, {
    createdAt: access === 'trial' ? '2026-12-15T00:00:00.000Z' : '2026-01-01T00:00:00.000Z',
    ...(access === 'paid' ? { subscription: { ...subscription, expires_at: '2099-01-01T00:00:00.000Z' } } : {}),
    ...(access === 'expired' ? { subscription: { ...subscription, expires_at: '2026-06-01T00:00:00.000Z' } } : {}),
  });
}

function world(options: { access?: Access; consent?: { ai_coach?: boolean; coach_review?: boolean }; reviewOn?: boolean; config?: ReturnType<typeof testConfig> | undefined } = {}) {
  const table = new FakeTable();
  const store = new FakeStore();
  const model = new FakeModel();
  const records = new FakeReviewRecords();
  const config = 'config' in options ? options.config : testConfig();
  const coach = new CoachRepository({ client: table.client, tableName: 'cupmark-test-main', config: config ?? testConfig(), sleep: () => new Promise((resolve) => setImmediate(resolve)) });
  let on = true;
  let clock = T0.getTime();
  const deps: CoachDependencies = { config, enabled: () => Promise.resolve(on), store: coach, model, review: { enabled: () => Promise.resolve(options.reviewOn ?? false), records } };
  const h = harness({ store, now: () => new Date(clock), retryDelayMs: () => 0, coach: deps });
  profile(store, ALICE_SUB, options.access ?? 'paid', options.consent ?? { ai_coach: true });
  return {
    h,
    table,
    model,
    store,
    coach,
    records,
    setSwitch: (value: boolean) => {
      on = value;
    },
    advance: (seconds: number) => {
      clock += seconds * 1000;
    },
    post: (body: unknown = shopRequest(), sub = ALICE_SUB) => h.call('POST', '/coach/shop_explanations', { sub, json: body }),
  };
}

const coachItems = (w: { table: FakeTable }): string => JSON.stringify([...w.table.items.entries()].filter(([key]) => key.includes('COACH')));

function expectRefusal(response: Response, status: number, code: string): void {
  expect(response.status).toBe(status);
  expect(CoachErrorSchema.parse(response.body).code).toBe(code);
  expect(response.result.headers?.['cache-control']).toBe('no-store');
}

describe('shopRulesHold: what the schema cannot say', () => {
  it('accepts the request of the tests', () => {
    expect(CoachShopRequestSchema.safeParse(shopRequest()).success).toBe(true);
    expect(shopRulesHold(shopRequest())).toBe(true);
  });

  const bag = (position: number, rank: number) => ({ position, rank, fit_percent: 50 });
  it.each([
    ['a repeated position', shopRequest({ candidates: [bag(1, 1), bag(1, 2)], unknown_bags: 0 })],
    ['a repeated rank', shopRequest({ candidates: [bag(1, 1), bag(2, 1)], unknown_bags: 0 })],
    ['a rank above the number of candidates', shopRequest({ candidates: [bag(1, 1), bag(2, 3)], unknown_bags: 0 })],
    ['candidates and unknown bags above 5', shopRequest({ candidates: [bag(1, 1), bag(2, 2), bag(3, 3)], unknown_bags: 3 })],
    ['five candidates and one unknown bag', shopRequest({ candidates: [bag(1, 1), bag(2, 2), bag(3, 3), bag(4, 4), bag(5, 5)], unknown_bags: 1 })],
    ['more well-rated brews than rated brews', shopRequest({ taste: { rated_brews: 4, well_rated_brews: 5 } })],
  ])('refuses %s', (_, request) => {
    expect(CoachShopRequestSchema.safeParse(request).success).toBe(true);
    expect(shopRulesHold(request)).toBe(false);
  });

  it('accepts the edges: 5 bags in total, equal brew counts, ranks 1 to n in any position order', () => {
    expect(shopRulesHold(shopRequest({ candidates: [bag(5, 2), bag(1, 1)], unknown_bags: 3 }))).toBe(true);
    expect(shopRulesHold(shopRequest({ taste: { rated_brews: 5, well_rated_brews: 5 } }))).toBe(true);
    expect(shopRulesHold(shopRequest({ candidates: [bag(1, 1), bag(2, 2), bag(3, 3), bag(4, 4), bag(5, 5)], unknown_bags: 0 }))).toBe(true);
  });
});

describe('the shop prompt', () => {
  const config = testConfig();

  it('lists the bags in the given order by position and rank, with words from the labels, and only the count of unknown bags', () => {
    const prompt = buildShopPrompt(shopRequest(), config.inputTokenBound);
    const lines = prompt.user.split('\n');
    expect(lines.indexOf('bag 2: rank 1 of 3, fit 88 percent')).toBeLessThan(lines.indexOf('bag 1: rank 2 of 3, fit 71 percent'));
    expect(lines.indexOf('bag 1: rank 2 of 3, fit 71 percent')).toBeLessThan(lines.indexOf('bag 3: rank 3 of 3, fit 40 percent'));
    expect(prompt.user).toContain('roast level: Light');
    expect(prompt.user).toContain('bags the app did not know, not ranked: 2');
    expect(prompt.user).toContain('brews rated: 12, rated well: 5');
    expect(prompt.user).toContain('favourite origins: Kenya');
    expect(prompt.user).not.toMatch(/\bethiopia\b|\bwashed\b|fruity|[a-z]+_[a-z]+/);
  });

  it('the system prompt keeps the topic limit and the rules: given order only, no names, no brands or prices, unknown bags only counted', () => {
    const { system } = buildShopPrompt(shopRequest(), config.inputTokenBound);
    expect(system).toContain('You only talk about coffee');
    expect(system).toContain('The order under BAGS is final');
    expect(system).toContain('Never change, add, remove or reorder it');
    expect(system).toContain('never say a bag is better or worse than its rank says');
    expect(system).toMatch(/Never invent a name, a maker, a brand, a roaster, a price/);
    expect(system).toContain('Bags the app did not know are only counted');
    expect(system).toContain('at most 450 characters');
    expect(system).toContain('Write it in English. Address the person as "you".');
    expect(system).toContain('"candidate_positions"');
    expect(system).toContain('exactly in the order of the ranks shown under BAGS, rank 1 first');
    expect(system).toContain('Never put a lower-ranked bag first, even if its fit sounds better');
    expect(system).toContain('at most 4 sentences under 20 words each, one per bag');
    expect(system).toContain('exactly the three keys topic, candidate_positions and text and no other key');
    expect(system).toContain('nothing else, no code fence');
    expect(system).not.toContain('{LANGUAGE}');
    expect(system).not.toContain('{ADDRESS}');
  });

  it('writes German with du', () => {
    const prompt = buildShopPrompt(shopRequest({ language: 'de' }), config.inputTokenBound);
    expect(prompt.system).toContain('Write it in German. Address the person informally with "du", never "Sie".');
    expect(prompt.user).toContain('Answer in German.');
    expect(prompt.user).toContain('roast level: Hell');
  });

  it('the largest request fits the input bound in both languages, and a bound that is too small throws', () => {
    const full: CoachShopRequest = {
      vocabulary_version: 7,
      language: 'de',
      candidates: Array.from({ length: 5 }, (_, n) => ({
        position: n + 1,
        rank: 5 - n,
        fit_percent: 100,
        roast_level: 'medium_light' as const,
        process: 'carbonic_maceration' as const,
        origin: 'democratic_republic_of_the_congo' as const,
        species: 'arabica_robusta_blend' as const,
        variety: 'red_bourbon' as const,
        flavour_categories: ['fruity', 'citrus', 'tropical', 'floral'] as CoachShopRequest['candidates'][number]['flavour_categories'],
      })),
      taste: { rated_brews: 100000, well_rated_brews: 100000, roast_levels: ['light', 'medium', 'dark'], processes: ['washed', 'natural'], origins: ['kenya', 'ethiopia'], flavour_categories: ['fruity', 'citrus'] },
    };
    for (const language of ['en', 'de'] as const) {
      expect(() => buildShopPrompt({ ...full, language }, config.inputTokenBound)).not.toThrow();
    }
    expect(() => buildShopPrompt(full, 10)).toThrow(PromptTooLargeError);
  });
});

describe('the shop answer form check', () => {
  const request = shopRequest();
  const check = (text: string, stopReason = 'end_turn', req: CoachShopRequest = request) => checkShopAnswer({ text, stopReason }, req);

  it('accepts the fixed form with positions of the request', () => {
    expect(check(shopAnswer())).toEqual({ ok: true, answer: { topic: 'tasting', candidate_positions: [2, 1, 3], text: SHOP_TEXT_EN } });
    expect(check(shopAnswer({ candidate_positions: [] }))).toMatchObject({ ok: true });
  });

  const fence = '```';
  it.each([
    ['json fence', `${fence}json\n${shopAnswer()}\n${fence}`],
    ['json fence, trailing newline', `${fence}json\n${shopAnswer()}\n${fence}\n`],
    ['plain fence', `${fence}\n${shopAnswer()}\n${fence}`],
    ['plain fence, trailing newline', `${fence}\n${shopAnswer()}\n${fence}\n`],
  ])('accepts one surrounding code fence: %s', (_name, text) => {
    expect(check(text)).toEqual(check(shopAnswer()));
    expect(check(text)).toMatchObject({ ok: true });
  });

  it.each([
    ['prose before', `Here:\n${fence}json\n${shopAnswer()}\n${fence}`],
    ['prose after', `${fence}json\n${shopAnswer()}\n${fence}\nDone.`],
    ['two objects', `${fence}json\n${shopAnswer()}\n${shopAnswer()}\n${fence}`],
    ['two fences', `${fence}json\n${shopAnswer()}\n${fence}\n${fence}json\n${shopAnswer()}\n${fence}`],
    ['a nested fence', `${fence}json\n${fence}json\n${shopAnswer()}\n${fence}\n${fence}`],
    ['an empty fence', `${fence}json\n${fence}`],
    ['a non-object', `${fence}json\n"x"\n${fence}`],
  ])('refuses %s around the object', (_name, text) => {
    expect(check(text)).toEqual({ ok: false, rule: 'not_json' });
  });

  it('accepts German for a German request', () => {
    expect(check(shopAnswer({ text: SHOP_TEXT_DE }), 'end_turn', shopRequest({ language: 'de' }))).toMatchObject({ ok: true });
  });

  it('not_coffee never returns text', () => {
    expect(check(answerText({ topic: 'not_coffee', candidate_positions: [], text: 'A poem.' }))).toEqual({ ok: true, answer: { topic: 'not_coffee', candidate_positions: [] } });
  });

  it.each([
    ['a stop reason other than a complete answer', shopAnswer(), 'max_tokens', 'incomplete'],
    ['text around the object', `Sure: ${shopAnswer()}`, 'end_turn', 'not_json'],
    ['the dial-in key change_ids', answerText({ topic: 'tasting', change_ids: [], text: SHOP_TEXT_EN }), 'end_turn', 'other_keys'],
    ['an extra key', shopAnswer({ extra: 1 }), 'end_turn', 'other_keys'],
    ['no list', answerText({ topic: 'tasting', text: SHOP_TEXT_EN }), 'end_turn', 'other_keys'],
    ['an unknown topic', shopAnswer({ topic: 'price' }), 'end_turn', 'unknown_topic'],
    ['a position as a string', shopAnswer({ candidate_positions: ['1'] }), 'end_turn', 'bad_change_ids'],
    ['a position above 5', shopAnswer({ candidate_positions: [6] }), 'end_turn', 'bad_change_ids'],
    ['a repeated position', shopAnswer({ candidate_positions: [1, 1] }), 'end_turn', 'bad_change_ids'],
    ['more positions than candidates', shopAnswer({ candidate_positions: [1, 2, 3, 4] }), 'end_turn', 'bad_change_ids'],
    ['a position the request does not have', shopAnswer({ candidate_positions: [4] }), 'end_turn', 'change_not_in_request'],
    ['no text', answerText({ topic: 'tasting', candidate_positions: [1] }), 'end_turn', 'text_missing'],
    ['an empty text', shopAnswer({ text: '  ' }), 'end_turn', 'text_length'],
    ['a text over 600 characters', shopAnswer({ text: `${SHOP_TEXT_EN} ${'and the '.repeat(80)}` }), 'end_turn', 'text_length'],
    ['a link', shopAnswer({ text: `${SHOP_TEXT_EN} See www.example.com` }), 'end_turn', 'link'],
    ['markup', shopAnswer({ text: `${SHOP_TEXT_EN} **bold**` }), 'end_turn', 'markup'],
    ['an emoji', shopAnswer({ text: `${SHOP_TEXT_EN} \u{1F600}` }), 'end_turn', 'emoji'],
    ['a line break', shopAnswer({ text: `${SHOP_TEXT_EN}\nMore.` }), 'end_turn', 'control_character'],
    ['the wrong language', shopAnswer({ text: SHOP_TEXT_DE }), 'end_turn', 'wrong_language'],
  ])('drops %s', (_, text, stop, rule) => {
    expect(check(text, stop)).toEqual({ ok: false, rule });
    expect(ANSWER_RULES).toContain(rule);
  });
});

describe('POST /coach/shop_explanations: the order of checks, each refusal without a model call or a charge', () => {
  it('no token: 401, nothing read', async () => {
    const w = world();
    expect((await w.post(shopRequest(), null as unknown as string)).status).toBe(401);
    expect(w.model.calls).toHaveLength(0);
    expect(w.table.commands).toHaveLength(0);
  });

  it('switch off: not_available, before the entitlement and the body are read', async () => {
    const w = world({ access: 'free' });
    w.setSwitch(false);
    expectRefusal(await w.post({ junk: true }), 503, 'not_available');
    expect(w.table.commands).toHaveLength(0);
    expect(w.store.calls).not.toContain('getProfileRecord');
  });

  it('no configuration: not_available', async () => {
    const w = world({ config: undefined });
    expectRefusal(await w.post(), 503, 'not_available');
    expect(w.model.calls).toHaveLength(0);
    expect(coachItems(w)).toBe('[]');
  });

  it('the error brake: not_available, before the entitlement', async () => {
    const w = world({ access: 'free' });
    for (let n = 0; n < 5; n += 1) await w.coach.recordFailure(T0);
    const before = coachItems(w);
    expectRefusal(await w.post(), 503, 'not_available');
    expect(coachItems(w)).toBe(before);
    expect(w.store.calls).not.toContain('getProfileRecord');
  });

  it.each<Access>(['free', 'expired'])('a %s account: not_entitled, before the consent and the body', async (access) => {
    const w = world({ access });
    expectRefusal(await w.post({ junk: true }), 403, 'not_entitled');
    expect(w.model.calls).toHaveLength(0);
    expect(coachItems(w)).toBe('[]');
  });

  it('a caller without a profile: not_entitled', async () => {
    expectRefusal(await world().post(shopRequest(), BOB_SUB), 403, 'not_entitled');
  });

  it.each([
    ['absent', {}],
    ['false', { ai_coach: false }],
    ['only the review consent', { coach_review: true }],
  ])('consent %s: no_consent, before the body is read', async (_, consent) => {
    const w = world({ consent });
    expectRefusal(await w.post({ junk: true }), 403, 'no_consent');
    expect(w.model.calls).toHaveLength(0);
    expect(coachItems(w)).toBe('[]');
  });

  const bag = (position: number, rank: number) => ({ position, rank, fit_percent: 50 });
  it.each([
    ['an unknown property', { ...shopRequest(), note: 'please' }],
    ['a picture (no picture field exists)', { ...shopRequest(), picture: '/9j/4AAQSkZJRg==' }],
    ['a barcode', { ...shopRequest(), barcode: '4006381333931' }],
    ['a name on a candidate', { ...shopRequest(), candidates: [{ ...bag(1, 1), name: 'Some Coffee' }, bag(2, 2)] }],
    ['a bean id on a candidate', { ...shopRequest(), candidates: [{ ...bag(1, 1), bean_id: 'x' }, bag(2, 2)] }],
    ['a user id', { ...shopRequest(), user_id: BOB_SUB }],
    ['one candidate', shopRequest({ candidates: [bag(1, 1)], unknown_bags: 0 })],
    ['six candidates', shopRequest({ candidates: [1, 2, 3, 4, 5, 6].map((n) => bag(n, n)), unknown_bags: 0 })],
    ['a position of 0', shopRequest({ candidates: [bag(0, 1), bag(2, 2)], unknown_bags: 0 })],
    ['a fit above 100', shopRequest({ candidates: [{ ...bag(1, 1), fit_percent: 101 }, bag(2, 2)], unknown_bags: 0 })],
    ['four unknown bags', shopRequest({ unknown_bags: 4 })],
    ['an id that is not in the vocabulary', { ...shopRequest(), candidates: [{ ...bag(1, 1), origin: 'atlantis' }, bag(2, 2)] }],
    ['an unknown language', { ...shopRequest(), language: 'fr' }],
    ['an unknown vocabulary version', { ...shopRequest(), vocabulary_version: 99 }],
    ['a repeated position', shopRequest({ candidates: [bag(1, 1), bag(1, 2)], unknown_bags: 0 })],
    ['a repeated rank', shopRequest({ candidates: [bag(1, 1), bag(2, 1)], unknown_bags: 0 })],
    ['a rank above the candidate count', shopRequest({ candidates: [bag(1, 1), bag(2, 3)], unknown_bags: 0 })],
    ['candidates plus unknown bags above 5', shopRequest({ candidates: [bag(1, 1), bag(2, 2), bag(3, 3), bag(4, 4)], unknown_bags: 2 })],
    ['more well-rated brews than rated brews', shopRequest({ taste: { rated_brews: 3, well_rated_brews: 4 } })],
    ['a dial-in request', { vocabulary_version: 7, language: 'en', parameters: { method: 'espresso' }, change_ids: ['grind_finer'] }],
  ])('%s: 400 with no body, before the lock and the counters', async (_, body) => {
    const w = world();
    const response = await w.post(body);
    expect(response.status).toBe(400);
    expect(response.result.body).toBeUndefined();
    expect(w.model.calls).toHaveLength(0);
    expect(coachItems(w)).toBe('[]');
  });

  it('a prompt above the input bound: 400, nothing reserved', async () => {
    const w = world({ config: testConfig({ input_token_bound: 100 }) });
    expect((await w.post()).status).toBe(400);
    expect(w.model.calls).toHaveLength(0);
    expect(coachItems(w)).toBe('[]');
  });

  it('a query string or a non-JSON body: 400', async () => {
    const w = world();
    expect((await w.h.call('POST', '/coach/shop_explanations', { json: shopRequest(), query: 'x=1' })).status).toBe(400);
    expect((await w.h.call('POST', '/coach/shop_explanations', { body: JSON.stringify(shopRequest()), headers: { 'content-type': 'text/plain' } })).status).toBe(400);
    expect(w.model.calls).toHaveLength(0);
  });

  it('one at a time, then 10 seconds apart, shared with the dial-in route', async () => {
    const w = world();
    await w.coach.reserve(ALICE, T0, 500_000);
    const inFlight = await w.post();
    expectRefusal(inFlight, 409, 'busy');
    expect(CoachErrorSchema.parse(inFlight.body).retry_after_seconds).toBe(29);

    const w2 = world();
    expect((await w2.post()).status).toBe(200);
    w2.advance(4);
    expectRefusal(await w2.h.call('POST', '/coach/explanations', { json: { vocabulary_version: 7, language: 'en', parameters: { method: 'espresso' }, criteria: [{ criterion: 'acidity', direction: 'too_high' }], change_ids: ['grind_finer'] } }), 409, 'busy');
    expectRefusal(await w2.post(), 409, 'busy');
    expect(w2.model.calls).toHaveLength(1);
  });

  it('the 3-minute window counts the shop request with the dial-in request', async () => {
    const w = world();
    w.model.reply = () => Promise.resolve(answered(shopAnswer(), 1500, 300));
    expect((await w.post()).status).toBe(200);
    w.advance(10);
    expect((await w.post()).status).toBe(200);
    w.advance(10);
    const before = coachItems(w);
    const response = await w.post();
    expectRefusal(response, 429, 'short_window_limit');
    expect(CoachErrorSchema.parse(response.body).retry_after_seconds).toBe(160);
    expect(coachItems(w)).toBe(before);
    expect(w.model.calls).toHaveLength(2);
  });

  it('the day limit, the month allowance and the global cap refuse before the model', async () => {
    const day = world();
    day.table.put({ pk: userPk(ALICE), sk: 'COACH#STATE', type: 'COACH_STATE', rev: 1, month: '2026-12', monthUnits: 60_000, day: '2026-12-19', dayUnits: 60_000, window: [], expires_at: 1 });
    const dayResponse = await day.post();
    expectRefusal(dayResponse, 429, 'day_limit');
    expect(CoachErrorSchema.parse(dayResponse.body).retry_after_seconds).toBe(14 * 3600);

    const month = world({ access: 'trial' });
    month.table.put({ pk: userPk(ALICE), sk: 'COACH#STATE', type: 'COACH_STATE', rev: 1, month: '2026-12', monthUnits: 147_000, day: '2026-12-18', dayUnits: 0, window: [], expires_at: 1 });
    const monthResponse = await month.post();
    expectRefusal(monthResponse, 429, 'allowance_used_up');
    expect(monthResponse.body).toEqual({ code: 'allowance_used_up' });

    const cap = world({ config: testConfig({ global_cap_usd_cents: 1 }) });
    cap.table.put({ pk: 'COACH_SPEND#2026-12', sk: 'META', type: 'COACH_SPEND', spendNano: 10_000_000 - 1000, expires_at: 1 });
    const capResponse = await cap.post();
    expectRefusal(capResponse, 503, 'not_available');
    expect(capResponse.body).toEqual({ code: 'not_available' });

    for (const w of [day, month, cap]) expect(w.model.calls).toHaveLength(0);
  });

  it('a deleted account: 401 and nothing written', async () => {
    const w = world();
    w.table.put({ pk: `DELETED#${ALICE_SUB}`, sk: 'META', deletedAt: T0.toISOString(), expires_at: Math.floor(T0.getTime() / 1000) + 7200 });
    expect((await w.post()).status).toBe(401);
    expect(w.model.calls).toHaveLength(0);
    expect(coachItems(w)).toBe('[]');
  });
});

describe('POST /coach/shop_explanations: the answer and the credits', () => {
  it('returns the fixed form with the credits left, no-store; the prompt holds the order and no id of a person', async () => {
    const w = world();
    const response = await w.post();
    expect(response.status).toBe(200);
    expect(response.result.headers?.['cache-control']).toBe('no-store');
    // 1,200 input and 300 output tokens: 2,700 units, charged once.
    expect(CoachShopExplanationSchema.parse(response.body)).toEqual({
      topic: 'tasting',
      candidate_positions: [2, 1, 3],
      text: SHOP_TEXT_EN,
      language: 'en',
      credits_left_this_month: 497,
      credits_allowance_this_month: 500,
    });
    expect(w.model.calls).toHaveLength(1);
    expect(w.table.get(userPk(ALICE), 'COACH#STATE')).toMatchObject({ monthUnits: 2700, dayUnits: 2700 });
    const prompt = `${w.model.calls[0]?.system ?? ''}${w.model.calls[0]?.user ?? ''}`;
    expect(prompt).toContain('bag 2: rank 1 of 3');
    expect(prompt).not.toContain(ALICE_SUB);
  });

  it('a German request gets a German answer; the same credits', async () => {
    const w = world();
    w.model.reply = () => Promise.resolve(answered(shopAnswer({ text: SHOP_TEXT_DE })));
    const response = await w.post(shopRequest({ language: 'de' }));
    expect(CoachShopExplanationSchema.parse(response.body)).toMatchObject({ language: 'de', text: SHOP_TEXT_DE, credits_left_this_month: 497 });
  });

  it('the credits are spent once per answer and the dial-in route draws on the same month', async () => {
    const w = world();
    await w.post();
    const state = w.table.get(userPk(ALICE), 'COACH#STATE');
    expect(state).toMatchObject({ monthUnits: 2700 });
    w.advance(11);
    await w.post();
    expect(w.table.get(userPk(ALICE), 'COACH#STATE')).toMatchObject({ monthUnits: 5400 });
    const status = await w.h.call('GET', '/coach/status');
    expect(status.body).toMatchObject({ credits_left_this_month: 494 });
  });

  it('a trial account sees 150', async () => {
    const w = world({ access: 'trial' });
    expect(CoachShopExplanationSchema.parse((await w.post()).body)).toMatchObject({ credits_left_this_month: 147, credits_allowance_this_month: 150 });
  });

  it('not_coffee returns the topic without text, charged at its real use', async () => {
    const w = world();
    w.model.reply = () => Promise.resolve(answered(answerText({ topic: 'not_coffee', candidate_positions: [], text: 'A poem about cats.' }), 1000, 20));
    const response = await w.post();
    expect(response.status).toBe(200);
    expect(response.body).toEqual({ topic: 'not_coffee', candidate_positions: [], language: 'en', credits_left_this_month: 498, credits_allowance_this_month: 500 });
    expect(w.table.get(userPk(ALICE), 'COACH#STATE')).toMatchObject({ monthUnits: 1100 });
    expect(w.h.logs.at(-1)).toMatchObject({ outcome: 'not_coffee' });
  });

  it('an unusable answer (a position not in the request): 502, not charged to the month, counted in the windows', async () => {
    const w = world();
    w.model.reply = () => Promise.resolve(answered(shopAnswer({ candidate_positions: [4] })));
    const response = await w.post();
    expectRefusal(response, 502, 'unusable_answer');
    expect(response.body).toEqual({ code: 'unusable_answer' });
    expect(w.table.get(userPk(ALICE), 'COACH#STATE')).toMatchObject({ monthUnits: 0, dayUnits: 5400 });
    expect(w.h.logs.at(-1)).toMatchObject({ outcome: 'unusable_answer', answer_rule: 'change_not_in_request', attempts: 2, input_tokens: 2400, output_tokens: 600 });
  });

  it.each([
    ['an error', new CoachModelError('error', 'InternalServerException'), 'error'],
    ['a timeout', new CoachModelError('timeout', 'TimeoutError'), 'timeout'],
    ['a throttle', new CoachModelError('throttle', 'ThrottlingException'), 'throttle'],
  ])('a model call that fails with %s: 502, not charged, counted for the brake', async (_, error, kind) => {
    const w = world();
    w.model.reply = () => Promise.reject(error);
    expectRefusal(await w.post(), 502, 'unusable_answer');
    expect(w.table.get(userPk(ALICE), 'COACH#STATE')).toMatchObject({ monthUnits: 0 });
    expect(w.table.get('COACH_BRAKE', 'META')?.failures).toHaveLength(1);
    expect(w.h.logs.at(-1)).toMatchObject({ outcome: 'unusable_answer', model_failure: kind });
  });

  it('another account is not touched by Alice’s use', async () => {
    const w = world();
    profile(w.store, BOB_SUB, 'paid');
    await w.post();
    expect(w.table.partition(userPk(verifiedUserId(BOB_SUB)))).toHaveLength(0);
    expect((await w.post(shopRequest(), BOB_SUB)).status).toBe(200);
  });

  it('never writes the answer or the prompt anywhere', async () => {
    const w = world();
    await w.post();
    const all = JSON.stringify([...w.table.items.values(), ...w.store.profiles.values()]);
    expect(all).not.toContain('Bag 2');
    expect(all).not.toContain('rank 1 of 3');
  });
});

describe('the session record rule: no shop record exists', () => {
  it('writes no record for a shop session, with the review flag and the stage switch both on, and never reads the switch', async () => {
    let reads = 0;
    const w = world({ consent: { ai_coach: true, coach_review: true } });
    const records = new FakeReviewRecords();
    let clock = T0.getTime();
    const h = harness({
      store: w.store,
      now: () => new Date(clock),
      coach: { config: testConfig(), enabled: () => Promise.resolve(true), store: w.coach, model: w.model, review: { enabled: () => { reads += 1; return Promise.resolve(true); }, records } },
    });
    expect((await h.call('POST', '/coach/shop_explanations', { json: shopRequest() })).status).toBe(200);
    clock += 11_000;
    w.model.reply = () => Promise.resolve(answered(shopAnswer({ candidate_positions: [4] })));
    expect((await h.call('POST', '/coach/shop_explanations', { json: shopRequest() })).status).toBe(502);
    expect(w.model.calls).toHaveLength(3);
    expect(records.recorded).toHaveLength(0);
    expect(reads).toBe(0);
    expect(w.records.recorded).toHaveLength(0);
  });
});

describe('the log of the shop route', () => {
  it('one line with the outcome, token counts and duration, never a user id, a prompt or an answer', async () => {
    const w = world();
    await w.post();
    const entry = w.h.logs.at(-1);
    expect(entry).toMatchObject({ operation: 'postCoachShopExplanation', status: 200, outcome: 'answered', input_tokens: 1200, output_tokens: 300 });
    expect(Object.keys(entry ?? {}).sort()).toEqual(['attempts', 'duration_ms', 'input_tokens', 'operation', 'outcome', 'output_tokens', 'request_id', 'status']);
  });

  it('the coach function writes no prompt, answer, request value or user id on success and every failure', async () => {
    const table = new FakeTable();
    const store = new FakeStore();
    profile(store, ALICE_SUB, 'paid');
    const model = new FakeModel();
    const config = testConfig();
    const coachStore = new CoachRepository({ client: table.client, tableName: 'cupmark-test-main', config, sleep: () => Promise.resolve() });
    let clock = T0.getTime();
    const api = createCoachApi({
      coach: { config, enabled: () => Promise.resolve(true), store: coachStore, model, review: { enabled: () => Promise.resolve(true), records: new FakeReviewRecords() } },
      profiles: store,
      now: () => new Date(clock),
    });
    const event = (body: unknown = shopRequest()): ReturnType<typeof apiEvent> => apiEvent('POST', '/coach/shop_explanations', { json: body });
    let prompt = '';
    model.reply = (request) => {
      prompt = request.user;
      return Promise.resolve(answered(shopAnswer()));
    };
    const output = await captureOutput(async () => {
      await api(event());
      clock += 11_000;
      model.reply = () => Promise.resolve(answered(shopAnswer({ text: `${SHOP_TEXT_EN} See https://example.invalid` })));
      await api(event());
      clock += 200_000;
      model.reply = (request) => Promise.reject(new Error(`echo of ${request.user}`));
      await api(event());
      clock += 11_000;
      model.reply = (request) => Promise.reject(new CoachModelError('error', request.user));
      await api(event());
      clock += 11_000;
      await api(event({ ...shopRequest(), candidates: [] }));
      table.failWith = 'InternalServerError';
      await api(event());
    });
    expect(prompt).not.toBe('');
    expect(output).toContain('"operation":"postCoachShopExplanation"');
    expect(output).not.toContain(ALICE_SUB);
    expect(output).not.toContain(SHOP_TEXT_EN);
    expect(output).not.toContain('Bag 2');
    for (const line of prompt.split('\n').filter((l) => l.length > 8)) expect(output).not.toContain(line);
  });

  it('the coach function serves the route and no other', async () => {
    const w = world();
    const api = createCoachApi({ coach: { config: testConfig(), enabled: () => Promise.resolve(true), store: w.coach, model: w.model, review: { enabled: () => Promise.resolve(false), records: w.records } }, profiles: w.store, now: () => T0, log: () => undefined });
    expect((await api(apiEvent('POST', '/coach/shop_explanations', { json: shopRequest() }))).statusCode).toBe(200);
    expect((await api(apiEvent('GET', '/coach/shop_explanations'))).statusCode).toBe(404);
  });
});
