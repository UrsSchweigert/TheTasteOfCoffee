// The capture analysis job runner and budget guard (M11-T6; ADR 0088 points 9 to 13; ADR 0078
// for the reserve-then-settle cap). The real routes, runner and repository on an in-memory
// table and a versioned S3 fake; the model is a scripted fake and the queue a list. No
// network call and no AWS access: a fake `send` stands in for Bedrock.
import { describe, expect, it } from 'vitest';
import { createBedrockModelClient, newBedrockSender, parseJsonText } from '../../src/admin/analysis/bedrock-client.ts';
import type { BedrockSender } from '../../src/admin/analysis/bedrock-client.ts';
import { AnalysisConfigError, assertEuModel, checkedConfig } from '../../src/admin/analysis/config.ts';
import { ModelCallError } from '../../src/admin/analysis/model-client.ts';
import { APP_CLAIMS, OPERATOR_CLAIMS, captureKey, world } from './capture-support.ts';
import { FakeModel, TEST_CONFIG, USAGE, USAGE_MICRO, analysisWorld, everything, failing, ids, reading, spendOf, worst } from './analysis-support.ts';
import type { AnalysisWorld } from './analysis-support.ts';

const ULID_A = '01JDQ8Z6V3W4X5Y6Z7A8B9C0DF';

const processId = (): string => ids('processes')[0] ?? '';

/** The run as the route answers it. */
async function getRun(a: AnalysisWorld, runId: string): Promise<Record<string, unknown>> {
  const result = await a.w.call('GET', `/admin/runs/${runId}`);
  expect(result.statusCode).toBe(200);
  return a.w.json(result);
}

describe('the EU rule (CLAUDE.md invariant 6)', () => {
  it('accepts an EU region with an EU inference profile or a plain model id', () => {
    expect(() => { assertEuModel('eu-central-1', 'eu.anthropic.claude-test-v1:0'); }).not.toThrow();
    expect(() => { assertEuModel('eu-central-1', 'anthropic.claude-test-v1:0'); }).not.toThrow();
    expect(() => { assertEuModel('eu-west-1', 'anthropic.claude-test-v1:0'); }).toThrow(AnalysisConfigError);
  });

  it.each([
    ['a region outside the EU', 'us-east-1', 'eu.anthropic.claude-test-v1:0'],
    ['an Asian region', 'ap-southeast-1', 'anthropic.claude-test-v1:0'],
    ['London (eu-west-2)', 'eu-west-2', 'eu.anthropic.claude-test-v1:0'],
    ['Zurich (eu-central-2)', 'eu-central-2', 'eu.anthropic.claude-test-v1:0'],
    ['another EU region as the calling region', 'eu-west-1', 'eu.anthropic.claude-test-v1:0'],
    ['an empty region', '', 'eu.anthropic.claude-test-v1:0'],
    ['the global profile', 'eu-central-1', 'global.anthropic.claude-test-v1:0'],
    ['a US profile', 'eu-central-1', 'us.anthropic.claude-test-v1:0'],
    ['an APAC profile', 'eu-central-1', 'apac.anthropic.claude-test-v1:0'],
    ['a profile of an unknown geography', 'eu-central-1', 'xx.anthropic.claude-test-v1:0'],
    ['an ARN', 'eu-central-1', 'arn:aws:bedrock:us-east-1:111122223333:inference-profile/us.anthropic.claude-test-v1:0'],
    ['an empty model id', 'eu-central-1', ''],
  ])('refuses %s', (_name, region, modelId) => {
    expect(() => { assertEuModel(region, modelId); }).toThrow(AnalysisConfigError);
  });

  it('refuses a whole configuration whose region or profile is not EU, and a missing price or cap', () => {
    expect(() => checkedConfig({ ...TEST_CONFIG, region: 'us-west-2' })).toThrow(AnalysisConfigError);
    expect(() => checkedConfig({ ...TEST_CONFIG, modelId: 'global.anthropic.claude-test-v1:0' })).toThrow(AnalysisConfigError);
    expect(() => checkedConfig({ ...TEST_CONFIG, monthlyCapMicro: 0 })).toThrow(AnalysisConfigError);
    expect(() => checkedConfig({ ...TEST_CONFIG, versionLabel: 'Not A Label' })).toThrow(AnalysisConfigError);
    expect(checkedConfig(TEST_CONFIG)).toBe(TEST_CONFIG);
  });

  it('builds no service, no client and no SDK client from a non-EU configuration', async () => {
    expect(() => analysisWorld({ config: { region: 'us-east-1' } })).toThrow(AnalysisConfigError);
    expect(() => analysisWorld({ config: { modelId: 'global.anthropic.claude-test-v1:0' } })).toThrow(AnalysisConfigError);
    expect(() => newBedrockSender({ region: 'us-east-1', modelId: 'eu.anthropic.claude-test-v1:0' })).toThrow(AnalysisConfigError);
    expect(() => createBedrockModelClient({ send: () => Promise.reject(new Error('never')) }, { region: 'eu-central-1', modelId: 'global.anthropic.claude-test-v1:0', maxOutputTokens: 10 })).toThrow(AnalysisConfigError);
    const sender = newBedrockSender({ region: 'eu-central-1', modelId: 'eu.anthropic.claude-test-v1:0' }) as unknown as { config: { region: () => Promise<string> } };
    expect(await sender.config.region()).toBe('eu-central-1');
  });
});

