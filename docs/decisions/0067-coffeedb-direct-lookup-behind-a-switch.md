# 0067 CoffeeDB by direct lookup, behind a switch; no copy of the catalogue

- Date: 2026-12-05
- Status: accepted
- Decided by: owner ("do it and record it", after the lead's proposal)
- Replaces: the scheduled import and the stored copy of ADR 0053 (points about import, refresh, purge and anything that needs the whole catalogue), and the addenda of ADR 0061 where they plan an import.

## Context

- CoffeeDB's terms, [updated 2 December 2026](https://www.coffeedb.pro/api#terms), read on 2026-12-05: responses may be cached for up to 24 hours; the ids, with the name, of records a user saved or logged may be kept and are refreshed from the API when shown; the catalogue must not be copied. A synced copy is for paid plans only, which cannot be bought yet. Free use is non-commercial; paid apps need an agreement.
- ADR 0053 designs a synced copy.
- The owner expects CoffeeDB coffees to be a minority of what people drink.

## Decision

1. **Direct lookup only.** The app asks our API; our API asks CoffeeDB at that moment. The app never calls CoffeeDB and never holds the key. Only ids and country filters are sent; never anything about a user.
2. **No copy.** No import, no walk of the catalogue, no paging to collect it. Responses are cached for at most 24 hours (our existing table, with TTL; no new resource with a fixed fee). Lists are fetched only as the person opens them.
3. **What is kept.** For a coffee a person saves: CoffeeDB's id and the name, and the attributes the person confirmed as our own vocabulary ids. CoffeeDB text stays response-only (invariant 1) and is refreshed when shown.
4. **A switch.** A server-side setting per stage turns CoffeeDB on or off without an app update. It is off until set, and no key means off. Off: no call to CoffeeDB, the roaster-countries route answers "not available" and the app shows no CoffeeDB path. Coffees already saved keep working without CoffeeDB text beyond the kept name.
5. **The contract's four pick-flow routes (M7-T20) stay** as the app's interface; the server answers them from live lookups.
6. **Failure is contained.** CoffeeDB down, slow or over its limit affects this path only.

## Still needs CoffeeDB's written reply (issue #242)

- The agreement for an app that charges money, even for lookups only.
- Whether a saved coffee's name may show to other users in our shared catalogue.
- The quota (the free plan is 1,000 requests an hour, shared by all users).

The switch stays off for real data until the reply is there. Building with made-up fixtures goes on (ADR 0061, addendum of 2026-12-05).

## Consequences

- Dropped: the import, the weekly reconcile, the purge, and everything that needs the whole list on hand (the offline roaster index, matching roasters in the nearby list, city geocoding of all roasters). Anything of that wanted later needs a granted synced copy and a new decision.
- Simpler and cheaper than ADR 0053: no scheduled job; Lambda and DynamoDB per request.
- The credits and the other duties of the terms (credit per record, no affiliate links, no republishing) stay.

## Addendum, 2026-12-05 (owner: "ok" to the lead's suggestions)

- Coffees picked from CoffeeDB have no picture for now.
- Scanned coffees get no CoffeeDB data; matching barcode brands to roasters stays parked.
- Ask CoffeeDB in writing whether the roaster's name of a saved coffee may be kept as well; until they say yes, only the coffee's name is kept.
- Offers from roasters stay parked until the lookup works.
- The website's planned-use text now describes direct lookup (no import, no 100 km presentation, no machine translation).
