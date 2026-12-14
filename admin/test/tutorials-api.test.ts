import { describe, expect, it } from 'vitest';
import { parsePublishDryRun, parseTutorialList, parseTutorialMethod, parseTutorialRefusal } from '../src/api.ts';
import { FakeServer, ulid } from './tutorials-helpers.ts';

describe('the tutorial answers are checked before anything is shown', () => {
  it('accepts what the server serves', async () => {
    const server = new FakeServer();
    const list = await server.api.tutorials();
    expect(list.kind).toBe('ok');
    const method = await server.api.tutorial('v60');
    expect(method.kind).toBe('ok');
  });

  it('refuses a text over 160 code points, a bad id and an extra shape', () => {
    const base = { method_id: 'v60', seed: [{ step_id: 'a_step', safety: false, text_en: 'x', text_de: 'y' }] };
    expect(parseTutorialMethod(base)).toBeDefined();
    expect(parseTutorialMethod({ ...base, seed: [{ ...base.seed[0], text_en: 'x'.repeat(161) }] })).toBeUndefined();
    expect(parseTutorialMethod({ ...base, method_id: 'V60!' })).toBeUndefined();
    expect(parseTutorialMethod({ ...base, draft: { base_revision: 0, steps: [{ step_id: 'a_step', text_en: 'x', text_de: 'y', photo_id: 'not-a-ulid' }] } })).toBeUndefined();
    expect(parseTutorialMethod({ ...base, seed: [] })).toBeUndefined();
    expect(parseTutorialMethod(null)).toBeUndefined();
  });

  it('refuses a list with a negative count or too many methods', () => {
    const totals = { methods: 0, methods_with_changes: 0, steps: 0, steps_text_edited: 0, steps_with_photo: 0, heroes: 0 };
    expect(parseTutorialList({ revision: 0, totals, methods: [] })).toBeDefined();
    expect(parseTutorialList({ revision: 0, totals: { ...totals, steps: -1 }, methods: [] })).toBeUndefined();
    expect(parseTutorialList({ revision: 0, totals, methods: Array.from({ length: 14 }, () => ({})) })).toBeUndefined();
  });

  it('reads a refusal and a dry run, and nothing else', () => {
    expect(parseTutorialRefusal({ en: ['too_long'], de: [], pair: [] })).toEqual({ en: ['too_long'], de: [], pair: [] });
    expect(parseTutorialRefusal({ en: ['Too Long!'], de: [], pair: [] })).toBeUndefined();
    expect(parseTutorialRefusal({ en: [], de: [] })).toBeUndefined();
    const effect = { items_affected: 1, texts_changed: 2, photos_changed: 0, heroes_changed: 0, to_revision: 3 };
    expect(parsePublishDryRun({ confirmation_id: ulid(1), expires_at: 'x', effect })?.effect.to_revision).toBe(3);
    expect(parsePublishDryRun({ confirmation_id: 'nope', effect })).toBeUndefined();
  });

  it('only fetches a picture by a ULID, and answers it as image/jpeg', async () => {
    const server = new FakeServer();
    expect((await server.api.photo('../../etc')).kind).toBe('error');
    expect(server.calls).toHaveLength(0);
    server.objects.add(ulid(5));
    const ok = await server.api.photo(ulid(5));
    expect(ok.kind === 'ok' && ok.value.type).toBe('image/jpeg');
  });
});