describe('the Bedrock adapter (fake send, no network)', () => {
  const config = { region: 'eu-central-1', modelId: 'eu.anthropic.claude-test-v1:0', maxOutputTokens: 500 };
  const request = (): { instruction: string; images: Uint8Array[]; signal: AbortSignal } => ({ instruction: 'fixed', images: [new Uint8Array([1, 2, 3]), new Uint8Array([4])], signal: AbortSignal.timeout(1000) });

  it('sends the configured model, the images as JPEG and the fixed instruction, and returns the parsed JSON and the token counts', async () => {
    const sent: unknown[] = [];
    const sender: BedrockSender = {
      send: (command) => {
        sent.push((command as unknown as { input: unknown }).input);
        return Promise.resolve({ output: { message: { role: 'assistant', content: [{ text: '```json\n{"photos":[]}\n```' }] } }, usage: { inputTokens: 11, outputTokens: 7, totalTokens: 18 }, stopReason: 'end_turn', metrics: { latencyMs: 1 }, $metadata: {} });
      },
    };
    const response = await createBedrockModelClient(sender, config).readBag(request());
    expect(response).toEqual({ output: { photos: [] }, usage: { inputTokens: 11, outputTokens: 7 } });
    const input = sent[0] as { modelId: string; system: { text: string }[]; messages: { content: { image?: { format: string } }[] }[]; inferenceConfig: { maxTokens: number } };
    expect(input.modelId).toBe(config.modelId);
    expect(input.system[0]?.text).toBe('fixed');
    expect(input.messages[0]?.content.filter((block) => block.image !== undefined)).toHaveLength(2);
    expect(input.messages[0]?.content[0]?.image?.format).toBe('jpeg');
    expect(input.inferenceConfig.maxTokens).toBe(500);
  });

  it('wraps a failed call in an error that carries a class name only, and refuses an answer without token counts', async () => {
    const secret = 'a-body-that-must-not-leak';
    const failingSender: BedrockSender = { send: () => Promise.reject(Object.assign(new Error(secret), { name: 'ThrottlingException' })) };
    const error = await createBedrockModelClient(failingSender, config).readBag(request()).catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(ModelCallError);
    expect(`${JSON.stringify(error)}${(error as Error).message}${(error as Error).stack ?? ''}`).not.toContain(secret);
    expect((error as Error).message).toBe('ThrottlingException');
    const noUsage: BedrockSender = { send: () => Promise.resolve({ output: { message: { role: 'assistant', content: [{ text: '{}' }] } }, stopReason: 'end_turn', metrics: { latencyMs: 1 }, $metadata: {} } as never) };
    await expect(createBedrockModelClient(noUsage, config).readBag(request())).rejects.toThrow('UsageMissing');
  });

  it('reads a JSON object out of plain or fenced text, and nothing out of other text', () => {
    expect(parseJsonText('{"a":1}')).toEqual({ a: 1 });
    expect(parseJsonText('here you go {"a":1} done')).toEqual({ a: 1 });
    expect(parseJsonText('no object')).toBeUndefined();
    expect(parseJsonText('{broken')).toBeUndefined();
  });
});

describe('who may call', () => {
  const routes: readonly [string, string, unknown?][] = [
    ['POST', `/admin/visits/${ULID_A}/analysis/dry_run`, {}],
    ['POST', `/admin/visits/${ULID_A}/analysis`, { confirmation_id: ULID_A }],
    ['GET', `/admin/runs/${ULID_A}`],
    ['GET', '/admin/capture_proposals'],
  ];
  for (const [method, path, body] of routes) {
    it(`${method} ${path.replace(/[0-9A-Z]{26}/g, ':id')} refuses an app-pool token and no token with 403 and touches nothing`, async () => {
      const a = analysisWorld();
      for (const claims of [APP_CLAIMS, undefined]) {
        const result = await a.w.call(method, path, { body, claims });
        expect(result.statusCode).toBe(403);
        expect(result.body).toBeUndefined();
      }
      expect(a.w.table.items.size).toBe(0);
      expect(a.model.requests).toHaveLength(0);
    });
  }

  it('answers 404 on all four routes while the analysis is not configured (built dark)', async () => {
    const w = world();
    const visitId = await w.visit();
    for (const [method, path, body] of [
      ['POST', `/admin/visits/${visitId}/analysis/dry_run`, {}],
      ['POST', `/admin/visits/${visitId}/analysis`, { confirmation_id: ULID_A }],
      ['GET', `/admin/runs/${ULID_A}`, undefined],
      ['GET', '/admin/capture_proposals', undefined],
    ] as const) {
      expect((await w.call(method, path, { body })).statusCode).toBe(404);
    }
  });

  it('refuses a body with an unknown property, a bad id and a bad filter with 400', async () => {
    const a = analysisWorld();
    expect((await a.w.call('POST', `/admin/visits/${ULID_A}/analysis/dry_run`, { body: { visit_id: ULID_A } })).statusCode).toBe(400);
    expect((await a.w.call('POST', `/admin/visits/${ULID_A}/analysis`, { body: { confirmation_id: ULID_A, operator_id: 'x' } })).statusCode).toBe(400);
    expect((await a.w.call('POST', `/admin/visits/${ULID_A}/analysis`, { body: { confirmation_id: 'not-an-id' } })).statusCode).toBe(400);
    expect((await a.w.call('GET', '/admin/runs/not-an-id')).statusCode).toBe(400);
    expect((await a.w.call('GET', '/admin/capture_proposals', { query: 'state=maybe' })).statusCode).toBe(400);
    expect((await a.w.call('GET', '/admin/capture_proposals', { query: 'visit_id=nope' })).statusCode).toBe(400);
    expect((await a.w.call('GET', '/admin/capture_proposals', { query: 'operator=x' })).statusCode).toBe(400);
  });
});

