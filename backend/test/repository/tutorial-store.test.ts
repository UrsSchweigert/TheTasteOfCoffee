// The tutorial store (M10-T13; ADR 0092 points 2, 3 and 4) on the in-memory table: the seed as the fallback, the draft, the
// shared checker and its fixture file, publish (one conditional transaction), the audit records without text, photos.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { newUlid } from '../../src/ids/ulid.ts';
import { TutorialStore } from '../../src/repository/tutorial-store.ts';
import type { TutorialWrite } from '../../src/repository/tutorial-store.ts';
import { checkStep, checkText, seedOf, TUTORIAL_CONTRACT_VERSION, TUTORIAL_METHODS } from '../../src/tutorials/reference.ts';
import { CuratedTable } from './curated-table.ts';

const TABLE = 'cupmark-test-main';
const OPERATOR = '7d3f0c2e-5b1a-4c8d-9e6f-1a2b3c4d5e6f';
const OTHER_OPERATOR = '0a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d';

const fixtures = JSON.parse(readFileSync(join(import.meta.dirname, '..', '..', '..', 'contracts', 'test', 'fixtures', 'tutorial-text-cases.v1.json'), 'utf8')) as {
  cases: { name: string; method: string; lang: 'en' | 'de'; safety: boolean; text: string; reasons: string[] }[];
  pairs: { name: string; method: string; safety: boolean; en: string; de: string; en_reasons: string[]; de_reasons: string[]; pair_reasons: string[] }[];
};

interface World {
  readonly table: CuratedTable;
  readonly store: TutorialStore;
  advance(ms: number): void;
}

function world(): World {
  const table = new CuratedTable();
  const clock = { now: new Date('2026-12-14T10:00:00.000Z') };
  const store = new TutorialStore({ client: table.client, tableName: TABLE, now: () => clock.now });
  return {
    table,
    store,
    advance: (ms) => {
      clock.now = new Date(clock.now.getTime() + ms);
    },
  };
}

/** Two texts for a step of v60 that pass the checker and differ from the seed. */
const NEW_EN = 'Pour slowly in small circles and keep the kettle low.';
const NEW_DE = 'Gieße langsam in kleinen Kreisen und halte den Kessel niedrig.';

const must = (written: TutorialWrite) => {
  if (written.kind !== 'ok') throw new Error(`expected ok, got ${written.kind}`);
  return written.method;
};

/** Edits every step of a method (a new text in both languages) so the draft differs from the seed. */
async function editAll(w: World, method: string, base = 0): Promise<void> {
  for (const step of seedOf(method)) {
    const safe = step.safety;
    must(
      await w.store.saveStep(OPERATOR, method, step.stepId, {
        baseRevision: base,
        textEn: safe ? 'Careful: the water and the steam are hot, so keep your hands clear.' : NEW_EN,
        textDe: safe ? 'Vorsicht: Wasser und Dampf sind heiß, halte die Hände fern.' : NEW_DE,
      }),
    );
  }
}

async function publish(w: World, method: string, expected: number): Promise<number> {
  const dry = await w.store.dryRunPublish(OPERATOR, method, expected);
  if (dry.kind !== 'ok') throw new Error(`dry run ${dry.kind}`);
  w.advance(1000);
  const done = await w.store.publish(OPERATOR, method, expected, dry.confirmationId);
  if (done.kind !== 'ok') throw new Error(`publish ${done.kind}`);
  return done.revision;
}

const auditItems = (w: World) => [...w.table.items.values()].filter((item) => String(item.pk).startsWith('AUDIT#'));
const tutorialKeys = (w: World) => w.table.keys('TUTORIAL');

