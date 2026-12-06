// The CoffeeDB switch (M7-T74; ADR 0067 point 4 and the addendum of
// 2026-12-06). `COFFEEDB_SWITCH_PARAMETER` names the standard Parameter Store
// value `/cupmark/<stage>/coffeedb-enabled`, which the owner sets by hand; CDK
// never creates it (M7-T25).
//
// - On only when the value is exactly `on`. No parameter name, a name of
//   another form, a missing or unreadable parameter, or any other value: off.
// - Re-read at most every 60 seconds, so a change takes effect within a minute
//   without a deploy or an app update. Concurrent callers share one read.
// - Nothing is logged here, and the SDK error is dropped.
import { GetParameterCommand } from '@aws-sdk/client-ssm';
import type { SSMClient } from '@aws-sdk/client-ssm';

export const COFFEEDB_SWITCH_PARAMETER_ENV = 'COFFEEDB_SWITCH_PARAMETER';
/** How long a read value (or a failed read) is used before the parameter is read again. */
export const SWITCH_REFRESH_MS = 60_000;

/** Exactly the parameters of ADR 0067, so no other project's parameter can be named (CLAUDE.md, invariant 9). */
const PARAMETER_NAME = /^\/cupmark\/(?:dev|prod)\/coffeedb-enabled$/;

export interface CoffeeDbSwitchOptions {
  readonly parameterName: string | undefined;
  readonly client: Pick<SSMClient, 'send'>;
  /** Clock in milliseconds, for tests. */
  readonly now?: () => number;
}

/** A reader of the switch: true while lookups are on. */
export function coffeeDbSwitch(options: CoffeeDbSwitchOptions): () => Promise<boolean> {
  const now = options.now ?? Date.now;
  const name = options.parameterName;
  const usable = name !== undefined && PARAMETER_NAME.test(name);
  let current: { readonly on: boolean; readonly readAt: number } | undefined;
  let reading: Promise<boolean> | undefined;

  const read = async (parameterName: string): Promise<boolean> => {
    try {
      const result = await options.client.send(new GetParameterCommand({ Name: parameterName }));
      return result.Parameter?.Value === 'on';
    } catch {
      return false;
    }
  };

  return () => {
    if (!usable) return Promise.resolve(false);
    const at = now();
    if (current !== undefined && at - current.readAt < SWITCH_REFRESH_MS && at >= current.readAt) return Promise.resolve(current.on);
    reading ??= read(name).then((on) => {
      current = { on, readAt: at };
      reading = undefined;
      return on;
    });
    return reading;
  };
}