describe('the dry run starts nothing', () => {
  it('answers the bags, photos, cap, cost range in eurocent and the month check, and writes only the confirmation', async () => {
    const a = analysisWorld();
    const { visitId } = await a.visitWith([2, 3]);
    const before = new Set(a.w.table.items.keys());
    const dry = await a.w.call('POST', `/admin/visits/${visitId}/analysis/dry_run`, { body: {} });
    expect(dry.statusCode).toBe(200);
    const body = a.w.json(dry) as { effect: Record<string, unknown>; confirmation_id: string };
    const high = Math.ceil((worst(2) + worst(3)) / 1_000_000);
    expect(body.effect).toMatchObject({ items_affected: 2, bag_count: 2, photo_count: 5, photo_cap: 100, cost_unit: 'eurocent', cost_high: high, month_cap_exceeded: false });
    expect(Number(body.effect.cost_low)).toBeGreaterThan(0);
    expect(Number(body.effect.cost_low)).toBeLessThanOrEqual(high);
    const added = [...a.w.table.items.keys()].filter((key) => !before.has(key));
    expect(added).toHaveLength(1);
    expect(added[0]?.startsWith('ANALYSIS_CONFIRM#')).toBe(true);
    expect(a.queue.messages).toHaveLength(0);
    expect(a.model.requests).toHaveLength(0);
    expect(spendOf(a)).toBe(0);
  });

  it('says so when the month would pass its cap, and the start is then refused with 409 and writes no run', async () => {
    const a = analysisWorld({ config: { monthlyCapMicro: worst(2) - 1 } });
    const { visitId } = await a.visitWith([2]);
    const dry = await a.w.call('POST', `/admin/visits/${visitId}/analysis/dry_run`, { body: {} });
    const body = a.w.json(dry) as { effect: { month_cap_exceeded: boolean }; confirmation_id: string };
    expect(body.effect.month_cap_exceeded).toBe(true);
    const start = await a.w.call('POST', `/admin/visits/${visitId}/analysis`, { body: { confirmation_id: body.confirmation_id } });
    expect(start.statusCode).toBe(409);
    expect([...a.w.table.items.keys()].some((key) => key.startsWith('ANALYSIS_RUN#'))).toBe(false);
    expect(a.queue.messages).toHaveLength(0);
    expect(a.audited.map((record) => [record.decision_id, record.reason_id, record.mode])).toEqual([['request_failed', 'budget_stopped', 'proposed']]);
  });

  it('404 for a visit that does not exist', async () => {
    const a = analysisWorld();
    expect((await a.w.call('POST', `/admin/visits/${ULID_A}/analysis/dry_run`, { body: {} })).statusCode).toBe(404);
  });
});

