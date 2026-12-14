// What the operator's clicks do on the Tutorials view: open the list or a method, upload and remove a photo, save, discard,
// publish (after a dry run and a confirmation) and withdraw a published picture (M10-T19, M10-T20, M10-T26a). Every write sets
// `busy` first, ends in a redraw, and tells the page to sign in again on a 401. Closed choices only.
import type { TutorialMethod, WriteResult } from '../../api.ts';
import { prepareTutorialPhoto } from '../../tutorials/photo.ts';
import { publishProblems, revisionOf } from '../../tutorials/model.ts';
import { tt } from '../../tutorials/strings.ts';
import { problemKey, say, unauthorized } from './state.ts';
import type { Actions, Ctx } from './state.ts';
import { unsavedSteps } from './sync.ts';

/** What a failed write says; true when the write is over (a stale draft, a sign-in). */
function writeFailed(ctx: Ctx, result: Exclude<WriteResult<unknown>, { readonly kind: 'ok' }>): boolean {
  if (unauthorized(ctx, result.kind)) return true;
  if (result.kind === 'conflict') {
    ctx.s.stale = true;
    say(ctx, tt('stale'), true);
    return true;
  }
  return false;
}

/** Draws the method again after a write, if the operator is still on it. */
function redraw(ctx: Ctx): void {
  if (ctx.s.route.kind === 'method' && ctx.s.method !== undefined) ctx.render.drawMethod();
}

/** The answer of a read that did not come back `ok`: signed out, or the words of the failure. */
function readFailed(ctx: Ctx, kind: string): void {
  if (unauthorized(ctx, kind)) return;
  say(ctx, tt(problemKey(kind === 'forbidden' ? 'forbidden' : kind === 'limited' ? 'limited' : 'other')), true);
}

async function openList(ctx: Ctx): Promise<void> {
  const { s } = ctx;
  const mine = ++s.load;
  s.route = { kind: 'list' };
  s.method = undefined;
  say(ctx, tt('loading'));
  const result = await ctx.deps.api.tutorials();
  if (mine !== s.load) return;
  if (unauthorized(ctx, result.kind)) return;
  if (result.kind !== 'ok') {
    readFailed(ctx, result.kind);
    s.host?.replaceChildren();
    return;
  }
  say(ctx, '');
  s.list = result.value;
  ctx.render.drawList();
}

async function openMethod(ctx: Ctx, id: string, keepTyped = false): Promise<void> {
  const { s } = ctx;
  const mine = ++s.load;
  s.route = { kind: 'method', id };
  if (!keepTyped) {
    s.typed = new Map();
    s.refusals = new Map();
  }
  s.confirming = undefined;
  s.discarding = false;
  s.withdrawing = undefined;
  s.stale = false;
  say(ctx, tt('loading'));
  const result = await ctx.deps.api.tutorial(id);
  if (mine !== s.load) return;
  if (unauthorized(ctx, result.kind)) return;
  if (result.kind !== 'ok') {
    readFailed(ctx, result.kind);
    return;
  }
  say(ctx, '');
  s.method = result.value;
  ctx.render.drawMethod();
}

async function upload(ctx: Ctx, file: Blob, stepId: string | undefined): Promise<void> {
  const { s } = ctx;
  const { api } = ctx.deps;
  const m = s.method;
  if (m === undefined || s.busy) return;
  s.busy = true;
  ctx.render.syncButtons();
  say(ctx, tt('photoWorking'));
  try {
    const prepared = await prepareTutorialPhoto(file, ctx.deps.encode);
    if (prepared === undefined) return say(ctx, tt('photoUnreadable'), true);
    const target = await api.createTutorialPhotoTarget(m.method_id, stepId);
    if (unauthorized(ctx, target.kind)) return;
    if (target.kind !== 'ok') return say(ctx, tt('photoTarget'), true);
    if (!(await api.uploadToTarget(target.value, prepared))) return say(ctx, tt('photoUpload'), true);
    const done = await api.completeTutorialPhoto(m.method_id, target.value.photo_id);
    if (unauthorized(ctx, done.kind)) return;
    if (done.kind !== 'ok') return say(ctx, tt('photoComplete'), true);
    s.method = done.value;
    say(ctx, tt('photoDone'));
  } finally {
    s.busy = false;
    redraw(ctx);
  }
}

