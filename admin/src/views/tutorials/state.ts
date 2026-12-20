// The shared basics of the Tutorials view (ADR 0092 point 6, M19-T41): the view's state, the context the other modules take, the
// status line, the buttons and the pictures fetched through the operator route. No rendering of a screen and no write to the server.
import type { AdminApi, PublishDryRun, TutorialList, TutorialMethod, WithdrawDryRun } from '../../api.ts';
import type { Encoder } from '../../capture/images.ts';
import { el } from '../../dom.ts';
import { label, language } from '../../labels.ts';
import type { StepProblems } from '../../tutorials/rules.ts';
import { METHOD_TEXTS, tt } from '../../tutorials/strings.ts';
import type { Key } from '../../tutorials/strings.ts';

export interface TutorialsViewDeps {
  readonly api: AdminApi;
  readonly encode: Encoder;
  /** Makes an address for a picture; undefined when the browser cannot. */
  readonly objectUrl: (blob: Blob) => string | undefined;
  readonly revokeUrl: (url: string) => void;
  readonly onUnauthorized: () => void;
}

export interface TutorialsView {
  show(into: HTMLElement): void;
  dispose(): void;
}

export type Route = { readonly kind: 'list' } | { readonly kind: 'method'; readonly id: string };
export type Lang = 'en' | 'de';
export interface Typed {
  en: string;
  de: string;
}

export interface State {
  host: HTMLElement | undefined;
  route: Route;
  list: TutorialList | undefined;
  method: TutorialMethod | undefined;
  // What the operator typed and has not saved, by step id. Survives a redraw (a photo change, for example).
  typed: Map<string, Typed>;
  // Reasons the server gave for the last refused save, by step id; cleared when the step is typed in again.
  refusals: Map<string, StepProblems>;
  previewLang: Lang;
  busy: boolean;
  confirming: { readonly dry: PublishDryRun; readonly revision: number } | undefined;
  discarding: boolean;
  // The withdrawal the operator is asked to confirm: the published picture, its dry run and the revision it was made for.
  withdrawing: { readonly photoId: string; readonly dry: WithdrawDryRun; readonly revision: number } | undefined;
  stale: boolean;
  load: number;
  readonly urls: Map<string, string>;
  readonly pending: Map<string, Promise<string | undefined>>;
  readonly status: HTMLElement;
}

/** The screens the actions draw again. */
export interface Render {
  drawList(): void;
  drawMethod(): void;
  syncButtons(): void;
}

/** What a button or a field does; drawn screens call these, and they call `render`. */
export interface Actions {
  openList(): Promise<void>;
  openMethod(id: string, keepTyped?: boolean): Promise<void>;
  upload(file: Blob, stepId: string | undefined): Promise<void>;
  removePhoto(stepId: string | undefined): Promise<void>;
  saveDraft(): Promise<void>;
  discardDraft(): Promise<void>;
  startPublish(): Promise<void>;
  confirmPublish(): Promise<void>;
  startWithdraw(photoId: string): Promise<void>;
  confirmWithdraw(): Promise<void>;
}

export interface Ctx {
  readonly deps: TutorialsViewDeps;
  readonly s: State;
  readonly render: Render;
  readonly actions: Actions;
  /** The one typed control of the page, made in views/tutorials.ts only (the guard of built-page.test.ts names that file). */
  readonly textArea: (id: string, lang: Lang) => HTMLTextAreaElement;
}

export function newState(): State {
  return {
    host: undefined,
    route: { kind: 'list' },
    list: undefined,
    method: undefined,
    typed: new Map(),
    refusals: new Map(),
    previewLang: language(),
    busy: false,
    confirming: undefined,
    discarding: false,
    withdrawing: undefined,
    stale: false,
    load: 0,
    urls: new Map(),
    pending: new Map(),
    status: el('p', { class: 'note', role: 'status' }),
  };
}

export const methodName = (id: string): string => METHOD_TEXTS[id]?.[language()] ?? label(id);

export function problemKey(kind: 'forbidden' | 'limited' | 'other'): Key {
  return kind === 'forbidden' ? 'forbidden' : kind === 'limited' ? 'limited' : 'loadError';
}

export function say(ctx: Ctx, text: string, alert = false): void {
  const { status } = ctx.s;
  status.setAttribute('role', alert ? 'alert' : 'status');
  status.textContent = text;
}

/** True (after telling the page to sign in again) for an answer that says the token is no longer good. */
export function unauthorized(ctx: Ctx, kind: string): boolean {
  if (kind !== 'unauthorized') return false;
  ctx.deps.onUnauthorized();
  return true;
}

export function button(key: Key, onClick: () => void, extra = '', disabled = false): HTMLButtonElement {
  const b = el('button', { type: 'button', class: `button${extra === '' ? '' : ` ${extra}`}` }, tt(key));
  b.disabled = disabled;
  b.addEventListener('click', onClick);
  return b;
}

export function releasePictures(ctx: Ctx): void {
  for (const url of ctx.s.urls.values()) ctx.deps.revokeUrl(url);
  ctx.s.urls.clear();
  ctx.s.pending.clear();
}

/** The address of a stored picture (draft or published), fetched once through the operator route. */
function pictureUrl(ctx: Ctx, photoId: string): Promise<string | undefined> {
  const { urls, pending } = ctx.s;
  const known = urls.get(photoId);
  if (known !== undefined) return Promise.resolve(known);
  let inFlight = pending.get(photoId);
  if (inFlight === undefined) {
    inFlight = ctx.deps.api.photo(photoId).then((result) => {
      if (unauthorized(ctx, result.kind) || result.kind !== 'ok') return undefined;
      const url = ctx.deps.objectUrl(result.value);
      if (url !== undefined) urls.set(photoId, url);
      return url;
    });
    pending.set(photoId, inFlight);
    void inFlight.then(() => pending.delete(photoId));
  }
  return inFlight;
}

/** A picture element that fills in when the stored picture arrives, or says it could not be loaded. */
export function picture(ctx: Ctx, photoId: string, alt: string, cls: string): HTMLElement {
  const holder = el('figure', { class: cls, 'data-photo': photoId });
  const ready = ctx.s.urls.get(photoId);
  if (ready !== undefined) {
    holder.append(el('img', { class: 'thumb tutorial-picture', src: ready, alt }));
    return holder;
  }
  const note = el('figcaption', { class: 'note' }, tt('loading'));
  holder.append(note);
  void pictureUrl(ctx, photoId).then((url) => {
    if (url === undefined) {
      note.textContent = tt('photoLoadError');
      return;
    }
    const img = el('img', { class: 'thumb tutorial-picture', src: url, alt });
    holder.replaceChildren(img);
  });
  return holder;
}
