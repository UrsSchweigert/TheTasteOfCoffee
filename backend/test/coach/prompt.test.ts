// The coach's prompt builder and the dial-in rule check (M15-T5; ADR 0078 points 4 and 5).
import { describe, expect, it } from 'vitest';
import dialin from '../../../contracts/reference/dialin.v1.json' with { type: 'json' };
import brew7 from '../../../contracts/vocabulary/v7/brew.json' with { type: 'json' };
import criteria7 from '../../../contracts/vocabulary/v7/criteria.json' with { type: 'json' };
import { MARKUP_CHARACTERS } from '../../src/coach/answer.ts';
import { allowedChanges, changesAllowed } from '../../src/coach/dialin.ts';
import { CHANGE_PHRASES, PromptTooLargeError, buildCoachPrompt, estimateTokens, promptTokens } from '../../src/coach/prompt.ts';
import { CoachExplanationRequestSchema } from '../../src/generated/contract.ts';
import { methodRulesHold } from '../../src/vocabulary/method-rules.ts';
import { conformsToVocabulary } from '../../src/vocabulary/check.ts';
import { espressoRequest, largestRequest, testConfig } from './support.ts';

const ULID = /[0-9A-HJKMNP-TV-Z]{26}/;
const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i;

describe('the dial-in rule check', () => {
  it('allows the changes the file lists for the method and the rated readings', () => {
    expect([...allowedChanges(espressoRequest())].sort()).toEqual(['grind_finer', 'time_longer', 'water_hotter']);
    expect(changesAllowed(espressoRequest())).toBe(true);
  });

  it('refuses a change the file does not list for the readings, or the opposite change', () => {
    expect(changesAllowed(espressoRequest({ change_ids: ['grind_coarser'] }))).toBe(false);
    expect(changesAllowed(espressoRequest({ change_ids: ['grind_finer', 'dose_more'] }))).toBe(false);
  });

  it('refuses every change for a method without rules (machines) and for a request without readings', () => {
    expect(changesAllowed(espressoRequest({ parameters: { method: 'fully_automatic', machine_strength: 'strong' } }))).toBe(false);
    expect(changesAllowed(espressoRequest({ criteria: [] }))).toBe(false);
  });

  it('takes intensity readings as well (bitterness exists only there)', () => {
    const request = espressoRequest({ criteria: [], intensities: [{ dimension: 'bitterness', direction: 'too_high' }], change_ids: ['grind_coarser', 'water_cooler'] });
    expect(changesAllowed(request)).toBe(true);
  });

  it('a direction other than the rule names allows nothing', () => {
    expect(changesAllowed(espressoRequest({ criteria: [{ criterion: 'sweetness', direction: 'too_high' }], change_ids: ['grind_finer'] }))).toBe(false);
  });
});

