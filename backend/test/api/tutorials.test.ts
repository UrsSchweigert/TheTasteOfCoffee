// GET /tutorials (M10-T15; ADR 0092 points 7 and 9): the published tutorials for every signed-in user, with the revision as
// the ETag, 304 for a match, no draft, the switch off by default, nothing per user, nothing written.
import { describe, expect, it } from 'vitest';
import { createTutorialsReadApi, getTutorials } from '../../src/api/tutorials.ts';
import type { TutorialsDependencies } from '../../src/api/tutorials.ts';
import { TutorialsSchema } from '../../src/generated/contract.ts';
import { TutorialStore } from '../../src/repository/tutorial-store.ts';
import { seedOf, TUTORIAL_CONTRACT_VERSION, TUTORIAL_METHODS } from '../../src/tutorials/reference.ts';
import { NEW_DE, NEW_EN, tutorialWorld } from '../admin/tutorial-support.ts';
import type { TutorialWorld } from '../admin/tutorial-support.ts';
import { CuratedTable } from '../repository/curated-table.ts';
import { apiEvent, ALICE_SUB, BOB_SUB, harness } from './helpers.ts';

async function published(w: TutorialWorld, method: string, expected = 0): Promise<void> {
  await w.edit(method, expected);
  const dry = w.json(await w.call('POST', `/admin/tutorials/${method}/publication/dry_run`, { body: { expected_revision: expected } }));
  const done = await w.call('POST', `/admin/tutorials/${method}/publication`, { body: { expected_revision: expected, confirmation_id: dry.confirmation_id } });
  if (done.statusCode !== 200) throw new Error(`publish ${String(done.statusCode)}`);
}

function appWith(w: TutorialWorld, on = true): ReturnType<typeof harness> {
  const tutorials: TutorialsDependencies = { store: w.store, enabled: () => Promise.resolve(on) };
  return harness({ tutorials });
}

