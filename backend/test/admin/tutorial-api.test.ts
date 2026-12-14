// The admin tutorial text routes (M10-T14; ADR 0092 points 3, 4 and 6): operator only, validation by the shared checker,
// draft and publish with a dry run, one audit record per write, plain text in and out.
import { describe, expect, it } from 'vitest';
import { seedOf, TUTORIAL_METHODS } from '../../src/tutorials/reference.ts';
import { ALICE, APP_CLAIMS, NEW_DE, NEW_EN, OPERATOR_CLAIMS, OPERATOR_CLIENT, tutorialWorld } from './tutorial-support.ts';
import type { TutorialWorld } from './tutorial-support.ts';

const PLAIN_STEP = (method: string): string => seedOf(method).find((step) => !step.safety)?.stepId ?? '';
const SAFETY_STEP = (method: string): string => seedOf(method).find((step) => step.safety)?.stepId ?? '';
const auditItems = (w: TutorialWorld) => [...w.table.items.values()].filter((item) => String(item.pk).startsWith('AUDIT#'));
const save = (w: TutorialWorld, method: string, step: string, body: unknown) => w.call('PUT', `/admin/tutorials/${method}/steps/${step}`, { body });

async function publish(w: TutorialWorld, method: string, expected = 0): Promise<number> {
  const dry = await w.call('POST', `/admin/tutorials/${method}/publication/dry_run`, { body: { expected_revision: expected } });
  if (dry.statusCode !== 200) throw new Error(`dry run ${String(dry.statusCode)}`);
  const applied = await w.call('POST', `/admin/tutorials/${method}/publication`, { body: { expected_revision: expected, confirmation_id: w.json(dry).confirmation_id } });
  if (applied.statusCode !== 200) throw new Error(`publish ${String(applied.statusCode)}`);
  return 0;
}

describe('who may call', () => {
  const calls: [string, string, unknown?][] = [
    ['GET', '/admin/tutorials'],
    ['GET', '/admin/tutorials/v60'],
    ['PUT', `/admin/tutorials/v60/steps/${PLAIN_STEP('v60')}`, { base_revision: 0, text_en: NEW_EN, text_de: NEW_DE }],
    ['DELETE', '/admin/tutorials/v60/draft'],
    ['POST', '/admin/tutorials/v60/publication/dry_run', { expected_revision: 0 }],
    ['POST', '/admin/tutorials/v60/publication', { expected_revision: 0, confirmation_id: '01JABCDEFGHJKMNPQRSTVWXYZ0' }],
  ];

  it.each([
    ['no authorizer context', undefined],
    ['a token of the app client', APP_CLAIMS],
    ['an id token of the operator client', { ...OPERATOR_CLAIMS, token_use: 'id' }],
    ['a token of another client', { ...OPERATOR_CLAIMS, client_id: 'another-client' }],
    ['a token whose subject is not an id', { ...OPERATOR_CLAIMS, sub: 'x#y' }],
  ])('refuses %s with 403 on every route and changes nothing', async (_name, claims) => {
    const w = tutorialWorld();
    for (const [method, path, body] of calls) {
      const result = await w.call(method, path, { claims, ...(body === undefined ? {} : { body }) });
      expect(result.statusCode, `${method} ${path}`).toBe(403);
      expect(result.body).toBeUndefined();
    }
    expect(w.table.items.size).toBe(0);
  });

  it('refuses everyone when the operator client id is not configured, and logs the cause', async () => {
    const w = tutorialWorld({ operatorClientId: undefined });
    expect((await w.call('GET', '/admin/tutorials')).statusCode).toBe(403);
    expect(w.logs.at(-1)).toMatchObject({ operation: 'adminListTutorials', status: 403, error: 'OperatorClientMissing' });
  });

  it('answers 404 with no body to a path or method that is not a route, even for an operator', async () => {
    const w = tutorialWorld();
    for (const [method, path] of [['POST', '/admin/tutorials'], ['GET', '/admin/tutorials/v60/draft'], ['PATCH', '/admin/tutorials/v60'], ['GET', '/admin/tutorials/'], ['GET', '/admin/tutorial']] as const) {
      const result = await w.call(method, path);
      expect(result.statusCode, `${method} ${path}`).toBe(404);
      expect(result.body).toBeUndefined();
    }
  });

  it('takes the operator id from the token only: a body field of that name is refused as unknown, and the audit record names the token\'s subject', async () => {
    const w = tutorialWorld();
    const step = PLAIN_STEP('v60');
    expect((await save(w, 'v60', step, { base_revision: 0, text_en: NEW_EN, text_de: NEW_DE, operator_id: ALICE })).statusCode).toBe(400);
    expect((await save(w, 'v60', step, { base_revision: 0, text_en: NEW_EN, text_de: NEW_DE })).statusCode).toBe(200);
    expect(auditItems(w)[0]).toMatchObject({ operator_id: OPERATOR_CLAIMS.sub });
  });
});

