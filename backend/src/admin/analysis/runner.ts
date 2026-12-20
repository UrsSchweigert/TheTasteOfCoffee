// The analysis job runner and the budget guard (M11-T6; ADR 0088 points 9 to 13, ADR 0078
// for the reserve-then-settle cost cap). Built dark: nothing starts it until M11-T14 wires
// a real model client and M11-T19 the queue; every dependency is an interface.
//
// Three entry points:
//   dryRun(operator, visitId)            what a run would take and cost; starts nothing
//   start(operator, visitId, confirmation)  writes the run and one bag item per whole bag, queues one message per bag
//   processBag(runId, captureId)         the worker for one queue message: reads the bag's photos, calls the
//                                        model once (more only after a person's photo was removed), maps the answer
//                                        and stores proposals; it proposes, it never publishes
//
// The budget guard. Before every model call the worst case of that call is reserved on the
// month's counter with a conditional write; after the call the real cost (from the token
// counts the model returned) replaces it. A call the month's cap would not fit is not made:
// the bag becomes `budget_stopped` and stays `uploaded`, so the operator can run it again next
// month or after the owner raises the cap. A failed call stays counted at its worst case (the model may
// still bill) and a redelivery reserves a new call, so a retry never under-counts; every attempt counts toward the bag's turn cap.
//
// What is kept of a model answer: vocabulary ids, a checked barcode, the person flag per
// photo and, in a text item of its own, the name and maker (mapping.ts). Never logged.
import type { Audit } from '../../audit/writer.ts';
import type { Effect } from '../../generated/admin.ts';
import type { CapturePhotoStore } from '../../images/capture-photo-store.ts';
import type { AnalysisStore, BagRun, ProposalDraft } from '../../repository/analysis-repository.ts';
import type { CaptureStore } from '../../repository/capture-repository.ts';
import type { Repository } from '../../repository/repository.ts';
import { actualMicro, centsUp, checkedConfig, monthOf, typicalMicro, worstCaseMicro } from './config.ts';
import type { AnalysisConfig } from './config.ts';
import { buildInstruction } from './instruction.ts';
import { currentVocabularyVersion, flagsByPhoto, hasContent, mapReading } from './mapping.ts';
import type { MappedBag } from './mapping.ts';
import { BagReadingSchema } from './model-client.ts';
import type { ModelClient, ModelResponse } from './model-client.ts';

/** The queue of bag messages (SQS, M11-T19). One message names one bag of one run. */
export interface AnalysisQueue {
  send(message: { readonly runId: string; readonly captureId: string }): Promise<void>;
}

export interface AnalysisDependencies {
  readonly store: AnalysisStore;
  readonly captures: CaptureStore;
  readonly photos: CapturePhotoStore;
  readonly model: ModelClient;
  readonly queue: AnalysisQueue;
  /** Known barcodes: a proposal for a code a bean already has is marked `duplicate_barcode`, not merged. */
  readonly beans: Pick<Repository, 'getBeanByBarcode'>;
  /** The audit writer (never throws). */
  readonly audit: Audit;
  readonly config: AnalysisConfig;
  readonly now?: () => Date;
  /** One JSON line of fixed words and counts; never an id of a person, a body, an image or a model answer. */
  readonly log?: (line: string) => void;
}

export interface PlannedBag {
  readonly captureId: string;
  readonly photos: number;
}

export type DryRunOutcome = { readonly kind: 'ok'; readonly confirmationId: string; readonly expiresAt: string; readonly effect: Effect } | { readonly kind: 'not_found' };
export type StartOutcome =
  | { readonly kind: 'ok'; readonly runId: string; readonly auditId: string }
  | { readonly kind: 'not_found' }
  /** The confirmation is not valid, nothing would be read, or the month's cap would be exceeded. */
  | { readonly kind: 'refused' };

export type BagOutcome =
  | 'proposed'
  | 'emptied'
  | 'budget_stopped'
  /** A model error, an unreadable answer or a cap of turns: the reservation stays, a redelivery may retry. */
  | 'failed'
  /** The bag is gone or another delivery of the same message holds it. */
  | 'gone'
  | 'conflict';

