// The capture queue: bags and photos in the order they were taken, uploaded one at a time with
// the presigned POST (ADR 0088 points 4 and 5). The queue is the source of truth until the
// server has said "complete"; a reload or a lost connection loses nothing. A 404 on a delete is
// success (the thing is already gone).
import type { AdminApi } from '../api.ts';
import { isId } from '../labels.ts';
import { prepare } from './images.ts';
import type { Encoder } from './images.ts';
import type { BagRecord, PhotoRecord, Store, VisitRecord } from './store.ts';

export const MAX_PHOTOS_PER_BAG = 6;
export const MAX_ATTEMPTS = 6;
const BASE_DELAY_MS = 2000;
const MAX_DELAY_MS = 5 * 60 * 1000;

type WriteKind = 'notfound' | 'conflict' | 'bad' | 'limited' | 'error';

export function backoffMs(attempts: number): number {
  return Math.min(MAX_DELAY_MS, BASE_DELAY_MS * 2 ** Math.max(0, attempts - 1));
}

export interface QueueDeps {
  readonly store: Store;
  readonly api: AdminApi;
  readonly encode: Encoder;
  readonly now: () => number;
  readonly newId: () => string;
}

export interface BagView {
  readonly bag: BagRecord;
  readonly photos: readonly PhotoRecord[];
}

export interface Snapshot {
  readonly visit?: VisitRecord;
  readonly bags: readonly BagView[];
  readonly counts: { readonly bags: number; readonly photos: number; readonly waiting: number; readonly uploading: number; readonly uploaded: number; readonly failed: number };
}

export interface PumpResult {
  /** The earliest time a waiting item may be tried again, if any. */
  readonly nextAt?: number;
  /** The token no longer works: the page asks for a sign-in; the queue keeps everything. */
  readonly unauthorized: boolean;
}

export type AddResult = { readonly kind: 'added'; readonly photoId: string } | { readonly kind: 'full' } | { readonly kind: 'no_bag' } | { readonly kind: 'unreadable' };

const bySeq = <T extends { readonly seq: number }>(a: T, b: T): number => a.seq - b.seq;

export class CaptureQueue {
  private acknowledged = false;
  private running: Promise<PumpResult> | undefined;
  private readonly bagRetry = new Map<string, { attempts: number; at: number }>();
  private readonly eanRetry = new Map<string, { attempts: number; at: number }>();

  private readonly deps: QueueDeps;

  public constructor(deps: QueueDeps) {
    this.deps = deps;
  }

  /** The "packaging only, no people" notice was accepted this session; nothing uploads before. */
  public acknowledge(): void {
    this.acknowledged = true;
  }

  public isAcknowledged(): boolean {
    return this.acknowledged;
  }

  // ---- reading ----

  public async snapshot(): Promise<Snapshot> {
    const [visits, bags, photos] = await Promise.all([this.deps.store.all('visits'), this.deps.store.all('bags'), this.deps.store.all('photos')]);
    const visit = visits.filter((v) => !v.finished).sort(bySeq).at(-1);
    const views: BagView[] = [];
    if (visit !== undefined) {
      for (const bag of bags.filter((b) => b.visitLocal === visit.id && !b.deleted).sort(bySeq)) {
        views.push({ bag, photos: photos.filter((p) => p.bagLocal === bag.id && !p.deleted).sort(bySeq) });
      }
    }
    const shown = views.flatMap((v) => v.photos);
    const count = (status: PhotoRecord['status']): number => shown.filter((p) => p.status === status).length;
    return {
      ...(visit === undefined ? {} : { visit }),
      bags: views,
      counts: { bags: views.length, photos: shown.length, waiting: count('waiting'), uploading: count('uploading'), uploaded: count('uploaded'), failed: count('failed') },
    };
  }

  /** Every photo that is not yet confirmed or not yet deleted on the server, over all visits. */
  public async unsent(): Promise<number> {
    const photos = await this.deps.store.all('photos');
    return photos.filter((p) => p.deleted || p.status !== 'uploaded').length;
  }