describe('the prompt builder', () => {
  const config = testConfig();

  it('the fixtures are valid requests (contract, vocabulary, method rules, dial-in rules)', () => {
    for (const request of [espressoRequest(), largestRequest('en'), largestRequest('de')]) {
      const parsed = CoachExplanationRequestSchema.parse(request);
      expect(conformsToVocabulary('CoachExplanationRequest', parsed, parsed.vocabulary_version)).toBe(true);
      expect(methodRulesHold(parsed)).toBe(true);
      expect(changesAllowed(parsed)).toBe(true);
    }
  });

  it('is pure: the same request gives the same prompt', () => {
    expect(buildCoachPrompt(espressoRequest(), config.inputTokenBound)).toEqual(buildCoachPrompt(espressoRequest(), config.inputTokenBound));
  });

  it('turns ids into fixed words in the asked language and lists the change ids', () => {
    const en = buildCoachPrompt(espressoRequest(), config.inputTokenBound);
    expect(en.user).toContain('method: Espresso (portafilter)');
    expect(en.user).toContain('- Acidity: too high, score 4 of 5');
    expect(en.user).toContain('- grind_finer: grind finer');
    expect(en.user).toContain('- water_hotter: use hotter water');
    expect(en.user).toContain('dose: 18.0 g');
    expect(en.system).toContain('Write it in English.');
    const de = buildCoachPrompt(espressoRequest({ language: 'de' }), config.inputTokenBound);
    expect(de.user).toContain('- Säure: zu hoch, Bewertung 4 von 5');
    expect(de.user).toContain('- grind_finer: feiner mahlen');
    expect(de.system).toContain('Write it in German.');
    expect(de.system).toContain('"du"');
  });

  it('names every character the answer form check bans, so the model avoids them', () => {
    const { system } = buildCoachPrompt(espressoRequest(), config.inputTokenBound);
    const rule = system.split('\n').find((line) => line.startsWith('3. ')) ?? '';
    for (const character of MARKUP_CHARACTERS) expect(rule, character).toContain(` ${character}`);
    expect(rule).toContain('"about 93 °C" instead of "~93 °C"');
  });

  it('limits the coach to coffee education and asks for the fixed answer form', () => {
    const { system } = buildCoachPrompt(espressoRequest(), config.inputTokenBound);
    expect(system).toContain('You only talk about coffee: its preparation, how coffee is processed, and tasting.');
    expect(system).toContain('Never mention health, caffeine, medicine');
    expect(system).toContain('"topic": "preparation" | "process" | "tasting" | "not_coffee"');
    expect(system).toContain('at most 600 characters');
    expect(system).toContain('not even to explain how something works');
    expect(system).toContain('never give a temperature, a time, a ratio or an amount that is not given');
    expect(system).toContain('exactly the three keys topic, change_ids and text and no other key');
    expect(system).toContain('never write an id such as dose_more or grind_finer');
    expect(system.trimEnd().endsWith('not even a text length.')).toBe(true);
    expect(system).toContain('nothing else, no code fence');
  });

  it('holds no id of a person, brew or bean, and no grinder name (a brand)', () => {
    for (const request of [espressoRequest(), largestRequest('en'), largestRequest('de')]) {
      const prompt = buildCoachPrompt(request, config.inputTokenBound);
      const all = `${prompt.system}\n${prompt.user}`;
      expect(all).not.toMatch(ULID);
      expect(all).not.toMatch(UUID);
      expect(all.toLowerCase()).not.toContain('kingrinder');
      expect(all).not.toContain('vocabulary_version');
    }
    expect(buildCoachPrompt(largestRequest('en'), config.inputTokenBound).user).toContain("grinder setting: 239 on the grinder's scale from 0 to 240");
  });

  it('stays under the configured input bound (about 1,500 tokens) for the largest request, in both languages', () => {
    for (const language of ['en', 'de'] as const) {
      const prompt = buildCoachPrompt(largestRequest(language), config.inputTokenBound);
      expect(promptTokens(prompt)).toBeLessThanOrEqual(config.inputTokenBound);
      // The estimate over-counts: at most 3 bytes a token.
      expect(promptTokens(prompt)).toBeGreaterThanOrEqual(Math.floor(Buffer.byteLength(prompt.system + prompt.user) / 3));
    }
  });

  it('refuses to build a prompt larger than the bound', () => {
    expect(() => buildCoachPrompt(largestRequest('de'), 100)).toThrow(PromptTooLargeError);
  });

  it('has a phrase for every field and effect the dial-in file uses', () => {
    for (const change of dialin.changes) {
      for (const language of ['en', 'de'] as const) {
        const phrases = CHANGE_PHRASES[language][change.field];
        expect(phrases, `${language} ${change.field}`).toBeDefined();
        expect(phrases?.[change.effect as 'increase' | 'decrease']).toMatch(/\S/);
      }
    }
  });

  it('takes the grind and score scales from the vocabulary of the request, not from code', () => {
    const { user } = buildCoachPrompt(espressoRequest(), config.inputTokenBound);
    const grind = brew7.ranges.grind_normalised;
    expect(user).toContain(`grind: 3 on a scale from ${String(grind.minimum)} (finest) to ${String(grind.maximum)} (coarsest)`);
    expect(user).toContain(`score 4 of ${String(criteria7.scale.maximum)}`);
  });

  it('estimates tokens from UTF-8 bytes', () => {
    expect(estimateTokens('abc')).toBe(1);
    expect(estimateTokens('äöü')).toBe(2);
  });
});
