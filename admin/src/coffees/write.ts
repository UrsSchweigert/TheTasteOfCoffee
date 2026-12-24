// One confirmed write of the Coffees screen, through the shared dry run and dialog, that tells the
// caller how it ended: a form needs to know whether to close, keep what was entered or reload.
import type { Applied, DryRun, WriteResult } from '../api.ts';
import { confirmedWrite, refusalText } from '../views/confirm.ts';

export type Outcome =
  | { readonly kind: 'applied'; readonly value: Applied }
  /** Refused with 409: a stale revision, a taken barcode, a CoffeeDB bean or a used confirmation. */
  | { readonly kind: 'conflict' }
  /** Cancelled, or refused for another reason (the dialog said which). */
  | { readonly kind: 'none' };

export interface Write {
  readonly title: string;
  readonly dryRun: () => Promise<WriteResult<DryRun>>;
  readonly apply: (confirmationId: string) => Promise<WriteResult<Applied>>;
  readonly describe: (dry: DryRun) => readonly string[];
  /** What a 409 means for this write. */
  readonly conflict: string;
  readonly onUnauthorized: () => void;
}

export async function write(dialogs: HTMLElement, request: Write): Promise<Outcome> {
  let outcome: Outcome = { kind: 'none' };
  const note = <T>(result: WriteResult<T>): WriteResult<T> => {
    if (result.kind === 'conflict') outcome = { kind: 'conflict' };
    return result;
  };
  await confirmedWrite(dialogs, {
    title: request.title,
    dryRun: async () => note(await request.dryRun()),
    apply: async (id) => {
      const result = note(await request.apply(id));
      if (result.kind === 'ok') outcome = { kind: 'applied', value: result.value };
      return result;
    },
    describe: request.describe,
    refusal: (result) => (result.kind === 'conflict' ? request.conflict : refusalText(result)),
    onApplied: () => undefined,
    onUnauthorized: request.onUnauthorized,
  });
  return outcome;
}