describe('the answer', () => {
  it('is the published methods with the contract fields, the contract version, the global revision and the ETag', async () => {
    const w = tutorialWorld();
    await published(w, 'v60');
    await published(w, 'chemex');
    const h = appWith(w);
    const response = await h.call('GET', '/tutorials');
    expect(response.status).toBe(200);
    expect(response.result.headers).toMatchObject({ etag: '"2"', 'content-type': 'application/json' });
    expect(String(response.result.headers?.['cache-control'])).toMatch(/^private/);
    const body = TutorialsSchema.parse(response.body);
    expect(body).toMatchObject({ available: true, contract_version: TUTORIAL_CONTRACT_VERSION, revision: 2 });
    // In the order of the vocabulary, each with its own revision and its steps in the reference order.
    expect(body.methods?.map((method) => [method.method_id, method.revision])).toEqual(
      [['chemex', 2], ['v60', 1]].sort((a, b) => TUTORIAL_METHODS.indexOf(a[0] as never) - TUTORIAL_METHODS.indexOf(b[0] as never)),
    );
    const v60 = body.methods?.find((method) => method.method_id === 'v60');
    expect(v60?.steps.map((step) => step.step_id)).toEqual(seedOf('v60').map((step) => step.stepId));
    expect(v60?.steps.find((step) => !seedOf('v60').find((seed) => seed.stepId === step.step_id)?.safety)).toMatchObject({ text_en: NEW_EN, text_de: NEW_DE });
  });

  it('leaves out a method that was never published (the app keeps its shipped texts), and answers an empty list before any publish', async () => {
    const w = tutorialWorld();
    const h = appWith(w);
    const none = await h.call('GET', '/tutorials');
    expect(none.body).toEqual({ available: true, contract_version: TUTORIAL_CONTRACT_VERSION, revision: 0, methods: [] });
    expect(none.result.headers?.etag).toBe('"0"');
    await published(w, 'v60');
    const body = TutorialsSchema.parse((await h.call('GET', '/tutorials')).body);
    expect(body.methods?.map((method) => method.method_id)).toEqual(['v60']);
  });

  it('never returns a draft: not an edited step of a published method, not a draft of an unpublished one', async () => {
    const w = tutorialWorld();
    await published(w, 'v60');
    const h = appWith(w);
    const before = (await h.call('GET', '/tutorials')).result.body;
    const step = seedOf('v60').find((candidate) => !candidate.safety)?.stepId ?? '';
    const draftText = 'Pour in small circles and keep the kettle very low.';
    expect((await w.call('PUT', `/admin/tutorials/v60/steps/${step}`, { body: { base_revision: 1, text_en: draftText, text_de: NEW_DE } })).statusCode).toBe(200);
    expect((await w.call('PUT', `/admin/tutorials/chemex/steps/${seedOf('chemex').find((candidate) => !candidate.safety)?.stepId ?? ''}`, { body: { base_revision: 0, text_en: draftText, text_de: NEW_DE } })).statusCode).toBe(200);
    const after = await h.call('GET', '/tutorials');
    expect(after.result.body).toBe(before);
    expect(after.result.body).not.toContain(draftText);
    expect(after.result.headers?.etag).toBe('"1"');
  });

  it('is 304 with no body when If-None-Match is the current revision, and 200 for an older one', async () => {
    const w = tutorialWorld();
    await published(w, 'v60');
    const h = appWith(w);
    const same = await h.call('GET', '/tutorials', { headers: { 'if-none-match': '"1"' } });
    expect(same.status).toBe(304);
    expect(same.result.body).toBeUndefined();
    expect(same.result.headers?.etag).toBe('"1"');
    expect((await h.call('GET', '/tutorials', { headers: { 'if-none-match': '"0"' } })).status).toBe(200);
    expect((await h.call('GET', '/tutorials', { headers: { 'if-none-match': '"2"' } })).status).toBe(200);
    // After the next publish the same value no longer matches.
    await published(w, 'chemex');
    expect((await h.call('GET', '/tutorials', { headers: { 'if-none-match': '"1"' } })).status).toBe(200);
    expect((await h.call('GET', '/tutorials', { headers: { 'if-none-match': '"2"' } })).status).toBe(304);
  });

  it('treats an If-None-Match that is not one quoted revision as no match (200), and a query or a body as 400', async () => {
    const h = appWith(tutorialWorld());
    for (const value of ['1', 'W/"1"', '*', '"1", "2"', '""', '"12345678"', '"a"']) expect((await h.call('GET', '/tutorials', { headers: { 'if-none-match': value } })).status, value).toBe(200);
    expect((await h.call('GET', '/tutorials', { query: 'revision=1' })).status).toBe(400);
    expect((await h.call('GET', '/tutorials', { body: '{}' })).status).toBe(400);
  });

  it('stays under 50 KB for 13 methods of 8 steps in 160-character texts', async () => {
    const table = new CuratedTable();
    const store = new TutorialStore({ client: table.client, tableName: 'cupmark-test-main' });
    const long = 'a'.repeat(160);
    let revision = 0;
    for (const method of TUTORIAL_METHODS) {
      revision += 1;
      // 8 steps of every method, whatever the reference list holds, in the size a full list would have; ids are the reference's.
      const steps = seedOf(method).map((step) => ({ step_id: step.stepId, text_en: long, text_de: long, photo_id: '01JABCDEFGHJKMNPQRSTVWXYZ0' }));
      table.put({ pk: `TUTORIAL#${method}`, sk: 'PUBLISHED', method_id: method, revision, published_at: '2026-12-14T10:00:00.000Z', hero_photo_id: '01JABCDEFGHJKMNPQRSTVWXYZ0', steps });
    }
    table.put({ pk: 'TUTORIALS', sk: 'REVISION', value: revision });
    const h = harness({ tutorials: { store, enabled: () => Promise.resolve(true) } });
    const response = await h.call('GET', '/tutorials');
    expect(response.status).toBe(200);
    expect((TutorialsSchema.parse(response.body).methods ?? []).length).toBe(13);
    const bytes = Buffer.byteLength(response.result.body ?? '');
    // 97 steps of the reference list, every text at the limit, every step with a photo: the worst real case.
    expect(bytes).toBeLessThan(50 * 1024);
    // And the arithmetic of the task's worst case (13 methods x 8 steps) is under the limit too.
    expect(Math.ceil(bytes / 97) * 13 * 8).toBeLessThan(50 * 1024);
  });
});

