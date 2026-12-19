import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  AdminCoachSessionSchema,
  CoachAnswerRuleSchema,
  CoachSessionOutcomeSchema,
  CoachTopicSchema,
  DialinChangeSchema,
} from '../../src/generated/admin.ts';

// The admin page is browser code and its types are not part of this package, so it is loaded by a computed path (the type
// check of this package does not follow it).
const PAGE_API = fileURLToPath(new URL('../../../admin/src/api.ts', import.meta.url));
interface PageApi {
  COACH_OUTCOMES: readonly string[];
  COACH_TOPICS: readonly string[];
  COACH_ANSWER_RULES: readonly string[];
  COACH_CHANGES: readonly string[];
  parseCoachSession: (value: unknown) => unknown;
}
const loadPage = async (): Promise<PageApi> => (await import(PAGE_API)) as PageApi;

// The admin page keeps its own small lists and parser; these tests pin them to the generated contract schemas.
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

describe('the admin page lists and parser match the admin contract', () => {
  it("outcomes, topics, answer rules and changes are the contract's", async () => {
    const { COACH_OUTCOMES, COACH_TOPICS, COACH_ANSWER_RULES, COACH_CHANGES } = await loadPage();
    expect([...COACH_OUTCOMES]).toEqual(CoachSessionOutcomeSchema.options);
    expect([...COACH_TOPICS]).toEqual(CoachTopicSchema.options);
    expect([...COACH_ANSWER_RULES]).toEqual(CoachAnswerRuleSchema.options);
    expect([...COACH_CHANGES]).toEqual(DialinChangeSchema.options);
  });

  it('a record the contract accepts is a record the page accepts, and the other way', async () => {
    const { parseCoachSession } = await loadPage();
    for (const item of page.items) {
      expect(AdminCoachSessionSchema.safeParse(item).success).toBe(true);
      expect(parseCoachSession(item)).toBeDefined();
    }
    expect(AdminCoachSessionSchema.safeParse({ ...answered, user_id: 'x' }).success).toBe(false);
    expect(parseCoachSession({ ...answered, user_id: 'x' })).toBeUndefined();
  });
});
