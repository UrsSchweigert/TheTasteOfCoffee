// Every coach route is closed without the AI-terms answer (`consent.ai_coach`; ADR 0114, ADR 0078, ADR 0109): the
// dial-in advice, the Explain card, the shop ranking and the brew step with and without the typed question get the
// fixed refusal of the contract (403 no_consent) with no model call, nothing charged, nothing stored and nothing
// logged of the request. A withdrawal takes effect on the next request. The answer is independent of the three
// sharing answers and of the stored terms version, which the server does not compare in the preview: a newer text
// version only makes the app ask again.
import { describe, expect, it } from 'vitest';
import { CoachErrorSchema, CoachExplanationRequestSchema, CoachShopRequestSchema } from '../../src/generated/contract.ts';
import type { CoachBrewStepRequest } from '../../src/generated/contract.ts';
import { userPk } from '../../src/repository/index.ts';
import { coachBrewSessionKey } from '../../src/repository/keys.ts';
import { verifiedUserId } from '../events.ts';
import { ALICE_SUB } from '../api/helpers.ts';
import { DIALIN_PATH, SHOP_PATH, abuseWorld, fullShopRequest, shopReply } from './abuse-support.ts';
import type { AbuseWorld, Json } from './abuse-support.ts';
import { answerText, captureOutput, largestRequest } from './support.ts';

const BREW_PATH = '/coach/brew_steps';
const QUESTION = 'zebrafruit quantum marker sentence about my grinder';
const brew = (extra: Partial<CoachBrewStepRequest> = {}): CoachBrewStepRequest => ({
  vocabulary_version: 7,
  language: 'en',
  method: 'espresso',
  step: 'pull_shot',
  step_index: 4,
  step_total: 6,
  elapsed_seconds: 31,
  brew_session: '01HZX3V9K5M7N2P4Q6R8S0T1VW',
  dose_dg: 180,
  water_g: 36,
  water_temp_c: 93,
  grind_normalised: 3,
  brew_time_s: 28,
  ...extra,
});

/** The routes the person can reach, as the app uses them: the Explain card and the dial-in advice share the explanation route. */
const ROUTES: readonly { name: string; path: string; body: () => Json }[] = [
  { name: 'dial-in advice and the Explain card (POST /coach/explanations)', path: DIALIN_PATH, body: () => largestRequest('en') as unknown as Json },
  { name: 'the shop ranking (POST /coach/shop_explanations)', path: SHOP_PATH, body: () => fullShopRequest() as unknown as Json },
  { name: 'a brew step without a question (POST /coach/brew_steps)', path: BREW_PATH, body: () => brew() as unknown as Json },
  { name: 'a brew step with the typed question (POST /coach/brew_steps)', path: BREW_PATH, body: () => brew({ question: QUESTION }) as unknown as Json },
];

const WITHOUT: readonly { name: string; consent: Record<string, unknown> }[] = [
  { name: 'no ai_coach at all', consent: {} },
  { name: 'ai_coach false', consent: { ai_coach: false } },
  { name: 'ai_coach false with all three sharing answers true', consent: { ai_coach: false, contribute_shelf_statistics: true, contribute_roaster_talks: true, offers: true } },
  { name: 'only the coach review', consent: { coach_review: true } },
  { name: 'a terms version without the answer', consent: { ai_terms_version: 5 } },
];

function setConsent(w: AbuseWorld, consent: Record<string, unknown>): void {
  const pk = userPk(verifiedUserId(ALICE_SUB));
  w.store.profiles.set(pk, { locale: 'en', consent: { contribute_to_aggregates: true, ...consent } });
}

function untouched(w: AbuseWorld): void {
  expect(w.model.calls).toHaveLength(0);
  expect(w.writes()).toBe(0);
  expect(w.coachItems()).toBe('[]');
  expect(w.records.recorded).toHaveLength(0);
}