/** What a worker holds of one bag between the turns of its reading: the stored bag (replaced after each reservation), the photos still to read and those removed. */
interface BagWork {
  bag: BagRun;
  readonly runId: string;
  readonly captureId: string;
  readonly visitId: string;
  readonly ean: string | undefined;
  readonly removed: string[];
  photoIds: string[];
}

export class AnalysisService {
  readonly #deps: AnalysisDependencies;
  readonly #now: () => Date;

  public constructor(deps: AnalysisDependencies) {
    this.#deps = { ...deps, config: checkedConfig(deps.config) };
    this.#now = deps.now ?? ((): Date => new Date());
  }

  #log(fields: Readonly<Record<string, string | number>>): void {
    this.#deps.log?.(JSON.stringify({ operation: 'captureAnalysis', ...fields }));
  }

  /** The bags a run would take: whole bags with at least one uploaded photo, in bag order, up to the photo cap. Undefined: no such visit. */
  public async plan(visitId: string): Promise<readonly PlannedBag[] | undefined> {
    const { captures, config } = this.#deps;
    const bags: PlannedBag[] = [];
    let total = 0;
    let cursor: string | undefined;
    for (;;) {
      const page = await captures.listCaptures(visitId, { limit: 100, ...(cursor === undefined ? {} : { cursor }) });
      if (page === undefined) return undefined;
      for (const bag of page.items) {
        if (bag.state !== 'uploaded') continue;
        const photos = bag.photos.filter((photo) => photo.state === 'uploaded').length;
        // A bag is never split: one that does not fit waits for the next run.
        if (photos === 0 || total + photos > config.photoCap) continue;
        bags.push({ captureId: bag.capture_id, photos });
        total += photos;
      }
      cursor = page.nextCursor;
      if (cursor === undefined) return bags;
    }
  }

  public async dryRun(operator: string, visitId: string): Promise<DryRunOutcome> {
    const { store, config } = this.#deps;
    const bags = await this.plan(visitId);
    if (bags === undefined) return { kind: 'not_found' };
    const low = bags.reduce((sum, bag) => sum + typicalMicro(config, bag.photos), 0);
    const high = bags.reduce((sum, bag) => sum + worstCaseMicro(config, bag.photos), 0);
    const spent = await store.monthSpend(monthOf(this.#now()));
    const photos = bags.reduce((sum, bag) => sum + bag.photos, 0);
    const effect: Effect = {
      items_affected: bags.length,
      bag_count: bags.length,
      photo_count: photos,
      photo_cap: config.photoCap,
      cost_unit: 'eurocent',
      cost_low: centsUp(low),
      cost_high: centsUp(high),
      month_cap_exceeded: spent + high > config.monthlyCapMicro,
    };
    const issued = await store.issueConfirmation(operator, visitId);
    return { kind: 'ok', confirmationId: issued.confirmationId, expiresAt: issued.expiresAt, effect };
  }

  public async start(operator: string, visitId: string, confirmationId: string): Promise<StartOutcome> {
    const { store, config, queue, audit } = this.#deps;
    const bags = await this.plan(visitId);
    if (bags === undefined) return { kind: 'not_found' };
    if (bags.length === 0) return { kind: 'refused' };
    const high = bags.reduce((sum, bag) => sum + worstCaseMicro(config, bag.photos), 0);
    const spent = await store.monthSpend(monthOf(this.#now()));
    if (spent + high > config.monthlyCapMicro) {
      // The run is refused as a whole: the stop is recorded and nothing is written (the confirmation stays valid until it expires).
      await audit({ actor: 'operator', process: 'capture_analysis', subject: { kind: 'visit', id: visitId }, mode: 'proposed', decision: 'request_failed', reason: 'budget_stopped', version: config.versionLabel, operatorId: operator });
      this.#log({ status: 'REFUSED', reason: 'budget_stopped' });
      return { kind: 'refused' };
    }
    const started = await store.startRun(operator, visitId, confirmationId, bags, config.versionLabel);
    if (started.kind !== 'ok' || started.runId === undefined) return { kind: 'refused' };
    try {
      for (const bag of bags) await queue.send({ runId: started.runId, captureId: bag.captureId });
    } catch (error) {
      await store.abortRun(started.runId);
      this.#log({ status: 'FAILED', reason: 'queue', error: error instanceof Error && /^[A-Za-z]{1,64}$/.test(error.name) ? error.name : 'Error' });
      throw error;
    }
    return { kind: 'ok', runId: started.runId, auditId: started.auditId };
  }

  /** One bag of one run. Safe to deliver twice. */
  public async processBag(runId: string, captureId: string): Promise<BagOutcome> {
    const work = await this.#openBag(runId, captureId);
    if (typeof work === 'string') return work;
    const vocabularyVersion = currentVocabularyVersion();
    const instruction = buildInstruction(vocabularyVersion);
    for (;;) {
      const outcome = await this.#turn(work, vocabularyVersion, instruction);
      if (outcome !== 'again') return outcome;
    }
  }

  /** Step 1: the bag as stored, or the outcome a bag that is decided, aborted, gone or without a photo already has. */
  async #openBag(runId: string, captureId: string): Promise<BagWork | BagOutcome> {
    const { store, captures } = this.#deps;
    const bag = await store.readBag(runId, captureId);
    if (bag === undefined) return 'gone';
    // A bag that is decided stays decided; one whose proposals were written and whose bag was not yet marked analysed is finished here.
    if (bag.state === 'proposed') {
      await captures.markAnalysed(captureId);
      return 'proposed';
    }
    if (bag.state === 'emptied' || bag.state === 'budget_stopped') return bag.state;

    // A run aborted after a partial send failure leaves messages in the queue: its bags are closed without a read, a call or spend.
    if (await store.runAborted(runId)) return (await store.close(bag, { state: 'emptied' })) ? 'emptied' : 'conflict';

    const read = await captures.readCapture(captureId);
    if (read.kind === 'not_found' || read.state === 'analysed') return (await store.close(bag, { state: 'emptied' })) ? 'emptied' : 'conflict';
    const removed = [...bag.removedPhotoIds];
    const photoIds = read.photos.filter((photo) => photo.state === 'uploaded').map((photo) => photo.photoId);
    if (photoIds.length === 0) return (await store.close(bag, { state: 'emptied', ...(removed.length > 0 ? { reasonId: 'person_in_photo' as const } : {}) })) ? 'emptied' : 'conflict';
    return { bag, runId, captureId, visitId: read.visitId, ean: read.ean, removed, photoIds };
  }

  /** One call of the model for the bag's photos and what follows from the answer; `'again'` when the bag is read once more without a person's photo. */
  async #turn(work: BagWork, vocabularyVersion: number, instruction: string): Promise<BagOutcome | 'again'> {
    const { config } = this.#deps;
    // One call per turn; every attempt counts, failed ones too, and a bag that used all its turns is not read again.
    if (work.bag.turns.length >= config.maxTurnsPerBag) return this.#fail(work.bag, 'model_unreadable');

    const reserved = await this.#reserveCall(work);
    if (typeof reserved === 'string') return reserved;
    const turn = work.bag.turns.length - 1;
    const images = await this.#loadImages(work);
    if (typeof images === 'string') return images;
    const response = await this.#callModel(work, instruction, images);
    if (typeof response === 'string') return response;
    const actual = actualMicro(config, response.usage.inputTokens, response.usage.outputTokens);
    const parsed = BagReadingSchema.safeParse(response.output);
    const flags = parsed.success ? flagsByPhoto(parsed.data, work.photoIds) : undefined;
    if (!parsed.success || flags === undefined) return this.#settleUnreadable(work, turn, actual);

    // A photo with a person is deleted at once (objects first, then the item), before anything else is stored.
    const flagged = work.photoIds.filter((photoId) => flags.get(photoId) === true);
    if (flagged.length > 0) return this.#settlePersonPhotos(work, turn, actual, flagged);
    return this.#settleProposals(work, turn, actual, mapReading(parsed.data, vocabularyVersion), vocabularyVersion);
  }

  /** Step 2: the worst case of the next call is reserved on the month's counter; a call the cap would not fit is not made. */
  async #reserveCall(work: BagWork): Promise<BagOutcome | undefined> {
    const { store, config } = this.#deps;
    const reserved = await store.reserve(work.bag, monthOf(this.#now()), worstCaseMicro(config, work.photoIds.length), config.monthlyCapMicro);
    if (reserved.kind === 'conflict') return 'conflict';
    if (reserved.kind === 'cap') {
      const stopped = await store.close(work.bag, { state: 'budget_stopped', reasonId: 'budget_stopped' });
      if (!stopped) return 'conflict';
      await this.#auditStop(work.captureId, 'budget_stopped');
      this.#log({ status: 'STOPPED', reason: 'budget_stopped' });
      return 'budget_stopped';
    }
    work.bag = reserved.bag;
    this.#warn(reserved.spent);
    return undefined;
  }

  /** Step 3: the bytes of the bag's photos; a photo that is gone from the bucket fails the bag and a later run starts again. */
  async #loadImages(work: BagWork): Promise<Uint8Array[] | BagOutcome> {
    const images: Uint8Array[] = [];
    for (const photoId of work.photoIds) {
      const bytes = await this.#deps.photos.getCapture(work.visitId, work.captureId, photoId);
      if (bytes === undefined) return this.#fail(work.bag, 'run_error');
      images.push(bytes);
    }
    return images;
  }

  /** Step 4: the one model call of the turn; a failed call stays counted at its worst case (the model may have billed). */
  async #callModel(work: BagWork, instruction: string, images: Uint8Array[]): Promise<ModelResponse | BagOutcome> {
    const { model, config } = this.#deps;
    try {
      return await model.readBag({ instruction, images, signal: AbortSignal.timeout(config.callDeadlineMs) });
    } catch (error) {
      this.#log({ status: 'FAILED', reason: 'model_call', error: error instanceof Error && /^[A-Za-z]{1,64}$/.test(error.name) ? error.name : 'Error' });
      // A redelivery reserves a new call.
      return this.#fail(work.bag, 'run_error', true);
    }
  }

  /** The answer is not the agreed shape, or holds nothing: the call is settled at its real cost and the bag fails. */
  async #settleUnreadable(work: BagWork, turn: number, actual: number): Promise<BagOutcome> {
    const { store, config } = this.#deps;
    const settled = await store.settle(work.bag, { turn, actual, state: 'failed', reasonId: 'model_unreadable', removedPhotoIds: work.removed, proposals: [], version: config.versionLabel });
    if (settled.kind !== 'ok') return 'conflict';
    this.#warn(settled.spent);
    await this.#auditStop(work.captureId, 'model_unreadable');
    return 'failed';
  }

  /** Step 5: the flagged photos are deleted and marked, the call is settled, and the rest of the bag is read again (or the bag is empty). */
  async #settlePersonPhotos(work: BagWork, turn: number, actual: number, flagged: readonly string[]): Promise<BagOutcome | 'again'> {
    const { store, captures, photos, config } = this.#deps;
    for (const photoId of flagged) {
      await photos.deletePhoto(work.visitId, work.captureId, photoId);
      await captures.markPersonRemoved(work.captureId, photoId);
    }
    work.removed.push(...flagged);
    const remaining = work.photoIds.filter((photoId) => !flagged.includes(photoId));
    const ended = remaining.length === 0;
    const settled = await store.settle(work.bag, { turn, actual, state: ended ? 'emptied' : 'queued', ...(ended ? { reasonId: 'person_in_photo' as const } : {}), removedPhotoIds: work.removed, proposals: [], version: config.versionLabel });
    if (settled.kind !== 'ok') return 'conflict';
    this.#warn(settled.spent);
    if (ended) return 'emptied';
    // The bag's other photos are read again without it.
    const again = await store.readBag(work.runId, work.captureId);
    if (again === undefined) return 'gone';
    work.bag = again;
    work.photoIds = remaining;
    return 'again';
  }

  /** Step 6: the mapped answer becomes the proposals (an entry and one per unknown id), the bag is marked analysed and each proposal is audited. */
  async #settleProposals(work: BagWork, turn: number, actual: number, mapped: MappedBag, vocabularyVersion: number): Promise<BagOutcome> {
    const { store, captures, config } = this.#deps;
    const ean = work.ean ?? mapped.ean;
    if (!hasContent(mapped) && mapped.unknown.length === 0 && ean === undefined) return this.#settleUnreadable(work, turn, actual);
    const drafts: ProposalDraft[] = [];
    if (hasContent(mapped) || ean !== undefined) {
      drafts.push({
        kind: 'entry',
        reasonId: await this.#entryReason(ean),
        vocabularyVersion,
        attributes: mapped.attributes,
        ...(ean === undefined ? {} : { ean }),
        photos: [...work.removed.map((photoId) => ({ photoId, personInPhoto: true })), ...work.photoIds.map((photoId) => ({ photoId, personInPhoto: false }))],
        ...(mapped.name === undefined ? {} : { name: mapped.name }),
        ...(mapped.maker === undefined ? {} : { maker: mapped.maker }),
      });
    }
    for (const attribute of mapped.unknown) drafts.push({ kind: 'vocabulary', attribute, vocabularyVersion });
    const settled = await store.settle(work.bag, { turn, actual, state: 'proposed', removedPhotoIds: work.removed, proposals: drafts, version: config.versionLabel });
    if (settled.kind !== 'ok') return 'conflict';
    this.#warn(settled.spent);
    await captures.markAnalysed(work.captureId);
    // The audit record per proposal: ids only. A failed write is logged by the audit writer and loses no proposal.
    for (const stored of settled.stored ?? []) {
      await this.#deps.audit({ actor: 'job', process: 'capture_analysis', subject: { kind: 'capture', id: work.captureId }, mode: 'proposed', decision: stored.decisionId, reason: stored.reasonId, version: config.versionLabel });
    }
    return 'proposed';
  }

  /** `no_barcode_found` without a code, `duplicate_barcode` when a bean already has it, `read_from_pack` otherwise. */
  async #entryReason(ean: string | undefined): Promise<'read_from_pack' | 'no_barcode_found' | 'duplicate_barcode'> {
    if (ean === undefined) return 'no_barcode_found';
    // The bean lookup takes the 13-digit form; a code of another length cannot be a bean's barcode.
    if (ean.length !== 13) return 'read_from_pack';
    return (await this.#deps.beans.getBeanByBarcode(ean)) === undefined ? 'read_from_pack' : 'duplicate_barcode';
  }

  async #fail(bag: BagRun, reason: 'model_unreadable' | 'run_error', keepLastAtWorstCase = false): Promise<BagOutcome> {
    const closed = await this.#deps.store.close(bag, { state: 'failed', reasonId: reason, ...(keepLastAtWorstCase ? { keepLastAtWorstCase } : {}) });
    if (!closed) return 'conflict';
    await this.#auditStop(bag.captureId, reason);
    return 'failed';
  }

  async #auditStop(captureId: string, reason: 'budget_stopped' | 'model_unreadable' | 'run_error'): Promise<void> {
    await this.#deps.audit({ actor: 'job', process: 'capture_analysis', subject: { kind: 'capture', id: captureId }, mode: 'proposed', decision: 'request_failed', reason, version: this.#deps.config.versionLabel });
  }

  /** The warning at the configured share of the month's cap (the alarm of M15-T8 reads this line). */
  #warn(spent: number): void {
    const { config } = this.#deps;
    if (spent * 100 >= config.monthlyCapMicro * config.warnPercent) this.#log({ status: 'WARN', reason: 'budget_warning', percent: config.warnPercent });
  }
}