describe('the revision', () => {
  it('is the highest revision of the items read, not the counter, so the ETag never runs ahead of the content', async () => {
    const w = tutorialWorld();
    await published(w, 'v60');
    // The counter is ahead of every published item (for example a publish that is half visible).
    w.table.put({ pk: 'TUTORIALS', sk: 'REVISION', type: 'TUTORIAL_COUNTER', value: 9 });
    const response = await appWith(w).call('GET', '/tutorials');
    expect(response.result.headers?.etag).toBe('"1"');
    expect(TutorialsSchema.parse(response.body)).toMatchObject({ revision: 1 });
  });
});

describe('the switch', () => {
  it('off answers available false with nothing else, the ETag "0", and reads no tutorial item', async () => {
    const w = tutorialWorld();
    await published(w, 'v60');
    let reads = 0;
    const store = new Proxy(w.store, {
      get(target, property) {
        if (property === 'readPublished') reads += 1;
        const value = Reflect.get(target, property, target) as unknown;
        return typeof value === 'function' ? (value as (...args: unknown[]) => unknown).bind(target) : value;
      },
    });
    const h = harness({ tutorials: { store, enabled: () => Promise.resolve(false) } });
    const response = await h.call('GET', '/tutorials');
    expect(response.status).toBe(200);
    expect(response.body).toEqual({ available: false });
    expect(response.result.headers?.etag).toBe('"0"');
    expect(reads).toBe(0);
    // A matching If-None-Match does not turn "off" into 304.
    expect((await h.call('GET', '/tutorials', { headers: { 'if-none-match': '"1"' } })).body).toEqual({ available: false });
  });

  it('is off when nothing is configured', async () => {
    const h = harness();
    const response = await h.call('GET', '/tutorials');
    expect(response.body).toEqual({ available: false });
  });
});

describe('who and what', () => {
  it('needs the token (401 without), gives every user the same bytes, and reads nothing from the user', async () => {
    const w = tutorialWorld();
    await published(w, 'v60');
    const h = appWith(w);
    expect((await h.call('GET', '/tutorials', { sub: null })).status).toBe(401);
    const alice = await h.call('GET', '/tutorials', { sub: ALICE_SUB });
    const bob = await h.call('GET', '/tutorials', { sub: BOB_SUB, headers: { 'x-user-id': ALICE_SUB } });
    expect(alice.result.body).toBe(bob.result.body);
    expect(alice.result.body).not.toContain(ALICE_SUB);
    // The user store is never asked: the fake app store saw no profile read.
    expect(h.store.profiles.size).toBe(0);
  });

  it('writes nothing: the table is the same after any number of reads', async () => {
    const w = tutorialWorld();
    await published(w, 'v60');
    const snapshot = JSON.stringify([...w.table.items.entries()]);
    const h = appWith(w);
    for (let i = 0; i < 3; i += 1) await h.call('GET', '/tutorials', { headers: { 'if-none-match': '"1"' } });
    await h.call('GET', '/tutorials');
    expect(JSON.stringify([...w.table.items.entries()])).toBe(snapshot);
  });

  it('logs the operation, status and request id only: no user, no text, no header', async () => {
    const w = tutorialWorld();
    await published(w, 'v60');
    const h = appWith(w);
    await h.call('GET', '/tutorials', { sub: ALICE_SUB, headers: { 'if-none-match': '"1"' } });
    await h.call('GET', '/tutorials', { sub: ALICE_SUB });
    expect(h.logs).toEqual([
      { operation: 'getTutorials', status: 304, request_id: 'request-1' },
      { operation: 'getTutorials', status: 200, request_id: 'request-1' },
    ]);
  });
});

