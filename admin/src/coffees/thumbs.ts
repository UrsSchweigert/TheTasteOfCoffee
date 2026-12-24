// The thumbnails of the Coffees table (ADR 0118 point 11): a picture is fetched only for a row on
// screen, at most four at a time (GET /admin/photos/{photo_id}). Without one, or until it has
// arrived, the placeholder stays.
import type { AdminApi } from '../api.ts';
import { el } from '../dom.ts';

export const MAX_LOADING = 4;

export interface ThumbEnv {
  readonly objectUrl: (blob: Blob) => string | undefined;
  readonly revokeUrl: (url: string) => void;
}

export interface Thumbs {
  /** The box of one row's picture; it loads when it comes on screen. */
  readonly box: (photoId: string | undefined) => HTMLElement;
  /** Forgets the rows (before they are drawn again); loaded pictures are kept. */
  readonly reset: () => void;
  readonly dispose: () => void;
}

export function createThumbs(api: AdminApi, env: ThumbEnv, onUnauthorized: () => void): Thumbs {
  const urls = new Map<string, string>();
  const ids = new Map<Element, string>();
  const visible = new Set<Element>();
  const loading = new Set<string>();
  const failed = new Set<string>();
  let queue: string[] = [];
  let disposed = false;

  const show = (box: Element, url: string): void => {
    box.replaceChildren(el('img', { src: url, alt: '', class: 'coffee-thumb' }));
  };
  const wanted = (photoId: string): boolean => [...visible].some((box) => ids.get(box) === photoId);
  const next = (): void => {
    while (!disposed && loading.size < MAX_LOADING) {
      const photoId = queue.shift();
      if (photoId === undefined) return;
      // A row that left the screen before its turn is not loaded.
      if (urls.has(photoId) || loading.has(photoId) || !wanted(photoId)) continue;
      loading.add(photoId);
      void api.photo(photoId).then((result) => {
        loading.delete(photoId);
        if (disposed) return;
        if (result.kind === 'unauthorized') {
          onUnauthorized();
          return;
        }
        const url = result.kind === 'ok' ? env.objectUrl(result.value) : undefined;
        if (url === undefined) failed.add(photoId);
        else {
          urls.set(photoId, url);
          for (const [box, id] of ids) if (id === photoId) show(box, url);
        }
        next();
      });
    }
  };
  const seen = (entries: readonly IntersectionObserverEntry[]): void => {
    for (const entry of entries) {
      const photoId = ids.get(entry.target);
      if (photoId === undefined) continue;
      if (!entry.isIntersecting) visible.delete(entry.target);
      else {
        visible.add(entry.target);
        if (!urls.has(photoId) && !failed.has(photoId)) queue.push(photoId);
      }
    }
    next();
  };
  // A browser without the observer counts every row as on screen; the limit of four still holds.
  const observer: Pick<IntersectionObserver, 'observe' | 'disconnect'> =
    typeof IntersectionObserver === 'function'
      ? new IntersectionObserver(seen)
      : {
          observe: (target) => {
            queueMicrotask(() => {
              seen([{ target, isIntersecting: true } as IntersectionObserverEntry]);
            });
          },
          disconnect: () => undefined,
        };

  return {
    box: (photoId) => {
      const box = el('span', {}, el('span', { class: 'coffee-placeholder' }, 'No picture'));
      if (photoId === undefined) return box;
      ids.set(box, photoId);
      const url = urls.get(photoId);
      if (url !== undefined) show(box, url);
      else {
        box.firstElementChild?.replaceChildren('Picture');
        observer.observe(box);
      }
      return box;
    },
    reset: () => {
      observer.disconnect();
      ids.clear();
      visible.clear();
      failed.clear();
      queue = [];
    },
    dispose: () => {
      disposed = true;
      observer.disconnect();
      for (const url of urls.values()) env.revokeUrl(url);
      urls.clear();
    },
  };
}
