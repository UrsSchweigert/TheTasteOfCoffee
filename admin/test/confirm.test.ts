import { beforeEach, describe, expect, it } from 'vitest';
import type { Applied, DryRun, WriteResult } from '../src/api.ts';
import { confirmedWrite } from '../src/views/confirm.ts';
import { settle } from './helpers.ts';

const DRY: DryRun = { confirmation_id: '01HZX3K9Q7M2N4P5R6S8T0V1WX', expires_at: '2026-12-09T12:10:00Z', effect: { items_affected: 2, from_value: 3, to_value: 4 } };
const APPLIED: Applied = { audit_id: '01HZX3K9Q7M2N4P5R6S8T0V1WY' };

interface Run {
  host: HTMLElement;
  sent: string[];
  applied: number;
  unauthorized: number;
  done: Promise<void>;
  opener: HTMLButtonElement;
}

function start(dry: WriteResult<DryRun>, apply: WriteResult<Applied> = { kind: 'ok', value: APPLIED }): Run {
  document.body.replaceChildren();
  const host = document.createElement('div');
  document.body.append(host);
  const opener = document.createElement('button');
  document.body.append(opener);
  opener.focus();
  const run: Run = { host, sent: [], applied: 0, unauthorized: 0, done: Promise.resolve(), opener };
  run.done = confirmedWrite(host, {
    title: 'Change the thing',
    dryRun: () => {
      run.sent.push('dry');
      return Promise.resolve(dry);
    },
    apply: (id) => {
      run.sent.push(`apply ${id}`);
      return Promise.resolve(apply);
    },
    describe: (d) => [`Items affected: ${String(d.effect.items_affected)}`],
    onApplied: () => {
      run.applied += 1;
    },
    onUnauthorized: () => {
      run.unauthorized += 1;
    },
  });
  return run;
}
const button = (run: Run, text: string): HTMLButtonElement | undefined => [...run.host.querySelectorAll('button')].find((b) => b.textContent === text);

beforeEach(() => document.body.replaceChildren());

describe('the shared confirm flow', () => {
  it('runs the dry run, shows its effect in a dialog and sends nothing else yet', async () => {
    const run = start({ kind: 'ok', value: DRY });
    await settle();
    expect(run.sent).toEqual(['dry']);
    const dialog = run.host.querySelector('[role="dialog"]');
    expect(dialog?.getAttribute('aria-modal')).toBe('true');
    expect(dialog?.textContent).toContain('Change the thing');
    expect(dialog?.textContent).toContain('Items affected: 2');
    expect(button(run, 'Confirm')).toBeDefined();
  });

  it('sends the real write with the confirmation id only after Confirm, then reloads on Close', async () => {
    const run = start({ kind: 'ok', value: DRY });
    await settle();
    button(run, 'Confirm')?.click();
    await settle();
    expect(run.sent).toEqual(['dry', `apply ${DRY.confirmation_id}`]);
    expect(run.host.textContent).toContain('written to the audit log');
    expect(run.applied).toBe(0);
    button(run, 'Close')?.click();
    await run.done;
    expect(run.applied).toBe(1);
    expect(run.host.querySelector('[role="dialog"]')).toBeNull();
  });

  it('Cancel after the dry run sends no write', async () => {
    const run = start({ kind: 'ok', value: DRY });
    await settle();
    button(run, 'Cancel')?.click();
    await run.done;
    expect(run.sent).toEqual(['dry']);
    expect(run.applied).toBe(0);
    expect(run.host.querySelector('[role="dialog"]')).toBeNull();
  });

  it('says in plain words that a stale or replayed confirmation (409) changed nothing', async () => {
    const run = start({ kind: 'ok', value: DRY }, { kind: 'conflict' });
    await settle();
    button(run, 'Confirm')?.click();
    await settle();
    expect(run.host.querySelector('[role="alert"]')?.textContent).toContain('already used');
    expect(run.host.querySelector('[role="alert"]')?.textContent).toContain('Nothing was changed');
    button(run, 'Close')?.click();
    await run.done;
    expect(run.applied).toBe(1);
  });

  it('says a refused body (400) changed nothing, also from the dry run, and never offers Confirm then', async () => {
    const atDry = start({ kind: 'bad' });
    await settle();
    expect(atDry.host.querySelector('[role="alert"]')?.textContent).toContain('outside its range, or it would change nothing');
    expect(button(atDry, 'Confirm')).toBeUndefined();
    expect(atDry.sent).toEqual(['dry']);
    const atApply = start({ kind: 'ok', value: DRY }, { kind: 'bad' });
    await settle();
    button(atApply, 'Confirm')?.click();
    await settle();
    expect(atApply.host.querySelector('[role="alert"]')?.textContent).toContain('outside its range');
  });

  it('closes the dialog and reports an ended session on 401', async () => {
    const run = start({ kind: 'unauthorized' });
    await run.done;
    expect(run.unauthorized).toBe(1);
    expect(run.host.querySelector('[role="dialog"]')).toBeNull();
  });

  it('cannot send twice: Confirm and Cancel are off while the write is saving', async () => {
    const run = start({ kind: 'ok', value: DRY });
    await settle();
    const confirm = button(run, 'Confirm');
    confirm?.click();
    expect(confirm?.disabled).toBe(true);
    expect(button(run, 'Cancel')?.disabled).toBe(true);
    confirm?.click();
    await settle();
    expect(run.sent.filter((s) => s.startsWith('apply'))).toHaveLength(1);
  });

  it('shows the same plain words for a 409 whatever its body or cause', async () => {
    // The page reads the status only, so a replay, an expiry and a stale answer read alike.
    const { run: first } = { run: start({ kind: 'ok', value: DRY }, { kind: 'conflict' }) };
    await settle();
    button(first, 'Confirm')?.click();
    await settle();
    const text = first.host.querySelector('[role="alert"]')?.textContent;
    const second = start({ kind: 'ok', value: { ...DRY, effect: { items_affected: 9 } } }, { kind: 'conflict' });
    await settle();
    button(second, 'Confirm')?.click();
    await settle();
    expect(second.host.querySelector('[role="alert"]')?.textContent).toBe(text);
  });
});