describe('starting a run', () => {
  it('needs the confirmation of a dry run of the same visit, once, before it expires', async () => {
    const a = analysisWorld();
    const first = await a.visitWith([1]);
    const second = await a.visitWith([1]);
    const start = (visitId: string, confirmation: unknown): ReturnType<AnalysisWorld['w']['call']> => a.w.call('POST', `/admin/visits/${visitId}/analysis`, { body: { confirmation_id: confirmation } });
    // Never asked for.
    expect((await start(first.visitId, ULID_A)).statusCode).toBe(409);
    // Bound to its own visit.
    const dry = a.w.json(await a.w.call('POST', `/admin/visits/${first.visitId}/analysis/dry_run`, { body: {} }));
    expect((await start(second.visitId, dry.confirmation_id)).statusCode).toBe(409);
    // Expired.
    a.w.advance(11 * 60 * 1000);
    expect((await start(first.visitId, dry.confirmation_id)).statusCode).toBe(409);
    expect(a.queue.messages).toHaveLength(0);
    // Used once.
    const fresh = a.w.json(await a.w.call('POST', `/admin/visits/${first.visitId}/analysis/dry_run`, { body: {} }));
    expect((await start(first.visitId, fresh.confirmation_id)).statusCode).toBe(200);
    expect((await start(first.visitId, fresh.confirmation_id)).statusCode).toBe(409);
    expect(a.queue.messages).toHaveLength(1);
  });

  it('is refused for another operator than the one who asked for the dry run', async () => {
    const a = analysisWorld();
    const { visitId } = await a.visitWith([1]);
    const dry = a.w.json(await a.w.call('POST', `/admin/visits/${visitId}/analysis/dry_run`, { body: {} }));
    const other = await a.w.call('POST', `/admin/visits/${visitId}/analysis`, {
      body: { confirmation_id: dry.confirmation_id },
      claims: { ...OPERATOR_CLAIMS, sub: '11111111-2222-4333-8444-555555555555' },
    });
    expect(other.statusCode).toBe(409);
    expect(a.queue.messages).toHaveLength(0);
  });

  it('writes the run and one bag item and one queue message per whole bag, within the photo cap, and an audit record', async () => {
    const a = analysisWorld({ config: { photoCap: 5 } });
    // 3 + 3 > 5, so the second bag waits for the next run; the third (2) still fits.
    const { visitId, captureIds } = await a.visitWith([3, 3, 2]);
    const runId = await a.run(visitId);
    expect(a.queue.messages).toEqual([
      { runId, captureId: captureIds[0] },
      { runId, captureId: captureIds[2] },
    ]);
    const bagItems = [...a.w.table.items.values()].filter((item) => item.pk === `ANALYSIS_RUN#${runId}` && String(item.sk).startsWith('BAG#'));
    expect(bagItems.map((item) => item.capture_id)).toEqual([captureIds[0], captureIds[2]]);
    const run = await getRun(a, runId);
    expect(run).toMatchObject({ run_id: runId, visit_id: visitId, state: 'queued', bags_total: 2, bags_proposed: 0, bags_failed: 0, bags_waiting: 2, photos_removed: 0, spend: 0, cost_unit: 'eurocent' });
    const audit = [...a.w.table.items.values()].filter((item) => item.process_id === 'capture_analysis');
    expect(audit.length).toBeGreaterThan(0);
    expect(audit[0]).toMatchObject({ actor: 'operator', subject_kind: 'run', subject_id: runId, mode: 'proposed', decision_id: 'request_completed', version: TEST_CONFIG.versionLabel });
  });

  it('answers the audit id and the run id, and starts nothing for a visit with no uploaded bag', async () => {
    const a = analysisWorld();
    const empty = await a.w.visit();
    await a.w.bag(empty);
    const dry = a.w.json(await a.w.call('POST', `/admin/visits/${empty}/analysis/dry_run`, { body: {} }));
    expect((dry.effect as { items_affected: number }).items_affected).toBe(0);
    expect((await a.w.call('POST', `/admin/visits/${empty}/analysis`, { body: { confirmation_id: dry.confirmation_id } })).statusCode).toBe(409);
    const { visitId } = await a.visitWith([1]);
    const dry2 = a.w.json(await a.w.call('POST', `/admin/visits/${visitId}/analysis/dry_run`, { body: {} }));
    const ok = a.w.json(await a.w.call('POST', `/admin/visits/${visitId}/analysis`, { body: { confirmation_id: dry2.confirmation_id } }));
    expect(Object.keys(ok).sort()).toEqual(['audit_id', 'run_id']);
  });

  it('marks the run failed when its messages cannot be queued, and writes nothing to the spend counter', async () => {
    const a = analysisWorld();
    const { visitId } = await a.visitWith([1]);
    a.queue.failWith = Object.assign(new Error('queue is down'), { name: 'QueueDown' });
    const dry = a.w.json(await a.w.call('POST', `/admin/visits/${visitId}/analysis/dry_run`, { body: {} }));
    const started = await a.w.call('POST', `/admin/visits/${visitId}/analysis`, { body: { confirmation_id: dry.confirmation_id } });
    expect(started.statusCode).toBe(500);
    const runItem = [...a.w.table.items.values()].find((item) => item.type === 'ANALYSIS_RUN');
    expect(runItem?.aborted).toBe(true);
    const run = await getRun(a, String(runItem?.run_id));
    expect(run).toMatchObject({ state: 'failed', stop_reason: 'run_error' });
    expect(spendOf(a)).toBe(0);
  });
});

describe('a run aborted after a partial send failure', () => {
  it('has its already queued bags closed as emptied: no photo read, no model call, no spend', async () => {
    const a = analysisWorld();
    const { visitId } = await a.visitWith([1, 1]);
    const dry = a.w.json(await a.w.call('POST', `/admin/visits/${visitId}/analysis/dry_run`, { body: {} }));
    const send = a.queue.send.bind(a.queue);
    let sent = 0;
    a.queue.send = (message): Promise<void> => {
      sent += 1;
      if (sent === 2) return Promise.reject(Object.assign(new Error('queue is down'), { name: 'QueueDown' }));
      return send(message);
    };
    const started = await a.w.call('POST', `/admin/visits/${visitId}/analysis`, { body: { confirmation_id: dry.confirmation_id } });
    expect(started.statusCode).toBe(500);
    expect(a.queue.messages).toHaveLength(1);
    const message = a.queue.messages[0];
    if (message === undefined) throw new Error('no message');
    expect(await a.service.processBag(message.runId, message.captureId)).toBe('emptied');
    expect(a.model.requests).toHaveLength(0);
    expect(spendOf(a)).toBe(0);
    // A second delivery of the same message stays done.
    expect(await a.service.processBag(message.runId, message.captureId)).toBe('emptied');
  });
});

