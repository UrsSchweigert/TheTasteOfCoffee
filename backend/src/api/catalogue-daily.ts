// GET /catalogue_daily (task M7-T100; ADR 0073, "New today"; contracts/openapi.yaml,
// getCatalogueDaily). Up to three offered coffees of German roasters for the UTC
// day, the same for every caller. Behind the token like every route, but the
// caller is not read, counted or stored: the pick and its source calls are the
// job's own (coffeedb/daily.ts).
//
// - 200: `{ date, next_change_at, coffees: [{ coffee, roaster }] }`, possibly
//   fewer than three or none (an empty list is a normal answer: while the
//   descriptions switch is on, a coffee without a picture or a roaster's
//   description is left out, ADR 0095 addendum 2026-12-21). Each coffee is the
//   CatalogueCoffee of the coffee read (with `image_id` while pictures are on), each roaster a RoasterSummary;
//   the answer is checked against the contract before it is sent and is
//   `Cache-Control: private, no-store` (CoffeeDB text).
// - 503: the feature or lookups are off or not set up, the source is paused, or
//   CoffeeDB cannot be asked and no pick exists for the day.
// - The queries are the optional `country_id` (ADR 0095): `country_id` and `is_default_list` tell which list
//   was served; and the optional `look_limit` (M7-T150, 1 to 300 since M7-T162, default 30): how many look candidates to carry.
//   Any other query, or a body, is 400 (the router).
import type { DailyService } from '../coffeedb/daily.ts';
import { countryCodeOfId, countryId } from '../coffeedb/ids.ts';
import { CatalogueDailySchema } from '../generated/contract.ts';
import { catalogueCoffeeOf, picturesAreOn, roasterSummaryOf } from './catalogue-coffees.ts';
import { CoffeeDbNotReachableError } from './catalogue-coffees.ts';
import type { CoffeeDbDependencies, PickFlowOutcome } from './catalogue-coffees.ts';
import { empty, privateJson } from './http.ts';
import { CorruptItemError } from '../repository/index.ts';

const UNAVAILABLE: PickFlowOutcome = { result: empty(503), error: CoffeeDbNotReachableError.name };

/**
 * `countryId` is the validated `country_id` query (or undefined). An id that is
 * not one of our country ids is no country: the default list is served (ADR 0095).
 */
export async function getCatalogueDaily(
  daily: DailyService | undefined,
  coffeeDb: CoffeeDbDependencies | undefined,
  now: Date,
  askedCountryId?: string,
  lookLimit?: number,
): Promise<PickFlowOutcome> {
  if (daily === undefined) return UNAVAILABLE;
  const countryCode = askedCountryId === undefined ? undefined : countryCodeOfId(askedCountryId);
  const pictures = coffeeDb !== undefined && (await picturesAreOn(coffeeDb));
  const found = await daily.get(now, { countryCode, lookLimit, picturesOn: pictures });
  if (found.kind !== 'ok') return UNAVAILABLE;
  const body = {
    date: found.date,
    next_change_at: found.nextChangeAt.toISOString(),
    ...(found.countryCode === undefined ? {} : { country_id: countryId(found.countryCode) }),
    is_default_list: found.isDefaultList,
    coffees: found.items.map((item) => ({
      coffee: catalogueCoffeeOf(item.coffee, pictures),
      roaster: roasterSummaryOf(item.roaster),
      ...(item.lookUnchecked === true ? { look_unchecked: true } : {}),
    })),
    // A picture id is of no use while pictures are off.
    ...(pictures && found.lookCandidates.length > 0
      ? { look_candidates: found.lookCandidates.map((c) => ({ catalogue_coffee_id: c.catalogueCoffeeId, image_id: c.imageId })) }
      : {}),
  };
  const checked = CatalogueDailySchema.safeParse(body);
  if (!checked.success) throw new CorruptItemError('a daily answer does not fit the contract');
  return { result: privateJson(200, checked.data) };
}
