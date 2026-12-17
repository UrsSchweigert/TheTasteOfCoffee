// The stage switch in front of the paid check of every CoffeeDB route (ADR 0093 point 2).
//
// The order of a request is: the token, the switch, the entitlement, then the cache and the lookup. The switch is a
// fact about the stage, not about the person, so a stage with CoffeeDB off answers the same "off" answer to everyone
// and never a 403. `createApi` reads `on` first; when it is false the entitlement is not looked at and the handler runs
// with `off(deps)`, the dependencies as they are when nothing is set up, which is exactly today's off answer of the
// route (not_available, an empty page, 404, 503). The handler cannot then reach CoffeeDB or the picture fetcher even if
// the switch flips between the read and the handler. A switch that cannot be read counts as off.
import type { ApiDependencies } from './router.ts';

export interface SwitchGate {
  /** True while the stage's switch for this route is on and something is set up behind it. Never throws. */
  readonly on: (deps: ApiDependencies) => Promise<boolean>;
  /** The dependencies the handler gets while the switch is off: nothing behind the switch. */
  readonly off: (deps: ApiDependencies) => ApiDependencies;
}

async function quietly(read: (() => Promise<boolean>) | undefined, whenAbsent: boolean): Promise<boolean> {
  if (read === undefined) return whenAbsent;
  try {
    return await read();
  } catch {
    return false;
  }
}

/** A copy of `value` without `key` (the dependencies are optional fields; an absent one is "not set up"). */
function without<T extends object, K extends keyof T>(value: T, key: K): Omit<T, K> {
  return Object.fromEntries(Object.entries(value).filter(([name]) => name !== String(key))) as Omit<T, K>;
}

/** Dependencies without the CoffeeDB lookup: the kept records stay (a bean read still names its coffee). */
export function withoutLookup(deps: ApiDependencies): ApiDependencies {
  const coffeeDb = deps.coffeeDb;
  if (coffeeDb === undefined) return deps;
  return { ...deps, coffeeDb: without(coffeeDb, 'lookup') };
}

export async function lookupIsOn(deps: ApiDependencies): Promise<boolean> {
  const coffeeDb = deps.coffeeDb;
  if (coffeeDb?.lookup === undefined) return false;
  return quietly(coffeeDb.switchOn, true);
}

/** The pick flow, the coffee page and POST /beans from a catalogue coffee: the CoffeeDB switch. */
export const lookupGate: SwitchGate = { on: lookupIsOn, off: withoutLookup };

/** "New today": the CoffeeDB switch and the day's own switch. Off: no daily service, so 503. */
export const dailyGate: SwitchGate = {
  on: async (deps) => (await lookupIsOn(deps)) && deps.daily !== undefined && (await quietly(deps.daily.enabled?.bind(deps.daily), true)),
  off: (deps) => without(deps, 'daily'),
};

/** The picture copies: the pictures switch and a bucket. Off: no picture service, so 404. */
export const picturesGate: SwitchGate = {
  on: async (deps) => deps.pictures !== undefined && (await quietly(deps.pictures.enabled.bind(deps.pictures), false)),
  off: (deps) => without(deps, 'pictures'),
};