describe('the shared checker fixture file (one file for the lint, the backend and the page)', () => {
  it('gives the same reason ids for every single text case', () => {
    expect(fixtures.cases.length).toBeGreaterThan(30);
    for (const c of fixtures.cases) expect(checkText(c.text, c.lang, c.method, c.safety), c.name).toEqual(c.reasons);
  });

  it('gives the same reason ids for every pair, in each language and for the pair', () => {
    for (const p of fixtures.pairs) {
      const result = checkStep(p.method, p.safety, p.en, p.de);
      expect(result.en, `${p.name} en`).toEqual(p.en_reasons);
      expect(result.de, `${p.name} de`).toEqual(p.de_reasons);
      expect(result.pair, `${p.name} pair`).toEqual(p.pair_reasons);
    }
  });

  it('counts the length in code points, not in UTF-16 units', () => {
    // 160 code points of an astral character are 320 UTF-16 units: the code-point count passes, a unit count would not.
    expect(checkText('\u{1D54F}'.repeat(160), 'en', 'v60', false)).not.toContain('too_long');
    expect(checkText('\u{1D54F}'.repeat(161), 'en', 'v60', false)).toContain('too_long');
  });
});

describe('the seed is the fallback', () => {
  it('shows a method that has no item as its seed, with no published state and no draft', async () => {
    const { store, table } = world();
    const read = await store.readMethod('v60');
    expect(read?.published).toBeUndefined();
    expect(read?.draft).toBeUndefined();
    expect(read?.seed.map((step) => step.stepId)).toEqual(seedOf('v60').map((step) => step.stepId));
    expect(read?.seed.every((step) => step.textEn !== '' && step.textDe !== '')).toBe(true);
    expect(table.items.size).toBe(0);
  });

  it('lists every method of the reference file, and publishes nothing to the app', async () => {
    const { store } = world();
    const list = await store.listMethods();
    expect(list.methods.map((method) => method.methodId)).toEqual([...TUTORIAL_METHODS]);
    expect(list.revision).toBe(0);
    expect(await store.readPublished()).toEqual({ revision: 0, methods: [] });
  });

  it('knows the contract version of the step list', () => {
    expect(TUTORIAL_CONTRACT_VERSION).toBe(1);
  });

  it('refuses a method or a step outside the reference file, and writes nothing', async () => {
    const w = world();
    expect(await w.store.readMethod('turkish_coffee')).toBeUndefined();
    expect(await w.store.readMethod('__proto__')).toBeUndefined();
    expect(await w.store.saveStep(OPERATOR, 'turkish_coffee', 'brew', { baseRevision: 0, textEn: NEW_EN, textDe: NEW_DE })).toEqual({ kind: 'not_found' });
    expect(await w.store.saveStep(OPERATOR, 'v60', 'invented_step', { baseRevision: 0, textEn: NEW_EN, textDe: NEW_DE })).toEqual({ kind: 'not_found' });
    expect(await w.store.clearPhoto(OPERATOR, 'v60', { stepId: 'invented_step' })).toEqual({ kind: 'not_found' });
    expect(await w.store.issueUpload('v60', { stepId: 'invented_step' }, () => Promise.resolve('x'))).toEqual({ kind: 'not_found' });
    expect(w.table.items.size).toBe(0);
  });
});