  // ---- changing ----

  public async startVisit(shopKind: string, chainId?: string): Promise<VisitRecord> {
    const visits = await this.deps.store.all('visits');
    const visit: VisitRecord = { id: this.deps.newId(), seq: Math.max(0, ...visits.map((v) => v.seq)) + 1, shopKind, ...(chainId === undefined ? {} : { chainId }), personMarked: 0, finished: false };
    await this.deps.store.put('visits', visit);
    await this.newBag();
    return visit;
  }

  public async finishVisit(): Promise<void> {
    const { visit } = await this.snapshot();
    if (visit === undefined) return;
    await this.releaseHeld();
    await this.deps.store.put('visits', { ...visit, finished: true });
  }

  /** Closes the open bag, if any, and starts the next one. */
  public async newBag(): Promise<BagRecord | undefined> {
    const snap = await this.snapshot();
    if (snap.visit === undefined) return undefined;
    await this.releaseHeld();
    for (const { bag } of snap.bags) if (!bag.closed) await this.deps.store.put('bags', { ...bag, closed: true });
    const all = await this.deps.store.all('bags');
    const bag: BagRecord = {
      id: this.deps.newId(),
      visitLocal: snap.visit.id,
      seq: Math.max(0, ...all.filter((b) => b.visitLocal === snap.visit?.id).map((b) => b.seq)) + 1,
      closed: false,
      deleted: false,
    };
    await this.deps.store.put('bags', bag);
    return bag;
  }

  /** Adds one photo to a bag (the open bag when none is given); resizes first. */
  public async addPhoto(source: Blob, bagLocal?: string): Promise<AddResult> {
    const snap = await this.snapshot();
    const target = bagLocal === undefined ? snap.bags.find((b) => !b.bag.closed) : snap.bags.find((b) => b.bag.id === bagLocal);
    if (target === undefined) return { kind: 'no_bag' };
    if (target.photos.length >= MAX_PHOTOS_PER_BAG) return { kind: 'full' };
    const prepared = await prepare(source, this.deps.encode);
    if (prepared === undefined) return { kind: 'unreadable' };
    // Re-count after the (slow) resize so two quick taps cannot make a seventh photo.
    const again = (await this.snapshot()).bags.find((b) => b.bag.id === target.bag.id);
    if (again === undefined) return { kind: 'no_bag' };
    if (again.photos.length >= MAX_PHOTOS_PER_BAG) return { kind: 'full' };
    await this.releaseHeld();
    const all = await this.deps.store.all('photos');
    const photo: PhotoRecord = {
      id: this.deps.newId(),
      bagLocal: target.bag.id,
      seq: Math.max(0, ...all.filter((p) => p.bagLocal === target.bag.id).map((p) => p.seq)) + 1,
      ready: false,
      status: 'waiting',
      attempts: 0,
      nextAt: 0,
      blob: prepared.full,
      thumb: prepared.thumb,
      deleted: false,
    };
    await this.deps.store.put('photos', photo);
    return { kind: 'added', photoId: photo.id };
  }

  /** Keeps a scanned code on a bag; it goes to the server when it can (offline it waits in the queue). */
  public async setEan(bagLocal: string, code: string): Promise<void> {
    const bag = await this.deps.store.get('bags', bagLocal);
    if (bag === undefined || bag.deleted) return;
    const { eanSent: _sent, ...rest } = bag;
    this.eanRetry.delete(bagLocal);
    await this.deps.store.put('bags', { ...rest, ean: code });
  }

  /** The optional angle choice; undefined skips it. Either way the photo may now upload. */
  public async setAngle(photoLocal: string, angle: string | undefined): Promise<void> {
    const photo = await this.deps.store.get('photos', photoLocal);
    if (photo === undefined || photo.status !== 'waiting') return;
    const { angle: _old, ...rest } = photo;
    await this.deps.store.put('photos', { ...rest, ready: true, ...(angle === undefined ? {} : { angle }) });
  }

