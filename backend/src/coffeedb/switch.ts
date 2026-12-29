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

//
// The pictures switch (M7-T93; ADR 0072 addendum of 2026-12-07) is the same
// reader on `/cupmark/<stage>/pictures-enabled`, named by
// PICTURES_SWITCH_PARAMETER: off by default (no parameter, no value `on`), and
// it turns off only the pictures (the field `image_id` and the route).
//
// The descriptions switch (M7-T116; ADR 0076) is the same reader on
// `/cupmark/<stage>/descriptions-enabled`, named by
// DESCRIPTIONS_SWITCH_PARAMETER: off by default, and it turns off only the
// roaster's description (not asked for and not served, also from the cache).
// It is the take-down path.

export const COFFEEDB_SWITCH_PARAMETER_ENV = 'COFFEEDB_SWITCH_PARAMETER';
export const PICTURES_SWITCH_PARAMETER_ENV = 'PICTURES_SWITCH_PARAMETER';
export const DESCRIPTIONS_SWITCH_PARAMETER_ENV = 'DESCRIPTIONS_SWITCH_PARAMETER';
/** "New today" (M7-T100; ADR 0073 point 4): `/cupmark/<stage>/coffeedb-daily-enabled`, on only when exactly `on`; works only together with the lookup switch. */
export const COFFEEDB_DAILY_SWITCH_PARAMETER_ENV = 'COFFEEDB_DAILY_SWITCH_PARAMETER';
/** The tutorials switch (M10-T15; ADR 0092 point 9): `/cupmark/<stage>/tutorials-enabled`, on only when exactly `on`. Off: GET /tutorials answers `available: false`. */
export const TUTORIALS_SWITCH_PARAMETER_ENV = 'TUTORIALS_SWITCH_PARAMETER';
/** The AI coach's kill switch (M15-T6; ADR 0078 point 12): `/cupmark/<stage>/coach-enabled`, on only when exactly `on`. Off: no model call, the coach is not available. */
export const COACH_SWITCH_PARAMETER_ENV = 'COACH_SWITCH_PARAMETER';
/** The sharing switch (ADR 0102 point 8): `/cupmark/<stage>/sharing-enabled`, on only when exactly `on`. Off (also on a read error): the opt-in rule of before. */
export const SHARING_SWITCH_PARAMETER_ENV = 'SHARING_SWITCH_PARAMETER';
/** The operator shelf statistics switch (ADR 0086 point 6): `/cupmark/<stage>/shelf-stats-enabled`, on only when exactly `on`. Any other value or a failed read: off (nothing computed, the stored set deleted, the route answers `enabled: false`). */
export const SHELF_STATS_SWITCH_PARAMETER_ENV = 'SHELF_STATS_SWITCH_PARAMETER';
/** The offers switch (ADR 0081 point b, ADR 0121): `/cupmark/<stage>/offers-enabled`, on only when exactly `on`. Off: no Awin call, no deal served. */
export const OFFERS_SWITCH_PARAMETER_ENV = 'OFFERS_SWITCH_PARAMETER';
/** How long a read value (or a failed read) is used before the parameter is read again. */
export const SWITCH_REFRESH_MS = 60_000;

/** Exactly the parameters of ADR 0067, so no other project's parameter can be named (CLAUDE.md, invariant 9). */
const PARAMETER_NAME = /^\/cupmark\/(?:dev|prod)\/coffeedb-enabled$/;
const DAILY_PARAMETER_NAME = /^\/cupmark\/(?:dev|prod)\/coffeedb-daily-enabled$/;
const PICTURES_PARAMETER_NAME = /^\/cupmark\/(?:dev|prod)\/pictures-enabled$/;
const DESCRIPTIONS_PARAMETER_NAME = /^\/cupmark\/(?:dev|prod)\/descriptions-enabled$/;
const TUTORIALS_PARAMETER_NAME = /^\/cupmark\/(?:dev|prod)\/tutorials-enabled$/;
const COACH_PARAMETER_NAME = /^\/cupmark\/(?:dev|prod)\/coach-enabled$/;
const SHARING_PARAMETER_NAME = /^\/cupmark\/(?:dev|prod)\/sharing-enabled$/;
const SHELF_STATS_PARAMETER_NAME = /^\/cupmark\/(?:dev|prod)\/shelf-stats-enabled$/;

const OFFERS_PARAMETER_NAME = /^\/cupmark\/(?:dev|prod)\/offers-enabled$/;

export interface CoffeeDbSwitchOptions {
  readonly parameterName: string | undefined;
  readonly client: Pick<SSMClient, 'send'>;
  /** Clock in milliseconds, for tests. */
  readonly now?: () => number;
}

/** A reader of the switch: true while lookups are on. */
export function coffeeDbSwitch(options: CoffeeDbSwitchOptions): () => Promise<boolean> {
  return parameterSwitch(options, PARAMETER_NAME);
}

/** A reader of the pictures switch: true while pictures are on. */
export function picturesSwitch(options: CoffeeDbSwitchOptions): () => Promise<boolean> {
  return parameterSwitch(options, PICTURES_PARAMETER_NAME);
}

