// The proposal store and the mapping to the closed vocabulary (M11-T8; ADR 0088 points 10
// to 12; CLAUDE.md invariants 1 and 2). Unit tests of the mapper, then the whole path on the
// in-memory table: what is stored, what is listed, what the audit records hold, what is kept
// how long, and that nothing from the model reaches the vocabulary, the catalogue, a log or
// an audit record.
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { AuditRecordSchema } from '../../src/audit/writer.ts';
import { cleanText, currentVocabularyVersion, flagsByPhoto, hasContent, mapReading } from '../../src/admin/analysis/mapping.ts';
import type { BagReading } from '../../src/admin/analysis/model-client.ts';
import { publishedVocabularies } from '../../src/generated/vocabulary.ts';
import { PROPOSAL_TEXT_TTL_SECONDS, PROPOSAL_TTL_SECONDS } from '../../src/repository/analysis-repository.ts';
import { APP_CLAIMS } from './capture-support.ts';
import { FakeModel, TEST_CONFIG, USAGE, analysisWorld, everything, ids, reading } from './analysis-support.ts';
import type { AnalysisWorld, Reading } from './analysis-support.ts';

const EAN = '4006381333931';
const DAY_MS = 24 * 60 * 60 * 1000;

const first = (list: string): string => ids(list)[0] ?? '';
const base = (count: number, extra: Reading = {}): BagReading => reading(count, extra) as BagReading;

/** A world whose model answers every bag with `answer(count)`. */
function answering(answer: (count: number) => unknown, config: Partial<typeof TEST_CONFIG> = {}): AnalysisWorld {
  return analysisWorld({ config, model: new FakeModel((request) => ({ output: answer(request.images.length), usage: USAGE })) });
}

async function analyse(a: AnalysisWorld, sizes: readonly number[] = [1]): Promise<{ visitId: string; captureIds: string[] }> {
  const visit = await a.visitWith(sizes);
  await a.run(visit.visitId);
  await a.drain();
  return visit;
}

const proposalsOf = (a: AnalysisWorld): Record<string, unknown>[] => [...a.w.table.items.values()].filter((item) => item.type === 'CAPTURE_PROPOSAL');
const textItems = (a: AnalysisWorld): Record<string, unknown>[] => [...a.w.table.items.values()].filter((item) => item.type === 'CAPTURE_PROPOSAL_TEXT');
const listed = async (a: AnalysisWorld, query = ''): Promise<Record<string, unknown>[]> => {
  const result = await a.w.call('GET', '/admin/capture_proposals', { query });
  expect(result.statusCode).toBe(200);
  return a.w.json(result).items as Record<string, unknown>[];
};