describe('focus and the keyboard', () => {
  const escape = (run: Run): void => {
    run.host.querySelector('[role="dialog"]')?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  };

  it('moves focus to the first button on open and to Confirm when the dry run is shown', async () => {
    const run = start({ kind: 'ok', value: DRY });
    expect(document.activeElement?.textContent).toBe('Cancel');
    await settle();
    expect(document.activeElement?.textContent).toBe('Confirm');
  });

  it('Escape is Cancel: it sends nothing and returns focus to the opener', async () => {
    const run = start({ kind: 'ok', value: DRY });
    await settle();
    escape(run);
    await run.done;
    expect(run.sent).toEqual(['dry']);
    expect(run.host.querySelector('[role="dialog"]')).toBeNull();
    expect(document.activeElement).toBe(run.opener);
  });

  it('Escape does nothing while the write is being saved, and closes the result like Close', async () => {
    let release: (value: WriteResult<Applied>) => void = () => undefined;
    document.body.replaceChildren();
    const host = document.createElement('div');
    document.body.append(host);
    const done = confirmedWrite(host, {
      title: 'Slow',
      dryRun: () => Promise.resolve({ kind: 'ok', value: DRY }),
      apply: () => new Promise((resolve) => (release = resolve)),
      describe: () => [],
      onApplied: () => undefined,
      onUnauthorized: () => undefined,
    });
    await settle();
    host.querySelector<HTMLButtonElement>('.dialog-actions button')?.click();
    await settle();
    host.querySelector('[role="dialog"]')?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    expect(host.querySelector('[role="dialog"]')).not.toBeNull();
    release({ kind: 'ok', value: APPLIED });
    await settle();
    expect(document.activeElement?.textContent).toBe('Close');
    host.querySelector('[role="dialog"]')?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    await done;
    expect(host.querySelector('[role="dialog"]')).toBeNull();
  });

  it('returns focus to the opener after Close', async () => {
    const run = start({ kind: 'bad' });
    await settle();
    expect(document.activeElement?.textContent).toBe('Close');
    button(run, 'Close')?.click();
    await run.done;
    expect(document.activeElement).toBe(run.opener);
  });
});