describe('the list and the read', () => {
  it('lists every method of the vocabulary with the status of its steps and the totals, from the seed', async () => {
    const w = tutorialWorld();
    const result = await w.call('GET', '/admin/tutorials');
    expect(result.statusCode).toBe(200);
    const body = w.json(result) as { revision: number; totals: Record<string, number>; methods: { method_id: string; revision: number; unpublished_changes: boolean; hero_present: boolean; steps: { step_id: string; text_edited: boolean; photo_present: boolean }[] }[] };
    expect(body.methods.map((method) => method.method_id)).toEqual([...TUTORIAL_METHODS]);
    const steps = TUTORIAL_METHODS.reduce((sum, method) => sum + seedOf(method).length, 0);
    expect(body.revision).toBe(0);
    expect(body.totals).toEqual({ methods: 13, methods_with_changes: 0, steps, steps_text_edited: 0, steps_with_photo: 0, heroes: 0 });
    expect(body.methods.every((method) => method.revision === 0 && !method.unpublished_changes && !method.hero_present)).toBe(true);
    expect(body.methods.flatMap((method) => method.steps).every((step) => !step.text_edited && !step.photo_present)).toBe(true);
    // The list is ids, flags and counts: no text.
    expect(result.body).not.toContain(seedOf('v60')[0]?.textEn);
  });

  it('shows "text edited" for a step that differs from the seed, and the unpublished marker, from the draft', async () => {
    const w = tutorialWorld();
    expect((await save(w, 'v60', PLAIN_STEP('v60'), { base_revision: 0, text_en: NEW_EN, text_de: NEW_DE })).statusCode).toBe(200);
    const body = w.json(await w.call('GET', '/admin/tutorials')) as { totals: Record<string, number>; methods: { method_id: string; unpublished_changes: boolean; steps: { step_id: string; text_edited: boolean }[] }[] };
    const v60 = body.methods.find((method) => method.method_id === 'v60');
    expect(v60?.unpublished_changes).toBe(true);
    expect(v60?.steps.filter((step) => step.text_edited).map((step) => step.step_id)).toEqual([PLAIN_STEP('v60')]);
    expect(body.totals).toMatchObject({ methods_with_changes: 1, steps_text_edited: 1 });
  });

  it('reads one method: the seed with its safety flags from the reference file, no published state, no draft', async () => {
    const w = tutorialWorld();
    const result = await w.call('GET', '/admin/tutorials/espresso');
    expect(result.statusCode).toBe(200);
    const body = w.json(result) as { method_id: string; seed: { step_id: string; safety: boolean; text_en: string; text_de: string }[]; published?: unknown; draft?: unknown };
    expect(body.method_id).toBe('espresso');
    expect(body.seed.map((step) => [step.step_id, step.safety])).toEqual(seedOf('espresso').map((step) => [step.stepId, step.safety]));
    expect(body.published).toBeUndefined();
    expect(body.draft).toBeUndefined();
  });

  it('is 404 for a method outside the vocabulary, 400 for a malformed id, a query or a body', async () => {
    const w = tutorialWorld();
    expect((await w.call('GET', '/admin/tutorials/turkish_coffee')).statusCode).toBe(404);
    expect((await w.call('GET', '/admin/tutorials/V60')).statusCode).toBe(400);
    expect((await w.call('GET', '/admin/tutorials/v60', { query: 'x=1' })).statusCode).toBe(400);
    expect((await w.call('GET', '/admin/tutorials/v60', { body: {} })).statusCode).toBe(400);
    expect((await w.call('GET', '/admin/tutorials', { query: 'limit=1' })).statusCode).toBe(400);
  });
});

