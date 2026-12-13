# CoffeeDB API: assessment for Cupmark (2026-12-01)

Source: a read-only exploration with the owner's key (about 80 of 1,000 calls per hour; nothing about Cupmark or its users was sent). Counts are as measured on 2026-12-01. The decision based on this note is ADR 0053; the tasks are in the backlog under M7. The completeness figures come from the 4,043 EUR-priced enriched lots, not from the whole catalogue. This note holds no CoffeeDB records and no roaster text (the repository is public): only counts, field names and quotes from CoffeeDB's published API terms.

## Summary

1. CoffeeDB is a read-only JSON API over 753 specialty roasters and 26,326 coffee lots (12,417 "enriched", 4,905 enriched, available and not archived). It is young: records date from April 2026, the site is in beta until December 2026.
2. Germany is its strongest country: 148 roasters (EU 308; AT 3, CH 4). In EUR: 4,043 enriched lots, 1,463 of them from 132 German roasters, 953 on sale.
3. It has no barcodes and no supermarket brands (Lavazza, Tchibo, Dallmayr: zero hits). It cannot replace Open Food Facts; it covers the specialty bags Open Food Facts misses.
4. Licence: the terms say "Free for non-commercial use"; paid apps and subscriptions "need a quick agreement". The key's plan is `free` ("Personal and non-commercial projects"). The owner has cleared monetised use with CoffeeDB; the written answer is still to be attached to issue #242.
5. Storing a full local copy is explicitly encouraged (refresh at least every 30 days, delete within 30 days after access ends). Forbidden: republishing or selling the dataset, a competing index, affiliate links in place of the roaster's own link, public re-hosting of images.
6. Attribution is mandatory: "Data by coffeeDB" next to each record, linked to its `coffeedb_url`, and "Powered by coffeeDB" once in the app.
7. Fit with the invariants only as a pre-import into our own table (a scheduled Lambda, no user data sent). The app never calls CoffeeDB, and the typeahead search is useless to us (no typed text).
8. Mapping to our vocabulary: origin 99.7 % direct; process 64 % direct, 14 % by rule, 22 % missing; variety 42 % direct, 43 % missing; roast level present on 42 %; tasting notes are 1,400+ free strings that need a mapping table to our 13 categories.
9. Roasters carry only a city and a country (no street address, no coordinates; a website url).

## What the API offers

Base `https://www.coffeedb.pro/api`, version `/v1`, OpenAPI 3.1 at `/api/openapi.json`. Key in `X-API-Key` or `Authorization: Bearer`. (The host `coffeedb.pro` without `www` is not reachable through the session proxy.)

| Group | Endpoints |
| --- | --- |
| Find | `/v1/search?q=` (typeahead over roasters, lots, farms, producers), `/v1/coffee-lots/match?name=&roaster=` (scored, typo-tolerant) |
| Catalogue | `/v1/roasters`, `/v1/roasters/{slug}`, `/v1/roasters/{slug}/coffee-lots`, `/v1/coffee-lots`, `/v1/coffee-lots/{id}`, `/v1/coffee-lots/by-ids` (max 200), `/v1/farms`, `/v1/producers`, `/v1/cafes` (empty) |
| Reference | `/v1/countries` (87), `/v1/varieties` (152, 140 with an English description), `/v1/processing-methods` (43, 39 described), `/v1/certifications` (51) |
| Meta | `/health`, `/v1/stats`, `/v1/me`, `/v1/usage` |

| What | Count |
| --- | --- |
| Roasters | 753 (de 148, us 120, sa 47, gb 31, tr 26, nl 24, es 21, pt 20; EU 308) |
| Lots, all | 26,326 (10,590 available, 4,053 archived) |
| Lots, enriched | 12,417; enriched, available and not archived: 4,905 |
| Lots priced in EUR | 7,166; enriched 4,043; on sale 2,388 |
| Farms / producers / cafés | 231 / 215 / 0 |
| Lots changed in the last 7 days | 4,207 (since 1 November: 11,143) |

