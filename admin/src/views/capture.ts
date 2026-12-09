// The shop visit view (ADR 0088, M11-T12): pick a closed shop kind, then bag by bag one large
// capture button that opens the phone camera (a file input, no live stream). Photos are
// resized and queued in IndexedDB and upload one at a time. No control accepts typed text.
import { el } from '../dom.ts';
import { ANGLE_LABELS, PHOTO_STATE_LABELS, SHOP_KIND_LABELS, contractIdsOf, idsOf, pick } from '../labels.ts';
import { MAX_PHOTOS_PER_BAG } from '../capture/queue.ts';
import type { BagView, CaptureQueue } from '../capture/queue.ts';
import type { PhotoRecord } from '../capture/store.ts';
import { t } from '../capture/strings.ts';

export const NOTICE_KEY = 'cupmark.capture.notice';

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
  const offline = (): void => {
    void render();
  };
  deps.events.addEventListener('offline', offline);
  if (queue !== undefined) void queue.resume().then(schedule);

  input.addEventListener('change', () => {
    const file = input.files?.[0];
    input.value = '';
    if (file === undefined || queue === undefined) return;
    void (async () => {
      const result = await queue.addPhoto(file, target);
      target = undefined;
      message = result.kind === 'unreadable' ? t('unreadable') : result.kind === 'full' ? t('bagFull') : '';
      angleFor = result.kind === 'added' ? result.photoId : undefined;
      await render();
      void schedule();
    })();
  });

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
    card.append(
      button(t('addPhoto'), () => {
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
        kinds.append(
          button(pick(SHOP_KIND_LABELS, id), () => {
            void queue.startVisit(id).then(() => render());
          }, 'primary kind'),
        );
      }
      parts.push(el('h3', {}, t('pickKind')), kinds);
      into.replaceChildren(...parts);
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
      }, 'next-bag', open !== undefined && open.photos.length === 0),
    );

    const cards = el('div', { class: 'bags' });
    snap.bags.forEach((view, i) => cards.append(bagCard(view, i)));
    parts.push(cards);
    parts.push(
      button(t('finishVisit'), () => {
        ask(t('finishAsk'), async () => {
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
      host = el('div', { class: 'capture-view' });
      into.replaceChildren(host);
      void render();
      void schedule();
    },
    dispose(): void {
      if (timer !== undefined) deps.clearTimer(timer);
      timer = undefined;
      host = undefined;
      deps.events.removeEventListener('online', wake);
      deps.events.removeEventListener('offline', offline);
    },
  };
}