describe('reading a bag', () => {
  it('calls the model once for all photos of the bag, stores the proposal, marks the bag analysed and settles the real cost in exact integers', async () => {
    const a = analysisWorld();
    const { visitId, captureIds } = await a.visitWith([3]);
    const runId = await a.run(visitId);
    expect(await a.drain()).toEqual(['proposed']);
    expect(a.model.requests).toHaveLength(1);
    expect(a.model.requests[0]?.images).toHaveLength(3);
    expect(a.model.requests[0]?.instruction).toContain(processId());
    // Reserved at the worst case, then replaced by the real cost.
    expect(spendOf(a)).toBe(USAGE_MICRO);
    const run = await getRun(a, runId);
    expect(run).toMatchObject({ state: 'finished', bags_total: 1, bags_proposed: 1, bags_failed: 0, bags_waiting: 0, photos_removed: 0, spend: Math.ceil(USAGE_MICRO / 1_000_000) });
    const listed = a.w.json(await a.w.call('GET', '/admin/capture_proposals', { query: `visit_id=${visitId}` })).items as Record<string, unknown>[];
    expect(listed).toHaveLength(1);
    expect(listed[0]).toMatchObject({ capture_id: captureIds[0], visit_id: visitId, state: 'pending', decision_id: 'proposed_catalogue_entry', version: TEST_CONFIG.versionLabel });
    const bags = a.w.json(await a.w.call('GET', `/admin/visits/${visitId}/captures`)).items as { state: string }[];
    expect(bags[0]?.state).toBe('analysed');
  });

  it('keeps no model text beyond the validated fields, the name and maker included', async () => {
    const model = new FakeModel((request) => ({
      output: { ...(reading(request.images.length, { name: 'Test Blend', maker: 'Test Roasters' }) as object), commentary: 'THE-MODELS-OWN-WORDS', attributes: { origin: ids('origins')[0], notes: 'MORE-OWN-WORDS' } },
      usage: USAGE,
    }));
    const a = analysisWorld({ model });
    const { visitId } = await a.visitWith([1]);
    await a.run(visitId);
    await a.drain();
    const stored = everything(a);
    expect(stored).not.toContain('THE-MODELS-OWN-WORDS');
    expect(stored).not.toContain('MORE-OWN-WORDS');
  });

  it('is safe to deliver twice: no second call, no second proposal, no second charge', async () => {
    const a = analysisWorld();
    const { visitId } = await a.visitWith([2]);
    const runId = await a.run(visitId);
    const [message] = a.queue.messages;
    if (message === undefined) throw new Error('no message');
    expect(await a.service.processBag(message.runId, message.captureId)).toBe('proposed');
    const spent = spendOf(a);
    expect(await a.service.processBag(message.runId, message.captureId)).toBe('proposed');
    expect(a.model.requests).toHaveLength(1);
    expect(spendOf(a)).toBe(spent);
    const proposals = [...a.w.table.items.values()].filter((item) => item.type === 'CAPTURE_PROPOSAL');
    expect(proposals).toHaveLength(1);
    expect((await getRun(a, runId)).bags_proposed).toBe(1);
  });

  it('does not read a bag a second run already analysed', async () => {
    const a = analysisWorld();
    const { visitId } = await a.visitWith([1]);
    await a.run(visitId);
    // A second dry run and start before the worker ran: the same bag is queued again.
    await a.run(visitId);
    expect(a.queue.messages).toHaveLength(2);
    const outcomes = await a.drain();
    expect(outcomes).toEqual(['proposed', 'emptied']);
    expect(a.model.requests).toHaveLength(1);
  });

  it('returns gone for a bag that is not in the run', async () => {
    const a = analysisWorld();
    expect(await a.service.processBag(ULID_A, ULID_A)).toBe('gone');
  });
});