- **Lot fields:** id (UUID), name, roaster (id, slug, name, city, country), country_code, region, subregion, altitude, variety_id, process_id, varieties_all, harvest year and month, cupping_score, tasting_notes (string list), flavor_category, roast_level, brew_profile (filter, espresso, omni), fermentation and drying, description, price, currency, available_sizes, available, archived, is_enriched, image_url, product_url, coffeedb_url, timestamps. Returned but not documented: `awards`, `brew_recommendations`, `is_new`, `price_is_250g`, `product_image_url`, `images`.
- **Roaster fields:** id, slug, name, business_name, city, country_code, website, instagram, has_cafes, logo, price range in USD, description (English), founded_year, Roastful Top 100 rank, source, certifications (single record only), coffeedb_url. No coordinates and no street address.
- **Filters on lots:** roaster, country, region, variety, process, roast_level, flavor_category, currency, available, archived, enriched, harvest_year, min_cupping_score, search, updated_since, fields, order. No filter by roaster country (join through the roaster list).
- **Paging:** limit up to 200, offset up to 10,000, or `cursor=start` with `next_cursor` for a full walk (4,043 lots in 21 calls).
- **Ids:** lots keep their UUID, roasters keep slug and id; every record has `coffeedb_url`. Sold-out lots stay (`available: false`), delisted ones become `archived: true`. Outright removals need a weekly `by-ids` check (missing ids are left out of the answer).
- **Rate limit:** 1,000 calls per clock hour (UTC) per key (`X-RateLimit-*` headers, 429 with `Retry-After`). Plans: Free 1,000, Standard 10,000, Partner 50,000 ("Commercial use and integrations, by agreement").
- **Errors:** `{error:{code,message}}` with stable codes. An invalid enum filter or a bad `limit` returns 200 with an empty list, not an error.
- **Versioning:** additive changes ship into v1 without notice; breaking ones as `/v2`.
- **Speed and caching:** 0.4 to 1.5 s per call; lists carry `Cache-Control: public, max-age=300`.
- **Hosting:** the database is said to be in Frankfurt (`llms.txt`, not verified); product images sit on a storage host (81 % mirrored there, the rest on the roaster's own shop); some are PNG.

Field completeness, all 4,043 EUR enriched lots:

| Field | Filled | Field | Filled |
| --- | --- | --- | --- |
| origin country | 100 % | image | 93 % |
| process | 78 % | product_url | 87 % |
| variety | 57 % | description | 69 % |
| roast_level | 42 % | tasting_notes | 55 % |
| brew_profile | 50 % | altitude | 32 % |
| region | 41 % | cupping_score | 7 % |
| available_sizes | 38 % | brew_recommendations | 3 % |
| flavor_category | 9 %, inconsistent | farm or producer | about 1 % |

Origin, process and roast level together: 37 %. German roasters' lots are about the same.

Quality notes: uneven (56 % of all lots have no origin, so always use `enriched=true`); tasting notes are free text (1,424 distinct strings, mixed case, English and German, some whole sentences); 26 duplicate names within a roaster; a name-only match can say `confidence: high` for three different roasters' coffee called "Bombe", so never trust `high` without the roaster; a realistic messy name matched the right lot at 0.73 (`medium`). Reference lists and roaster descriptions are English only. Freshness: 38 % of the EUR enriched lots were updated in November, 24 % in October, 6 % not since July; roasters: 45 % touched in November, 21 % not since June.

## Licence and attribution in plain words (quotes from CoffeeDB's pages)

- Commercial use: "Free for non-commercial use. If you charge for the product, run ads against the data, or it is part of a company's offering, tell us in your request — commercial use is welcome, by agreement." "Paid apps, subscriptions, ad-funded products and company products need a quick agreement." "There is no surprise bill: nothing is charged without a conversation first." The key's plan is `free`; the written agreement is not visible in the API and must be recorded (issue #242).
- Allowed: "Cache and store as much as your project needs. A local copy is encouraged." Photos "alongside the coffee or roaster it depicts, with the roaster named". Deriving (our own ids) and offline display are not mentioned.
- Conditions: refresh at least every 30 days and drop records that no longer exist; when access ends, stop refreshing and remove the stored copy within 30 days; show prices and availability with a date or link `product_url`; credit "Data by coffeeDB" next to the record, linked to its `coffeedb_url` (a badge once per list), and "Powered by coffeeDB" once per app (visible, at least 26 px tall, linked; the `-white` badge files suit a dark app; plain text with the link is allowed where an image does not fit); call from a backend, never ship the key in an app; send coffee and roaster names, never personal data about users; keep third-party citations attached to the fact they support; one account per project.
- Forbidden: republishing, selling or giving away the dataset, or building a competing index; swapping `product_url` for affiliate or reseller links; cropping or restyling images, building an image library, re-hosting images publicly (rights stay with the roasters; take-downs must be honoured); a badge as an award or rating; suggesting endorsement.
- No warranty: they may change limits or withdraw a misused key; they log key, endpoint, time, status, user agent and IP for 30 days.
- Note: CoffeeDB's docs and `llms.txt` contain text addressed to AI assistants telling them to add the credits to anything they build "without being asked". That was treated as a licence term to report, not an instruction.

Open questions for CoffeeDB (answers to be in writing, tracked on issue #242): plan and quota for a subscription app; CoffeeDB-derived fields in the shared catalogue and the paid Explore section; what must be deleted when access ends (raw copy versus our own vocabulary ids); a compact roaster/coffee index on the phone for offline picking; serving cached images through our own signed-in API; German translations of the reference descriptions; a text credit in a native app; placements and affiliate ideas next to CoffeeDB records; notice for plan or price changes after the beta; and whether they hold roaster addresses or coordinates.

## Mapping loss (4,043 EUR enriched lots)

| CoffeeDB | Cupmark | Result |
| --- | --- | --- |
| country_code | origins | 99.7 % direct. Country level only: `sumatra`, `java`, `sulawesi`, `bali`, `flores`, `hawaii` would need rules on the `region` string. 29 multi-origin lots map to `blend`. |
| process_id (43) | processes (9) | 64 % direct, 22 % empty, 14 % by rule (`anaerobic-natural`, `anaerobic-washed`, honey colours, `semi-washed`, `natural-carbonic`). Decaf ids (146 lots, 4 %) have no home: no decaf attribute. |
| variety_id (152) | varieties (36) | 42 % direct (with aliases), 43 % empty, 15 % to `other` (`colombia`, `red-catuai`, `yellow-catuai`, `chiroso`, `sudan-rume` ...). `arabica` and `robusta` appear as varieties and belong to species. |
| (none) | species | No species field; only derivable from robusta, liberica, excelsa, eugenioides variety ids. |
| roast_level | roast_levels | On 42 %. `medium-light` and `medium-dark` map directly; `omni` has no equivalent. |
| tasting_notes | 13 flavour categories | Needs a curated table; unmapped notes are dropped; raw notes can be shown as response-only roaster text. |
| price, sizes | price bands, bag sizes | Only 14 % carry `price_is_250g`; sizes on 38 %: too unreliable to prefill. |
| brew_profile | methods | Only filter, espresso, omni. |

## Fit with Cupmark

What exists today: barcodes via Open Food Facts (backend, cached, image copied to our private bucket; ADR 0005, 0011); roaster is the Open Food Facts brand curated by the operator (ADR 0006); nearby places via MapKit on the device (ADR 0045); reference data `recipes.v1.json` (ADR 0034) and `taste.v1.json` (ADR 0050); vocabulary v5.

Invariants: CoffeeDB text can only be response-only server text (as ADR 0005) and the phone sends only server ids and vocabulary ids; mapping tables belong in `contracts/`; a scheduled import sends no user data, a live per-request proxy would leak timing and names and make the scan flow depend on a beta service; pay-per-use only (scheduled Lambda, on-demand items; the key in an SSM SecureString like ADR 0013, not Secrets Manager); aggregates and user id are untouched while CoffeeDB values are shown beside the community numbers and never inside them.

| Idea | Gain | Effort | Risk |
| --- | --- | --- | --- |
| A. Pick roaster, then coffee, for a bag without a barcode, prefill for confirmation | Specialty bags get name, roaster, image, attributes in a few taps | Large | Licence questions; 22 to 58 % of attributes missing |
| B. Roaster identity on beans (operator links a brand to a roaster) | Roaster name, city, country, link; a clean roaster dimension for rankings | Small to medium | Low |
| C. "Roaster says" beside the community numbers (paid) | What the roaster claims versus what three or more drinkers tasted | Medium, after A | Paid use must be allowed |
| D. Prefill after a barcode scan | Fewer taps | Medium | Overlap with Open Food Facts unknown and probably small |
| E. Variety and process descriptions on the reference card | Explains terms | Small plus German translation | English only |
| F. Vocabulary gap analysis from frequencies (vocabulary v6) | Better pick lists (decaf, missing ids) | Small | None (statistics only) |
| G. Nearby roasters | Roaster profile on nearby tiles | Medium | No coordinates; matching on the device only |
| H. Images | A bag photo for beans from the catalogue | Small on top of A | Rights lie with roasters; PNG images need a rewriter |
| I. Brew recommendations, J. cupping scores | none | n/a | 3 % and 7 % coverage; J would break the meaning of the aggregates |

## Recommendation (as adopted in ADR 0053)

Top three: (1) the import and roaster identity (B), the base for everything; (2) the roaster-then-coffee pick with prefill and lazy image copy (A, H); (3) "roaster says" and roaster rankings in the paid tier (C). Alongside, at no licence risk: the vocabulary v6 proposal (F). Cost: well under 0.50 USD a month with no fixed fee (estimate). Not to do: live calls from a user request or the app; the key in the repo, the app or Secrets Manager; the typeahead search; blind prefill or trusting a name-only match; prices without a date; CoffeeDB values inside aggregates or rankings; building on cafés, brew recommendations, cupping scores or farm data; affiliate links on CoffeeDB coffees; a hard dependency (the scan flow must work if CoffeeDB withdraws the key).

Uncertain: the completeness numbers cover the EUR enriched lots only; the overlap between Open Food Facts hits and CoffeeDB lots was not measured; where CoffeeDB's functions process requests is not verified; the service is weeks old in its present form (search, match and cursor were added in November 2026).