describe('the mapper', () => {
  const version = currentVocabularyVersion();

  it('keeps an id of the current vocabulary version and drops every other value, remembering only the attribute', () => {
    const mapped = mapReading(base(1, { attributes: { process: first('processes'), roast_level: 'not_a_roast', origin: first('origins'), species: 'Arabica Gold', variety: '' } }), version);
    expect(mapped.attributes).toEqual({ process: first('processes'), origin: first('origins') });
    expect(mapped.unknown).toEqual(['roast_level', 'species']);
    // The unknown value itself is nowhere in the result.
    expect(JSON.stringify(mapped)).not.toContain('not_a_roast');
    expect(JSON.stringify(mapped)).not.toContain('Arabica Gold');
  });

  it('checks against the current version only: an id that an older version had and the current one lacks is dropped', () => {
    const current = publishedVocabularies[version]?.lists ?? {};
    const lists: [string, string][] = [
      ['process', 'processes'],
      ['roast_level', 'roast_levels'],
      ['origin', 'origins'],
      ['species', 'species'],
      ['variety', 'varieties'],
    ];
    for (const [attribute, list] of lists) {
      for (const [number, older] of Object.entries(publishedVocabularies)) {
        if (Number(number) === version) continue;
        for (const id of older.lists[list] ?? []) {
          if ((current[list] ?? []).includes(id)) continue;
          expect(mapReading(base(1, { attributes: { [attribute]: id } }), version).attributes).toEqual({});
        }
      }
    }
  });

  it('takes every id from contracts/vocabulary: each id of each list round-trips, in the newest version', () => {
    for (const [attribute, list] of [['process', 'processes'], ['roast_level', 'roast_levels'], ['origin', 'origins'], ['species', 'species'], ['variety', 'varieties']] as const) {
      const all = ids(list);
      expect(all.length).toBeGreaterThan(0);
      for (const id of all) expect(mapReading(base(1, { attributes: { [attribute]: id } }), version).attributes).toEqual({ [attribute]: id });
    }
  });

  it('refuses attribute names and values that are not strings of the vocabulary, whatever their shape', () => {
    for (const hostile of ['<script>alert(1)</script>', '../../etc/passwd', 'a'.repeat(64), ' ', "'; DROP TABLE x;--", '__proto__']) {
      const mapped = mapReading(base(1, { attributes: { process: hostile } }), version);
      expect(mapped.attributes).toEqual({});
      expect(mapped.unknown).toEqual(['process']);
    }
  });

  it('keeps a barcode only with a right check digit, in its stored form', () => {
    expect(mapReading(base(1, { ean: EAN }), version).ean).toBe(EAN);
    expect(mapReading(base(1, { ean: '4006381333932' }), version).ean).toBeUndefined();
    expect(mapReading(base(1, { ean: 'ABC' }), version).ean).toBeUndefined();
    expect(mapReading(base(1, { ean: '012345678905' }), version).ean).toBe('0012345678905');
  });

  it('cleans the name and maker: one line, trimmed, NFC, no control or format characters, at most 150 characters', () => {
    expect(cleanText('  Ethiopia Guji  ')).toBe('Ethiopia Guji');
    expect(cleanText('Café')).toBe('Café');
    expect(cleanText('')).toBeUndefined();
    expect(cleanText('   ')).toBeUndefined();
    expect(cleanText(undefined)).toBeUndefined();
    expect(cleanText(null)).toBeUndefined();
    expect(cleanText('two\nlines')).toBeUndefined();
    expect(cleanText('tab\there')).toBeUndefined();
    expect(cleanText('nul\u0000byte')).toBeUndefined();
    expect(cleanText('flip‮ed')).toBeUndefined();
    expect(cleanText('zero​width')).toBeUndefined();
    expect(cleanText('line separator')).toBeUndefined();
    expect(cleanText('x'.repeat(150))).toHaveLength(150);
    expect(cleanText('x'.repeat(151))).toBeUndefined();
  });

  it('says whether anything is worth a proposal', () => {
    expect(hasContent(mapReading(base(1), version))).toBe(false);
    expect(hasContent(mapReading(base(1, { name: 'Only a name' }), version))).toBe(true);
    expect(hasContent(mapReading(base(1, { attributes: { process: 'nonsense' } }), version))).toBe(false);
  });

  it('maps the flags to photo ids by position and refuses any other shape', () => {
    const photoIds = ['a', 'b', 'c'];
    const flags = flagsByPhoto(base(3), photoIds);
    expect([...(flags ?? [])]).toEqual([['a', false], ['b', false], ['c', false]]);
    expect(flagsByPhoto({ photos: [{ position: 1, person_in_photo: true }, { position: 0, person_in_photo: false }, { position: 2, person_in_photo: false }] }, photoIds)?.get('b')).toBe(true);
    expect(flagsByPhoto({ photos: [{ position: 0, person_in_photo: false }] }, photoIds)).toBeUndefined();
    expect(flagsByPhoto({ photos: [{ position: 0, person_in_photo: false }, { position: 0, person_in_photo: false }, { position: 1, person_in_photo: false }] }, photoIds)).toBeUndefined();
    expect(flagsByPhoto({ photos: [{ position: 0, person_in_photo: false }, { position: 1, person_in_photo: false }, { position: 3, person_in_photo: false }] }, photoIds)).toBeUndefined();
  });
});

