// Characterisation of AnalysisService.processBag (M19-T40): for each branch of the worker the outcomes, the model calls, the
// audit records, the log lines, the spend, the stored items and the bucket are pinned as a snapshot, taken before the function
// was split into steps. A split must not change any of it. Ids are random; they are masked in the snapshot.
import { describe, expect, it } from 'vitest';
import { CaptureRepository } from '../../src/repository/capture-repository.ts';
import { TABLE } from './support.ts';
import { APP_CLAIMS, captureKey } from './capture-support.ts';
import { FakeModel, USAGE, analysisWorld, everything, failing, ids, reading, spendOf, worst } from './analysis-support.ts';
import type { AnalysisWorld } from './analysis-support.ts';
import type { AnalysisConfig } from '../../src/admin/analysis/config.ts';

const EAN = '4006381333931';
const processId = (): string => ids('processes')[0] ?? '';
const mask = (text: string): string => text.replace(/[0-9A-Z]{26}/g, '<id>');

interface Context {
  readonly a: AnalysisWorld;
  readonly visitId: string;
  readonly captureIds: string[];
  readonly photoIds: string[][];
  readonly runId: string;
}

interface Scenario {
  readonly name: string;
  readonly sizes: readonly number[];
  readonly config?: Partial<AnalysisConfig>;
  readonly model?: ConstructorParameters<typeof FakeModel>[0];
  readonly known?: readonly string[];
  /** Runs after the run was started and before the messages are delivered. */
  readonly prepare?: (context: Context) => Promise<void> | void;
  /** How often the queue's messages are delivered (a redelivery is a second round). */
  readonly rounds?: number;
}

const answer = (extra: Parameters<typeof reading>[1] = {}, flagged: readonly number[] = []) => (request: { readonly images: readonly unknown[] }) => ({ output: reading(request.images.length, extra, flagged), usage: USAGE });
const withProcess = { attributes: { process: processId() } };

const SCENARIOS: readonly Scenario[] = [
  { name: 'a proposal from attributes only', sizes: [3] },
  { name: 'a proposal with a name, a maker and a barcode', sizes: [2], model: answer({ ...withProcess, name: 'Test Blend', maker: 'Test Roasters', ean: EAN }) },
  { name: 'a barcode a bean already has is a duplicate', sizes: [1], known: [EAN], model: answer({ ...withProcess, ean: EAN }) },
  { name: 'a barcode and nothing else', sizes: [1], model: answer({ ean: EAN }) },
  { name: 'an id the vocabulary does not know becomes a vocabulary proposal', sizes: [1], model: answer({ attributes: { process: 'brand_new_process' } }) },
  { name: 'an unknown id next to a known one', sizes: [1], model: answer({ attributes: { process: processId(), origin: 'nowhere_land' } }) },
  { name: 'nothing readable on the pack', sizes: [2], model: answer({}) },
  { name: 'an answer that is not the agreed shape', sizes: [1], model: () => ({ output: { photos: 'many' }, usage: USAGE }) },
  { name: 'an answer that flags a position twice', sizes: [2], model: () => ({ output: { photos: [{ position: 0, person_in_photo: false }, { position: 0, person_in_photo: false }], ...withProcess }, usage: USAGE }) },
  { name: 'one person photo, the rest read again', sizes: [3], model: (() => { let call = 0; return (request: { readonly images: readonly unknown[] }) => { call += 1; return { output: reading(request.images.length, withProcess, call === 1 ? [1] : []), usage: USAGE }; }; })() },
  { name: 'every photo shows a person', sizes: [2], model: answer({}, [0, 1]) },
  { name: 'a person in every read until the turns are used up', sizes: [4], config: { maxTurnsPerBag: 2 }, model: answer({}, [0]) },
  { name: 'a person in the second read too, then a proposal', sizes: [4], model: (() => { let call = 0; return (request: { readonly images: readonly unknown[] }) => { call += 1; return { output: reading(request.images.length, withProcess, call <= 2 ? [0] : []), usage: USAGE }; }; })() },
  { name: 'a failed call, redelivered', sizes: [2], rounds: 2, model: (() => { let call = 0; return (request: { readonly images: readonly unknown[] }) => { call += 1; return call === 1 ? failing() : { output: reading(request.images.length, withProcess), usage: USAGE }; }; })() },
  { name: 'calls that keep failing use up the turns', sizes: [1], rounds: 4, config: { maxTurnsPerBag: 2 }, model: () => failing() },
  { name: 'a proposed bag delivered twice', sizes: [2], rounds: 2 },
  { name: 'the month cap stops the second bag', sizes: [2, 2], config: { monthlyCapMicro: 2 * worst(2) }, prepare: ({ a }) => void a.w.table.put({ pk: 'ANALYSIS_SPEND#2026-12', sk: 'META', type: 'ANALYSIS_SPEND', units: worst(2) - 100 }) },
  { name: 'a stopped bag delivered again', sizes: [1], rounds: 2, config: { monthlyCapMicro: worst(1) }, prepare: ({ a }) => void a.w.table.put({ pk: 'ANALYSIS_SPEND#2026-12', sk: 'META', type: 'ANALYSIS_SPEND', units: 1 }) },
  { name: 'a photo that is gone from the bucket', sizes: [2], prepare: ({ a, visitId, captureIds, photoIds }) => { a.w.bucket.objects.delete(captureKey(visitId, captureIds[0] ?? '', photoIds[0]?.[1] ?? '')); } },
  { name: 'a bag whose photos were all removed before', sizes: [1], prepare: async ({ a, captureIds, photoIds }) => {
      const captures = new CaptureRepository({ client: a.w.table.client, tableName: TABLE, now: () => a.w.now });
      await captures.markPersonRemoved(captureIds[0] ?? '', photoIds[0]?.[0] ?? '');
    } },
  { name: 'a second run over the same bag', sizes: [1], prepare: async ({ a, visitId }) => void (await a.run(visitId)) },
  { name: 'a broken audit store loses no proposal', sizes: [1], prepare: ({ a }) => { a.auditBroken = true; } },
];

