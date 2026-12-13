# 0067 CoffeeDB by direct lookup, behind a switch; no copy of the catalogue

- Date: 2026-12-05
- Status: accepted
- Decided by: owner ("do it and record it", after the lead's proposal)
- 2026-12-06: [ADR 0070](0070-offered-coffees-explore-on-the-title-screen-and-roasters-near-me.md) makes the coffee lists offered-only and adds one narrow use to point 2: one country's roaster list may be read to its end when a person opens "Roasters near me" (held for that screen only, through the 24-hour cache).
- 2026-12-10: [ADR 0093](0093-coffeedb-behind-the-subscription-and-curated-deals.md): only a person with paid access causes a lookup (403 after the switch, before the cache); a saved coffee keeps its kept name without a subscription; the Pro plan's synced copy is not relied on, this ADR's direct lookup stays.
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

## Addendum, 2026-12-06 (M7-T71, lead, ADR 0014): how the direct lookup works

Read from CoffeeDB's public API description (`https://www.coffeedb.pro/api` and its OpenAPI file; no key, no catalogue data, no call to a data endpoint). The key goes in the `X-API-Key` header (or as a bearer token). Quotes and numbers below are from that description on 2026-12-06; the build (M7-T73 to T75) re-checks them against the live answers.

### The four reads and `POST /beans`

| Our read | Source call | Parameters | Page size | Sorting |
|---|---|---|---|---|
| Roasters of one country | `GET /v1/roasters` | `country` (ISO 3166-1 alpha-2, **lowercase**), `fields`, `limit`, `offset` | `limit` default 50, **maximum 200**; `offset` at most 10000 | `order=name` (A to Z); other values `rank` (default), `-name`, `updated`, `-updated` |
| Coffees of one roaster | `GET /v1/roasters/{slug}/coffee-lots` | `available`, `fields`, `limit`, `offset` | as above (default 50, maximum 200) | **not stated** for this route |
| One coffee | `GET /v1/coffee-lots/{id}` | `id` is a UUID; `fields` | one | n/a |
| One roaster | `GET /v1/roasters/{slug}` | the path takes the **slug**, not the id | one | n/a |

- `POST /beans` with a catalogue coffee needs no source call of its own: it uses the coffee read above (and refreshes the name).
- Lists also stop at 1,000 results (`offset + limit` may not exceed 1,000 on plans with a catalogue limit), and the free plan allows lists of up to 3,000 different coffees in any 7 days. A roaster with more than 200 coffees is paged; the lists we show stay far below these caps.
- Fields are asked for by name (`fields=`), so the answers carry only what the contract's routes need. Nothing of prices, availability or pictures is asked for (the terms say these go stale in days and pictures belong to the roasters; ADR 0067 already says no pictures).

### Sorting (the contract's A to Z promise)

- Roasters: the source sorts by name (`order=name`), so the roaster list keeps the promise at the source.
- Coffees of a roaster: the source does **not** state a sort order. The server reads them in pages of 200 (the whole list of almost every roaster in one call) and sorts them itself by name before it answers, so the promise holds. For a roaster with more than 200 coffees the order is A to Z within what was read, and M7-T72 words the contract so that it promises A to Z per page, not across the whole list.

### Where "the countries that have roasters" comes from

- `GET /v1/countries` ("Countries, with macro region") lists all countries with `iso_code`, `name` and `macro_region`. The description recommends caching it for 24 hours. It does **not** say which countries have roasters, and no source call gives that list. The roaster list cannot be paged to find out (ADR 0067 point 2).
- Decision (default, costs nothing in AWS): the server builds the list from the countries call plus **one probe per country** (`GET /v1/roasters?country=xx&limit=1&fields=id`), about 200 calls once per 24 hours, kept in our cache table with a 24 hour TTL, and only when someone opens the picker with a cold cache. It counts against the shared budget below (at most a quarter of one hour's budget, once a day). A country that fails its probe is left out until the next day.
- English names: the description does not say which language `name` is in (its example reads "Kenya"). The server uses our own English country names where the ISO code is in our vocabulary and the source's `name` otherwise; M7-T73 checks the live answer.
- This is not a reason to stop (ADR 0014: no AWS cost, no new resource). It is added to the questions for CoffeeDB's written reply (#242): a facet or a `has_roasters` filter on `/v1/countries` would replace the probes.

### Ids and the way back

- A coffee's source id is a UUID. A roaster's source id is a UUID too, but the roaster route takes the **slug**. Our id (26 characters, the contract's `Id`) is derived by a hash from the kind and the source's **UUID** for a coffee and from the kind and the **slug** for a roaster, so the same record always gets the same id without a stored list. A coffee's record carries `roaster_slug`.
- The way back (our id to the source's id or slug) is a cache item of at most 24 hours. It is kept for good only for a saved coffee: our id, the source's UUID, the name, and the roaster's slug (an identifier, like the id the terms allow keeping). The roaster's name is not kept (the written question of this ADR's addendum of 2026-12-05).
- Our id for a coffee that is not saved and not in the cache anymore cannot be turned back; the app then reads the roaster's list again, as it opened it, and the id appears there.

### The switch, the function, the limits

- The switch is the Parameter Store value `/cupmark/<stage>/coffeedb-enabled`, on only when it is exactly `on`; the server re-reads it at most 60 seconds later, so no deploy or app update is needed. A standard parameter has no monthly fee. No key (the key is a secret that is not in the repository) also means off.
- The lookups run in the existing API function with a 3 second deadline per source call.
- Limits: a shared budget of 800 source calls per clock hour (UTC) per stage (the free plan allows 1,000 per hour per key, shared by everyone, and the answer carries `X-RateLimit-Remaining` and `X-RateLimit-Reset`), 100 per user and UTC day, and a pause as long as `Retry-After` after a 429; during the pause the routes answer 503 (not "not available", which means off or not set up) and nothing else is affected.

### Caching, backups, pictures, credit

- Cached items are kept for at most 24 hours, as the terms allow, and they also reach the table's backups (the question of M7-T2): a backup holds at most one day of lookups and expires with the backup's own retention, which is short and is not a copy of the catalogue.
- No image is copied or re-hosted.
- The credit the terms ask for ("Data by coffeeDB", linked to the record's `coffeedb_url`, and "Powered by coffeeDB" once per app) is a duty of the app tasks M7-T26 and M7-T27: the contract's coffee answer therefore carries the record's `coffeedb_url` (response-only, not stored).

### Still open (unchanged)

CoffeeDB's written reply (#242): the agreement for an app that charges money, whether a saved coffee's name may show to others, the quota, and now the question of a country facet.

## Addendum (M7-T16, ios-engineer under the lead's delegation, ADR 0014; no cloud cost)

How the bean screens show a coffee picked from CoffeeDB.

- **Names.** Wherever a bean is named, a bean with `catalogue_coffee` is named by the coffee's kept name; the person's own name and maker (ADR 0058) win over it, and it wins over Open Food Facts text, which such a bean does not show (ADR 0061 addendum of 2026-12-04). Such a bean never asks for an own name, also when the device has only the coffee's id. Where the person's own maker stands, the catalogue's roaster stays visible below it on the bag screen.
- **The roaster when shown.** The roaster is never kept, so the bag screen reads the bean (`GET /beans/{bean_id}`) when it is shown and the session holds no answer for it. One read per bean at most every 60 seconds (also after a failure), only for the bean on screen, never ahead; the pull's once-per-session read of ADR 0025 Addendum M7-T26 is gone (Addendum M7-T78 of ADR 0025: the pull no longer re-reads cached catalogue beans, so this read is the one refresh; the pull still reads a bean that is not cached yet), and a held answer is used without a read. The answer refreshes the cached bean as the pull would (only a copy that waits for nothing), so the kept name follows CoffeeDB. A failed read, or an answer without a roaster, shows the kept name and its credit and no roaster, without an error.
- **What is shown.** The coffee's name and the roaster's name, city and country (the system's region name in the app's language, from `country_code`), all CoffeeDB text with `Text(verbatim:)`; the roaster's website (https only, shown as its host) and "Data by coffeeDB" for the coffee and for the roaster, linked to their `coffeedb_url` (https on coffeedb.pro only). Links are SwiftUI `Link`s that open Safari only on a tap; the screens load nothing from coffeedb.pro and show no picture. VoiceOver reads "Roaster, <name>, <city>" with the country as the value.
- **Credit wording.** "Data by coffeeDB" stays in CoffeeDB's own words in German too, until the owner accepts a wording at the device check (M7-T28).

## Addendum (M7-T27, ios-engineer under the lead's delegation, ADR 0014; no cloud cost)

How the app offers and runs the pick flow.

- **The entry.** "No barcode? Pick the roaster" stands beside "Describe the coffee instead" on the scanner (camera bar and fallback card), only in the add flow with a shelf. Each opening of the add flow asks `GET /roaster_countries` beside the scanner (nothing waits for it); the entry appears only for `ok` with at least one country. `not_available`, an `ok` without countries (a dead end), any error status, no network or no answer within 8 seconds (a cold server builds the list first) hide it. There is no separate reachability check: "online" is that the request was answered. A check again keeps the last state until its answer, so the entry does not flicker; the answer is held for the session and read by the country list without a second request.
- **The lists.** Countries are named by the system in the app's language (the server's `label` as fallback), sorted for that language, in letter sections with an A to Z index; their credit "Data by coffeeDB" stands once under the list, linked to coffeedb.pro (a country has no page of its own). Roasters and coffees keep the server's order, have no index (an index needs the whole list, which point 2 forbids) and no recents (recents would need storing CoffeeDB records), and read the next page only when the last row scrolls into view; a repeated cursor ends a list. Each roaster and coffee row has its own "Data by coffeeDB" link. A coffee no longer offered carries a tag and can still be picked. Every list ends with "Describe the coffee instead"; a failed list or coffee says so in one sentence with "Try Again" and keeps what was listed; a 404 also drops the held lists.
- **The coffee.** A bean of the coffee on the device is used at once. Otherwise the coffee is read (the session's answer first): with `bean_id`, that bean is read and its bag screen is the confirm screen (nothing is created; the bag's own characteristics are editable); without, the confirm screen of a new bean has the picks prefilled from `prefill_attributes`. Its one button sends `POST /beans` with `catalogue_coffee_id`. A 409 makes the same two reads as the outbox (`GET /catalogue_coffees/{id}`, then `GET /beans/{bean_id}`) and puts the bag on that bean; the outbox's own copy in `SyncEngine` is not changed here (sync stays its own task). A 404 says the coffee is not available, keeps the picks and offers "Describe the coffee instead" with them. A failure that may pass saves the bean on the device with `addOfflineBean(_:catalogueCoffee:)` and the bag with it (`ShelfEntryEditorModel.save(confirmedStoredBean:)`); the outbox creates it later.