describe('the tutorials function', () => {
  const small = (w: TutorialWorld, on = true) => {
    const logs: unknown[] = [];
    const api = createTutorialsReadApi({ tutorials: { store: w.store, enabled: () => Promise.resolve(on) }, log: (entry) => logs.push(entry) });
    return { api, logs };
  };

  it('serves GET /tutorials without reading a caller, with the same answer as the router', async () => {
    const w = tutorialWorld();
    await published(w, 'v60');
    const { api, logs } = small(w);
    const viaRouter = await appWith(w).call('GET', '/tutorials');
    const direct = await api(apiEvent('GET', '/tutorials', { sub: null }));
    expect(direct.statusCode).toBe(200);
    expect(direct.body).toBe(viaRouter.result.body);
    expect((await api(apiEvent('GET', '/tutorials', { headers: { 'if-none-match': '"1"' } }))).statusCode).toBe(304);
    expect(logs).toEqual([
      { operation: 'getTutorials', status: 200, request_id: 'request-1' },
      { operation: 'getTutorials', status: 304, request_id: 'request-1' },
    ]);
  });

  it('answers 404 to every other path and method, and 400 to a query or a body', async () => {
    const { api } = small(tutorialWorld());
    for (const [method, path] of [['POST', '/tutorials'], ['GET', '/tutorials/'], ['GET', '/shelf'], ['GET', '/admin/tutorials'], ['DELETE', '/tutorials']] as const) {
      expect((await api(apiEvent(method, path))).statusCode, `${method} ${path}`).toBe(404);
    }
    expect((await api(apiEvent('GET', '/tutorials', { query: 'a=1' }))).statusCode).toBe(400);
    expect((await api(apiEvent('GET', '/tutorials', { body: '{}' }))).statusCode).toBe(400);
  });

  it('answers 500 with the error class only when the table fails, and available false when nothing is configured', async () => {
    const failing = createTutorialsReadApi({
      tutorials: { store: { readPublished: () => Promise.reject(new TypeError('secret detail')), isPublishedPicture: () => Promise.resolve(false) }, enabled: () => Promise.resolve(true) },
      log: () => undefined,
    });
    const result = await failing(apiEvent('GET', '/tutorials'));
    expect(result.statusCode).toBe(500);
    expect(result.body).toBeUndefined();
    const unconfigured = createTutorialsReadApi({ tutorials: undefined });
    expect(JSON.parse((await unconfigured(apiEvent('GET', '/tutorials'))).body ?? '{}')).toEqual({ available: false });
    expect(await getTutorials(undefined, apiEvent('GET', '/tutorials'))).toMatchObject({ result: { statusCode: 200 } });
  });

  it('logs a fingerprint on a 500: the same for the same place, another for another place', async () => {
    const lines: { fingerprint?: string }[] = [];
    const reject = (): Promise<never> => Promise.reject(new TypeError('secret detail'));
    const rejectElsewhere = (): Promise<never> => Promise.reject(new TypeError('secret detail'));
    const make = (read: () => Promise<never>) =>
      createTutorialsReadApi({ tutorials: { store: { readPublished: read, isPublishedPicture: () => Promise.resolve(false) }, enabled: () => Promise.resolve(true) }, log: (line) => lines.push(line) });
    const a = make(reject);
    await a(apiEvent('GET', '/tutorials'));
    await a(apiEvent('GET', '/tutorials'));
    await make(rejectElsewhere)(apiEvent('GET', '/tutorials'));
    const [one, two, other] = lines.map((line) => line.fingerprint);
    expect(one).toMatch(/^[0-9a-f]{8}$/);
    expect(two).toBe(one);
    expect(other).not.toBe(one);
    expect(JSON.stringify(lines)).not.toContain('secret');
  });
});