describe('saving a step', () => {
  it('stores both texts in the draft and answers the method with the draft', async () => {
    const w = tutorialWorld();
    const step = PLAIN_STEP('v60');
    const result = await save(w, 'v60', step, { base_revision: 0, text_en: NEW_EN, text_de: NEW_DE });
    expect(result.statusCode).toBe(200);
    const body = w.json(result) as { draft: { base_revision: number; steps: { step_id: string; text_en: string; text_de: string }[] }; published?: unknown };
    expect(body.draft.base_revision).toBe(0);
    expect(body.draft.steps.find((candidate) => candidate.step_id === step)).toMatchObject({ text_en: NEW_EN, text_de: NEW_DE });
    expect(body.published).toBeUndefined();
    // The app's view is unchanged.
    expect((await w.store.readPublished()).methods).toEqual([]);
  });

  it('refuses a text with 422 and the reason ids per language, changes nothing, and never returns the text', async () => {
    const w = tutorialWorld();
    const step = PLAIN_STEP('v60');
    const result = await save(w, 'v60', step, { base_revision: 0, text_en: 'Open www.example.org now.', text_de: 'Eine Zeile\nmit Umbruch.' });
    expect(result.statusCode).toBe(422);
    expect(w.json(result)).toEqual({ en: ['forbidden_pattern'], de: ['line_break'], pair: [] });
    expect(result.body).not.toContain('example');
    expect(w.table.items.size).toBe(0);
    expect(auditItems(w)).toHaveLength(0);
  });

  it('answers 422 with empty and too_long reasons (the checker decides), and 400 only for what is not a text at all', async () => {
    const w = tutorialWorld();
    const step = PLAIN_STEP('v60');
    expect(w.json(await save(w, 'v60', step, { base_revision: 0, text_en: '', text_de: NEW_DE }))).toEqual({ en: ['empty'], de: [], pair: [] });
    expect(w.json(await save(w, 'v60', step, { base_revision: 0, text_en: NEW_EN, text_de: 'x'.repeat(161) }))).toEqual({ en: [], de: ['too_long'], pair: [] });
    // The limit counts code points: 160 of an astral character (320 UTF-16 units) pass the length rule, 161 do not.
    expect((await save(w, 'v60', step, { base_revision: 0, text_en: '\u{1D54F}'.repeat(160), text_de: NEW_DE })).statusCode).toBe(200);
    expect(w.json(await save(w, 'v60', step, { base_revision: 0, text_en: '\u{1D54F}'.repeat(161), text_de: NEW_DE })).en).toEqual(['too_long']);
    expect((await save(w, 'v60', step, { base_revision: 0, text_en: 'x'.repeat(1001), text_de: NEW_DE })).statusCode).toBe(400);
    expect((await save(w, 'v60', step, { base_revision: 0, text_en: 'bad \ud800 surrogate', text_de: NEW_DE })).statusCode).toBe(400);
    expect((await save(w, 'v60', step, { base_revision: 0, text_en: 5, text_de: NEW_DE })).statusCode).toBe(400);
  });

  it('refuses a range the reference recipes do not support, and different ranges in the two languages', async () => {
    const w = tutorialWorld();
    const step = PLAIN_STEP('v60');
    expect(w.json(await save(w, 'v60', step, { base_revision: 0, text_en: 'Add 1 to 2 g of coffee.', text_de: 'Gib 1 bis 2 g Kaffee dazu.' }))).toEqual({ en: ['number_range'], de: ['number_range'], pair: [] });
    expect(w.json(await save(w, 'v60', step, { base_revision: 0, text_en: 'Add 13 to 30 g of coffee.', text_de: 'Gib 14 bis 30 g Kaffee dazu.' }))).toEqual({ en: [], de: [], pair: ['ranges_differ'] });
  });

  it('takes the safety flag from the reference file, whatever the body says', async () => {
    const w = tutorialWorld();
    const step = SAFETY_STEP('espresso');
    const refused = await save(w, 'espresso', step, { base_revision: 0, text_en: NEW_EN, text_de: NEW_DE });
    expect(refused.statusCode).toBe(422);
    expect(w.json(refused)).toEqual({ en: ['safety_word_missing'], de: ['safety_word_missing'], pair: [] });
    // A body that names the flag is not a body of this route.
    expect((await save(w, 'espresso', step, { base_revision: 0, text_en: NEW_EN, text_de: NEW_DE, safety: false })).statusCode).toBe(400);
    expect(w.table.items.size).toBe(0);
  });

  it('stores and returns a markup-looking string as plain text, and refuses real angle brackets', async () => {
    const w = tutorialWorld();
    const step = PLAIN_STEP('v60');
    const en = 'Use **bold** and &lt;b&gt;tags&lt;/b&gt; as they are.';
    const result = await save(w, 'v60', step, { base_revision: 0, text_en: en, text_de: NEW_DE });
    expect(result.statusCode).toBe(200);
    expect(result.headers?.['content-type']).toBe('application/json');
    expect((w.json(result) as { draft: { steps: { step_id: string; text_en: string }[] } }).draft.steps.find((s) => s.step_id === step)?.text_en).toBe(en);
    expect((w.table.get('TUTORIAL#v60', 'DRAFT')?.steps as { step_id: string; text_en: string }[]).find((s) => s.step_id === step)?.text_en).toBe(en);
    expect(w.json(await save(w, 'v60', step, { base_revision: 0, text_en: '<b>bold</b>', text_de: NEW_DE })).en).toEqual(['forbidden_pattern']);
  });

  it('is 409 on a stale base revision and 404 on a step outside the method\'s list, and writes nothing', async () => {
    const w = tutorialWorld();
    const step = PLAIN_STEP('v60');
    expect((await save(w, 'v60', step, { base_revision: 2, text_en: NEW_EN, text_de: NEW_DE })).statusCode).toBe(409);
    expect((await save(w, 'v60', 'invented_step', { base_revision: 0, text_en: NEW_EN, text_de: NEW_DE })).statusCode).toBe(404);
    expect((await save(w, 'turkish_coffee', step, { base_revision: 0, text_en: NEW_EN, text_de: NEW_DE })).statusCode).toBe(404);
    expect((await save(w, 'v60', 'Bad-Step', { base_revision: 0, text_en: NEW_EN, text_de: NEW_DE })).statusCode).toBe(400);
    expect(w.table.items.size).toBe(0);
  });

  it('is 400 for a missing field, an unknown property, a query or no body', async () => {
    const w = tutorialWorld();
    const step = PLAIN_STEP('v60');
    expect((await save(w, 'v60', step, { text_en: NEW_EN, text_de: NEW_DE })).statusCode).toBe(400);
    expect((await save(w, 'v60', step, { base_revision: 0, text_en: NEW_EN })).statusCode).toBe(400);
    expect((await save(w, 'v60', step, { base_revision: 0, text_en: NEW_EN, text_de: NEW_DE, extra: 1 })).statusCode).toBe(400);
    expect((await save(w, 'v60', step, { base_revision: -1, text_en: NEW_EN, text_de: NEW_DE })).statusCode).toBe(400);
    expect((await w.call('PUT', `/admin/tutorials/v60/steps/${step}`, { query: 'a=1', body: { base_revision: 0, text_en: NEW_EN, text_de: NEW_DE } })).statusCode).toBe(400);
    expect((await w.call('PUT', `/admin/tutorials/v60/steps/${step}`)).statusCode).toBe(400);
    expect(w.table.items.size).toBe(0);
  });
});