describe('what a run stores', () => {
  it('stores an entry proposal with vocabulary ids, state, reason, version and the capture id, and a vocabulary proposal for each value that did not fit', async () => {
    const a = answering((count) => reading(count, { attributes: { process: first('processes'), roast_level: 'moon_roast', origin: 'atlantis' }, ean: EAN }));
    const { visitId, captureIds } = await analyse(a);
    const items = await listed(a, `visit_id=${visitId}`);
    expect(items).toHaveLength(3);
    const entry = items.find((item) => item.decision_id === 'proposed_catalogue_entry');
    expect(entry).toMatchObject({
      capture_id: captureIds[0],
      visit_id: visitId,
      state: 'pending',
      reason_id: 'read_from_pack',
      version: TEST_CONFIG.versionLabel,
      vocabulary_version: currentVocabularyVersion(),
      attributes: { process: first('processes') },
      ean: EAN,
    });
    const vocabulary = items.filter((item) => item.decision_id === 'proposed_vocabulary_value');
    expect(vocabulary.map((item) => item.attribute).sort()).toEqual(['origin', 'roast_level']);
    for (const item of vocabulary) {
      expect(item.reason_id).toBe('unknown_value');
      // A vocabulary proposal holds the attribute only: no value, no entry data.
      expect(Object.keys(item).sort()).toEqual(['attribute', 'capture_id', 'created_at', 'decision_id', 'proposal_id', 'reason_id', 'state', 'version', 'visit_id', 'vocabulary_version']);
    }
  });

  it('never stores, lists, logs or audits the unknown string', async () => {
    const unknown = 'WILD-UNKNOWN-ROAST-VALUE';
    const a = answering((count) => reading(count, { attributes: { roast_level: unknown, process: first('processes') } }));
    await analyse(a);
    const everywhere = [everything(a), JSON.stringify(await listed(a)), a.logs.join('\n'), JSON.stringify(a.audited), JSON.stringify(a.w.logs)].join('\n');
    expect(everywhere).not.toContain(unknown);
  });

  it('drops an unknown value from the entry and writes no entry at all when nothing else was read', async () => {
    const a = answering((count) => reading(count, { attributes: { origin: 'atlantis' } }));
    await analyse(a);
    const found = proposalsOf(a);
    expect(found.map((item) => item.decision_id)).toEqual(['proposed_vocabulary_value']);
  });

  it('makes a bag with no readable content unreadable: no proposal, retryable', async () => {
    const a = answering((count) => reading(count));
    const { visitId } = await a.visitWith([1]);
    const runId = await a.run(visitId);
    expect(await a.drain()).toEqual(['failed']);
    expect(proposalsOf(a)).toHaveLength(0);
    expect(await a.store.readRun(runId)).toMatchObject({ state: 'failed', stop_reason: 'model_unreadable' });
  });

  it('changes neither the vocabulary files nor the catalogue: only analysis items are written', async () => {
    const digest = (): string => {
      const hash = createHash('sha256');
      const walk = (directory: string): void => {
        for (const name of readdirSync(directory).sort()) {
          const path = join(directory, name);
          if (statSync(path).isDirectory()) walk(path);
          else hash.update(path).update(readFileSync(path));
        }
      };
      walk(join(import.meta.dirname, '..', '..', '..', 'contracts', 'vocabulary'));
      return hash.digest('hex');
    };
    const before = digest();
    const a = answering((count) => reading(count, { attributes: { process: 'brand_new_process', origin: first('origins') }, ean: EAN, name: 'A Name', maker: 'A Maker' }));
    const existing = new Set(a.w.table.items.keys());
    await analyse(a, [2, 1]);
    expect(digest()).toBe(before);
    const written = [...a.w.table.items.keys()].filter((key) => !existing.has(key)).map((key) => key.split('#')[0]?.split('\u0000')[0]);
    const allowed = new Set(['VISIT', 'CAPTURE_VISITS', 'CAPTURE', 'ANALYSIS_RUN', 'ANALYSIS_SPEND', 'CAPTURE_PROPOSALS', 'CAPTURE_PROPOSAL_TEXT', 'ANALYSIS_CONFIRM', 'AUDIT', 'AUDIT_SUBJECT']);
    for (const prefix of written) expect(allowed.has(String(prefix)), String(prefix)).toBe(true);
    expect(written.some((prefix) => ['BEAN', 'BARCODE', 'CURATED_ENTRIES', 'CURATED_MAKERS', 'USER'].includes(String(prefix)))).toBe(false);
  });
});

