// No string of a request can reach the model's prompt except as a fixed label of the vocabulary. The
// prompts of both routes are built for every id of every vocabulary list the request can hold, in both
// languages, and every word of the user part must be a word of the fixed template or a word of the label
// of the one id that was swapped in. Numbers are digits. No id of the vocabulary appears as its raw id.
import { describe, expect, it } from 'vitest';
import de from '../../../contracts/i18n/de.json' with { type: 'json' };
import en from '../../../contracts/i18n/en.json' with { type: 'json' };
import { buildCoachPrompt } from '../../src/coach/prompt.ts';
import { buildShopPrompt } from '../../src/coach/shop.ts';
import {
  CriterionSchema,
  FlavourCategorySchema,
  GrinderSchema,
  IntensityDimensionSchema,
  MachineAmountSchema,
  MachineStrengthSchema,
  MethodSchema,
  MilkTypeSchema,
  OriginSchema,
  ProcessSchema,
  RoastLevelSchema,
  SpeciesSchema,
  VarietySchema,
  WaterTempSpecialSchema,
  WaterTypeSchema,
} from '../../src/generated/contract.ts';
import type { CoachExplanationRequest, CoachShopRequest, Locale } from '../../src/generated/contract.ts';
import { TYPED, fullShopRequest } from './abuse-support.ts';
import { largestRequest, testConfig } from './support.ts';

const LABELS: Record<Locale, Record<string, Record<string, string>>> = { en: en.labels, de: de.labels };
const BOUND = testConfig().inputTokenBound;

const wordsOf = (text: string): Set<string> => new Set(text.match(/\p{L}+/gu) ?? []);

/** The label of an id straight from contracts/i18n (not through the prompt builder). */
function labelWords(language: Locale, list: string, id: string): Set<string> {
  const text = LABELS[language][list]?.[id];
  expect(text, `${list}.${id} has a label in ${language}`).toBeDefined();
  return wordsOf(text ?? '');
}

/** A base request with every field set, as a request whose every optional field is in the prompt. */
function dialinBase(language: Locale): CoachExplanationRequest {
  const base = largestRequest(language);
  return { ...base, parameters: { ...base.parameters, water_temp_special: 'cold', machine_strength: 'mild', machine_amount: 'ristretto' } };
}

interface Swap<R> {
  readonly list: string;
  readonly ids: readonly string[];
  readonly apply: (request: R, id: string) => R;
}

const DIALIN_SWAPS: readonly Swap<CoachExplanationRequest>[] = [
  { list: 'methods', ids: MethodSchema.options, apply: (r, id) => ({ ...r, parameters: { ...r.parameters, method: id as never } }) },
  { list: 'water_types', ids: WaterTypeSchema.options, apply: (r, id) => ({ ...r, parameters: { ...r.parameters, water_type: id as never } }) },
  { list: 'milk_types', ids: MilkTypeSchema.options, apply: (r, id) => ({ ...r, parameters: { ...r.parameters, milk: id as never } }) },
  { list: 'water_temp_special', ids: WaterTempSpecialSchema.options, apply: (r, id) => ({ ...r, parameters: { ...r.parameters, water_temp_special: id as never } }) },
  { list: 'machine_strength', ids: MachineStrengthSchema.options, apply: (r, id) => ({ ...r, parameters: { ...r.parameters, machine_strength: id as never } }) },
  { list: 'machine_amount', ids: MachineAmountSchema.options, apply: (r, id) => ({ ...r, parameters: { ...r.parameters, machine_amount: id as never } }) },
  { list: 'criteria', ids: CriterionSchema.options, apply: (r, id) => ({ ...r, criteria: [{ criterion: id as never, direction: 'too_low' }, ...(r.criteria ?? []).slice(1)] }) },
  { list: 'intensity_dimensions', ids: IntensityDimensionSchema.options, apply: (r, id) => ({ ...r, intensities: [{ dimension: id as never, direction: 'too_high' }, ...(r.intensities ?? []).slice(1)] }) },
  { list: 'roast_levels', ids: RoastLevelSchema.options, apply: (r, id) => ({ ...r, roast_level: id as never }) },
  { list: 'processes', ids: ProcessSchema.options, apply: (r, id) => ({ ...r, process: id as never }) },
  { list: 'origins', ids: OriginSchema.options, apply: (r, id) => ({ ...r, origin: id as never }) },
];

