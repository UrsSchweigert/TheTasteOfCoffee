// Shared set-up of the capture analysis tests (M11-T6, M11-T8): the capture world of
// capture-support.ts plus the real AnalysisService and AnalysisRepository on the same
// in-memory table and S3 fake, a scripted fake model, a fake queue and a recording audit
// store. Nothing reaches AWS and no model is called.
import { createAudit } from '../../src/audit/writer.ts';
import type { AuditRecord } from '../../src/audit/writer.ts';
import { AnalysisService } from '../../src/admin/analysis/runner.ts';
import type { AnalysisQueue } from '../../src/admin/analysis/runner.ts';
import type { AnalysisConfig } from '../../src/admin/analysis/config.ts';
import { currentVocabularyVersion } from '../../src/admin/analysis/mapping.ts';
import { ModelCallError } from '../../src/admin/analysis/model-client.ts';
import type { ModelClient, ModelRequest, ModelResponse } from '../../src/admin/analysis/model-client.ts';
import { publishedVocabularies } from '../../src/generated/vocabulary.ts';
import { AnalysisRepository } from '../../src/repository/analysis-repository.ts';
import { CaptureRepository } from '../../src/repository/capture-repository.ts';
import type { BeanRecord } from '../../src/repository/repository.ts';
import { jpegWithMetadata } from '../images/jpeg-fixtures.ts';
import { world } from './capture-support.ts';
import type { World } from './capture-support.ts';
import { TABLE } from './support.ts';

/** A configuration with round numbers: 2 photos cost 3 eurocent at the worst case (3,000,000 micro). */
export const TEST_CONFIG: AnalysisConfig = {
  region: 'eu-central-1',
  modelId: 'eu.anthropic.claude-test-v1:0',
  versionLabel: 'capture-test.1',
  monthlyCapMicro: 1_500_000_000,
  warnPercent: 80,
  photoCap: 100,
  maxTurnsPerBag: 3,
  callDeadlineMs: 60_000,
  inputMicroPerToken: 300,
  outputMicroPerToken: 1500,
  worstInputTokensPerPhoto: 2000,
  instructionTokens: 1000,
  maxOutputTokens: 1000,
  typicalInputTokensPerPhoto: 1500,
  typicalOutputTokens: 400,
};

/** Worst case in micro-eurocent of one call over `photos` photos under TEST_CONFIG. */
export const worst = (photos: number, config: AnalysisConfig = TEST_CONFIG): number =>
  (photos * config.worstInputTokensPerPhoto + config.instructionTokens) * config.inputMicroPerToken + config.maxOutputTokens * config.outputMicroPerToken;

/** Ids of the current published vocabulary, read from the generated copy of contracts/vocabulary/ (no list is written in the tests). */
export function ids(list: string): readonly string[] {
  return publishedVocabularies[currentVocabularyVersion()]?.lists[list] ?? [];
}

export interface Reading {
  attributes?: Record<string, string>;
  ean?: string;
  photos?: { position: number; person_in_photo: boolean }[];
  name?: string;
  maker?: string;
}

/** A model answer for `count` images: nobody in any photo unless `flagged` names the positions. */
export function reading(count: number, extra: Reading = {}, flagged: readonly number[] = []): unknown {
  return {
    photos: Array.from({ length: count }, (_, position) => ({ position, person_in_photo: flagged.includes(position) })),
    ...extra,
  };
}

export const USAGE = { inputTokens: 3000, outputTokens: 200 };
/** What USAGE costs under TEST_CONFIG, micro-eurocent. */
export const USAGE_MICRO = USAGE.inputTokens * TEST_CONFIG.inputMicroPerToken + USAGE.outputTokens * TEST_CONFIG.outputMicroPerToken;

type Script = (request: ModelRequest, call: number) => ModelResponse | Promise<ModelResponse>;

/** A model that answers from a script and records what it was asked. It never touches a network. */
export class FakeModel implements ModelClient {
  public readonly requests: ModelRequest[] = [];
  public script: Script;

  public constructor(script?: Script) {
    this.script = script ?? ((request) => ({ output: reading(request.images.length, { attributes: { process: ids('processes')[0] ?? '' } }), usage: USAGE }));
  }

  public readBag(request: ModelRequest): Promise<ModelResponse> {
    this.requests.push(request);
    return Promise.resolve().then(() => this.script(request, this.requests.length));
  }
}

export const failing = (): ModelResponse => {
  throw new ModelCallError('ThrottlingException');
};

export class FakeQueue implements AnalysisQueue {
  public readonly messages: { runId: string; captureId: string }[] = [];
  public failWith: Error | undefined;

  public send(message: { runId: string; captureId: string }): Promise<void> {
    if (this.failWith !== undefined) return Promise.reject(this.failWith);
    this.messages.push(message);
    return Promise.resolve();
  }
}