describe('the reason of an entry proposal', () => {
  it('is no_barcode_found without a code, read_from_pack with one and duplicate_barcode when a bean already has it', async () => {
    const none = answering((count) => reading(count, { attributes: { process: first('processes') } }));
    await analyse(none);
    expect((await listed(none))[0]?.reason_id).toBe('no_barcode_found');

    const fresh = answering((count) => reading(count, { ean: EAN }));
    await analyse(fresh);
    expect((await listed(fresh))[0]).toMatchObject({ reason_id: 'read_from_pack', ean: EAN });

    const dup = answering((count) => reading(count, { ean: EAN }));
    dup.known.add(EAN);
    await analyse(dup);
    // Marked, not merged: the proposal exists, pending, and the catalogue is untouched.
    expect((await listed(dup))[0]).toMatchObject({ reason_id: 'duplicate_barcode', state: 'pending', ean: EAN });
  });

  it('prefers the code the operator scanned on the bag to the one the model read', async () => {
    const a = answering((count) => reading(count, { ean: '4006381333931', attributes: { process: first('processes') } }));
    const visit = await a.visitWith([1]);
    const captureId = visit.captureIds[0] ?? '';
    const other = '5449000000996';
    expect((await a.w.call('PUT', `/admin/captures/${captureId}/ean`, { body: { ean: other } })).statusCode).toBe(200);
    await a.run(visit.visitId);
    await a.drain();
    expect((await listed(a))[0]?.ean).toBe(other);
  });

  it('drops a code that fails the check digit', async () => {
    const a = answering((count) => reading(count, { ean: '4006381333932', attributes: { process: first('processes') } }));
    await analyse(a);
    const [entry] = await listed(a);
    expect(entry?.ean).toBeUndefined();
    expect(entry?.reason_id).toBe('no_barcode_found');
  });
});