describe('saving a step into the draft', () => {
  it('starts the draft as a copy of the seed, changes one step, and writes one audit record with ids only', async () => {
    const w = world();
    const step = seedOf('v60').find((candidate) => !candidate.safety);
    if (step === undefined) throw new Error('no plain step');
    const method = must(await w.store.saveStep(OPERATOR, 'v60', step.stepId, { baseRevision: 0, textEn: NEW_EN, textDe: NEW_DE }));
    expect(method.draft?.baseRevision).toBe(0);
    expect(method.draft?.steps.map((candidate) => candidate.stepId)).toEqual(seedOf('v60').map((candidate) => candidate.stepId));
    for (const candidate of method.draft?.steps ?? []) {
      if (candidate.stepId === step.stepId) expect([candidate.textEn, candidate.textDe]).toEqual([NEW_EN, NEW_DE]);
      else expect([candidate.textEn, candidate.textDe]).toEqual([seedOf('v60').find((s) => s.stepId === candidate.stepId)?.textEn, seedOf('v60').find((s) => s.stepId === candidate.stepId)?.textDe]);
    }
    expect(tutorialKeys(w)).toEqual(['TUTORIAL#v60 | DRAFT']);
    const [record, ...rest] = auditItems(w);
    expect(rest).toEqual([]);
    expect(record).toMatchObject({ actor: 'operator', process_id: 'tutorials', subject_kind: 'tutorial_method', subject_id: 'v60', decision_id: 'tutorial_draft_saved', reason_id: 'none', operator_id: OPERATOR });
    // The published item and the app's view are untouched.
    expect(await w.store.readPublished()).toEqual({ revision: 0, methods: [] });
  });

  it('refuses a text the shared checker refuses: reason ids, nothing changed, nothing recorded', async () => {
    const w = world();
    const step = seedOf('v60').find((candidate) => !candidate.safety);
    if (step === undefined) throw new Error('no plain step');
    const written = await w.store.saveStep(OPERATOR, 'v60', step.stepId, { baseRevision: 0, textEn: 'See https://example.org now.', textDe: NEW_DE });
    expect(written).toEqual({ kind: 'refused', reasons: { en: ['forbidden_pattern'], de: [], pair: [] } });
    const long = await w.store.saveStep(OPERATOR, 'v60', step.stepId, { baseRevision: 0, textEn: 'a'.repeat(161), textDe: NEW_DE });
    expect(long).toMatchObject({ kind: 'refused', reasons: { en: ['too_long'] } });
    expect(w.table.items.size).toBe(0);
  });

  it('takes the safety flag from the reference file: a safety step needs a safety word in each language, whatever the request says', async () => {
    const w = world();
    const safe = seedOf('espresso').find((candidate) => candidate.safety);
    if (safe === undefined) throw new Error('no safety step');
    const refused = await w.store.saveStep(OPERATOR, 'espresso', safe.stepId, { baseRevision: 0, textEn: 'Press the button and wait.', textDe: 'Drücke den Knopf und warte kurz.' });
    expect(refused).toMatchObject({ kind: 'refused', reasons: { en: ['safety_word_missing'], de: ['safety_word_missing'] } });
    const accepted = await w.store.saveStep(OPERATOR, 'espresso', safe.stepId, { baseRevision: 0, textEn: 'Careful, the group head and the steam are hot.', textDe: 'Vorsicht, Brühgruppe und Dampf sind heiß.' });
    expect(accepted.kind).toBe('ok');
  });

  it('is refused with a conflict when the page saw an older revision, and changes nothing', async () => {
    const w = world();
    const step = seedOf('v60').find((candidate) => !candidate.safety);
    if (step === undefined) throw new Error('no plain step');
    expect(await w.store.saveStep(OPERATOR, 'v60', step.stepId, { baseRevision: 3, textEn: NEW_EN, textDe: NEW_DE })).toEqual({ kind: 'conflict' });
    expect(w.table.items.size).toBe(0);
  });

  it('a second save changes the same draft (one item) and every write has exactly one audit record', async () => {
    const w = world();
    const steps = seedOf('v60').filter((candidate) => !candidate.safety);
    for (const step of steps.slice(0, 2)) must(await w.store.saveStep(OPERATOR, 'v60', step.stepId, { baseRevision: 0, textEn: NEW_EN, textDe: NEW_DE }));
    expect(tutorialKeys(w)).toEqual(['TUTORIAL#v60 | DRAFT']);
    expect(auditItems(w)).toHaveLength(2);
  });

  it('discards the draft, and discarding when there is none writes nothing', async () => {
    const w = world();
    const step = seedOf('v60').find((candidate) => !candidate.safety);
    if (step === undefined) throw new Error('no plain step');
    must(await w.store.saveStep(OPERATOR, 'v60', step.stepId, { baseRevision: 0, textEn: NEW_EN, textDe: NEW_DE }));
    expect(must(await w.store.discardDraft(OPERATOR, 'v60')).draft).toBeUndefined();
    expect(tutorialKeys(w)).toEqual([]);
    const records = auditItems(w).length;
    expect(records).toBe(2);
    expect(must(await w.store.discardDraft(OPERATOR, 'v60')).draft).toBeUndefined();
    expect(auditItems(w)).toHaveLength(records);
    expect(await w.store.discardDraft(OPERATOR, 'nope')).toEqual({ kind: 'not_found' });
  });
});