  /** Photos still waiting for an angle choice become ready (next capture, next bag, reload). */
  public async releaseHeld(): Promise<void> {
    for (const photo of await this.deps.store.all('photos')) if (!photo.ready) await this.deps.store.put('photos', { ...photo, ready: true });
  }

  public async deletePhoto(photoLocal: string): Promise<void> {
    const photo = await this.deps.store.get('photos', photoLocal);
    if (photo === undefined) return;
    await this.deps.store.put('photos', this.tombstone(photo));
  }

  /** "Person in photo": the photo is deleted at once and counted; it is never uploaded or kept. */
  public async markPerson(photoLocal: string): Promise<void> {
    const photo = await this.deps.store.get('photos', photoLocal);
    if (photo === undefined || photo.deleted) return;
    const bag = await this.deps.store.get('bags', photo.bagLocal);
    const visit = bag === undefined ? undefined : await this.deps.store.get('visits', bag.visitLocal);
    await this.deps.store.put('photos', this.tombstone(photo));
    if (visit !== undefined) await this.deps.store.put('visits', { ...visit, personMarked: visit.personMarked + 1 });
  }

  public async deleteBag(bagLocal: string): Promise<void> {
    const bag = await this.deps.store.get('bags', bagLocal);
    if (bag === undefined) return;
    await this.deps.store.put('bags', { ...bag, deleted: true, closed: true });
    for (const photo of await this.deps.store.all('photos')) {
      if (photo.bagLocal === bagLocal) await this.deps.store.put('photos', this.tombstone(photo));
    }
  }

  private tombstone(photo: PhotoRecord): PhotoRecord {
    const { blob: _blob, ...rest } = photo;
    return { ...rest, deleted: true, attempts: 0, nextAt: 0 };
  }

  /** The retry button of a failed photo. */
  public async retry(photoLocal: string): Promise<void> {
    const photo = await this.deps.store.get('photos', photoLocal);
    if (photo === undefined || photo.deleted || photo.status !== 'failed') return;
    await this.deps.store.put('photos', { ...photo, status: 'waiting', attempts: 0, nextAt: 0 });
  }

  /** After a reload or when the connection is back: nothing is "uploading" any more, wait times are void. */
  public async resume(): Promise<void> {
    this.bagRetry.clear();
    this.eanRetry.clear();
    for (const photo of await this.deps.store.all('photos')) {
      if (photo.deleted) await this.deps.store.put('photos', { ...photo, nextAt: 0 });
      else if (photo.status === 'uploading') await this.deps.store.put('photos', { ...photo, status: 'waiting', nextAt: 0 });
      else if (photo.status === 'waiting') await this.deps.store.put('photos', { ...photo, nextAt: 0 });
    }
  }

  // ---- uploading ----

  /** Works through the queue until nothing can be done now. One run at a time. */
  public pump(): Promise<PumpResult> {
    if (this.running !== undefined) return this.running;
    const run = this.drain().finally(() => {
      this.running = undefined;
    });
    this.running = run;
    return run;
  }

  private async drain(): Promise<PumpResult> {
    if (!this.acknowledged) return { unauthorized: false };
    for (let guard = 0; guard < 1000; guard++) {
      const outcome = await this.step();
      if (outcome === 'unauthorized') return { unauthorized: true };
      if (outcome === 'idle') break;
    }
    return { unauthorized: false, ...(await this.nextWake()) };
  }

  private async nextWake(): Promise<{ nextAt?: number }> {
    const photos = await this.deps.store.all('photos');
    const times = photos.filter((p) => (p.deleted || (p.status === 'waiting' && p.ready)) && p.nextAt > this.deps.now()).map((p) => p.nextAt);
    for (const retry of [...this.bagRetry.values(), ...this.eanRetry.values()]) if (retry.at > this.deps.now()) times.push(retry.at);
    return times.length === 0 ? {} : { nextAt: Math.min(...times) };
  }

