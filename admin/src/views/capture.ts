// The shop visit view (ADR 0088, M11-T12): pick a closed shop kind, then bag by bag one large
// capture button that opens the phone camera (a file input, no live stream). Photos are
// resized and queued in IndexedDB and upload one at a time. No control accepts typed text.
import { el } from '../dom.ts';
import { ANGLE_LABELS, BARCODE_SOURCE_LABELS, CHAIN_LABELS, DISTANCE_BAND_LABELS, PHOTO_STATE_LABELS, SHOP_KIND_LABELS, contractIdsOf, idsOf, pick } from '../labels.ts';
import type { BarcodeLookup, NearbyCandidate, NearbyShops, ReadResult } from '../api.ts';
import { normaliseCode } from '../capture/barcode.ts';
import type { BarcodeDecoder } from '../capture/decoder.ts';
import { MAX_PHOTOS_PER_BAG } from '../capture/queue.ts';
import type { BagView, CaptureQueue } from '../capture/queue.ts';
import type { PhotoRecord } from '../capture/store.ts';
import { t } from '../capture/strings.ts';

export const NOTICE_KEY = 'cupmark.capture.notice';

/** The part of the browser's position API the view uses; touched only after a tap on "Find my shop". */
export type PositionSource = Pick<Geolocation, 'getCurrentPosition'>;

/** The contract's range for the rounded position (thousandths of a degree). */
export const LAT_MILLI = { min: 27000, max: 72000 } as const;
export const LON_MILLI = { min: -32000, max: 35000 } as const;
const POSITION_TIMEOUT_MS = 8000;
/** The page's own limit: the busy state ends even if the browser never calls back. */
const GIVE_UP_MS = 12000;

type Finder =
  | { readonly s: 'idle' }
  | { readonly s: 'busy' }
  | { readonly s: 'message'; readonly text: string; readonly looked: boolean }
  | { readonly s: 'list'; readonly items: readonly NearbyCandidate[] };

export interface CaptureViewDeps {
  /** Undefined when the browser has no IndexedDB. */
  readonly queue: CaptureQueue | undefined;
  readonly storage: Storage;
  readonly events: EventTarget;
  readonly isOnline: () => boolean;
  readonly now: () => number;
  readonly setTimer: (run: () => void, ms: number) => unknown;
  readonly clearTimer: (handle: unknown) => void;
  readonly objectUrl: (blob: Blob) => string | undefined;
  readonly onUnauthorized: () => void;
  /** Reads a barcode from a still photo on the phone; without it the page offers no scan button. */
  readonly decode?: BarcodeDecoder;
  /** The server's cache-only lookup of a code. */
  readonly lookup?: (code: string) => Promise<ReadResult<BarcodeLookup>>;
  /** The browser position; without it, or without `nearby`, the page offers no "Find my shop" button. */
  readonly position?: PositionSource;
  /** The server's shop lookup for a position in thousandths of a degree. */
  readonly nearby?: (latMilli: number, lonMilli: number) => Promise<ReadResult<NearbyShops>>;
}

export interface CaptureView {
  show(into: HTMLElement): void;
  dispose(): void;
}

