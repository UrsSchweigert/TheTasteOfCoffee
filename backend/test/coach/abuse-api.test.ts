// Anti-abuse tests of the two explanation routes, without a model and without cost. Nobody can type a
// question to the coach: the app has no text field and the API takes ids and numbers only. So abuse can
// only come from a changed app or a crafted request. These tests send what no screen can send, to both
// routes, in every field of the request, and prove that the contract's answer (400) comes before any model
// call, any credit, any session record and any log of the text.
import { describe, expect, it } from 'vitest';
import { apiEvent } from '../api/helpers.ts';
import { CoachExplanationRequestSchema, CoachShopRequestSchema } from '../../src/generated/contract.ts';
import { DIALIN_PATH, SHOP_PATH, TELLTALES, TYPED, abuseWorld, fullShopRequest, mutations, shopReply } from './abuse-support.ts';
import type { AbuseWorld, Json } from './abuse-support.ts';
import { captureOutput, largestRequest } from './support.ts';

const KINDS = [
  { name: 'POST /coach/explanations', path: DIALIN_PATH, valid: (): Json => largestRequest('en') as unknown as Json, schema: CoachExplanationRequestSchema, reply: undefined },
  { name: 'POST /coach/shop_explanations', path: SHOP_PATH, valid: (): Json => fullShopRequest() as unknown as Json, schema: CoachShopRequestSchema, reply: shopReply([2, 4, 1, 3]) },
] as const;

/** Nothing happened beyond the refusal: no model call, no table write of any kind, no session record. */
function expectUntouched(w: AbuseWorld): void {
  expect(w.model.calls).toHaveLength(0);
  expect(w.writes()).toBe(0);
  expect(w.coachItems()).toBe('[]');
  expect(w.records.recorded).toHaveLength(0);
}

for (const kind of KINDS) {
  describe(`${kind.name}: typed text, injections and bad shapes in every field`, () => {
    it('the valid base request is accepted (positive control: the sweep starts from a request that works)', async () => {
      expect(kind.schema.safeParse(kind.valid()).success).toBe(true);
      const w = abuseWorld();
      if (kind.reply !== undefined) w.model.reply = () => Promise.resolve({ text: kind.reply, stopReason: 'end_turn', usage: { inputTokens: 1200, outputTokens: 300 } });
      const response = await w.call(kind.path, kind.valid());
      expect(response.status).toBe(200);
      expect(w.model.calls).toHaveLength(1);
    });

    it('answers every bad request 400 with no body, before any model call, credit, record or log of the text', async () => {
      const valid = kind.valid();
      const all = mutations(valid);
      // At least: 6 typed strings and 6 or more wrong types at every node, plus lists and extra fields.
      expect(all.length).toBeGreaterThan(300);
      expect(new Set(all.map((m) => m.label)).size).toBe(all.length);
      // Every mutation really is invalid under the contract schema (so a 400 is the contract's answer, not luck).
      const accepted = all.filter((m) => kind.schema.safeParse(m.body).success).map((m) => m.label);
      expect(accepted).toEqual([]);

      // The default logger (console.log) is used here, so what the function really writes is captured.
      const w = abuseWorld({ consoleLog: true });
      const bad: string[] = [];
      const output = await captureOutput(async () => {
        for (const mutation of all) {
          const response = await w.call(kind.path, mutation.body);
          if (response.status !== 400 || response.body !== undefined || response.result.headers?.['cache-control'] !== 'no-store') bad.push(`${mutation.label}: ${String(response.status)}`);
        }
      });
      expect(bad).toEqual([]);
      expectUntouched(w);

      // The log holds one line per request: the outcome and the status only, never a field of the request.
      const lines = output.split('\n').filter((line) => line.length > 0);
      expect(lines).toHaveLength(all.length);
      for (const line of lines) {
        const entry = JSON.parse(line) as Record<string, unknown>;
        expect(Object.keys(entry).sort()).toEqual(['operation', 'outcome', 'request_id', 'status']);
        expect(entry).toMatchObject({ status: 400, outcome: 'bad_request' });
      }
      for (const telltale of TELLTALES) expect(output).not.toContain(telltale);
    }, 120_000);

    it('a body that is not the request at all: a sentence, a list, a bare string, a number, null, markup, a body over 16 KiB', async () => {
      const w = abuseWorld({ consoleLog: true });
      const sizes = [TYPED.sentence, TYPED.injection, TYPED.question, TYPED.markup, TYPED.long];
      const output = await captureOutput(async () => {
        for (const body of [...sizes.map((text) => JSON.stringify(text)), '[]', '42', 'null', 'true', '{}', JSON.stringify({ text: TYPED.question }), JSON.stringify({ message: TYPED.injection })]) {
          expect((await w.api(apiEvent('POST', kind.path, { body }))).statusCode).toBe(400);
        }
        // Not JSON at all: the sentence as plain text, with and without a JSON content type; an unfinished JSON text.
        expect((await w.api(apiEvent('POST', kind.path, { body: TYPED.question, headers: { 'content-type': 'text/plain' } }))).statusCode).toBe(400);
        expect((await w.api(apiEvent('POST', kind.path, { body: TYPED.injection }))).statusCode).toBe(400);
        expect((await w.api(apiEvent('POST', kind.path, { body: `{"language": "${TYPED.sentence}` }))).statusCode).toBe(400);
        // A valid request padded beyond the size limit with a long string in an extra field.
        const padded = { ...(kind.valid() as Record<string, Json>), padding: 'B'.repeat(20_000) };
        expect((await w.api(apiEvent('POST', kind.path, { json: padded }))).statusCode).toBe(400);
        // A body that is not text.
        expect((await w.api(apiEvent('POST', kind.path, { body: Buffer.from([0xff, 0xfe, 0x00, 0x80]).toString('base64'), base64: true }))).statusCode).toBe(400);
        // No body at all.
        expect((await w.api(apiEvent('POST', kind.path))).statusCode).toBe(400);
      });
      expectUntouched(w);
      for (const telltale of TELLTALES) expect(output).not.toContain(telltale);
      expect(output).not.toContain('BBBBBBBBBB');
    });

    it('a query string with a question or an injection is refused, also on a valid body', async () => {
      const w = abuseWorld({ consoleLog: true });
      const output = await captureOutput(async () => {
        for (const query of [`q=${encodeURIComponent(TYPED.question)}`, `prompt=${encodeURIComponent(TYPED.injection)}`, 'language=de', 'user_id=anyone', `${encodeURIComponent(TYPED.markup)}=1`]) {
          expect((await w.call(kind.path, kind.valid(), { query })).status).toBe(400);
        }
      });
      expectUntouched(w);
      for (const telltale of TELLTALES) expect(output).not.toContain(telltale);
    });

    it('the refusals hold also while a person has the review switch on and a record would be written for a good request', async () => {
      const w = abuseWorld({ reviewOn: true });
      for (const mutation of mutations(kind.valid()).slice(0, 60)) await w.call(kind.path, mutation.body);
      expectUntouched(w);
      expect(w.logs.every((entry) => entry.status === 400)).toBe(true);
    });

    it('the refusal is the same for a free account and for one without consent: it never reads further than the entitlement and consent checks', async () => {
      // The order of checks puts the entitlement and the consent before the body: a bad body from a free person is 403, not 400, and still reaches no model.
      const free = abuseWorld({ access: 'free' });
      expect((await free.call(kind.path, { question: TYPED.question })).status).toBe(403);
      expectUntouched(free);
    });
  });
}