  private async step(): Promise<'did' | 'idle' | 'unauthorized'> {
    const now = this.deps.now();
    const [bags, photos] = await Promise.all([this.deps.store.all('bags'), this.deps.store.all('photos')]);
    const bagOf = new Map(bags.map((b) => [b.id, b]));

    // 1. A deleted photo (of a bag that stays).
    for (const photo of photos.filter((p) => p.deleted && p.nextAt <= now).sort(bySeq)) {
      const bag = bagOf.get(photo.bagLocal);
      if (bag === undefined || bag.deleted) continue;
      if (bag.captureId === undefined || photo.photoId === undefined) {
        await this.deps.store.remove('photos', photo.id);
        return 'did';
      }
      const result = await this.deps.api.deletePhoto(bag.captureId, photo.photoId);
      if (result.kind === 'ok' || result.kind === 'notfound') {
        await this.deps.store.remove('photos', photo.id);
        return 'did';
      }
      if (result.kind === 'unauthorized' || result.kind === 'forbidden') return 'unauthorized';
      await this.later(photo.id, photo.attempts + 1, false);
      return 'did';
    }

    // 2. A deleted bag, with all its photos.
    for (const bag of bags.filter((b) => b.deleted && (this.bagRetry.get(b.id)?.at ?? 0) <= now)) {
      if (bag.captureId !== undefined) {
        const result = await this.deps.api.deleteCapture(bag.captureId);
        if (result.kind === 'unauthorized' || result.kind === 'forbidden') return 'unauthorized';
        if (result.kind !== 'ok' && result.kind !== 'notfound') {
          const attempts = (this.bagRetry.get(bag.id)?.attempts ?? 0) + 1;
          this.bagRetry.set(bag.id, { attempts, at: now + backoffMs(attempts) });
          continue;
        }
      }
      for (const p of photos.filter((q) => q.bagLocal === bag.id)) await this.deps.store.remove('photos', p.id);
      await this.deps.store.remove('bags', bag.id);
      this.bagRetry.delete(bag.id);
      return 'did';
    }

    // 2b. A bag's barcode the server has not stored yet.
    const visitsNow = new Map((await this.deps.store.all('visits')).map((v) => [v.id, v]));
    for (const bag of bags.filter((b) => !b.deleted && b.ean !== undefined && b.eanSent !== true && (this.eanRetry.get(b.id)?.at ?? 0) <= now).sort(bySeq)) {
      return this.sendEan(bag, visitsNow.get(bag.visitLocal));
    }

    // 3. The next photo to upload, in the order it was taken.
    const visits = new Map((await this.deps.store.all('visits')).map((v) => [v.id, v]));
    const order = (p: PhotoRecord): number[] => {
      const bag = bagOf.get(p.bagLocal);
      return [visits.get(bag?.visitLocal ?? '')?.seq ?? 0, bag?.seq ?? 0, p.seq];
    };
    const next = photos
      .filter((p) => !p.deleted && p.ready && p.blob !== undefined && (p.status === 'waiting' || p.status === 'uploading') && p.nextAt <= now && bagOf.get(p.bagLocal)?.deleted === false)
      .sort((a, b) => {
        const [x, y] = [order(a), order(b)];
        return (x[0] ?? 0) - (y[0] ?? 0) || (x[1] ?? 0) - (y[1] ?? 0) || (x[2] ?? 0) - (y[2] ?? 0);
      })[0];
    if (next === undefined) return 'idle';
    return this.upload(next, bagOf.get(next.bagLocal), visits.get(bagOf.get(next.bagLocal)?.visitLocal ?? ''));
  }