describe('the name and maker read off the pack (owner, 2026-12-10)', () => {
  const answer = (count: number): unknown => reading(count, { name: '  Finca La Esperanza ', maker: 'Roastery Example', attributes: { process: first('processes') } });

  it('are in the text item only, with a TTL of 30 days while the proposal keeps 90, and the list route shows them read only', async () => {
    const a = answering(answer);
    await analyse(a);
    const [text] = textItems(a);
    expect(text).toMatchObject({ name: 'Finca La Esperanza', maker: 'Roastery Example' });
    const nowSeconds = Math.floor(a.w.now.getTime() / 1000);
    expect(Number(text?.expires_at)).toBeLessThanOrEqual(nowSeconds + PROPOSAL_TEXT_TTL_SECONDS);
    expect(Number(text?.expires_at)).toBeGreaterThan(nowSeconds + PROPOSAL_TEXT_TTL_SECONDS - 60);
    const [proposal] = proposalsOf(a);
    expect(Number(proposal?.expires_at)).toBeGreaterThan(nowSeconds + PROPOSAL_TTL_SECONDS - 60);
    expect(Number(proposal?.expires_at)).toBeLessThanOrEqual(nowSeconds + PROPOSAL_TTL_SECONDS);
    // The proposal item itself holds no text.
    expect(JSON.stringify(proposal)).not.toContain('Esperanza');
    expect(JSON.stringify(proposal)).not.toContain('Roastery');
    expect(await listed(a)).toMatchObject([{ name: 'Finca La Esperanza', maker: 'Roastery Example' }]);
  });

  it('are shown for 30 days only: a read after that omits them even before the table removes the item', async () => {
    const a = answering(answer);
    await analyse(a);
    a.w.advance(29 * DAY_MS);
    expect((await listed(a))[0]?.name).toBe('Finca La Esperanza');
    a.w.advance(2 * DAY_MS);
    const [later] = await listed(a);
    expect(later?.name).toBeUndefined();
    expect(later?.maker).toBeUndefined();
    // The proposal itself is still there (90 days).
    expect(later?.proposal_id).toBeDefined();
  });

  it('never reach an audit record, a log line, a route log or an error', async () => {
    const a = answering(answer);
    await analyse(a);
    await listed(a);
    const everywhere = [JSON.stringify(a.audited), a.logs.join('\n'), JSON.stringify(a.w.logs), everything(a, (item) => item.type === 'CAPTURE_PROPOSAL_TEXT')].join('\n');
    expect(everywhere).not.toContain('Esperanza');
    expect(everywhere).not.toContain('Roastery');
    const stored = [...a.w.table.items.values()].filter((item) => JSON.stringify(item).includes('Esperanza'));
    expect(stored.map((item) => item.type)).toEqual(['CAPTURE_PROPOSAL_TEXT']);
  });

  it('are dropped when they hold control characters, a second line or are longer than the contract allows', async () => {
    const a = answering((count) => reading(count, { name: 'two\nlines', maker: 'x'.repeat(151), attributes: { process: first('processes') } }));
    await analyse(a);
    expect(textItems(a)).toHaveLength(0);
    const [entry] = await listed(a);
    expect(entry?.name).toBeUndefined();
    expect(entry?.maker).toBeUndefined();
  });

  it('are kept when one of the two is missing, and a bag with a name only is still a proposal', async () => {
    const a = answering((count) => reading(count, { name: 'Only a Name' }));
    await analyse(a);
    const [entry] = await listed(a);
    expect(entry).toMatchObject({ name: 'Only a Name', reason_id: 'no_barcode_found' });
    expect(entry?.maker).toBeUndefined();
  });
});

describe('the audit records', () => {
  it('has one per proposal, ids only, mode proposed, the model label as version, about the bag', async () => {
    const a = answering((count) => reading(count, { attributes: { origin: 'atlantis', process: first('processes') }, name: 'Secret Pack Name' }));
    const { captureIds } = await analyse(a);
    expect(a.audited.map((record) => [record.decision_id, record.reason_id, record.mode, record.actor, record.process_id, record.subject_kind, record.subject_id, record.version])).toEqual([
      ['proposed_catalogue_entry', 'no_barcode_found', 'proposed', 'job', 'capture_analysis', 'capture', captureIds[0], TEST_CONFIG.versionLabel],
      ['proposed_vocabulary_value', 'unknown_value', 'proposed', 'job', 'capture_analysis', 'capture', captureIds[0], TEST_CONFIG.versionLabel],
    ]);
    // Closed ids, server ids, timestamps and the version label: nothing else.
    const allowed = [/^[0-9A-HJKMNP-TV-Z]{26}$/, /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/, /^[a-z0-9._-]{1,32}$/, /^[a-z_]{1,40}$/];
    for (const record of a.audited) {
      for (const value of Object.values(record)) if (typeof value === 'string') expect(allowed.some((pattern) => pattern.test(value)), value).toBe(true);
      expect(JSON.stringify(record)).not.toContain('Secret Pack Name');
    }
  });
});