describe('discarding the draft', () => {
  it('drops the draft with one audit record, and again is a plain 200 that writes nothing', async () => {
    const w = tutorialWorld();
    await save(w, 'v60', PLAIN_STEP('v60'), { base_revision: 0, text_en: NEW_EN, text_de: NEW_DE });
    const result = await w.call('DELETE', '/admin/tutorials/v60/draft');
    expect(result.statusCode).toBe(200);
    expect(w.json(result).draft).toBeUndefined();
    expect(auditItems(w).map((item) => item.decision_id).sort()).toEqual(['tutorial_draft_discarded', 'tutorial_draft_saved']);
    const again = await w.call('DELETE', '/admin/tutorials/v60/draft');
    expect(again.statusCode).toBe(200);
    expect(auditItems(w)).toHaveLength(2);
    expect((await w.call('DELETE', '/admin/tutorials/turkish_coffee/draft')).statusCode).toBe(404);
    expect((await w.call('DELETE', '/admin/tutorials/v60/draft', { body: {} })).statusCode).toBe(400);
  });
});

describe('publishing', () => {
  it('the dry run writes nothing but its confirmation and answers counts, never text', async () => {
    const w = tutorialWorld();
    await w.edit('v60');
    const before = [...w.table.items.keys()];
    const result = await w.call('POST', '/admin/tutorials/v60/publication/dry_run', { body: { expected_revision: 0 } });
    expect(result.statusCode).toBe(200);
    const body = w.json(result) as { confirmation_id: string; expires_at: string; effect: Record<string, number> };
    expect(body.effect).toEqual({ items_affected: 7, texts_changed: 14, photos_changed: 0, heroes_changed: 0, to_revision: 1 });
    expect([...w.table.items.keys()].filter((key) => !before.includes(key))).toHaveLength(1);
    expect(result.body).not.toContain(NEW_EN);
    expect(auditItems(w)).toHaveLength(7);
    expect((await w.store.readPublished()).revision).toBe(0);
  });

  it('publish bumps the revision, the app gets the new texts, and the write has exactly one audit record', async () => {
    const w = tutorialWorld();
    await w.edit('v60');
    const audits = auditItems(w).length;
    await publish(w, 'v60');
    expect(auditItems(w)).toHaveLength(audits + 1);
    expect(auditItems(w).filter((item) => item.decision_id === 'tutorial_published')).toHaveLength(1);
    const read = w.json(await w.call('GET', '/admin/tutorials/v60')) as { published: { revision: number; steps: { step_id: string; text_en: string }[] }; draft?: unknown };
    expect(read.published.revision).toBe(1);
    expect(read.published.steps.find((step) => step.step_id === PLAIN_STEP('v60'))?.text_en).toBe(NEW_EN);
    expect(read.draft).toBeUndefined();
    expect((w.json(await w.call('GET', '/admin/tutorials')) as { revision: number }).revision).toBe(1);
    // The next publish of another method is revision 2, and a method keeps the revision of its own publish.
    await w.edit('chemex');
    await publish(w, 'chemex');
    const list = w.json(await w.call('GET', '/admin/tutorials')) as { revision: number; methods: { method_id: string; revision: number }[] };
    expect(list.revision).toBe(2);
    expect(list.methods.filter((method) => method.revision > 0).map((method) => [method.method_id, method.revision])).toEqual([['chemex', 2], ['v60', 1]].sort((a, b) => TUTORIAL_METHODS.indexOf(a[0] as never) - TUTORIAL_METHODS.indexOf(b[0] as never)));
  });

  it('is 409 for a stale expected revision, no draft, nothing to publish, a replayed or foreign confirmation; nothing is published', async () => {
    const w = tutorialWorld();
    expect((await w.call('POST', '/admin/tutorials/v60/publication/dry_run', { body: { expected_revision: 0 } })).statusCode).toBe(409);
    await w.edit('v60');
    expect((await w.call('POST', '/admin/tutorials/v60/publication/dry_run', { body: { expected_revision: 3 } })).statusCode).toBe(409);
    const dry = w.json(await w.call('POST', '/admin/tutorials/v60/publication/dry_run', { body: { expected_revision: 0 } }));
    const confirmation = dry.confirmation_id;
    expect((await w.call('POST', '/admin/tutorials/v60/publication', { body: { expected_revision: 1, confirmation_id: confirmation } })).statusCode).toBe(409);
    expect((await w.call('POST', '/admin/tutorials/chemex/publication', { body: { expected_revision: 0, confirmation_id: confirmation } })).statusCode).toBe(409);
    expect((await w.call('POST', '/admin/tutorials/v60/publication', { body: { expected_revision: 0, confirmation_id: '01JABCDEFGHJKMNPQRSTVWXYZ0' } })).statusCode).toBe(409);
    expect((await w.call('POST', '/admin/tutorials/v60/publication', { body: { expected_revision: 0, confirmation_id: confirmation } })).statusCode).toBe(200);
    expect((await w.call('POST', '/admin/tutorials/v60/publication', { body: { expected_revision: 0, confirmation_id: confirmation } })).statusCode).toBe(409);
    expect((await w.store.readPublished()).revision).toBe(1);
    expect((await w.call('POST', '/admin/tutorials/turkish_coffee/publication/dry_run', { body: { expected_revision: 0 } })).statusCode).toBe(404);
  });

  it('is 400 without a confirmation id, with an unknown property or a bad id', async () => {
    const w = tutorialWorld();
    await w.edit('v60');
    for (const body of [{ expected_revision: 0 }, { expected_revision: 0, confirmation_id: 'x' }, { expected_revision: 0, confirmation_id: '01JABCDEFGHJKMNPQRSTVWXYZ0', extra: 1 }, {}]) {
      expect((await w.call('POST', '/admin/tutorials/v60/publication', { body })).statusCode).toBe(400);
    }
    for (const body of [{}, { expected_revision: 0, confirmation_id: '01JABCDEFGHJKMNPQRSTVWXYZ0' }, { expected_revision: 'a' }]) {
      expect((await w.call('POST', '/admin/tutorials/v60/publication/dry_run', { body })).statusCode).toBe(400);
    }
  });
});