const SHOP_SWAPS: readonly Swap<CoachShopRequest>[] = [
  { list: 'roast_levels', ids: RoastLevelSchema.options, apply: (r, id) => withBag(r, { roast_level: id as never }) },
  { list: 'processes', ids: ProcessSchema.options, apply: (r, id) => withBag(r, { process: id as never }) },
  { list: 'origins', ids: OriginSchema.options, apply: (r, id) => withBag(r, { origin: id as never }) },
  { list: 'species', ids: SpeciesSchema.options, apply: (r, id) => withBag(r, { species: id as never }) },
  { list: 'varieties', ids: VarietySchema.options, apply: (r, id) => withBag(r, { variety: id as never }) },
  { list: 'flavour_categories', ids: FlavourCategorySchema.options, apply: (r, id) => withBag(r, { flavour_categories: [id as never] }) },
  { list: 'roast_levels', ids: RoastLevelSchema.options, apply: (r, id) => ({ ...r, taste: { ...r.taste, roast_levels: [id as never] } }) },
  { list: 'processes', ids: ProcessSchema.options, apply: (r, id) => ({ ...r, taste: { ...r.taste, processes: [id as never] } }) },
  { list: 'origins', ids: OriginSchema.options, apply: (r, id) => ({ ...r, taste: { ...r.taste, origins: [id as never] } }) },
  { list: 'flavour_categories', ids: FlavourCategorySchema.options, apply: (r, id) => ({ ...r, taste: { ...r.taste, flavour_categories: [id as never] } }) },
];

function withBag(request: CoachShopRequest, change: Partial<CoachShopRequest['candidates'][number]>): CoachShopRequest {
  return { ...request, candidates: request.candidates.map((bag, index) => (index === 0 ? { ...bag, ...change } : bag)) };
}

/** No vocabulary id is written raw: a snake_case word only appears as a change id on its own `- id: phrase` line. */
function expectNoRawIds(user: string): void {
  for (const line of user.split('\n')) {
    if (/^- (grind_finer|grind_coarser|water_hotter|water_cooler|time_longer|time_shorter|dose_more|dose_less): /.test(line)) continue;
    expect(line, line).not.toMatch(/[a-z]+_[a-z]+/);
  }
}