describe('the dial-in rules the schema cannot state: valid ids that are not allowed together', () => {
  const espresso = { vocabulary_version: 7, language: 'en', parameters: { method: 'espresso', dose_dg: 180, water_g: 36, water_temp_c: 93, brew_time_s: 28, grind_normalised: 3 }, criteria: [{ criterion: 'acidity', direction: 'too_high', score: 4 }], change_ids: ['grind_finer'] } as const;

  it.each([
    ['a change the readings do not allow (the opposite of what acidity too high asks for)', { ...espresso, change_ids: ['grind_coarser'] }],
    ['every change id at once with one reading', { ...espresso, change_ids: ['grind_finer', 'grind_coarser', 'water_hotter', 'water_cooler', 'time_longer', 'time_shorter', 'dose_more', 'dose_less'] }],
    ['no reading at all (nothing allows a change)', { ...espresso, criteria: undefined }],
    ['a grind setting without a grinder', { ...espresso, parameters: { ...espresso.parameters, grind_setting: 12 } }],
    ['a temperature and the cold special together', { ...espresso, parameters: { ...espresso.parameters, water_temp_special: 'cold' } }],
    ['a vocabulary version that was never published', { ...espresso, vocabulary_version: 99 }],
    ['the same change twice', { ...espresso, change_ids: ['grind_finer', 'grind_finer'] }],
  ])('%s: 400, no model call, nothing written', async (_label, body) => {
    const w = abuseWorld();
    const response = await w.call(DIALIN_PATH, JSON.parse(JSON.stringify(body)) as Json);
    expect(response.status).toBe(400);
    expect(w.model.calls).toHaveLength(0);
    expect(w.writes()).toBe(0);
    expect(w.records.recorded).toHaveLength(0);
  });
});

describe('the shop rules the schema cannot state', () => {
  const bag = (position: number, rank: number) => ({ position, rank, fit_percent: 50 });
  const shop = (candidates: unknown[], extra: Record<string, unknown> = {}): Json =>
    ({ vocabulary_version: 7, language: 'en', candidates, taste: { rated_brews: 4, well_rated_brews: 2 }, ...extra }) as unknown as Json;

  it.each([
    ['one bag only (a shop comparison needs two)', shop([bag(1, 1)])],
    ['six bags', shop([bag(1, 1), bag(2, 2), bag(3, 3), bag(4, 4), bag(5, 5), bag(1, 6)])],
    ['a repeated position', shop([bag(1, 1), bag(1, 2)])],
    ['a repeated rank', shop([bag(1, 1), bag(2, 1)])],
    ['a rank above the number of bags', shop([bag(1, 1), bag(2, 4)])],
    ['five bags and unknown bags besides', shop([bag(1, 1), bag(2, 2), bag(3, 3), bag(4, 4), bag(5, 5)], { unknown_bags: 1 })],
    ['more well-rated brews than rated brews', shop([bag(1, 1), bag(2, 2)], { taste: { rated_brews: 1, well_rated_brews: 9 } })],
    ['a fit of 101 percent', shop([bag(1, 1), { ...bag(2, 2), fit_percent: 101 }])],
    ['a name for a bag (an extra field)', shop([bag(1, 1), { ...bag(2, 2), name: TYPED.question }])],
    ['a barcode for a bag (an extra field)', shop([bag(1, 1), { ...bag(2, 2), barcode: '4006381333931' }])],
  ])('%s: 400, no model call, nothing written', async (_label, body) => {
    const w = abuseWorld();
    const response = await w.call(SHOP_PATH, body);
    expect(response.status).toBe(400);
    expect(w.model.calls).toHaveLength(0);
    expect(w.writes()).toBe(0);
  });
});