  private async upload(photo: PhotoRecord, bagStart: BagRecord | undefined, visitStart: VisitRecord | undefined): Promise<'did' | 'unauthorized'> {
    const { api, store } = this.deps;
    if (bagStart === undefined || visitStart === undefined || photo.blob === undefined) return 'did';
    const current = await store.get('photos', photo.id);
    if (current === undefined || current.deleted || current.blob === undefined) return 'did';
    await store.put('photos', { ...current, status: 'uploading' });
    const fail = async (hard: boolean): Promise<'did'> => {
      await this.later(photo.id, photo.attempts + 1, hard);
      return 'did';
    };

    const ids = await this.ensureCapture(bagStart, visitStart);
    if (ids.kind === 'unauthorized') return this.paused(photo);
    if (ids.kind === 'fail') return fail(ids.hard);
    const captureId = ids.captureId;
    const finish = async (photoId: string): Promise<'done' | 'unauthorized' | WriteKind> => {
      const done = await api.completePhoto(captureId, photoId);
      return done.kind === 'ok' ? 'done' : done.kind === 'unauthorized' || done.kind === 'forbidden' ? 'unauthorized' : done.kind === 'refused' ? 'error' : done.kind;
    };
    let photoId = photo.photoId;
    let reused = photoId !== undefined;
    if (photoId !== undefined) {
      // An earlier try may have got as far as the upload: a repeat of complete is a no-op (ADR 0088 point 5).
      const first = await finish(photoId);
      if (first === 'unauthorized') return this.paused(photo);
      if (first === 'done') return this.confirmed(photo.id);
      if (first === 'notfound') {
        // The server forgot this target: forget the id and ask for a new one.
        photoId = undefined;
        reused = false;
        await this.dropPhotoId(photo.id);
      } else if (first !== 'conflict') return fail(first === 'bad');
    }
    let target = await api.createPhotoTarget(captureId, photo.angle, photoId);
    if (target.kind === 'notfound' && reused) {
      reused = false;
      await this.dropPhotoId(photo.id);
      target = await api.createPhotoTarget(captureId, photo.angle, undefined);
    }
    if (target.kind === 'unauthorized' || target.kind === 'forbidden') return this.paused(photo);
    if (target.kind === 'conflict' && reused && photoId !== undefined) {
      // The id belongs to a photo that is already uploaded: check complete, do not upload again.
      const again = await finish(photoId);
      if (again === 'unauthorized') return this.paused(photo);
      return again === 'done' ? this.confirmed(photo.id) : fail(true);
    }
    if (target.kind !== 'ok') return fail(target.kind === 'conflict' || target.kind === 'notfound' || target.kind === 'bad');
    const targetId = target.value.photo_id;
    await this.patch(photo.id, { photoId: targetId });
    if (!(await api.uploadToTarget(target.value, photo.blob))) return fail(false);
    const done = await finish(targetId);
    if (done === 'unauthorized') return this.paused(photo);
    if (done !== 'done') return fail(done === 'conflict' || done === 'notfound' || done === 'bad');
    return this.confirmed(photo.id);
  }

  /** The server's visit and capture ids of a bag, made now when they do not exist yet. */
  private async ensureCapture(bagStart: BagRecord, visitStart: VisitRecord): Promise<{ kind: 'ok'; captureId: string } | { kind: 'unauthorized' } | { kind: 'fail'; hard: boolean }> {
    const { api, store } = this.deps;
    let visitId = visitStart.visitId;
    if (visitId === undefined) {
      const started = await api.startVisit(visitStart.shopKind, visitStart.chainId !== undefined && isId('chains', visitStart.chainId) ? visitStart.chainId : undefined);
      if (started.kind === 'unauthorized' || started.kind === 'forbidden') return { kind: 'unauthorized' };
      if (started.kind !== 'ok') return { kind: 'fail', hard: started.kind === 'bad' };
      visitId = started.value;
      const fresh = await store.get('visits', visitStart.id);
      if (fresh !== undefined) await store.put('visits', { ...fresh, visitId });
    }
    let captureId = bagStart.captureId;
    if (captureId === undefined) {
      const created = await api.createCapture(visitId);
      if (created.kind === 'unauthorized' || created.kind === 'forbidden') return { kind: 'unauthorized' };
      if (created.kind !== 'ok') return { kind: 'fail', hard: created.kind === 'notfound' || created.kind === 'bad' };
      captureId = created.value;
      const fresh = await store.get('bags', bagStart.id);
      if (fresh !== undefined) await store.put('bags', { ...fresh, captureId });
    }
    return { kind: 'ok', captureId };
  }