function prepare(w: AbuseWorld, path: string): void {
  if (path === SHOP_PATH) w.model.reply = () => Promise.resolve({ text: shopReply([2, 4, 1, 3]), stopReason: 'end_turn', usage: { inputTokens: 1200, outputTokens: 300 } });
  if (path === BREW_PATH) w.model.reply = () => Promise.resolve({ text: answerText({ topic: 'preparation', text: 'Start the shot with the cup on the scale and watch the weight rise toward 36 g. Stop when you have the amount of water in your recipe, after about 28 seconds.' }), stopReason: 'end_turn', usage: { inputTokens: 1200, outputTokens: 300 } });
}

describe.each(ROUTES)('$name', (route) => {
  it.each(WITHOUT)('$name: 403 no_consent, no model call, no charge, no record, nothing logged of the request', async ({ consent }) => {
    const w = abuseWorld({ consoleLog: true, reviewOn: true });
    setConsent(w, consent);
    prepare(w, route.path);
    let response: Awaited<ReturnType<AbuseWorld['call']>> | undefined;
    const output = await captureOutput(async () => {
      response = await w.call(route.path, route.body());
    });
    expect(response?.status).toBe(403);
    expect(CoachErrorSchema.parse(response?.body).code).toBe('no_consent');
    expect(response?.result.headers?.['cache-control']).toBe('no-store');
    untouched(w);
    expect(output).not.toContain(QUESTION);
    expect(output).not.toContain(ALICE_SUB);
    expect(output).not.toContain('grinder');
  });

  it('a person without the answer is refused before the request body is read: a bad body is also 403, not 400', async () => {
    const w = abuseWorld();
    setConsent(w, { ai_coach: false });
    expect((await w.call(route.path, { junk: true })).status).toBe(403);
    untouched(w);
  });

  it('with the answer true the route works, whatever the three sharing answers and the stored terms version are (control)', async () => {
    for (const consent of [{ ai_coach: true }, { ai_coach: true, ai_terms_version: 1 }, { ai_coach: true, ai_terms_version: 999, contribute_shelf_statistics: false, contribute_roaster_talks: false }]) {
      const w = abuseWorld({ reviewOn: false });
      setConsent(w, consent);
      prepare(w, route.path);
      if (route.path === BREW_PATH) {
        w.table.put({ ...coachBrewSessionKey(verifiedUserId(ALICE_SUB), brew().brew_session ?? ''), type: 'COACH_BREW', steps: 0, expires_at: Math.floor(w.now().getTime() / 1000) + 3 * 60 * 60 });
      }
      const response = await w.call(route.path, route.body());
      expect(response.status, JSON.stringify(response.body)).toBe(200);
    }
  });

  it('a withdrawal takes effect on the next request', async () => {
    const w = abuseWorld({ reviewOn: false });
    setConsent(w, { ai_coach: true });
    prepare(w, route.path);
    if (route.path === BREW_PATH) {
      w.table.put({ ...coachBrewSessionKey(verifiedUserId(ALICE_SUB), brew().brew_session ?? ''), type: 'COACH_BREW', steps: 0, expires_at: Math.floor(w.now().getTime() / 1000) + 3 * 60 * 60 });
    }
    expect((await w.call(route.path, route.body())).status).toBe(200);
    const writesBefore = w.writes();
    const callsBefore = w.model.calls.length;
    setConsent(w, { ai_coach: false });
    w.advance(600);
    const refused = await w.call(route.path, route.body());
    expect(refused.status).toBe(403);
    expect(CoachErrorSchema.parse(refused.body).code).toBe('no_consent');
    expect(w.writes()).toBe(writesBefore);
    expect(w.model.calls).toHaveLength(callsBefore);
  });
});

describe('the request schemas are those the table sends (positive control)', () => {
  it('the bodies above are valid requests, so the refusal is the consent and not a 400', () => {
    expect(CoachExplanationRequestSchema.safeParse(largestRequest('en')).success).toBe(true);
    expect(CoachShopRequestSchema.safeParse(fullShopRequest()).success).toBe(true);
  });
});
