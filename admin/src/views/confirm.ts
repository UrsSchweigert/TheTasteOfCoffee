// The shared confirm flow of every operator write (ADR 0048): the dry run first, its effect in
// plain words, then a dialog that asks for confirmation, then the real write with the
// confirmation id the dry run returned. Cancel sends nothing. A refused confirmation (409:
// replayed, expired, or the state moved since the dry run) and a refused body (400: outside its
// list or range, or a change that changes nothing) are shown in plain words. The dialog is a
// plain element (role dialog), a full-width sheet on a phone with 44 px buttons.
import type { Applied, DryRun, WriteResult } from '../api.ts';
import { el } from '../dom.ts';

export interface ConfirmFlow {
  /** What the dialog is about, one short line (`Change Daily cap to 5`). */
  readonly title: string;
  /** Calls the dry-run route. */
  readonly dryRun: () => Promise<WriteResult<DryRun>>;
  /** Calls the real route with the confirmation id of the dry run. */
  readonly apply: (confirmationId: string) => Promise<WriteResult<Applied>>;
  /** The effect of the dry run as plain lines (numbers and labels from ids). */
  readonly describe: (dry: DryRun) => readonly string[];
  /** Called when the dialog closes after a write was attempted, so the view can reload. */
  readonly onApplied: () => void;
  /** Called when the token is no longer accepted. */
  readonly onUnauthorized: () => void;
  /** Words for a refused dry run or write where the general ones would mislead. */
  readonly refusal?: (result: Exclude<WriteResult<unknown>, { kind: 'ok' }>) => string;
}

/** Plain words for a write answer that is not `ok`. */
export function refusalText(result: Exclude<WriteResult<unknown>, { kind: 'ok' }>): string {
  switch (result.kind) {
    case 'conflict':
      return 'This confirmation was already used, has run out (after 10 minutes) or the data changed since the check. Nothing was changed. Close this and check again.';
    case 'bad':
      return 'The server refused this change: a value is outside its range, or it would change nothing. Nothing was changed.';
    case 'forbidden':
      return 'This account may not make this change. Nothing was changed.';
    case 'limited':
      return 'Too many requests. Try again in a moment. Nothing was changed.';
    case 'notfound':
      return 'This item no longer exists. Nothing was changed.';
    case 'unauthorized':
      return 'Your session ended.';
    default:
      return 'The change could not be made. Try again. Nothing was changed.';
  }
}

/**
 * Runs one confirmed write. Opens the dialog at once ("Checking"), shows the dry run, and sends the
 * real write only when the operator taps Confirm. Resolves when the dialog is closed.
 */
export async function confirmedWrite(host: HTMLElement, flow: ConfirmFlow): Promise<void> {
  const body = el('div', { class: 'dialog-body' });
  const actions = el('div', { class: 'dialog-actions' });
  const dialog = el('div', { class: 'dialog', role: 'dialog', 'aria-modal': 'true', 'aria-label': flow.title }, el('h3', {}, flow.title), body, actions);
  const backdrop = el('div', { class: 'dialog-backdrop' }, dialog);
  // Focus: the first button on open, back to the element that opened the dialog on close.
  const opener = document.activeElement instanceof HTMLElement ? document.activeElement : undefined;
  host.append(backdrop);

  let closeIt: () => void = () => undefined;
  const closed = new Promise<void>((resolve) => {
    closeIt = () => {
      backdrop.remove();
      if (opener?.isConnected === true) opener.focus();
      resolve();
    };
  });
  /** What Escape does now: Cancel before the write, Close after it, nothing while it is being saved. */
  let onEscape: (() => void) | undefined = closeIt;
  backdrop.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape') return;
    event.preventDefault();
    onEscape?.();
  });
  const focusFirst = (): void => {
    actions.querySelector('button')?.focus();
  };
  const button = (text: string, primary: boolean, onClick: () => void): HTMLButtonElement => {
    const b = el('button', { type: 'button', class: primary ? 'button primary' : 'button' }, text);
    b.addEventListener('click', onClick);
    return b;
  };
  const say = (text: string, alert: boolean): void => {
    body.replaceChildren(el('p', { role: alert ? 'alert' : 'status' }, text));
  };
  const finish = (text: string, alert: boolean, after?: () => void): void => {
    say(text, alert);
    const close = (): void => {
      closeIt();
      after?.();
    };
    onEscape = close;
    actions.replaceChildren(button('Close', true, close));
    focusFirst();
  };
  const cancel = button('Cancel', false, closeIt);
  say('Checking', false);
  actions.replaceChildren(cancel);
  focusFirst();

  const dry = await flow.dryRun();
  if (!backdrop.isConnected) return closed;
  if (dry.kind === 'unauthorized') {
    closeIt();
    flow.onUnauthorized();
    return closed;
  }
  if (dry.kind !== 'ok') {
    finish((flow.refusal ?? refusalText)(dry), true);
    return closed;
  }

  const list = el('ul', { class: 'effect' });
  for (const line of flow.describe(dry.value)) list.append(el('li', {}, line));
  body.replaceChildren(el('p', {}, 'This is what the change would do. Nothing has changed yet.'), list);
  const confirm = button('Confirm', true, () => {
    confirm.disabled = true;
    cancel.disabled = true;
    say('Saving', false);
    onEscape = undefined;
    void flow.apply(dry.value.confirmation_id).then((result) => {
      if (result.kind === 'unauthorized') {
        closeIt();
        flow.onUnauthorized();
      } else if (result.kind === 'ok') finish('Done. The change is saved and written to the audit log.', false, flow.onApplied);
      else finish((flow.refusal ?? refusalText)(result), true, flow.onApplied);
    });
  });
  actions.replaceChildren(confirm, cancel);
  focusFirst();
  return closed;
}