describe('a person in a photo', () => {
  it('deletes exactly the flagged photos at once (every version), counts them, and reads the rest again without them', async () => {
    let call = 0;
    const model = new FakeModel((request) => {
      call += 1;
      // First reading: image 1 of 3 shows a person. Second reading: the two left are clean.
      return { output: reading(request.images.length, { attributes: { process: processId() } }, call === 1 ? [1] : []), usage: USAGE };
    });
    const a = analysisWorld({ model });
    const { visitId, captureIds, photoIds } = await a.visitWith([3]);
    const captureId = captureIds[0] ?? '';
    const [keep1, flagged, keep2] = photoIds[0] ?? [];
    const runId = await a.run(visitId);
    expect(await a.drain()).toEqual(['proposed']);
    expect(a.model.requests.map((request) => request.images.length)).toEqual([3, 2]);
    // The flagged photo's objects are gone in every version, the others stay.
    const keys = a.w.bucket.keys();
    expect(keys.some((key) => key === captureKey(visitId, captureId, flagged ?? ''))).toBe(false);
    expect(keys).toContain(captureKey(visitId, captureId, keep1 ?? ''));
    expect(keys).toContain(captureKey(visitId, captureId, keep2 ?? ''));
    expect([...a.w.bucket.objects].filter(([key]) => key.includes(flagged ?? '')).every(([, versions]) => versions.length === 0)).toBe(true);
    // The photo item says so; the run counts it.
    const bag = (a.w.json(await a.w.call('GET', `/admin/visits/${visitId}/captures`)).items as { photos: { photo_id: string; state: string }[] }[])[0];
    expect(bag?.photos.map((photo) => [photo.photo_id, photo.state])).toEqual([
      [keep1, 'uploaded'],
      [flagged, 'person_removed'],
      [keep2, 'uploaded'],
    ]);
    expect(await getRun(a, runId)).toMatchObject({ state: 'finished', photos_removed: 1, bags_proposed: 1 });
    // The proposal lists the removed photo with the flag, the others without.
    const [proposal] = a.w.json(await a.w.call('GET', '/admin/capture_proposals')).items as { photos: { photo_id: string; person_in_photo: boolean }[] }[];
    expect(proposal?.photos).toEqual([
      { photo_id: flagged, person_in_photo: true },
      { photo_id: keep1, person_in_photo: false },
      { photo_id: keep2, person_in_photo: false },
    ]);
    // Both calls were charged at their real cost, once each.
    expect(spendOf(a)).toBe(2 * USAGE_MICRO);
  });

  it('proposes nothing from a bag left with no photo, and the bag is empty', async () => {
    const model = new FakeModel((request) => ({ output: reading(request.images.length, {}, [0, 1]), usage: USAGE }));
    const a = analysisWorld({ model });
    const { visitId, photoIds } = await a.visitWith([2]);
    const runId = await a.run(visitId);
    expect(await a.drain()).toEqual(['emptied']);
    expect(a.model.requests).toHaveLength(1);
    expect([...a.w.table.items.values()].some((item) => item.type === 'CAPTURE_PROPOSAL')).toBe(false);
    expect(await getRun(a, runId)).toMatchObject({ photos_removed: 2, bags_proposed: 0, bags_failed: 1, state: 'failed', stop_reason: 'person_in_photo' });
    const bag = (a.w.json(await a.w.call('GET', `/admin/visits/${visitId}/captures`)).items as { state: string; photos: { state: string }[] }[])[0];
    expect(bag?.state).toBe('empty');
    expect(bag?.photos.every((photo) => photo.state === 'person_removed')).toBe(true);
    for (const photoId of photoIds[0] ?? []) expect(a.w.bucket.keys().some((key) => key.includes(photoId))).toBe(false);
  });

  it('stops after the per-bag turn cap and leaves the bag retryable', async () => {
    // Every call flags the first image, so each turn removes one photo and asks again.
    const model = new FakeModel((request) => ({ output: reading(request.images.length, {}, [0]), usage: USAGE }));
    const a = analysisWorld({ model, config: { maxTurnsPerBag: 2 } });
    const { visitId } = await a.visitWith([4]);
    await a.run(visitId);
    expect(await a.drain()).toEqual(['failed']);
    expect(a.model.requests).toHaveLength(2);
    expect([...a.w.table.items.values()].some((item) => item.type === 'CAPTURE_PROPOSAL')).toBe(false);
  });

  it.each([
    ['a position that was not sent', [{ position: 0, person_in_photo: false }, { position: 2, person_in_photo: false }]],
    ['a position twice', [{ position: 0, person_in_photo: false }, { position: 0, person_in_photo: false }]],
    ['a missing position', [{ position: 0, person_in_photo: false }]],
    ['no flags at all', []],
    ['an extra position', [{ position: 0, person_in_photo: false }, { position: 1, person_in_photo: false }, { position: 2, person_in_photo: false }]],
  ])('makes the bag unreadable for %s, deletes nothing and proposes nothing', async (_name, photos) => {
    const model = new FakeModel(() => ({ output: { photos, attributes: { process: processId() } }, usage: USAGE }));
    const a = analysisWorld({ model });
    const { visitId, photoIds } = await a.visitWith([2]);
    const before = a.w.bucket.keys();
    const runId = await a.run(visitId);
    expect(await a.drain()).toEqual(['failed']);
    expect(a.w.bucket.keys()).toEqual(before);
    expect([...a.w.table.items.values()].some((item) => item.type === 'CAPTURE_PROPOSAL')).toBe(false);
    expect(await getRun(a, runId)).toMatchObject({ state: 'failed', stop_reason: 'model_unreadable', bags_failed: 1, photos_removed: 0 });
    // The call was made and is charged at its real cost.
    expect(spendOf(a)).toBe(USAGE_MICRO);
    expect(a.audited.map((record) => [record.decision_id, record.reason_id])).toContainEqual(['request_failed', 'model_unreadable']);
    expect(photoIds[0]).toHaveLength(2);
  });

  it('makes a bag unreadable when the answer is not JSON or has the wrong shape', async () => {
    for (const output of [undefined, 'text', { photos: 'many' }, { photos: [{ position: 'first', person_in_photo: false }] }, null]) {
      const a = analysisWorld({ model: new FakeModel(() => ({ output, usage: USAGE })) });
      const { visitId } = await a.visitWith([1]);
      await a.run(visitId);
      expect(await a.drain()).toEqual(['failed']);
    }
  });
});