export function createCaptureView(deps: CaptureViewDeps): CaptureView {
  const { queue } = deps;
  // The view draws only into its own element. When another view opens, the page empties the
  // content area, this element is no longer connected and nothing is drawn; uploads go on.
  let host: HTMLElement | undefined;
  let timer: unknown;
  let signedOut = false;
  let angleFor: string | undefined;
  let confirmFor: { text: string; yes: () => Promise<void> } | undefined;
  let message = '';
  let target: string | undefined;
  let urls: string[] = [];
  let rendering = 0;
  // The scan shares the camera input: `mode` says what the next picture is for.
  let mode: 'photo' | 'scan' = 'photo';
  let scanBag: string | undefined;
  let scanNote: { bag: string; text: string } | undefined;
  let finder: Finder = { s: 'idle' };
  // Counts taps and visit starts: an answer of an older tap is dropped.
  let generation = 0;
  let giveUp: unknown;
  let refocus = false;
  // Outside the rebuilt part of the view, so a screen reader announces a change of its text.
  const status = el('p', { class: 'note find-note', role: 'status' });
  const lookups = new Map<string, BarcodeLookup>();
  const tried = new Set<string>();

  const input = el('input', { type: 'file', accept: 'image/*', capture: 'environment', hidden: '', 'aria-hidden': 'true', tabindex: '-1' });
  if (queue?.isAcknowledged() === false && deps.storage.getItem(NOTICE_KEY) === '1') queue.acknowledge();

  const schedule = async (): Promise<void> => {
    if (queue === undefined) return;
    if (timer !== undefined) deps.clearTimer(timer);
    timer = undefined;
    const result = await queue.pump();
    signedOut = result.unauthorized;
    if (result.unauthorized) deps.onUnauthorized();
    if (result.nextAt !== undefined && !result.unauthorized) {
      timer = deps.setTimer(() => void schedule(), Math.max(0, result.nextAt - deps.now()));
    }
    await render();
  };

  const wake = (): void => {
    if (queue === undefined) return;
    signedOut = false;
    void queue.resume().then(schedule);
  };
  deps.events.addEventListener('online', wake);
  const online = (): void => {
    tried.clear();
    void render();
  };
  deps.events.addEventListener('online', online);
  const offline = (): void => {
    void render();
  };
  deps.events.addEventListener('offline', offline);
  if (queue !== undefined) void queue.resume().then(schedule);

  input.addEventListener('change', () => {
    const file = input.files?.[0];
    input.value = '';
    if (file === undefined || queue === undefined) return;
    if (mode === 'scan') {
      const bag = scanBag;
      mode = 'photo';
      scanBag = undefined;
      if (bag !== undefined) void scan(bag, file);
      return;
    }
    void (async () => {
      const result = await queue.addPhoto(file, target);
      target = undefined;
      message = result.kind === 'unreadable' ? t('unreadable') : result.kind === 'full' ? t('bagFull') : '';
      angleFor = result.kind === 'added' ? result.photoId : undefined;
      await render();
      void schedule();
    })();
  });

  const scan = async (bag: string, file: Blob): Promise<void> => {
    let raw: string | undefined;
    try {
      raw = await deps.decode?.(file);
    } catch {
      raw = undefined;
    }
    const code = raw === undefined ? undefined : normaliseCode(raw);
    if (queue !== undefined && code !== undefined) {
      scanNote = undefined;
      await queue.setEan(bag, code);
      void schedule();
    } else {
      scanNote = { bag, text: raw === undefined ? t('scanUnreadable') : t('scanInvalid') };
    }
    await render();
  };

  const lookupFor = (bag: string, code: string): void => {
    const key = `${bag}:${code}`;
    if (deps.lookup === undefined || tried.has(key) || !deps.isOnline()) return;
    tried.add(key);
    void deps.lookup(code).then((result) => {
      if (result.kind === 'unauthorized' || result.kind === 'forbidden') deps.onUnauthorized();
      if (result.kind === 'ok') lookups.set(key, result.value);
      return render();
    });
  };

  const button = (text: string, onClick: () => void, extra = '', disabled = false): HTMLButtonElement => {
    const b = el('button', { type: 'button', class: `button${extra === '' ? '' : ` ${extra}`}` }, text);
    b.disabled = disabled;
    b.addEventListener('click', onClick);
    return b;
  };

  const ask = (text: string, yes: () => Promise<void>): void => {
    confirmFor = { text, yes };
    void render();
  };

  const releaseAngle = async (): Promise<void> => {
    if (queue !== undefined && angleFor !== undefined) await queue.setAngle(angleFor, undefined);
    angleFor = undefined;
  };

  // One tap, one reading, one call. The rounded numbers live in this function only: they are
  // passed to the call and dropped, never put in a field, the store, the queue or a log.
  const findShop = (): void => {
    const source = deps.position;
    const ask = deps.nearby;
    if (source === undefined || ask === undefined || finder.s === 'busy') return;
    if (!deps.isOnline()) {
      refocus = true;
      finder = { s: 'message', text: t('findOffline'), looked: false };
      void render();
      return;
    }
    const mine = ++generation;
    finder = { s: 'busy' };
    void render();
    const current = (): boolean => mine === generation;
    const settleWith = (next: Finder): void => {
      if (!current()) return;
      generation++;
      if (giveUp !== undefined) deps.clearTimer(giveUp);
      giveUp = undefined;
      refocus = true;
      finder = next;
      void render();
    };
    const fail = (key: 'findDenied' | 'findTimeout' | 'findUnavailable' | 'findOff' | 'findEmpty' | 'findError', looked = false): void => {
      settleWith({ s: 'message', text: t(key), looked });
    };
    giveUp = deps.setTimer(() => fail('findTimeout'), GIVE_UP_MS);
    try {
      source.getCurrentPosition(
        (position) => {
          if (!current()) return;
          const lat = Math.round(position.coords.latitude * 1000);
          const lon = Math.round(position.coords.longitude * 1000);
          if (!(lat >= LAT_MILLI.min && lat <= LAT_MILLI.max && lon >= LON_MILLI.min && lon <= LON_MILLI.max)) {
            fail('findUnavailable');
            return;
          }
          void ask(lat, lon).then((result) => {
            if (!current()) return;
            if (result.kind === 'unauthorized' || result.kind === 'forbidden') {
              settleWith({ s: 'idle' });
              deps.onUnauthorized();
            } else if (result.kind !== 'ok') {
              fail('findError', true);
            } else if (!result.value.available) {
              fail('findOff', true);
            } else if (result.value.candidates.length === 0) {
              fail('findEmpty', true);
            } else {
              settleWith({ s: 'list', items: result.value.candidates });
            }
          });
        },
        (error) => {
          fail(error.code === 1 ? 'findDenied' : error.code === 3 ? 'findTimeout' : 'findUnavailable');
        },
        { enableHighAccuracy: false, timeout: POSITION_TIMEOUT_MS, maximumAge: 0 },
      );
    } catch {
      fail('findUnavailable');
    }
  };

  /** Forgets any lookup in flight or shown: a late answer is dropped, an old chip never starts a later visit. */
  const resetFinder = (): void => {
    generation++;
    if (giveUp !== undefined) deps.clearTimer(giveUp);
    giveUp = undefined;
    finder = { s: 'idle' };
  };

  const start = (kind: string, chain?: string): void => {
    resetFinder();
    void queue?.startVisit(kind, chain).then(() => render());
  };

  const suggestion = (c: NearbyCandidate): HTMLButtonElement => {
    const parts = [...(c.chainId === undefined ? [] : [pick(CHAIN_LABELS, c.chainId)]), pick(SHOP_KIND_LABELS, c.shopKind), pick(DISTANCE_BAND_LABELS, c.distanceBand)];
    return button(parts.join(' · '), () => start(c.shopKind, c.chainId), 'primary suggestion');
  };

  const photoItem = (photo: PhotoRecord, index: number): HTMLElement => {
    const url = deps.objectUrl(photo.thumb);
    if (url !== undefined) urls.push(url);
    const status = photo.status === 'uploaded' ? 'uploaded' : photo.status;
    const card = el('li', { class: 'shot', 'data-state': photo.status, 'data-photo': photo.id });
    card.append(
      url === undefined ? el('span', { class: 'thumb' }) : el('img', { class: 'thumb', src: url, alt: `${t('photo')} ${String(index + 1)}` }),
      el('span', { class: 'shot-state' }, pick(PHOTO_STATE_LABELS, status)),
    );
    if (photo.angle !== undefined) card.append(el('span', { class: 'shot-angle' }, pick(ANGLE_LABELS, photo.angle)));
    const actions = el('div', { class: 'shot-actions' });
    if (photo.status === 'failed') actions.append(button(t('retry'), () => void queue?.retry(photo.id).then(schedule), 'retry'));
    actions.append(
      button(t('deletePhoto'), () => {
        ask(t('deletePhotoAsk'), async () => {
          await queue?.deletePhoto(photo.id);
        });
      }, 'delete-photo'),
      button(t('person'), () => {
        ask(t('personAsk'), async () => {
          await queue?.markPerson(photo.id);
        });
      }, 'person'),
    );
    card.append(actions);
    return card;
  };

  const bagCard = (view: BagView, index: number): HTMLElement => {
    const full = view.photos.length >= MAX_PHOTOS_PER_BAG;
    const card = el('article', { class: 'card bag', 'data-bag': view.bag.id });
    card.append(el('h3', {}, `${t('bag')} ${String(index + 1)}`));
    const strip = el('ul', { class: 'strip' });
    view.photos.forEach((photo, i) => strip.append(photoItem(photo, i)));
    card.append(view.photos.length === 0 ? el('p', { class: 'note' }, t('noPhotosYet')) : strip);
    if (full) card.append(el('p', { class: 'note' }, t('bagFull')));
    const code = view.bag.ean;
    if (code !== undefined) {
      card.append(el('p', { class: 'note barcode' }, `${t('barcode')}: ${code}`));
      const found = lookups.get(`${view.bag.id}:${code}`);
      if (found?.known === true && found.name !== undefined && found.source !== undefined) {
        card.append(
          el('p', { class: 'known-coffee', role: 'status' }, `${t('knownCoffee')}: ${found.name} (${pick(BARCODE_SOURCE_LABELS, found.source)})`),
          el('p', { class: 'note' }, t('knownHint')),
        );
      } else if (!deps.isOnline()) {
        card.append(el('p', { class: 'note' }, t('eanQueued')));
      } else {
        lookupFor(view.bag.id, code);
      }
    }
    if (scanNote?.bag === view.bag.id) card.append(el('p', { role: 'alert' }, scanNote.text));
    if (deps.decode !== undefined) {
      card.append(
        button(t('scanBarcode'), () => {
          mode = 'scan';
          scanBag = view.bag.id;
          scanNote = undefined;
          void releaseAngle().then(() => input.click());
        }, 'scan-barcode', view.bag.deleted),
      );
    }
    card.append(
      button(t('addPhoto'), () => {
        mode = 'photo';
        target = view.bag.id;
        void releaseAngle().then(() => input.click());
      }, 'add-photo', full || view.bag.deleted),
      button(t('deleteBag'), () => {
        ask(t('deleteBagAsk'), async () => {
          await queue?.deleteBag(view.bag.id);
        });
      }, 'delete-bag'),
    );
    return card;
  };

  async function render(): Promise<void> {
    const mine = ++rendering;
    if (host === undefined || !host.isConnected) return;
    const into = host;
    if (queue === undefined) {
      into.replaceChildren(el('h2', {}, t('title')), el('p', { role: 'alert' }, t('noStorage')));
      return;
    }
    const snap = await queue.snapshot();
    if (mine !== rendering || host !== into) return;
    for (const url of urls) URL.revokeObjectURL?.(url);
    urls = [];
    const parts: Node[] = [el('h2', {}, t('title'))];
    status.textContent = '';

    if (!queue.isAcknowledged()) {
      const card = el('section', { class: 'card notice', role: 'alertdialog', 'aria-label': t('noticeTitle') }, el('h3', {}, t('noticeTitle')), el('p', {}, t('noticeText')));
      card.append(
        button(t('noticeOk'), () => {
          deps.storage.setItem(NOTICE_KEY, '1');
          queue.acknowledge();
          void schedule();
        }, 'primary'),
      );
      parts.push(card);
      into.replaceChildren(...parts);
      return;
    }

    parts.push(el('p', { class: 'note storage-warning' }, t('storageWarning')));
    if (!deps.isOnline()) parts.push(el('p', { class: 'note', role: 'status' }, t('offline')));
    if (signedOut) parts.push(el('p', { role: 'alert' }, t('signInAgain')));

    if (snap.visit === undefined) {
      const kinds = el('div', { class: 'kinds', role: 'group', 'aria-label': t('pickKind') });
      for (const id of idsOf('shop_kinds')) {
        kinds.append(button(pick(SHOP_KIND_LABELS, id), () => start(id), 'primary kind'));
      }
      if (deps.position !== undefined && deps.nearby !== undefined) {
        status.textContent = finder.s === 'busy' ? t('findShopBusy') : finder.s === 'message' ? finder.text : '';
        parts.push(button(t('findShop'), findShop, 'find-shop', finder.s === 'busy'));
        if (finder.s === 'list') {
          const list = el('div', { class: 'suggestions', role: 'group', 'aria-label': t('suggestion') });
          for (const c of finder.items) list.append(suggestion(c));
          parts.push(el('p', { class: 'note' }, t('suggestion')), list, el('p', { class: 'note' }, t('findShopOr')));
        }
        if (finder.s === 'list' || (finder.s === 'message' && finder.looked)) parts.push(el('p', { class: 'note credit' }, t('credit')));
      }
      parts.push(el('h3', {}, t('pickKind')), kinds);
      into.replaceChildren(...parts);
      if (refocus) {
        refocus = false;
        into.querySelector<HTMLButtonElement>('.find-shop')?.focus();
      }
      return;
    }

    const open = snap.bags.find((b) => !b.bag.closed);
    const openFull = open !== undefined && open.photos.length >= MAX_PHOTOS_PER_BAG;
    const unsent = snap.counts.waiting + snap.counts.uploading + snap.counts.failed;
    parts.push(
      el('p', { class: 'counter', role: 'status' }, `${pick(SHOP_KIND_LABELS, snap.visit.shopKind)}: ${t('bags')} ${String(snap.counts.bags)}, ${t('photos')} ${String(snap.counts.photos)}`),
      el(
        'p',
        { class: 'note queue-counts' },
        unsent === 0
          ? t('none')
          : [`${pick(PHOTO_STATE_LABELS, 'waiting')} ${String(snap.counts.waiting)}`, `${pick(PHOTO_STATE_LABELS, 'uploading')} ${String(snap.counts.uploading)}`, `${pick(PHOTO_STATE_LABELS, 'failed')} ${String(snap.counts.failed)}`].join(', '),
      ),
    );
    if (snap.visit.personMarked > 0) parts.push(el('p', { class: 'note' }, `${t('removedPerson')} ${String(snap.visit.personMarked)}`));

    parts.push(
      button(t('capture'), () => {
        mode = 'photo';
        target = undefined;
        void releaseAngle().then(() => input.click());
      }, 'primary capture', open === undefined || openFull),
      el('p', { class: 'note reminder' }, t('noticeTitle')),
    );
    if (message !== '') parts.push(el('p', { role: 'alert' }, message));

    const held = angleFor === undefined ? undefined : snap.bags.flatMap((b) => b.photos).find((p) => p.id === angleFor && !p.ready);
    if (held !== undefined) {
      const chooser = el('section', { class: 'card angles', role: 'group', 'aria-label': t('anglePrompt') }, el('h3', {}, t('anglePrompt')));
      for (const id of contractIdsOf('angle')) {
        chooser.append(
          button(pick(ANGLE_LABELS, id), () => {
            angleFor = undefined;
            void queue.setAngle(held.id, id).then(schedule);
          }, 'angle'),
        );
      }
      chooser.append(
        button(t('angleSkip'), () => {
          angleFor = undefined;
          void queue.setAngle(held.id, undefined).then(schedule);
        }),
      );
      parts.push(chooser);
    }

    parts.push(
      button(open === undefined ? t('newBag') : t('nextBag'), () => {
        void releaseAngle().then(() => queue.newBag()).then(() => schedule());
      }, 'next-bag', open !== undefined && open.photos.length === 0 && open.bag.ean === undefined),
    );

    const cards = el('div', { class: 'bags' });
    snap.bags.forEach((view, i) => cards.append(bagCard(view, i)));
    parts.push(cards);
    parts.push(
      button(t('finishVisit'), () => {
        ask(t('finishAsk'), async () => {
          resetFinder();
          await queue.finishVisit();
        });
      }, 'finish'),
    );

    if (confirmFor !== undefined) {
      const pending = confirmFor;
      const panel = el('section', { class: 'card confirm', role: 'alertdialog', 'aria-label': pending.text }, el('p', {}, pending.text));
      panel.append(
        button(t('yes'), () => {
          confirmFor = undefined;
          void pending.yes().then(schedule);
        }, 'primary confirm-yes'),
        button(t('cancel'), () => {
          confirmFor = undefined;
          void render();
        }, 'confirm-no'),
      );
      parts.push(panel);
    }
    into.replaceChildren(...parts, input);
  }

  return {
    show(into: HTMLElement): void {
      resetFinder();
      host = el('div', { class: 'capture-view-body' });
      status.textContent = '';
      into.replaceChildren(el('div', { class: 'capture-view' }, status, host));
      void render();
      void schedule();
    },
    dispose(): void {
      resetFinder();
      if (timer !== undefined) deps.clearTimer(timer);
      timer = undefined;
      host = undefined;
      deps.events.removeEventListener('online', wake);
      deps.events.removeEventListener('online', online);
      deps.events.removeEventListener('offline', offline);
    },
  };
}