/** A reader of the descriptions switch: true while roasters' descriptions are on. */
export function descriptionsSwitch(options: CoffeeDbSwitchOptions): () => Promise<boolean> {
  return parameterSwitch(options, DESCRIPTIONS_PARAMETER_NAME);
}

/** A reader of the tutorials switch: true while the server serves the operator's tutorial texts and pictures. Off by default. */
export function tutorialsSwitch(options: CoffeeDbSwitchOptions): () => Promise<boolean> {
  return parameterSwitch(options, TUTORIALS_PARAMETER_NAME);
}

/** A reader of the coach's switch: true while the coach may call the model. Off by default (ADR 0078 point 12). */
export function coachSwitch(options: CoffeeDbSwitchOptions): () => Promise<boolean> {
  return parameterSwitch(options, COACH_PARAMETER_NAME);
}

/** A reader of the sharing switch: true while the new sharing rule applies (profile `sharing`, the nightly rule). Off by default. */
export function sharingSwitch(options: CoffeeDbSwitchOptions): () => Promise<boolean> {
  return parameterSwitch(options, SHARING_PARAMETER_NAME);
}

/** A reader of the shelf statistics switch: true while the operator statistics are on. Off by default (ADR 0086 point 6). */
export function shelfStatsSwitch(options: CoffeeDbSwitchOptions): () => Promise<boolean> {
  return parameterSwitch(options, SHELF_STATS_PARAMETER_NAME);
}

/** What a single read of the sharing switch found. `unread` is anything but a value or a missing parameter: the answer is not known. */
export type SwitchReading = 'on' | 'off' | 'unread';

/**
 * A reader of the sharing switch for the nightly rebuild (ADR 0102 point 8), which must tell "off" from "could not
 * read": `on` for exactly `on`; `off` for any other value or a parameter that does not exist; `unread` for every other
 * failure (throttling, access denied, a missing or malformed parameter name). No cache: one read per run. Never throws.
 */
export function sharingSwitchReading(options: CoffeeDbSwitchOptions): () => Promise<SwitchReading> {
  return parameterReading(options, SHARING_PARAMETER_NAME);
}

/**
 * The sharing switch for the API: the three-state reading, kept for at most 60 seconds when it is `on` or `off`. An
 * `unread` result is never kept, so the next request reads again and a failed read never stands in for a switch that
 * is off. Concurrent callers share one read. Never throws.
 */
export function sharingSwitchCachedReading(options: CoffeeDbSwitchOptions): () => Promise<SwitchReading> {
  const now = options.now ?? Date.now;
  const read = parameterReading(options, SHARING_PARAMETER_NAME);
  let current: { readonly value: 'on' | 'off'; readonly readAt: number } | undefined;
  let pending: Promise<SwitchReading> | undefined;
  return () => {
    const at = now();
    if (current !== undefined && at - current.readAt < SWITCH_REFRESH_MS && at >= current.readAt) return Promise.resolve(current.value);
    pending ??= read().then((value) => {
      current = value === 'unread' ? undefined : { value, readAt: at };
      pending = undefined;
      return value;
    });
    return pending;
  };
}

/** The same one-read reader for the shelf statistics switch: the job treats `unread` as off but logs it as such. Never throws. */
export function shelfStatsSwitchReading(options: CoffeeDbSwitchOptions): () => Promise<SwitchReading> {
  return parameterReading(options, SHELF_STATS_PARAMETER_NAME);
}

function parameterReading(options: CoffeeDbSwitchOptions, pattern: RegExp): () => Promise<SwitchReading> {
  const name = options.parameterName;
  return async () => {
    if (name === undefined || !pattern.test(name)) return 'unread';
    try {
      const result = await options.client.send(new GetParameterCommand({ Name: name }));
      return result.Parameter?.Value === 'on' ? 'on' : 'off';
    } catch (error) {
      return error instanceof Error && error.name === 'ParameterNotFound' ? 'off' : 'unread';
    }
  };
}

/** A reader of the offers switch for the API (ADR 0121): true while offers are on. */
export function offersSwitch(options: CoffeeDbSwitchOptions): () => Promise<boolean> {
  return parameterSwitch(options, OFFERS_PARAMETER_NAME);
}

/** One read of the offers switch for the daily Awin scan, which must not take an unreadable switch for "off" and report success. No cache. Never throws. */
export function offersSwitchReading(options: CoffeeDbSwitchOptions): () => Promise<SwitchReading> {
  return parameterReading(options, OFFERS_PARAMETER_NAME);
}

/** A reader of the "New today" switch: true while the daily coffees are on. */
export function dailySwitch(options: CoffeeDbSwitchOptions): () => Promise<boolean> {
  return parameterSwitch(options, DAILY_PARAMETER_NAME);
}

function parameterSwitch(options: CoffeeDbSwitchOptions, pattern: RegExp): () => Promise<boolean> {
  const now = options.now ?? Date.now;
  const name = options.parameterName;
  const usable = name !== undefined && pattern.test(name);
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