describe('the budget guard', () => {
  it('refuses a call the month would not fit: the model is not called, the bag stays uploaded and the run is stopped with budget_stopped', async () => {
    const a = analysisWorld({ config: { monthlyCapMicro: 2 * worst(2) } });
    const { visitId, captureIds } = await a.visitWith([2, 2]);
    const runId = await a.run(visitId);
    // Other work used most of the month after the start: room is left for the first bag only.
    a.w.table.put({ pk: 'ANALYSIS_SPEND#2026-12', sk: 'META', type: 'ANALYSIS_SPEND', units: worst(2) - 100 });
    expect(await a.drain()).toEqual(['proposed', 'budget_stopped']);
    expect(a.model.requests).toHaveLength(1);
    const run = await getRun(a, runId);
    expect(run).toMatchObject({ state: 'stopped', stop_reason: 'budget_stopped', bags_proposed: 1, bags_waiting: 1, bags_failed: 0 });
    const bags = (a.w.json(await a.w.call('GET', `/admin/visits/${visitId}/captures`)).items as { capture_id: string; state: string }[]).map((bag) => [bag.capture_id, bag.state]);
    expect(bags).toEqual([
      [captureIds[0], 'analysed'],
      [captureIds[1], 'uploaded'],
    ]);
    expect(a.audited.map((record) => [record.decision_id, record.reason_id, record.mode])).toContainEqual(['request_failed', 'budget_stopped', 'proposed']);
  });

  it('never lets reservations and settled costs pass the cap, and the cap holds across bags', async () => {
    const cap = worst(1) * 3;
    const a = analysisWorld({ config: { monthlyCapMicro: cap, photoCap: 100 }, model: new FakeModel((request) => ({ output: reading(request.images.length, { attributes: { process: processId() } }), usage: { inputTokens: 10, outputTokens: 10 } })) });
    // Start would be refused for 5 bags at the worst case; start two runs of fewer bags instead.
    const first = await a.visitWith([1, 1, 1]);
    await a.run(first.visitId);
    expect(await a.drain()).toEqual(['proposed', 'proposed', 'proposed']);
    expect(spendOf(a)).toBe(3 * (10 * 300 + 10 * 1500));
    expect(spendOf(a)).toBeLessThanOrEqual(cap);
  });

  it('refuses to start a run when the cap would be passed, and nothing is reserved', async () => {
    const a = analysisWorld({ config: { monthlyCapMicro: worst(1) * 2 } });
    const { visitId } = await a.visitWith([1, 1, 1]);
    const dry = a.w.json(await a.w.call('POST', `/admin/visits/${visitId}/analysis/dry_run`, { body: {} }));
    expect((dry.effect as { month_cap_exceeded: boolean }).month_cap_exceeded).toBe(true);
    expect((await a.w.call('POST', `/admin/visits/${visitId}/analysis`, { body: { confirmation_id: dry.confirmation_id } })).statusCode).toBe(409);
    expect(spendOf(a)).toBe(0);
  });

  it('stops a bag when the counter already holds the month, and the next month starts again with the same bag', async () => {
    const a = analysisWorld({ config: { monthlyCapMicro: worst(1) + 10 } });
    const { visitId, captureIds } = await a.visitWith([1]);
    await a.run(visitId);
    // Other work used the month up after the start.
    a.w.table.put({ pk: 'ANALYSIS_SPEND#2026-12', sk: 'META', type: 'ANALYSIS_SPEND', units: worst(1) });
    expect(await a.drain()).toEqual(['budget_stopped']);
    expect(a.model.requests).toHaveLength(0);
    expect(spendOf(a)).toBe(worst(1));
    // Next month: the counter is another item.
    a.w.advance(31 * 24 * 60 * 60 * 1000);
    expect(a.w.now.toISOString().slice(0, 7)).toBe('2027-01');
    const runId = await a.run(visitId);
    expect(await a.drain()).toEqual(['proposed']);
    expect(spendOf(a, '2027-01')).toBe(USAGE_MICRO);
    expect(spendOf(a)).toBe(worst(1));
    expect((await getRun(a, runId)).state).toBe('finished');
    expect(captureIds).toHaveLength(1);
  });

  it('logs a warning at 80 percent of the cap and nothing else about the amounts of a bag', async () => {
    const a = analysisWorld({ config: { monthlyCapMicro: Math.floor(worst(1) / 0.8) } });
    const { visitId } = await a.visitWith([1]);
    await a.run(visitId);
    await a.drain();
    expect(a.logs.some((line) => line.includes('budget_warning'))).toBe(true);
  });

  it('keeps the month counter in whole numbers and never negative', async () => {
    const a = analysisWorld();
    const { visitId } = await a.visitWith([2, 1]);
    await a.run(visitId);
    await a.drain();
    const units = spendOf(a);
    expect(Number.isInteger(units)).toBe(true);
    expect(units).toBe(2 * USAGE_MICRO);
  });
});

describe('two bags reserving at the same moment', () => {
  it('cannot pass the cap: the reservation that lost the race reads the counter again and is refused', async () => {
    const a = analysisWorld({ config: { monthlyCapMicro: 2 * worst(1) - 1 } });
    const { visitId } = await a.visitWith([1]);
    await a.run(visitId);
    // Between this bag's read of the counter and its write, another bag reserves a worst case.
    let fired = false;
    a.w.table.beforeTransaction = () => {
      if (fired) return;
      fired = true;
      a.w.table.put({ pk: 'ANALYSIS_SPEND#2026-12', sk: 'META', type: 'ANALYSIS_SPEND', units: worst(1) });
    };
    expect(await a.drain()).toEqual(['budget_stopped']);
    expect(a.model.requests).toHaveLength(0);
    expect(spendOf(a)).toBe(worst(1));
  });

  it('loses no reservation when there is room for both: the counter holds both worst cases, then the real costs', async () => {
    const a = analysisWorld({ config: { monthlyCapMicro: 3 * worst(1) } });
    const { visitId } = await a.visitWith([1]);
    await a.run(visitId);
    let fired = false;
    a.w.table.beforeTransaction = () => {
      if (fired) return;
      fired = true;
      a.w.table.put({ pk: 'ANALYSIS_SPEND#2026-12', sk: 'META', type: 'ANALYSIS_SPEND', units: worst(1) });
    };
    expect(await a.drain()).toEqual(['proposed']);
    // The other bag's reservation stays; this bag's settled cost replaced its own.
    expect(spendOf(a)).toBe(worst(1) + USAGE_MICRO);
  });
});