describe('the audit version label', () => {
  const record = { audit_id: '01JDQ8Z6V3W4X5Y6Z7A8B9C0DF', at: '2026-12-10T12:00:00.000Z', actor: 'job', process_id: 'capture_analysis', subject_kind: 'run', subject_id: '01JDQ8Z6V3W4X5Y6Z7A8B9C0DG', mode: 'proposed', decision_id: 'request_completed', reason_id: 'none', version: 'capture-test.1' };
  it('is free for a capture analysis record only', () => {
    expect(AuditRecordSchema.safeParse(record).success).toBe(true);
    expect(AuditRecordSchema.safeParse({ ...record, process_id: 'nightly_rebuild' }).success).toBe(false);
    expect(AuditRecordSchema.safeParse({ ...record, process_id: 'nightly_rebuild', version: 'none' }).success).toBe(true);
    expect(AuditRecordSchema.safeParse({ ...record, version: 'Not A Label' }).success).toBe(false);
  });
});

describe('listing the proposals', () => {
  it('lists newest first, pages with a cursor, and filters by visit and by state', async () => {
    const a = answering((count) => reading(count, { attributes: { process: first('processes') }, ean: EAN }));
    const one = await analyse(a, [1, 1]);
    const two = await analyse(a, [1]);
    const all = await listed(a);
    expect(all).toHaveLength(3);
    const ordered = all.map((item) => String(item.proposal_id));
    expect(ordered).toEqual([...ordered].sort().reverse());
    expect(all[0]?.visit_id).toBe(two.visitId);
    expect(await listed(a, `visit_id=${one.visitId}`)).toHaveLength(2);
    expect(await listed(a, `visit_id=${two.visitId}`)).toHaveLength(1);
    expect(await listed(a, 'state=pending')).toHaveLength(3);
    expect(await listed(a, 'state=confirmed')).toHaveLength(0);
    const pageOne = await a.w.call('GET', '/admin/capture_proposals', { query: 'limit=2' });
    const pageOneBody = a.w.json(pageOne) as { items: { proposal_id: string }[]; next_cursor?: string };
    expect(pageOneBody.items.map((item) => item.proposal_id)).toEqual(ordered.slice(0, 2));
    expect(pageOneBody.next_cursor).toBeDefined();
    const pageTwo = a.w.json(await a.w.call('GET', '/admin/capture_proposals', { query: `limit=2&cursor=${pageOneBody.next_cursor ?? ''}` })) as { items: { proposal_id: string }[]; next_cursor?: string };
    expect(pageTwo.items.map((item) => item.proposal_id)).toEqual(ordered.slice(2));
    expect(pageTwo.next_cursor).toBeUndefined();
  });

  it('pages through a filter that matches few of many without losing or repeating a proposal', async () => {
    const a = answering((count) => reading(count, { attributes: { process: first('processes') } }));
    const target = await analyse(a, [1]);
    for (let i = 0; i < 4; i += 1) await analyse(a, [1]);
    const found = await listed(a, `visit_id=${target.visitId}&limit=1`);
    expect(found).toHaveLength(1);
    expect(found[0]?.visit_id).toBe(target.visitId);
  });

  it('answers an empty page for a visit with no proposals and 400 for a cursor that is not ours', async () => {
    const a = answering((count) => reading(count, { attributes: { process: first('processes') } }));
    await analyse(a);
    expect(await listed(a, 'visit_id=01JDQ8Z6V3W4X5Y6Z7A8B9C0DF')).toEqual([]);
    expect((await a.w.call('GET', '/admin/capture_proposals', { query: 'cursor=garbage' })).statusCode).toBe(400);
  });

  it('is for the operator only: an app token is refused and sees no proposal', async () => {
    const a = answering((count) => reading(count, { attributes: { process: first('processes') }, name: 'Hidden Name' }));
    await analyse(a);
    const refused = await a.w.call('GET', '/admin/capture_proposals', { claims: APP_CLAIMS });
    expect(refused.statusCode).toBe(403);
    expect(refused.body).toBeUndefined();
  });
});