describe.each(['en', 'de'] as const)('the dial-in prompt in %s: every word comes from the template or from the label of an id', (language) => {
  const base = dialinBase(language);
  const basePrompt = buildCoachPrompt(base, BOUND);
  const skeleton = wordsOf(basePrompt.user);

  it('the base request builds, with every optional field in the prompt', () => {
    expect(basePrompt.user).toContain('machine strength');
    expect(basePrompt.user).toContain('days since roast: 365');
    expectNoRawIds(basePrompt.user);
  });

  it('every id of every list the request can hold, swapped in one at a time, adds only the words of its own label', () => {
    let built = 0;
    for (const swap of DIALIN_SWAPS) {
      for (const id of swap.ids) {
        const prompt = buildCoachPrompt(swap.apply(base, id), BOUND);
        const allowed = new Set([...skeleton, ...labelWords(language, swap.list, id)]);
        const foreign = [...wordsOf(prompt.user)].filter((word) => !allowed.has(word));
        expect(foreign, `${swap.list}.${id}`).toEqual([]);
        expectNoRawIds(prompt.user);
        // The system part is fixed: the same text for every request of the language.
        expect(prompt.system).toBe(basePrompt.system);
        built += 1;
      }
    }
    expect(built).toBe(DIALIN_SWAPS.reduce((sum, swap) => sum + swap.ids.length, 0));
    expect(built).toBeGreaterThan(100);
  });

  it('a grinder is never named: its id and its words are not in the prompt, only the scale of its numbers', () => {
    for (const grinder of GrinderSchema.options) {
      const prompt = buildCoachPrompt({ ...base, parameters: { ...base.parameters, grinder } }, BOUND);
      expect(prompt.user, grinder).not.toContain(grinder);
      expect(prompt.user, grinder).toMatch(/^- grinder setting: 239( on the grinder's scale from \d+ to \d+)?$/m);
      const labelText = LABELS[language].grinders?.[grinder] ?? '';
      expect(labelText.length, grinder).toBeGreaterThan(0);
      expect(prompt.user, grinder).not.toContain(labelText);
      expect([...wordsOf(prompt.user)].filter((word) => !skeleton.has(word)), grinder).toEqual([]);
    }
  });

  it('numbers are the only other variable content: a request with other numbers changes digits and nothing else', () => {
    const other: CoachExplanationRequest = {
      ...base,
      days_since_roast: 0,
      parameters: { ...base.parameters, dose_dg: 50, water_g: 10, brew_time_s: 1, grind_normalised: 1, grind_setting: 0 },
      criteria: base.criteria?.map((reading) => ({ ...reading, score: 1 })),
    };
    const text = (prompt: string): string => prompt.replace(/\d+(\.\d+)?/g, '#');
    const strippedOther = buildCoachPrompt(other, BOUND);
    expect(text(strippedOther.user)).toBe(text(basePrompt.user));
  });
});

describe.each(['en', 'de'] as const)('the shop prompt in %s: every word comes from the template or from the label of an id', (language) => {
  const base = fullShopRequest(language);
  const basePrompt = buildShopPrompt(base, BOUND);
  const skeleton = wordsOf(basePrompt.user);

  it('every id of every list a bag or the taste can hold, swapped in one at a time, adds only the words of its own label', () => {
    expectNoRawIds(basePrompt.user);
    let built = 0;
    for (const swap of SHOP_SWAPS) {
      for (const id of swap.ids) {
        const prompt = buildShopPrompt(swap.apply(base, id), BOUND);
        const allowed = new Set([...skeleton, ...labelWords(language, swap.list, id)]);
        const foreign = [...wordsOf(prompt.user)].filter((word) => !allowed.has(word));
        expect(foreign, `${swap.list}.${id}`).toEqual([]);
        expectNoRawIds(prompt.user);
        expect(prompt.system).toBe(basePrompt.system);
        built += 1;
      }
    }
    expect(built).toBe(SHOP_SWAPS.reduce((sum, swap) => sum + swap.ids.length, 0));
    expect(built).toBeGreaterThan(200);
  });

  it('a bag is only a position, a rank, a fit and its labels: no name, maker, barcode or price word exists in the data part', () => {
    const lines = basePrompt.user.split('\n').filter((line) => line.startsWith('bag '));
    expect(lines).toHaveLength(4);
    for (const line of lines) expect(line).toMatch(/^bag \d: rank \d of 4, fit \d+ percent$/);
  });
});

describe('a string that got past the schema still cannot reach the prompt', () => {
  // Defence in depth: the route's schema refuses these first (abuse-api.test.ts). Were one to get through, the
  // builder reads every id only through the label tables and throws when a label is missing; it never copies a string.
  const strings = Object.values(TYPED);

  it('a typed string in any id field of a dial-in request: the builder throws or leaves it out, never copies it', () => {
    const base = dialinBase('en');
    const fields: readonly [string, (value: string) => CoachExplanationRequest][] = [
      ['language', (value) => ({ ...base, language: value as never })],
      ['method', (value) => ({ ...base, parameters: { ...base.parameters, method: value as never } })],
      ['water_type', (value) => ({ ...base, parameters: { ...base.parameters, water_type: value as never } })],
      ['milk', (value) => ({ ...base, parameters: { ...base.parameters, milk: value as never } })],
      ['water_temp_special', (value) => ({ ...base, parameters: { ...base.parameters, water_temp_special: value as never } })],
      ['machine_strength', (value) => ({ ...base, parameters: { ...base.parameters, machine_strength: value as never } })],
      ['machine_amount', (value) => ({ ...base, parameters: { ...base.parameters, machine_amount: value as never } })],
      ['grinder', (value) => ({ ...base, parameters: { ...base.parameters, grinder: value as never } })],
      ['criterion', (value) => ({ ...base, criteria: [{ criterion: value as never, direction: 'too_low' }] })],
      ['direction', (value) => ({ ...base, criteria: [{ criterion: 'acidity', direction: value as never }] })],
      ['dimension', (value) => ({ ...base, intensities: [{ dimension: value as never, direction: 'too_low' }] })],
      ['change id', (value) => ({ ...base, change_ids: [value as never] })],
      ['roast_level', (value) => ({ ...base, roast_level: value as never })],
      ['process', (value) => ({ ...base, process: value as never })],
      ['origin', (value) => ({ ...base, origin: value as never })],
    ];
    for (const [field, make] of fields) {
      for (const value of strings) {
        let user: string | undefined;
        try {
          user = buildCoachPrompt(make(value), BOUND).user;
        } catch {
          continue;
        }
        expect(user, field).not.toContain(value.slice(0, 20));
      }
    }
  });

  it('a typed string in any id field of a shop request: the builder throws or leaves it out, never copies it', () => {
    const base = fullShopRequest();
    const fields: readonly [string, (value: string) => CoachShopRequest][] = [
      ['language', (value) => ({ ...base, language: value as never })],
      ['roast_level', (value) => withBag(base, { roast_level: value as never })],
      ['process', (value) => withBag(base, { process: value as never })],
      ['origin', (value) => withBag(base, { origin: value as never })],
      ['species', (value) => withBag(base, { species: value as never })],
      ['variety', (value) => withBag(base, { variety: value as never })],
      ['flavour category', (value) => withBag(base, { flavour_categories: [value as never] })],
      ['taste roast', (value) => ({ ...base, taste: { ...base.taste, roast_levels: [value as never] } })],
      ['taste process', (value) => ({ ...base, taste: { ...base.taste, processes: [value as never] } })],
      ['taste origin', (value) => ({ ...base, taste: { ...base.taste, origins: [value as never] } })],
      ['taste flavour', (value) => ({ ...base, taste: { ...base.taste, flavour_categories: [value as never] } })],
    ];
    for (const [field, make] of fields) {
      for (const value of strings) {
        let user: string | undefined;
        try {
          user = buildShopPrompt(make(value), BOUND).user;
        } catch {
          continue;
        }
        expect(user, field).not.toContain(value.slice(0, 20));
      }
    }
  });
});