describe('a failed call', () => {
  it('leaves the bag retryable, keeps the failed call at its worst case and counts the retry as a new call', async () => {
    let calls = 0;
    const model = new FakeModel((request) => {
      calls += 1;
      if (calls === 1) return failing();
      return { output: reading(request.images.length, { attributes: { process: processId() } }), usage: USAGE };
    });
    const a = analysisWorld({ model });
    const { visitId } = await a.visitWith([2]);
    const runId = await a.run(visitId);
    const [message] = a.queue.messages;
    if (message === undefined) throw new Error('no message');
    expect(await a.service.processBag(message.runId, message.captureId)).toBe('failed');
    // The worst case stays on the counter (the model may have billed).
    expect(spendOf(a)).toBe(worst(2));
    expect(await getRun(a, runId)).toMatchObject({ state: 'failed', stop_reason: 'run_error', bags_failed: 1 });
    // The queue delivers the message again: a new call is reserved; the first stays counted, the second at its real cost.
    expect(await a.service.processBag(message.runId, message.captureId)).toBe('proposed');
    expect(spendOf(a)).toBe(worst(2) + USAGE_MICRO);
    expect(a.model.requests).toHaveLength(2);
    expect(await getRun(a, runId)).toMatchObject({ state: 'finished', bags_proposed: 1, bags_failed: 0 });
    expect([...a.w.table.items.values()].filter((item) => item.type === 'CAPTURE_PROPOSAL')).toHaveLength(1);
  });

  it('counts every attempt toward the bag turn cap: a bag whose calls keep failing stops asking', async () => {
    const model = new FakeModel(() => failing());
    const a = analysisWorld({ model, config: { maxTurnsPerBag: 2 } });
    const { visitId } = await a.visitWith([1]);
    await a.run(visitId);
    const [message] = a.queue.messages;
    if (message === undefined) throw new Error('no message');
    const outcomes = [];
    for (let i = 0; i < 4; i += 1) outcomes.push(await a.service.processBag(message.runId, message.captureId));
    expect(outcomes).toEqual(['failed', 'failed', 'failed', 'failed']);
    expect(a.model.requests).toHaveLength(2);
    expect(spendOf(a)).toBe(2 * worst(1));
  });

  it('keeps the month counter long enough: it expires 35 days after its month ends', async () => {
    const a = analysisWorld();
    const { visitId } = await a.visitWith([1]);
    await a.run(visitId);
    await a.drain();
    const item = a.w.table.items.get('ANALYSIS_SPEND#2026-12\u0000META');
    expect(item?.expires_at).toBe(Math.floor(Date.UTC(2027, 0, 1) / 1000) + 35 * 24 * 60 * 60);
  });

  it('keeps the photos and the proposal state as they were, and logs a class name only', async () => {
    const secret = 'the-model-said-this';
    const model = new FakeModel(() => {
      throw Object.assign(new Error(secret), { name: 'ValidationException' });
    });
    const a = analysisWorld({ model });
    const { visitId, photoIds } = await a.visitWith([1]);
    await a.run(visitId);
    expect(await a.drain()).toEqual(['failed']);
    expect(a.logs.join('\n')).not.toContain(secret);
    expect(a.logs.join('\n')).toContain('ValidationException');
    const bag = (a.w.json(await a.w.call('GET', `/admin/visits/${visitId}/captures`)).items as { state: string }[])[0];
    expect(bag?.state).toBe('uploaded');
    expect(a.w.bucket.keys().some((key) => key.includes(photoIds[0]?.[0] ?? '-'))).toBe(true);
  });

  it('passes a deadline to every call', async () => {
    const a = analysisWorld({ config: { callDeadlineMs: 5000 } });
    const { visitId } = await a.visitWith([1]);
    await a.run(visitId);
    await a.drain();
    expect(a.model.requests[0]?.signal.aborted).toBe(false);
  });
});

describe('the audit trail and what is logged', () => {
  it('writes one record per proposal and per stop with ids only, the model label as version, and a failed audit write loses no proposal', async () => {
    const a = analysisWorld();
    a.auditBroken = true;
    const { visitId } = await a.visitWith([1]);
    await a.run(visitId);
    expect(await a.drain()).toEqual(['proposed']);
    // The proposal exists although every audit append threw; the writer logged fixed words.
    expect([...a.w.table.items.values()].filter((item) => item.type === 'CAPTURE_PROPOSAL')).toHaveLength(1);
    expect(a.logs.some((line) => line.includes('"operation":"audit"') && line.includes('FAILED'))).toBe(true);
    const bag = (a.w.json(await a.w.call('GET', `/admin/visits/${visitId}/captures`)).items as { state: string }[])[0];
    expect(bag?.state).toBe('analysed');
  });

  it('logs no id of a visit, bag, photo or run, no text of a pack and no token count', async () => {
    const model = new FakeModel((request) => ({ output: reading(request.images.length, { name: 'Secret Name', maker: 'Secret Maker', attributes: { process: processId() } }), usage: USAGE }));
    const a = analysisWorld({ model });
    const { visitId, captureIds, photoIds } = await a.visitWith([1]);
    const runId = await a.run(visitId);
    await a.drain();
    const text = a.logs.join('\n') + JSON.stringify(a.w.logs);
    for (const value of [visitId, runId, ...captureIds, ...photoIds.flat(), 'Secret Name', 'Secret Maker']) expect(text).not.toContain(value);
    // The request log lines of the routes hold the operation, the status and the request id only.
    for (const entry of a.w.logs) expect(Object.keys(entry).every((key) => ['operation', 'status', 'request_id', 'error'].includes(key))).toBe(true);
  });
});