export interface AnalysisWorld {
  readonly w: World;
  readonly service: AnalysisService;
  readonly store: AnalysisRepository;
  readonly model: FakeModel;
  readonly queue: FakeQueue;
  readonly known: Set<string>;
  readonly logs: string[];
  readonly audited: AuditRecord[];
  /** Makes the audit store throw on every append. */
  auditBroken: boolean;
  /** A visit with `sizes.length` bags, bag i holding `sizes[i]` uploaded photos; returns the ids. */
  visitWith(sizes: readonly number[]): Promise<{ visitId: string; captureIds: string[]; photoIds: string[][] }>;
  /** The operator's dry run and start of a visit; returns the run id. */
  run(visitId: string): Promise<string>;
  /** Delivers the queue's messages to the worker, in order. */
  drain(): Promise<string[]>;
}

export function analysisWorld(options: { config?: Partial<AnalysisConfig>; model?: FakeModel } = {}): AnalysisWorld {
  const config: AnalysisConfig = { ...TEST_CONFIG, ...options.config };
  const model = options.model ?? new FakeModel();
  const queue = new FakeQueue();
  const known = new Set<string>();
  const logs: string[] = [];
  const audited: AuditRecord[] = [];
  const state = { auditBroken: false };
  const built: { service?: AnalysisService; store?: AnalysisRepository } = {};
  const w = world({
    analysis: ({ table, photos, now }) => {
      const store = new AnalysisRepository({ client: table.client, tableName: TABLE, now });
      const captures = new CaptureRepository({ client: table.client, tableName: TABLE, now });
      const audit = createAudit({
        store: {
          append: (record) => {
            if (state.auditBroken) return Promise.reject(new Error('audit table is down'));
            audited.push(record);
            return Promise.resolve();
          },
        },
        log: (line) => logs.push(line),
        now,
      });
      const service = new AnalysisService({
        store,
        captures,
        photos,
        model,
        queue,
        beans: { getBeanByBarcode: (code) => Promise.resolve(known.has(code) ? ({} as unknown as BeanRecord) : undefined) },
        audit,
        config,
        now,
        log: (line) => logs.push(line),
      });
      built.service = service;
      built.store = store;
      return { service, store };
    },
  });
  const { service, store } = built;
  if (service === undefined || store === undefined) throw new Error('the analysis was not built');
  const complete = async (captureId: string): Promise<string> => {
    const photoId = await w.target(captureId);
    w.upload(photoId, jpegWithMetadata());
    const result = await w.call('POST', `/admin/captures/${captureId}/photos/${photoId}/complete`);
    if (result.statusCode !== 200) throw new Error(`complete: ${String(result.statusCode)}`);
    return photoId;
  };
  const world_: AnalysisWorld = {
    w,
    service,
    store,
    model,
    queue,
    known,
    logs,
    audited,
    get auditBroken() {
      return state.auditBroken;
    },
    set auditBroken(value: boolean) {
      state.auditBroken = value;
    },
    visitWith: async (sizes) => {
      const visitId = await w.visit();
      const captureIds: string[] = [];
      const photoIds: string[][] = [];
      for (const size of sizes) {
        const captureId = await w.bag(visitId);
        const bagPhotos: string[] = [];
        for (let i = 0; i < size; i += 1) bagPhotos.push(await complete(captureId));
        captureIds.push(captureId);
        photoIds.push(bagPhotos);
      }
      return { visitId, captureIds, photoIds };
    },
    run: async (visitId) => {
      const dry = await w.call('POST', `/admin/visits/${visitId}/analysis/dry_run`, { body: {} });
      if (dry.statusCode !== 200) throw new Error(`dry run: ${String(dry.statusCode)}`);
      const started = await w.call('POST', `/admin/visits/${visitId}/analysis`, { body: { confirmation_id: w.json(dry).confirmation_id } });
      if (started.statusCode !== 200) throw new Error(`start: ${String(started.statusCode)}`);
      return String(w.json(started).run_id);
    },
    drain: async () => {
      const outcomes: string[] = [];
      for (const message of queue.messages.splice(0)) outcomes.push(await service.processBag(message.runId, message.captureId));
      return outcomes;
    },
  };
  return world_;
}

/** The spend counter of a month, micro-eurocent (0 when there is none). */
export function spendOf(a: AnalysisWorld, month = '2026-12'): number {
  const item = a.w.table.items.get(`ANALYSIS_SPEND#${month}\u0000META`);
  return typeof item?.units === 'number' ? item.units : 0;
}

/** Every item of the table as one string, to search for text that must not be there. */
export function everything(a: AnalysisWorld, skip: (item: Record<string, unknown>) => boolean = () => false): string {
  return JSON.stringify([...a.w.table.items.values()].filter((item) => !skip(item)));
}