async function removePhoto(ctx: Ctx, stepId: string | undefined): Promise<void> {
  const { s } = ctx;
  const { api } = ctx.deps;
  const m = s.method;
  if (m === undefined || s.busy) return;
  s.busy = true;
  ctx.render.syncButtons();
  try {
    const result = await (stepId === undefined ? api.removeTutorialHeroPhoto(m.method_id) : api.removeTutorialStepPhoto(m.method_id, stepId));
    if (unauthorized(ctx, result.kind)) return;
    if (result.kind !== 'ok') return say(ctx, tt('photoRemoveError'), true);
    s.method = result.value;
    say(ctx, tt('photoRemoved'));
  } finally {
    s.busy = false;
    redraw(ctx);
  }
}

async function saveDraft(ctx: Ctx): Promise<void> {
  const { s } = ctx;
  let m = s.method;
  if (m === undefined || s.busy) return;
  s.busy = true;
  ctx.render.syncButtons();
  say(ctx, tt('saving'));
  try {
    for (const stepId of unsavedSteps(ctx, m)) {
      const t = s.typed.get(stepId);
      if (t === undefined) continue;
      const result: WriteResult<TutorialMethod> = await ctx.deps.api.saveTutorialStep(m.method_id, stepId, revisionOf(m), t.en, t.de);
      if (result.kind === 'ok') {
        m = result.value;
        s.method = m;
        s.typed.delete(stepId);
        s.refusals.delete(stepId);
        continue;
      }
      if (result.kind === 'refused') {
        s.refusals.set(stepId, result.value);
        say(ctx, tt('textsRefused', { a: m.seed.findIndex((x) => x.step_id === stepId) + 1 }), true);
        return;
      }
      if (writeFailed(ctx, result)) return;
      say(ctx, tt('saveError'), true);
      return;
    }
    say(ctx, tt('saved'));
  } finally {
    s.busy = false;
    redraw(ctx);
  }
}

async function discardDraft(ctx: Ctx): Promise<void> {
  const { s } = ctx;
  const m = s.method;
  if (m === undefined || s.busy) return;
  s.busy = true;
  s.discarding = false;
  try {
    const result = await ctx.deps.api.discardTutorialDraft(m.method_id);
    if (result.kind !== 'ok') {
      if (!writeFailed(ctx, result)) say(ctx, tt('saveError'), true);
      return;
    }
    s.method = result.value;
    s.typed = new Map();
    s.refusals = new Map();
    say(ctx, tt('discarded'));
  } finally {
    s.busy = false;
    redraw(ctx);
  }
}

async function startPublish(ctx: Ctx): Promise<void> {
  const { s } = ctx;
  const m = s.method;
  if (m === undefined || s.busy || publishProblems(m).length > 0 || unsavedSteps(ctx, m).length > 0) return;
  s.withdrawing = undefined;
  s.busy = true;
  ctx.render.syncButtons();
  say(ctx, tt('publishChecking'));
  try {
    const revision = revisionOf(m);
    const dry = await ctx.deps.api.publishTutorialDryRun(m.method_id, revision);
    if (dry.kind !== 'ok') {
      // A 409 here is the server's rule (nothing to publish, the shipped text in one language only, ...), not a stale method.
      if (dry.kind === 'conflict') say(ctx, tt('publishRefused'), true);
      else if (!writeFailed(ctx, dry)) say(ctx, tt('saveError'), true);
      return;
    }
    say(ctx, '');
    s.confirming = { dry: dry.value, revision };
  } finally {
    s.busy = false;
    redraw(ctx);
  }
}