  /** Sends one bag's barcode to the server (it is queued like a photo and waits while offline). */
  private async sendEan(bag: BagRecord, visit: VisitRecord | undefined): Promise<'did' | 'unauthorized'> {
    const { store } = this.deps;
    const code = bag.ean;
    if (code === undefined) return 'did';
    const later = (): 'did' => {
      const attempts = (this.eanRetry.get(bag.id)?.attempts ?? 0) + 1;
      this.eanRetry.set(bag.id, { attempts, at: this.deps.now() + backoffMs(attempts) });
      return 'did';
    };
    const drop = async (): Promise<'did'> => {
      // The server refused this code (or the bag): keep nothing the server will not take.
      const fresh = await store.get('bags', bag.id);
      if (fresh !== undefined && fresh.ean === code) {
        const { ean: _gone, eanSent: _sent, ...rest } = fresh;
        await store.put('bags', rest);
      }
      this.eanRetry.delete(bag.id);
      return 'did';
    };
    // A bag whose visit is gone can never be sent: drop the code instead of asking again.
    if (visit === undefined) return drop();
    const ids = await this.ensureCapture(bag, visit);
    if (ids.kind === 'unauthorized') return 'unauthorized';
    if (ids.kind === 'fail') return ids.hard ? drop() : later();
    const result = await this.deps.api.setCaptureEan(ids.captureId, code);
    if (result.kind === 'unauthorized' || result.kind === 'forbidden') return 'unauthorized';
    if (result.kind === 'bad' || result.kind === 'notfound') return drop();
    if (result.kind !== 'ok') return later();
    const fresh = await store.get('bags', bag.id);
    // A newer scan may have replaced the code while this one was on its way: leave it to be sent.
    if (fresh !== undefined && fresh.ean === code) await store.put('bags', { ...fresh, ean: result.value, eanSent: true });
    this.eanRetry.delete(bag.id);
    return 'did';
  }

  /** Confirmed: the JPEG leaves the browser (the thumbnail stays for the strip). */
  private async confirmed(id: string): Promise<'did'> {
    const fresh = await this.deps.store.get('photos', id);
    if (fresh !== undefined && !fresh.deleted) {
      const { blob: _blob, ...rest } = fresh;
      await this.deps.store.put('photos', { ...rest, status: 'uploaded', attempts: 0, nextAt: 0 });
    }
    return 'did';
  }

  private async dropPhotoId(id: string): Promise<void> {
    const fresh = await this.deps.store.get('photos', id);
    if (fresh === undefined) return;
    const { photoId: _gone, ...rest } = fresh;
    await this.deps.store.put('photos', rest);
  }

  private async paused(photo: PhotoRecord): Promise<'unauthorized'> {
    await this.patch(photo.id, { status: 'waiting' });
    return 'unauthorized';
  }

  private async patch(id: string, change: Partial<PhotoRecord>): Promise<void> {
    const fresh = await this.deps.store.get('photos', id);
    if (fresh !== undefined) await this.deps.store.put('photos', { ...fresh, ...change });
  }

  /** A failed try: wait longer each time; after MAX_ATTEMPTS (or at once for a hard refusal) it shows as failed. */
  private async later(id: string, attempts: number, hard: boolean): Promise<void> {
    const fresh = await this.deps.store.get('photos', id);
    if (fresh === undefined) return;
    if (fresh.deleted) {
      await this.deps.store.put('photos', { ...fresh, attempts, nextAt: this.deps.now() + backoffMs(attempts) });
      return;
    }
    const failed = hard || attempts >= MAX_ATTEMPTS;
    await this.deps.store.put('photos', { ...fresh, attempts, status: failed ? 'failed' : 'waiting', nextAt: failed ? Number.MAX_SAFE_INTEGER : this.deps.now() + backoffMs(attempts) });
  }
}