describe('what is logged and recorded', () => {
  it('logs the operation, status and request id only: no text, no id from the path or body, no token', async () => {
    const w = tutorialWorld();
    await save(w, 'v60', PLAIN_STEP('v60'), { base_revision: 0, text_en: NEW_EN, text_de: NEW_DE });
    await save(w, 'v60', PLAIN_STEP('v60'), { base_revision: 0, text_en: 'See https://link.example.org', text_de: NEW_DE });
    await w.call('GET', '/admin/tutorials/v60');
    const lines = JSON.stringify(w.logs);
    for (const secret of [NEW_EN, NEW_DE, 'link.example.org', OPERATOR_CLAIMS.sub, OPERATOR_CLIENT, PLAIN_STEP('v60')]) expect(lines).not.toContain(secret);
    expect(w.logs.map((entry) => Object.keys(entry).filter((key) => !['operation', 'status', 'request_id', 'error'].includes(key)))).toEqual([[], [], []]);
    expect(w.logs.map((entry) => entry.status)).toEqual([200, 422, 200]);
  });

  it('writes no text into any audit record, and one record per write', async () => {
    const w = tutorialWorld();
    await w.edit('v60');
    await publish(w, 'v60');
    await w.call('DELETE', '/admin/tutorials/v60/draft');
    const records = JSON.stringify(auditItems(w));
    for (const step of seedOf('v60')) {
      expect(records).not.toContain(step.textEn);
      expect(records).not.toContain(step.textDe);
    }
    expect(records).not.toContain(NEW_EN);
    expect(auditItems(w)).toHaveLength(8);
  });
});