/** After a confirmed write: the method is read again, so the page shows what the server holds. */
async function readAgain(ctx: Ctx, methodId: string): Promise<void> {
  const fresh = await ctx.deps.api.tutorial(methodId);
  if (fresh.kind === 'ok') ctx.s.method = fresh.value;
  else unauthorized(ctx, fresh.kind);
}

async function confirmPublish(ctx: Ctx): Promise<void> {
  const { s } = ctx;
  const m = s.method;
  const pendingConfirm = s.confirming;
  if (m === undefined || pendingConfirm === undefined || s.busy) return;
  s.busy = true;
  s.confirming = undefined;
  try {
    const result = await ctx.deps.api.publishTutorial(m.method_id, pendingConfirm.revision, pendingConfirm.dry.confirmation_id);
    if (result.kind === 'ok') {
      say(ctx, tt('published'));
      await readAgain(ctx, m.method_id);
      return;
    }
    if (unauthorized(ctx, result.kind)) return;
    say(ctx, result.kind === 'conflict' ? tt('publishRefused') : tt('saveError'), true);
  } finally {
    s.busy = false;
    redraw(ctx);
  }
}

async function startWithdraw(ctx: Ctx, photoId: string): Promise<void> {
  const { s } = ctx;
  const m = s.method;
  if (m === undefined || s.busy) return;
  s.busy = true;
  s.confirming = undefined;
  s.discarding = false;
  ctx.render.syncButtons();
  say(ctx, tt('withdrawChecking'));
  try {
    const revision = revisionOf(m);
    const dry = await ctx.deps.api.withdrawTutorialPictureDryRun(m.method_id, photoId, revision);
    if (dry.kind === 'ok') {
      say(ctx, '');
      s.withdrawing = { photoId, dry: dry.value, revision };
      return;
    }
    if (unauthorized(ctx, dry.kind)) return;
    if (dry.kind === 'notfound') say(ctx, tt('withdrawGone'), true);
    else if (!writeFailed(ctx, dry)) say(ctx, tt('withdrawError'), true);
  } finally {
    s.busy = false;
    redraw(ctx);
  }
}

async function confirmWithdraw(ctx: Ctx): Promise<void> {
  const { s } = ctx;
  const m = s.method;
  const pendingWithdraw = s.withdrawing;
  if (m === undefined || pendingWithdraw === undefined || s.busy) return;
  s.busy = true;
  s.withdrawing = undefined;
  try {
    const result = await ctx.deps.api.withdrawTutorialPicture(m.method_id, pendingWithdraw.photoId, pendingWithdraw.revision, pendingWithdraw.dry.confirmation_id);
    if (result.kind === 'ok') {
      say(ctx, tt('withdrawn'));
      await readAgain(ctx, m.method_id);
      return;
    }
    if (unauthorized(ctx, result.kind)) return;
    if (result.kind === 'notfound') say(ctx, tt('withdrawGone'), true);
    else if (!writeFailed(ctx, result)) say(ctx, tt('withdrawError'), true);
  } finally {
    s.busy = false;
    redraw(ctx);
  }
}

/** The actions of one view, bound to its context. */
export function createActions(ctx: () => Ctx): Actions {
  return {
    openList: () => openList(ctx()),
    openMethod: (id, keepTyped) => openMethod(ctx(), id, keepTyped),
    upload: (file, stepId) => upload(ctx(), file, stepId),
    removePhoto: (stepId) => removePhoto(ctx(), stepId),
    saveDraft: () => saveDraft(ctx()),
    discardDraft: () => discardDraft(ctx()),
    startPublish: () => startPublish(ctx()),
    confirmPublish: () => confirmPublish(ctx()),
    startWithdraw: (photoId) => startWithdraw(ctx(), photoId),
    confirmWithdraw: () => confirmWithdraw(ctx()),
  };
}