async function describeWorld(a: AnalysisWorld, outcomes: string[][]): Promise<unknown> {
  return {
    outcomes,
    modelImages: a.model.requests.map((request) => request.images.length),
    audited: a.audited.map((record) => [record.actor, record.decision_id, record.reason_id, record.mode, record.version]),
    logs: a.logs.map(mask),
    spend: spendOf(a),
    items: [...a.w.table.items.values()].map((item) => mask(JSON.stringify(item))).sort(),
    bucket: a.w.bucket
      .keys()
      .map(mask)
      .sort(),
  };
}

describe('processBag, every branch (characterisation)', () => {
  it('lists each scenario once', () => {
    expect(new Set(SCENARIOS.map((scenario) => scenario.name)).size).toBe(SCENARIOS.length);
  });

  for (const scenario of SCENARIOS) {
    it(scenario.name, async () => {
      const a = analysisWorld({ ...(scenario.config === undefined ? {} : { config: scenario.config }), ...(scenario.model === undefined ? {} : { model: new FakeModel(scenario.model) }) });
      for (const code of scenario.known ?? []) a.known.add(code);
      const { visitId, captureIds, photoIds } = await a.visitWith(scenario.sizes);
      const runId = await a.run(visitId);
      await scenario.prepare?.({ a, visitId, captureIds, photoIds, runId });
      const messages = [...a.queue.messages];
      const outcomes: string[][] = [];
      for (let round = 0; round < (scenario.rounds ?? 1); round += 1) {
        const outcome: string[] = [];
        for (const message of messages) outcome.push(await a.service.processBag(message.runId, message.captureId));
        outcomes.push(outcome);
      }
      expect(await describeWorld(a, outcomes)).toMatchSnapshot();
    });
  }

  it('a run that was aborted closes its queued bags without a read', async () => {
    const a = analysisWorld();
    const { visitId } = await a.visitWith([1, 1]);
    const dry = a.w.json(await a.w.call('POST', `/admin/visits/${visitId}/analysis/dry_run`, { body: {} }));
    const send = a.queue.send.bind(a.queue);
    let sent = 0;
    a.queue.send = (message): Promise<void> => {
      sent += 1;
      return sent === 2 ? Promise.reject(Object.assign(new Error('queue is down'), { name: 'QueueDown' })) : send(message);
    };
    await a.w.call('POST', `/admin/visits/${visitId}/analysis`, { body: { confirmation_id: dry.confirmation_id } });
    const outcomes: string[][] = [[], []];
    for (const round of outcomes) for (const message of a.queue.messages) round.push(await a.service.processBag(message.runId, message.captureId));
    expect(await describeWorld(a, outcomes)).toMatchSnapshot();
  });

  it('a bag that is not in the run is gone, and nothing is written', async () => {
    const a = analysisWorld();
    expect(await a.service.processBag('01JDQ8Z6V3W4X5Y6Z7A8B9C0DF', '01JDQ8Z6V3W4X5Y6Z7A8B9C0DG')).toBe('gone');
    expect(a.w.table.items.size).toBe(0);
    expect(a.model.requests).toHaveLength(0);
  });
});

describe('the name and maker read off a bag reach the operator card only (ADR 0088, invariant 1, sixth exception)', () => {
  it('no other route, and no caller without the operator pool, gets the text in a response', async () => {
    const a = analysisWorld({ model: new FakeModel(answer({ ...withProcess, name: 'Zebra Reserve', maker: 'Quokka Roasters' })) });
    const { visitId, captureIds } = await a.visitWith([1]);
    const runId = await a.run(visitId);
    expect(await a.drain()).toEqual(['proposed']);
    // The text is stored for the card ...
    expect(everything(a)).toContain('Zebra Reserve');
    const card = await a.w.call('GET', '/admin/capture_proposals');
    expect(card.body).toContain('Zebra Reserve');
    // ... and appears in no other response of the operator API ...
    for (const path of [`/admin/runs/${runId}`, `/admin/visits/${visitId}/captures`, `/admin/captures/${captureIds[0] ?? ''}`, '/admin/visits']) {
      const result = await a.w.call('GET', path);
      expect(result.body ?? '', path).not.toContain('Zebra Reserve');
      expect(result.body ?? '', path).not.toContain('Quokka Roasters');
    }
    // ... nor in any response to an app-pool token or to no token.
    for (const claims of [APP_CLAIMS, undefined]) {
      for (const path of ['/admin/capture_proposals', `/admin/runs/${runId}`, `/admin/visits/${visitId}/captures`, '/admin/visits']) {
        const result = await a.w.call('GET', path, { claims });
        expect(result.statusCode, path).toBe(403);
        expect(result.body, path).toBeUndefined();
      }
    }
    // The audit records and the log lines carry no text either.
    expect(JSON.stringify(a.audited) + a.logs.join('\n') + JSON.stringify(a.w.logs)).not.toMatch(/Zebra|Quokka/);
  });
});