describe('publishing', () => {
  it('a dry run changes nothing but its confirmation, and answers counts only', async () => {
    const w = world();
    await editAll(w, 'v60');
    const before = [...w.table.items.keys()].sort();
    const audits = auditItems(w).length;
    const dry = await w.store.dryRunPublish(OPERATOR, 'v60', 0);
    if (dry.kind !== 'ok') throw new Error(dry.kind);
    expect(dry.effect).toEqual({ items_affected: 7, texts_changed: 14, photos_changed: 0, heroes_changed: 0, to_revision: 1 });
    const after = [...w.table.items.keys()].sort();
    const added = after.filter((key) => !before.includes(key));
    expect(added).toHaveLength(1);
    expect(added.at(0)).toMatch(/^TUTORIAL_CONFIRM#/);
    expect(auditItems(w)).toHaveLength(audits);
    expect(JSON.stringify(dry)).not.toContain(NEW_EN);
  });

  it('writes the next revision in one transaction: the published item, one history copy, the counter once, the draft gone, one audit record', async () => {
    const w = world();
    await editAll(w, 'v60');
    const audits = auditItems(w).length;
    const revision = await publish(w, 'v60', 0);
    expect(revision).toBe(1);
    expect(tutorialKeys(w)).toEqual(['TUTORIAL#v60 | PUBLISHED', 'TUTORIAL#v60 | REV#0000001', 'TUTORIALS | REVISION']);
    expect(w.table.get('TUTORIALS', 'REVISION')).toMatchObject({ value: 1 });
    expect(w.table.get('TUTORIAL#v60', 'PUBLISHED')).toMatchObject({ revision: 1, method_id: 'v60' });
    expect(w.table.get('TUTORIAL#v60', 'REV#0000001')).toMatchObject({ revision: 1 });
    expect(auditItems(w)).toHaveLength(audits + 1);
    expect(auditItems(w).find((item) => item.decision_id === 'tutorial_published')).toMatchObject({ subject_id: 'v60', counts: { applied: 7 } });
    // The confirmation is spent.
    expect([...w.table.items.keys()].some((key) => key.includes('TUTORIAL_CONFIRM#'))).toBe(false);
    const published = await w.store.readPublished();
    expect(published.revision).toBe(1);
    expect(published.methods.map((method) => [method.methodId, method.revision])).toEqual([['v60', 1]]);
  });

  it('a second publish bumps the counter once more and keeps both history copies', async () => {
    const w = world();
    await editAll(w, 'v60');
    await publish(w, 'v60', 0);
    await editAll(w, 'chemex');
    expect(await publish(w, 'chemex', 0)).toBe(2);
    const step = seedOf('v60').find((candidate) => !candidate.safety);
    if (step === undefined) throw new Error('no plain step');
    must(await w.store.saveStep(OPERATOR, 'v60', step.stepId, { baseRevision: 1, textEn: 'Pour in small circles and keep the kettle very low.', textDe: NEW_DE }));
    expect(await publish(w, 'v60', 1)).toBe(3);
    expect(tutorialKeys(w).filter((key) => key.includes('REV#'))).toEqual(['TUTORIAL#chemex | REV#0000002', 'TUTORIAL#v60 | REV#0000001', 'TUTORIAL#v60 | REV#0000003']);
    expect(w.table.get('TUTORIALS', 'REVISION')).toMatchObject({ value: 3 });
    // The first revision of v60 is still as it was.
    expect(w.table.get('TUTORIAL#v60', 'REV#0000001')).toMatchObject({ revision: 1 });
  });

  it('a published method never loses a step: every revision holds exactly the reference list', async () => {
    const w = world();
    await editAll(w, 'moka_pot');
    await publish(w, 'moka_pot', 0);
    for (const key of ['PUBLISHED', 'REV#0000001']) {
      const steps = (w.table.get('TUTORIAL#moka_pot', key)?.steps ?? []) as { step_id: string }[];
      expect(steps.map((step) => step.step_id)).toEqual(seedOf('moka_pot').map((step) => step.stepId));
    }
  });

  it('refuses without a draft, on a stale revision, and when nothing differs from the baseline', async () => {
    const w = world();
    expect(await w.store.dryRunPublish(OPERATOR, 'v60', 0)).toEqual({ kind: 'refused' });
    const step = seedOf('v60').find((candidate) => !candidate.safety);
    if (step === undefined) throw new Error('no plain step');
    // A draft that is the seed again: nothing to publish.
    must(await w.store.saveStep(OPERATOR, 'v60', step.stepId, { baseRevision: 0, textEn: step.textEn, textDe: step.textDe }));
    expect(await w.store.dryRunPublish(OPERATOR, 'v60', 0)).toEqual({ kind: 'refused' });
    await editAll(w, 'v60');
    expect(await w.store.dryRunPublish(OPERATOR, 'v60', 4)).toEqual({ kind: 'refused' });
    expect(await w.store.dryRunPublish(OPERATOR, 'nope', 0)).toEqual({ kind: 'not_found' });
    expect(tutorialKeys(w).filter((key) => key.includes('PUBLISHED'))).toEqual([]);
  });

  it('keeps the seed text in one language only if the other language is also the seed (ADR 0092 point 4)', async () => {
    const w = world();
    const steps = seedOf('v60').filter((candidate) => !candidate.safety);
    const [only, ...others] = steps;
    if (only === undefined) throw new Error('no plain step');
    // One step keeps its German seed text while the English text is new; every other step is rewritten in both languages.
    must(await w.store.saveStep(OPERATOR, 'v60', only.stepId, { baseRevision: 0, textEn: NEW_EN, textDe: only.textDe }));
    expect(await w.store.dryRunPublish(OPERATOR, 'v60', 0)).toEqual({ kind: 'refused' });
    // With both languages rewritten it passes; both seed again would also pass (nothing else changed).
    must(await w.store.saveStep(OPERATOR, 'v60', only.stepId, { baseRevision: 0, textEn: NEW_EN, textDe: NEW_DE }));
    expect((await w.store.dryRunPublish(OPERATOR, 'v60', 0)).kind).toBe('ok');
    expect(others.length).toBeGreaterThan(0);
  });

  it('refuses a confirmation that is spent, expired, another operator\'s or of an older draft', async () => {
    const w = world();
    await editAll(w, 'v60');
    const dry = await w.store.dryRunPublish(OPERATOR, 'v60', 0);
    if (dry.kind !== 'ok') throw new Error(dry.kind);
    expect(await w.store.publish(OTHER_OPERATOR, 'v60', 0, dry.confirmationId)).toEqual({ kind: 'refused' });
    expect(await w.store.publish(OPERATOR, 'chemex', 0, dry.confirmationId)).toEqual({ kind: 'refused' });
    expect(await w.store.publish(OPERATOR, 'v60', 0, newUlid(Date.now()))).toEqual({ kind: 'refused' });
    expect(await w.store.publish(OPERATOR, 'v60', 0, 'not-an-id')).toEqual({ kind: 'refused' });
    // A change of the draft after the dry run: the confirmation no longer fits.
    const step = seedOf('v60').find((candidate) => !candidate.safety);
    if (step === undefined) throw new Error('no plain step');
    must(await w.store.saveStep(OPERATOR, 'v60', step.stepId, { baseRevision: 0, textEn: 'Pour in small circles and keep the kettle very low.', textDe: NEW_DE }));
    expect(await w.store.publish(OPERATOR, 'v60', 0, dry.confirmationId)).toEqual({ kind: 'refused' });
    // An expired one.
    const again = await w.store.dryRunPublish(OPERATOR, 'v60', 0);
    if (again.kind !== 'ok') throw new Error(again.kind);
    w.advance(11 * 60 * 1000);
    expect(await w.store.publish(OPERATOR, 'v60', 0, again.confirmationId)).toEqual({ kind: 'refused' });
    expect(tutorialKeys(w).some((key) => key.includes('PUBLISHED'))).toBe(false);
    // A fresh one works once, and a replay is refused.
    const fresh = await w.store.dryRunPublish(OPERATOR, 'v60', 0);
    if (fresh.kind !== 'ok') throw new Error(fresh.kind);
    expect((await w.store.publish(OPERATOR, 'v60', 0, fresh.confirmationId)).kind).toBe('ok');
    expect(await w.store.publish(OPERATOR, 'v60', 0, fresh.confirmationId)).toEqual({ kind: 'refused' });
  });

  it('a concurrent publish of another method moves the counter: this publish reads again and still writes one copy and bumps the counter once', async () => {
    const w = world();
    await editAll(w, 'v60');
    await editAll(w, 'chemex');
    const dry = await w.store.dryRunPublish(OPERATOR, 'v60', 0);
    if (dry.kind !== 'ok') throw new Error(dry.kind);
    let raced = 0;
    w.table.beforeTransaction = () => {
      // Another method is published between this publish's read and its transaction: the counter is already 1.
      raced += 1;
      w.table.put({ pk: 'TUTORIALS', sk: 'REVISION', type: 'TUTORIAL_COUNTER', value: 1 });
    };
    const done = await w.store.publish(OPERATOR, 'v60', 0, dry.confirmationId);
    expect(raced).toBe(1);
    expect(done).toMatchObject({ kind: 'ok', revision: 2 });
    expect(w.table.get('TUTORIALS', 'REVISION')).toMatchObject({ value: 2 });
    expect(tutorialKeys(w).filter((key) => key.includes('REV#'))).toEqual(['TUTORIAL#v60 | REV#0000002']);
    expect(auditItems(w).filter((item) => item.decision_id === 'tutorial_published')).toHaveLength(1);
  });

  it('a publish that races a save loses cleanly: the draft changed, so the old confirmation is refused and nothing is published', async () => {
    const w = world();
    await editAll(w, 'v60');
    const dry = await w.store.dryRunPublish(OPERATOR, 'v60', 0);
    if (dry.kind !== 'ok') throw new Error(dry.kind);
    w.table.beforeTransaction = () => {
      // Another tab saves between the publish's read and its transaction: the draft item moves to the next version.
      const draft = w.table.get('TUTORIAL#v60', 'DRAFT');
      if (draft !== undefined) w.table.put({ ...draft, version: Number(draft.version) + 1 });
    };
    const done = await w.store.publish(OPERATOR, 'v60', 0, dry.confirmationId);
    expect(done).toEqual({ kind: 'refused' });
    expect(tutorialKeys(w).some((key) => key.includes('PUBLISHED') || key.includes('REV#'))).toBe(false);
    expect(w.table.get('TUTORIALS', 'REVISION')).toBeUndefined();
  });

  it('two publishes of the same confirmation at once: exactly one wins', async () => {
    const w = world();
    await editAll(w, 'v60');
    const dry = await w.store.dryRunPublish(OPERATOR, 'v60', 0);
    if (dry.kind !== 'ok') throw new Error(dry.kind);
    const results = await Promise.all([w.store.publish(OPERATOR, 'v60', 0, dry.confirmationId), w.store.publish(OPERATOR, 'v60', 0, dry.confirmationId)]);
    expect(results.map((result) => result.kind).sort()).toEqual(['ok', 'refused']);
    expect(w.table.get('TUTORIALS', 'REVISION')).toMatchObject({ value: 1 });
    expect(tutorialKeys(w).filter((key) => key.includes('REV#'))).toHaveLength(1);
  });

  it('no audit record holds any text, and nothing outside TUTORIAL and AUDIT is written (no aggregate is touched)', async () => {
    const w = world();
    await editAll(w, 'v60');
    await publish(w, 'v60', 0);
    const records = JSON.stringify(auditItems(w));
    for (const text of [NEW_EN, NEW_DE, ...seedOf('v60').flatMap((step) => [step.textEn, step.textDe])]) expect(records).not.toContain(text);
    expect(auditItems(w).length).toBeGreaterThan(0);
    for (const item of auditItems(w)) expect(Object.keys(item).sort()).toEqual(expect.not.arrayContaining(['text', 'text_en', 'text_de', 'message']));
    expect([...new Set([...w.table.items.values()].map((item) => String(item.pk).split('#')[0]))].sort()).toEqual(['AUDIT', 'TUTORIAL', 'TUTORIALS']);
  });
});

describe('photos', () => {
  const presign = (photoId: string): Promise<{ photoId: string }> => Promise.resolve({ photoId });

  async function photo(w: World, method: string, stepId: string | undefined): Promise<string> {
    const issued = await w.store.issueUpload(method, { stepId }, presign);
    if (issued.kind !== 'ok') throw new Error(issued.kind);
    w.advance(1000);
    return issued.photoId;
  }

  it('issues a target for a step or for the hero, keeps what it was issued for, and reuses the id on a retry', async () => {
    const w = world();
    const first = seedOf('v60')[0]?.stepId;
    const id = await photo(w, 'v60', first);
    expect(await w.store.findUpload('v60', id)).toEqual({ kind: 'found', target: { stepId: first }, state: 'pending' });
    expect(await w.store.findUpload('chemex', id)).toEqual({ kind: 'not_found' });
    const retry = await w.store.issueUpload('v60', { stepId: first, photoId: id }, presign);
    expect(retry).toMatchObject({ kind: 'ok', photoId: id });
    // A retry names the same target; another step or the hero is not that target.
    expect(await w.store.issueUpload('v60', { photoId: id }, presign)).toEqual({ kind: 'not_found' });
    expect(await w.store.issueUpload('v60', { stepId: first, photoId: newUlid(Date.now()) }, presign)).toEqual({ kind: 'not_found' });
    expect(await w.store.issueUpload('v60', { stepId: first }, () => Promise.resolve(undefined))).toEqual({ kind: 'unavailable' });
    const hero = await photo(w, 'v60', undefined);
    expect(await w.store.findUpload('v60', hero)).toEqual({ kind: 'found', target: {}, state: 'pending' });
  });

  it('sets the photo in the draft only, marks the upload complete, records once, and a repeat changes nothing', async () => {
    const w = world();
    const stepId = seedOf('v60')[1]?.stepId ?? '';
    const id = await photo(w, 'v60', stepId);
    const method = must(await w.store.completeUpload(OPERATOR, 'v60', id));
    expect(method.draft?.steps.find((step) => step.stepId === stepId)?.photoId).toBe(id);
    expect(method.published).toBeUndefined();
    expect(await w.store.findUpload('v60', id)).toMatchObject({ state: 'complete' });
    const records = auditItems(w);
    expect(records).toHaveLength(1);
    expect(records[0]).toMatchObject({ decision_id: 'tutorial_photo_set', subject_id: 'v60' });
    expect(JSON.stringify(records)).not.toContain(id);
    must(await w.store.completeUpload(OPERATOR, 'v60', id));
    expect(auditItems(w)).toHaveLength(1);
    expect(await w.store.issueUpload('v60', { stepId, photoId: id }, presign)).toEqual({ kind: 'refused' });
    expect(await w.store.completeUpload(OPERATOR, 'v60', newUlid(Date.now()))).toEqual({ kind: 'not_found' });
    expect(await w.store.completeUpload(OPERATOR, 'chemex', id)).toEqual({ kind: 'not_found' });
  });

  it('a second photo for a step replaces the first only in the draft; the published picture stays until publish, and both pictures keep a pointer', async () => {
    const w = world();
    const stepId = seedOf('v60')[1]?.stepId ?? '';
    const one = await photo(w, 'v60', stepId);
    must(await w.store.completeUpload(OPERATOR, 'v60', one));
    expect(await publish(w, 'v60', 0)).toBe(1);
    expect(w.table.get('TUTORIAL#v60', 'PUBLISHED')?.steps).toContainEqual(expect.objectContaining({ step_id: stepId, photo_id: one }));
    expect(w.table.get(`TUTORIAL_PICTURE#${one}`, 'META')).toMatchObject({ method_id: 'v60', revision: 1 });
    const two = await photo(w, 'v60', stepId);
    const method = must(await w.store.completeUpload(OPERATOR, 'v60', two));
    expect(method.draft?.steps.find((step) => step.stepId === stepId)?.photoId).toBe(two);
    expect(method.published?.steps.find((step) => step.stepId === stepId)?.photoId).toBe(one);
    expect(await w.store.isPublishedPicture(two)).toBe(false);
    expect(await w.store.isPublishedPicture(one)).toBe(true);
    expect(await publish(w, 'v60', 1)).toBe(2);
    expect(await w.store.isPublishedPicture(two)).toBe(true);
    // The replaced picture is not unlinked at the pointer: it may keep answering.
    expect(await w.store.isPublishedPicture(one)).toBe(true);
    expect(await w.store.isPublishedPicture('not-an-id')).toBe(false);
  });

  it('removing a photo only unlinks it in the draft, and is a no-op when there is none', async () => {
    const w = world();
    const stepId = seedOf('v60')[1]?.stepId ?? '';
    const hero = await photo(w, 'v60', undefined);
    must(await w.store.completeUpload(OPERATOR, 'v60', hero));
    const records = auditItems(w).length;
    expect(must(await w.store.clearPhoto(OPERATOR, 'v60', { stepId })).draft?.heroPhotoId).toBe(hero);
    expect(auditItems(w)).toHaveLength(records);
    const cleared = must(await w.store.clearPhoto(OPERATOR, 'v60', {}));
    expect(cleared.draft?.heroPhotoId).toBeUndefined();
    expect(auditItems(w).filter((item) => item.decision_id === 'tutorial_photo_removed')).toHaveLength(1);
    expect(await w.store.isPublishedPicture(hero)).toBe(false);
  });

  it('is refused with a conflict when the draft is based on an older revision, writing nothing', async () => {
    const w = world();
    const stepId = seedOf('v60')[1]?.stepId ?? '';
    const id = await photo(w, 'v60', stepId);
    await editAll(w, 'v60');
    await publish(w, 'v60', 0);
    // A draft left over from before the publish (base 0) while the method is at revision 1.
    w.table.put({ pk: 'TUTORIAL#v60', sk: 'DRAFT', type: 'TUTORIAL_DRAFT', method_id: 'v60', base_revision: 0, version: 1, steps: w.table.get('TUTORIAL#v60', 'PUBLISHED')?.steps });
    expect(await w.store.completeUpload(OPERATOR, 'v60', id)).toEqual({ kind: 'conflict' });
    expect(await w.store.findUpload('v60', id)).toMatchObject({ state: 'pending' });
  });
});
