# Contracts

Everything the app and the backend agree on. Owned by the `contract-keeper` agent.

- `vocabulary/v<N>/`: the closed lists and numeric ranges. This is what makes the app free of free text. Ids are stable forever. A published version is never edited; changes go into the next version and into `vocabulary/CHANGELOG.md`.
- `vocabulary/v<N>.lock.json`: sha256 of every file of a published version. It makes "never edited" a test, not a promise.
- `vocabulary/schema/`: one JSON Schema per vocabulary file (`<name>.schema.json` for `<name>.json`), plus `common.schema.json` with the shared shapes.
- `i18n/<lang>.json`: display labels for every id, German and English. Vocabulary files hold no display text.
- `openapi.yaml`: the API, OpenAPI 3.1. See "The API" below.
- `admin.openapi.yaml`: the operator API behind the admin page (ADR 0048, ADR 0051), a separate contract the app never calls. See "The admin API" below.
- `audit/v<N>/audit.json`: the closed lists of the audit records and the admin API (the admin contract binds `audit/v4/audit.json`). Not vocabulary, not the app's API.
- `aggregation/v<N>/`: the plausibility reason ids and histogram buckets of the nightly aggregates, plus the aggregate item shapes (documented below). Not vocabulary, not API.
- `mappings/coffeedb/v<N>/`: the tables from CoffeeDB's reference ids and tasting-note words to vocabulary ids (documented below). Not vocabulary, not API.
- `reference/cities.v1.tsv`: the GeoNames city table for "Roasters near me" (ADR 0070 point 3.5): place name, ASCII name, country, latitude and longitude rounded to 0.01 degrees, population, and Latin-script alternate names for places of 100,000 people or more. Reference data, not vocabulary, not API. Made by `node scripts/geonames/convert.mjs <path-to-cities1000.txt>` (the dump stays outside the repository). Data from GeoNames (geonames.org), CC BY 4.0; the credit is in the file header and on the Sources page. A new GeoNames file becomes `cities.v2.tsv`, never an edit of `v1`.
- `reference/dialin.v1.json`: the dial-in rules (ADR 0083 point e, M12-T20): per method id, which changes to try for a criterion rated too high or too low, as ordered ids (`grind_finer`, `grind_coarser`, `water_hotter`, `water_cooler`, `time_longer`, `time_shorter`, `dose_more`, `dose_less`). `criterion` is an id of `criteria` or `intensity_dimensions` (so `bitterness` works); `direction` is `too_high` or `too_low`. Ids only, no text (the phrases live in the app's catalogue), no rating, no community data; it names `vocabulary_version` 7 and defines no list, so no vocabulary version changes, and it is not in `openapi.yaml`. A method that has no rules (both machine methods, whose wheels are not a recipe) holds an empty list, so a machine method never has a grind change; a change that moves a field its method does not have is refused (cold brew has no water temperature). `lib/dialin.mjs` and `test/dialin.test.mjs` are the lint. A new rule set is a new file (`dialin.v2.json`), never an edit of `v1` once the app ships it.
- `conversion/score_cases.json`: numbers-only cases of the score conversion between vocabulary versions (see "Converting scores between versions"). Not vocabulary, not API.
- `lib/`, `test/`, `bin/`, `package.json`: the checks, the lock tool and the API lint (`bin/lint-openapi.mjs` and `bin/lint-admin.mjs`, also run by `scripts/check-no-free-text.sh`). Run `npm ci && npm test` here (Node 22).

## Vocabulary v1

Published on 2026-11-25 after the owner approved it, and locked by `vocabulary/v1.lock.json`. Do not edit any file in `vocabulary/v1/`.

| File | Lists | Other values |
| --- | --- | --- |
| `brew.json` | `methods`, `water_types`, `milk_types`, `water_temp_special` | `ranges`: `dose_g`, `water_g`, `water_temp_c`, `brew_time_s`, `grind_normalised` |
| `criteria.json` | `criteria`, `intensity_dimensions`, `intensity_levels` | `scale` (range of every score), `buy_again` |
| `bean.json` | `processes`, `roast_levels` | |
| `shelf.json` | `bag_sizes` (with `grams`), `price_bands` (with `minimum`, `maximum_exclusive`) | `price_band_basis` (currency and weight the bands refer to) |
| `flavour_notes.json` | `flavour_categories`, each holding `flavour_notes` | `max_picks` |

Not defined yet: roasters (they come from the Open Food Facts brand, ADR 0006), grinders, other equipment. See `vocabulary/CHANGELOG.md`.

## Vocabulary v2

Published on 2026-11-25 after the owner approved it with the amendments of ADR 0011, and locked by `vocabulary/v2.lock.json`. Do not edit any file in `vocabulary/v2/`. For the versions the API, the backend and the app use today, see "Vocabulary v6".

v2 is v1 with three lists added to `bean.json` (ADR 0006, ADR 0011). Every other file is v1 byte for byte except `version` and `status`.

| List | Holds |
| --- | --- |
| `origins` | Producing countries, and regions that name their country with `country` (for example `{ "id": "sumatra", "country": "indonesia" }`), then `blend`, `other`, `unknown` |
| `species` | `arabica`, `robusta` (Coffea canephora), `liberica`, `excelsa`, `arabica_robusta_blend`, `unknown` |
| `varieties` | Arabica cultivars and groups, then `mixed`, `other`, `unknown`. Robusta is a species, so it is in `species`, not here |

`java` is both an origin (the island) and a variety (the cultivar). Namespaces are separate, so that is allowed; the generated Swift types are `Vocabulary.Origin.java` and `Vocabulary.Variety.java`.

## Vocabulary v3

Tasks M2-T2 and M2-T4, D13, ADR 0021 and ADR 0029. Published on 2026-11-26 after the owner approved the draft as it stood (the grinder list and scales, the three grinders without a scale, the 0.5 step for `df64`, the `sage_` ids and the method field rules), and locked by `vocabulary/v3.lock.json`. Do not edit any file in `vocabulary/v3/`.

v3 is v2 with two additions to `brew.json`, and two ids in `bean.json`: `processes` gains `unknown` and `species` gains `other` (ADR 0029); `roast_levels` stays a scale without either. Every other file is v2 byte for byte except `version` and `status`.

| Key | Holds |
| --- | --- |
| `grinders` | Common home hand and electric grinders, then `pre_ground` and `other`. A grinder may carry `scale`, the range of the numbers on its own dial or of its clicks from zero, in steps of 1 or 0.5. `pre_ground`, `other` and grinders whose dial is not in steps of 1 or 0.5 have no scale. |
| `field_rules` | For each `BrewParameters` field that only some methods allow, the methods that allow it: `{ <field>: { "allowed_methods": { <method>: true } } }`. A field without a rule is allowed with every method. |

The rules in v3 (the D13 decision):

- `water_temp_special` (`cold`): `cold_brew` only.
- `water_temp_c`: every method except `cold_brew`, `moka_pot` and `cezve`.
- `grinder` and `grind_setting`: every method except `fully_automatic`.
- `grind_setting` needs a `grinder` whose entry has a `scale`, and lies on that scale (`SCALED_FIELDS` in `lib/vocabulary.mjs`). With `pre_ground`, `other` or another grinder without a scale, it is absent; `grind_normalised` still records the coarseness.
- `dose_dg`, `water_g`, `brew_time_s`, `grind_normalised`, `water_type` and `milk`: every method.

A field that a method does not allow must be absent; the server answers 400 (M2-T5). `grinder` and `grind_setting` are new `BrewParameters` fields (`Grinder`, `GrindSetting`). `grind_setting` is a number from 0 to 240 in steps of 0.5, the widest scale, with `dependentRequired: { grind_setting: [grinder] }`; the server checks it against the scale of the grinder sent (M2-T5). A request that sends `grinder` must say `vocabulary_version` 3 or later. Both are export columns, after `grind_normalised`.

## Vocabulary v4

Task M2-T73a. Published on 2026-11-30 and locked by `vocabulary/v4.lock.json`. Do not edit any file in `vocabulary/v4/`. v4 is v3 plus two lists in `shelf.json`: `roaster_radii` (10, 25, 50, 100 km; default 50) and `coffee_shop_radii` (250 m, 500 m, 1 km, 2 km; default 1 km), each entry `{ id, meters, is_default }`. They are device-local Settings choices, never in the API (`UNBOUND_LISTS`). The API allows `vocabulary_version` 1 to 4 (until v5), the backend loads all four, and the iOS app bundles v4 (until v5).

## Vocabulary v5

Task M4-T6 (ADR 0043). Published on 2026-12-01 and locked by `vocabulary/v5.lock.json`. Do not edit any file in `vocabulary/v5/`. v5 is v4 plus a new file, `feedback.json` (`FILES_SINCE` in `lib/vocabulary.mjs`: the file exists from v5 on, never before, and `feedback.schema.json` requires it from there): the lists `feedback_topics` (`wish`, `problem`, `praise`, `other`) and `placement_events` (`shown`, `tapped`, `opened_in_store`), and the range `ranges.feedback_satisfaction` (1 to 5, step 1; the answer is optional in the request). Labels in en and de. The two lists are also in `audit/v1/audit.json` for the admin API, and `checkMirroredLists` keeps the ids equal. The API follows in 0.13.0: `VocabularyVersion.maximum: 5`, `POST /feedback` and `POST /placement_events` (see "Exceptions" for the one free-text field), so the API allows `vocabulary_version` 1 to 5, the backend loads all five, and the iOS app bundles v5. A request that sends a feedback topic or a placement event must say `vocabulary_version` 5 (the lists do not exist before).

## Vocabulary v6

Task M2-T132 (ADR 0057). Published on 2026-12-05 and locked by `vocabulary/v6.lock.json`. Do not edit any file in `vocabulary/v6/`. v6 is v5 except for `version` and `criteria.json` `scale`: 1 to 5 in half steps (five beans), where v1 to v5 have 1 to 10. No list, id or label changes. The API (0.20.0) allows `vocabulary_version` 1 to 6 and the backend loads all six. The iOS app stayed on v5 while the backend followed; M2-T140 removed that pin, and the app bundles v6 (v7 since M9-T2).

`Score` in `openapi.yaml` has the widest bounds over all published versions (1 to 10, step 0.5), because stored ratings of v1 to v5 are returned as they are. The version a request sends decides what it may hold: with 6, a score is 1 to 5; with 5 or less, 1 to 10. `criteria.scale` is the only range that may differ between versions (`UNION_RANGES` in `lib/openapi.mjs`, and its step may not); the lint refuses any other difference.

## Vocabulary v7

Task M9-T2 (ADR 0071). Published on 2026-12-07 and locked by `vocabulary/v7.lock.json`. Do not edit any file in `vocabulary/v7/`. v7 is v6 with changes in `brew.json` only:

- `methods` entries carry `tier` (`basic` or `advanced`) and `order` (unique whole numbers, lowest first, the order of likelihood; every basic method before every advanced one). The list itself keeps the ids in the order of v1 to v6 with `pod_machine` last, so code that reads it in file order is unchanged (the picker, statistics and reference recipes follow `order` once the app tasks M9-T5 to T9 read it); the app lists a tier by `order` and never sorts by label. New method `pod_machine`; no id removed or renamed. Schema: `brew.schema.json` requires both from v7 on and forbids them before (`method_item`).
- New lists `machine_strength` (`mild`, `medium_mild`, `medium`, `strong`, `extra_strong`) and `machine_amount` (`ristretto`, `espresso`, `coffee`, `long`, `extra_long`), each entry an `id` and an `order`. Required from v7 on, forbidden before. The ids are scoped to their list: a generator that emits one type per list (not one namespace for all ids) copes with `espresso` being a method and a step; the iOS generator emits `Vocabulary.MachineAmount.espresso` next to `Vocabulary.Method.espresso`.
- `field_rules` (the rules of ADR 0071 point 4): `machine_strength` and `machine_amount` only with `fully_automatic` and `pod_machine`; `dose_dg`, `water_g`, `grind_normalised`, `grinder` and `grind_setting` with every method but those two; `water_temp_c` as before (not with `pod_machine`); `brew_time_s`, `water_type` and `milk` with every method. `checkSemantics` fails when a method `order` repeats, an advanced method comes before a basic one, or a wheel `order` is not ascending in its list.
- **Old brews.** A brew is validated against the `vocabulary_version` stored with it. A brew saved with 6 or earlier keeps its v6 rules: a `fully_automatic` brew keeps its grams and never takes a wheel, and it is still valid when read, edited or repeated with that version. The rules above apply to brews created or edited with 7 or later. Nothing is migrated.
- **Labels.** en and de for every new id. The labels `methods.espresso` ("Espresso (portafilter)", de "Siebträger") and `methods.batch_filter` ("Filter coffee", de "Filterkaffee") changed in `i18n/` only, which holds no published file.
- The score scale of v7 is that of v6, so `conversion/score_cases.json` now converts onto v7 (the cases of v6 and v7 are identities).
- The API (0.26.0) allows `vocabulary_version` 1 to 7; the backend loads all seven. **The iOS app is on v7 since M9-T6** (2026-12-08, after the dev deploy of M9-T3; it stayed on v6 through M9-T2 to M9-T4 so that no screen changed before the wheels existed): `APP_VOCABULARY_VERSION` in `scripts/generate-ios-vocabulary.mjs` is the pin, and both generators and their `--check` use it. The app has the v7 field rules, sends `vocabulary_version` 7 for a new brew, offers `pod_machine` and the two wheels, and keeps the grams and the version of an old `fully_automatic` brew. `ios/Cupmark/Generated/API.swift` uses the vocabulary's own types for the wheels (`Vocabulary.MachineStrength`, `Vocabulary.MachineAmount`). The pin stays a constant of its own: when a later version is published before the app is ready, a list the pinned vocabulary lacks becomes an API-local enum (`options.ahead` of the API generator), as the wheels were under v6. The field rules of every published version are generated whatever the pin (`Vocabulary.fieldRulesByVersion`, M9-T4), so the app applies to a brew the rules of the version stored with it.

### Machine brews, recipe answers and aggregates (API 0.25.0, ADR 0071 points 3 to 6)

- `BrewParameters` (so a brew, a recipe and their requests) gains the optional `machine_strength` (`MachineStrength`) and `machine_amount` (`MachineAmount`), ids of the two v7 lists. The CSV export gains the two columns after `milk` (brew and recipe rows; empty when absent). Additive and optional: a client built on 0.24.0 keeps working. The server answers 400 for a wheel with a method that does not allow it or with `vocabulary_version` below 7, and for `dose_dg`, `water_g`, `grind_normalised`, `grinder` or `grind_setting` with a machine method when the version is 7 or later.
- **No `aggregation/v2`.** The gram buckets of `aggregation/v1/` are unchanged: the grams of `fully_automatic` brews logged before v7 keep counting where they counted (ADR 0071 point 6.1), and `pod_machine` is in no set. The step counts are counts per step id of the two closed lists (keyed `machine_strength_<id>` and `machine_amount_<id>` in the stored item; the lists are immutable per version, so no bucket file is needed). `checkBuckets` exempts the machine methods (the methods of the `machine_strength` rule) from "has no bucket set" and "may not carry this field".
- **Reference recipes** (`reference/recipes.v1.json`) hold no gram range for `pod_machine`, and none for `fully_automatic` either (the bundled set has no entry of either): nothing to remove. A reference recipe is never a step.
- **What the recipe endpoints answer for a machine method** (`GET /beans/{bean_id}/recipes/top?method=fully_automatic|pod_machine`): the optional parts `machine_strength` and `machine_amount` of `TopRecipes`, each the id of the step with the largest weighted count in the top group (a tie goes to the step with the smaller `order`), each its own part with its own 3-rater minimum, left out below it (the response does not say which). `ratio`, `water_temp_c`, `grind_normalised` and `brew_time_s` keep their rules: a `fully_automatic` bean with old gram cups still answers its gram parts. A method that is not a machine method never carries the two step parts. Steps are never put next to a gram range and no mean of steps is served. `GET /beans/{bean_id}/community` is unchanged (it holds the overall mean per method, up to 13 methods now).

## Converting scores between versions

A score is stored as it was sent, with its brew's `vocabulary_version`, and is never rewritten. Where it is shown or averaged on a newer scale, the one rule is:

> converted = max(newer minimum, score x newer maximum / older maximum)

Both scales are the `scale` of that version's `criteria.json`; no number is typed in code. The result is never rounded to a half step for averaging: 7.5 of 10 is 3.75 of 5. A score of a version with the same scale as the newer one is unchanged (v6 on v6). Below the newer minimum it is the newer minimum: 1.5 of 10 is 1 of 5. Only scores convert: intensities, buy again, flavour notes, `grind_normalised` and the feedback satisfaction do not. The rule goes from an older scale to a newer one only; nothing converts back.

`conversion/score_cases.json` holds cases as numbers only (`from_version`, `to_version`, `score`, `converted`). `test/conversion.test.mjs` checks them against the rule, and the backend (M2-T133) and iOS (M2-T138) tests read the same file. A new scale adds cases there.

## Aggregation contract (M3-T2, ADR 0035)

`aggregation/v1/` holds what the nightly rebuild and its readers agree on besides the vocabulary. It sits outside `vocabulary/v<N>/` on purpose: it adds no vocabulary list, so no vocabulary version changes and no published version is edited. The backend (M3-T4 and later) loads `reasons.json` and `histogram_buckets.json` at runtime, or uses types generated from them (M3-T3 decided: types and data are generated into `backend/src/generated/aggregation.ts` by `npm run generate`, and `check:generated` fails on drift); it does not import `REASON_IDS` or the scale map from `contracts/lib`, which exist for the checks only. One runtime source, and it never writes the ids or edges again. Not in `openapi.yaml`: no route returns aggregates in M3.

| File | Holds | Schema |
| --- | --- | --- |
| `aggregation/v1/reasons.json` | The closed list of plausibility reason ids, in the order the rules run (ADR 0035 point 4): `no_consent`, `unrated`, `brewed_in_future`, `brewed_before_roast`, `burst`, `bag_dose_exceeded`, `straight_lining`, `daily_cap_exceeded` | `aggregation/schema/reasons.schema.json` |
| `aggregation/v1/histogram_buckets.json` | The histogram buckets of the four recipe parameters of docs/04 F4: `ratio`, `grind_normalised`, `water_temp_c`, `brew_time_s` | `aggregation/schema/histogram_buckets.schema.json` |

Checks live in `lib/aggregation.mjs` and run in `test/aggregation.test.mjs`. Both files are a closed list of ids and integers: no label, no text. Reason ids appear only in logs (M3-T8) and in the judge's result, never in the app, so they have no `i18n` labels; the i18n test covers vocabulary ids only. If a reason is ever shown to a person, add a labels namespace and a test then. Ids are stable forever and never reused; a new reason is a new id added at the end of the list with a new `aggregation/v<N+1>/` (copy, change, never edit `v1` once a backend has stored counts keyed by its ids).

### Histogram buckets

- A parameter has one or more `sets`. Each set names the `methods` it applies to and an ordered list of `buckets`. A method is in exactly one set per parameter. The sets of `water_temp_c` hold exactly the methods that the v3 `field_rules` allow (`cold_brew`, `moka_pot` and `cezve` have none); the other parameters cover all twelve methods that existed in v3 (vocabulary v7 adds `pod_machine`, which has no set, ADR 0071). Ratio and brew time have sets per method group because espresso, filter, immersion and cold brew differ by an order of magnitude; the grind has one set because its rule does not differ by method.
- A bucket is `{ id, from, to }` with integer edges in the parameter's scaled unit, `from` inclusive, `to` exclusive. Integers only, so the edges are exact (ADR 0004) and bucketing needs no floating point. The scale per parameter: `ratio` 10 (tenths of water per coffee, 15 is 1:1.5, 150 is 1:15), `grind_normalised` 2 (halves, so 1 to 10 is 2 to 20), `water_temp_c` 1, `brew_time_s` 1.
- The ratio is derived, not stored on a brew: `100 x water_g` against `edge x dose_dg` (dose is in tenths of a gram), so a value is in a bucket when `100 x water_g >= from x dose_dg` and `100 x water_g < to x dose_dg`. Both sides are integers; there is no division. A cup with no water or no dose is not in the ratio histogram.
- Buckets of a set are contiguous (each `from` is the previous `to`), do not overlap, and cover the vocabulary range of the field: the first bucket starts at the lowest value (ratio: 0), the last ends one step above the highest (ratio: above 3,000 tenths, the largest water over the smallest dose). The test derives these bounds from `vocabulary_version`.
- Bucket ids are `<parameter>_<set>_from_<from>`, unique across the whole file, so one map can hold the buckets of every method group (the `AGG#ALL` item mixes methods). A cup that does not carry the parameter, or whose method has no set for it, adds to no bucket.
- A change of any edge or set is a new `aggregation/v<N+1>/histogram_buckets.json`, never an edit of `v1` after a backend has used it. Removing or renaming an id is breaking and needs an ADR.

### Aggregate item shapes

Three item kinds, written only by the nightly rebuild and read only through `readAggregate` (ADR 0035 point 10): `AGG#ALL` (a bean, all methods), `AGG#METHOD#<method>` (a bean and one method) and `AGG#TOP#<method>` (a bean and one method, the top-scoring quarter of cups, ADR 0047; see below). The first two have the same attributes, so one type serves both. From M2-T134 scores in all three are summed on the latest scale (beans, ADR 0057) as integer quarter beans: every cup's score is converted ("Converting scores between versions") and times 4, so 1 to 5 beans is 4 to 20. v1 to v5 half steps become whole quarter beans (7.5 of 10 is 15), v6 half steps even ones; a converted value below 1 bean is 4. Rankings (`RANK#<facet>`) hold ordered bean ids and the `run_day` stamp, nothing else (no rater count: M4 gets a bean's rater count from `readAggregate`). Attribute names are snake_case. Every key of every map is an id from the vocabulary (criterion, intensity dimension, intensity level, flavour note) or one of the fixed attribute names defined here (`yes` and `no` under `buy_again`; `criteria.json` defines buy_again as a boolean, not a list), or from `aggregation/v1/histogram_buckets.json`, or (machine methods, ADR 0071) `machine_strength_<step id>` and `machine_amount_<step id>` under the `histograms` parameters `machine_strength` and `machine_amount`; every value is a non-negative integer; the only other string is `run_day`, an ISO date. No user id, no list of raters, no text.

| Attribute | Shape | Meaning |
| --- | --- | --- |
| `run_day` | ISO date `YYYY-MM-DD` | UTC day of the run's single run-time read. A read on a day more than `MAX_AGE_DAYS` (3) after it is "not available" (ADR 0035 point 7a) |
| `weight_denominator` | integer, 2520 (`L`) | Weights are `L / n`; stored so a reader can check the item |
| `score_units_per_bean` | integer, 4 | The unit of `sum` and `sum_of_squares` (quarter beans). On `AGG#ALL` and `AGG#METHOD#<method>`. An item without it was written before M2-T134, holds half points of the 1 to 10 scale, and is read as "not available", never converted by guess |
| `raters` | integer | Distinct users with at least one counted cup for the item (a count, never a list). The 3-rater threshold applies to it |
| `criteria` | map `<criterion id>` to `{ weighted_count, sum, sum_of_squares }` | `weighted_count`: sum of weights of counted cups; `sum`: sum of weight x quarter beans (4 to 20); `sum_of_squares`: sum of weight x quarter beans squared. All eight criteria are required on a rated cup, so each has the same `weighted_count` and needs no rater count of its own |
| `intensities` | map `<dimension id>` to map `<level id>` to weighted count | Only cups that carry that dimension |
| `notes` | map `<flavour note id>` to weighted count | Only cups that carry notes |
| `buy_again` | `{ yes, no }`, weighted counts | Only cups that carry it (ADR 0026) |
| `histograms` | map `<parameter>` to map `<bucket id>` to weighted count | Parameters of `histogram_buckets.json`; bucket ids from the file. From M9-T3 (ADR 0071) also the machine step parameters `machine_strength` and `machine_amount` of the machine methods, with bucket ids `machine_strength_<id>` and `machine_amount_<id>` (`<id>` a step id of the vocabulary list); no bucket file. `AGG#ALL` holds them too but nothing reads them there |
| `raters_by_part` | `{ buy_again, notes, intensities: { <dimension id>: n }, histograms: { <parameter>: n } }` | Distinct users with at least one counted cup that carries that part. A reader withholds a part whose own count is below 3 (ADR 0035 point 10) |

#### `AGG#TOP#<method>` (ADR 0047)

Written for a bean and method only when the method item has at least `TOP_MIN_METHOD_RATERS` (20) raters and the top group is not larger than half the weight (a tie that swallows the quarter writes no item). Same style as above: integers and fixed names only, no free text, no user id, no list of raters, no criteria, notes, intensities or buy-again.

| Attribute | Shape | Meaning |
| --- | --- | --- |
| `run_day` | ISO date | As on every aggregate item |
| `weight_denominator` | integer, 2520 | As on every aggregate item |
| `raters` | integer | Distinct users with at least one cup in the top group |
| `histograms` | map `<parameter>` to map `<bucket id>` to weighted count | Only the buckets of the method's set per parameter, over the top group's cups; same `histogram_buckets.json` (`aggregation/v1`, no new version); for a machine method also the step parameters `machine_strength` and `machine_amount` with bucket ids `machine_strength_<id>` and `machine_amount_<id>`, served as the most chosen step |
| `raters_by_part` | `{ histograms: { <parameter>: n } }` | Distinct users with a top-group cup that carries the parameter; a reader withholds a part below 3 |
| `cut_overall` | integer, quarter beans 4 to 20 | The cut score of the quarter, for tests and logs only. Never served: the contract forbids a property of that name (`findAggregateCounters`) |

The route `GET /beans/{bean_id}/recipes/top?method=<id>` serves, per part with 3 or more raters, a range computed on read from the integer counts (`low` is the `from` edge where the running weight first reaches a quarter of the part total, `high` the `to` edge where it first reaches three quarters; comparisons by cross-multiplication). Edges are bucket edges in the scaled unit of `histogram_buckets.json` (ratio tenths, grind halves, temperature degrees, time seconds). An outer edge of a set is not a value: that side is omitted, and a range with neither side omits the part. A test checks that every edge is an exact integer and that the schema bounds of `low` and `high` are the outer edges of the bucket file.

Notes:

- Integers only. Per cup the bounds are 50,400 per `sum` and 1,008,000 per `sum_of_squares` (20 x 2520 and 400 x 2520); the largest unit is 20 in quarter beans as it was in half points, so the bounds did not change. The builder asserts `Number.isSafeInteger` after every addition and fails the run on overflow (M3-T3). Mean and spread are computed on read, from integers, and never stored.
- An item with no counted cup does not exist. A bean below 3 raters still has its item; it is stored, not served.
- `run_day` is on every aggregate and ranking item. An unchanged `AGG#` item is rewritten only to refresh the stamp once it is 2 days behind the run (ADR 0035 point 8).

## CoffeeDB mapping tables (M7-T19, ADR 0053 point 5)

`mappings/coffeedb/v1/` translates what CoffeeDB sends into ids of vocabulary v5, which every file names as `vocabulary_version`. It sits outside `vocabulary/` like `aggregation/`: it defines no list, so no vocabulary version changes. Not in `openapi.yaml`: CoffeeDB's reference ids never appear in the API (ADR 0053 point 2). The backend's direct lookup (M7-T22, ADR 0067; the import of M7-T21 was removed) is the reader and uses types or data generated from these files. The files hold ids and our own keywords only: no CoffeeDB name, description or other text (the repository is public).

| File | Maps | To |
| --- | --- | --- |
| `processes.json` | 43 processing method ids | `processes` |
| `varieties.json` | 152 variety ids | `varieties` |
| `countries.json` | 87 ISO 3166-1 alpha-2 codes, lowercase | `origins`, countries only (never a region) |
| `roast_levels.json` | `light`, `medium-light`, `medium`, `medium-dark`, `dark`, `omni` | `roast_levels` |
| `flavour_keywords.json` | our own English and German tasting-note words | the 13 `flavour_categories` of `flavour_notes.json` |
| `source_ids.json` | snapshot of the source ids above, fetched on `fetched_on` | |

Rules:

- A table row is `{ source_id, target_id }`. Every snapshot id has exactly one row. `target_id` is a vocabulary id or `unmapped`.
- `unmapped`, and any id that is not in the table, is dropped and counted by the backend, never guessed and never turned into `other`, `unknown` or `blend`.
- A source id is mapped when it names the same thing as the target, or a variant of it: a spelling, a colour form of a variety, a honey colour, an anaerobic or carbonic form of a process, or a cold or double washing (still washed). A cross, a derived cultivar, a species, a decaf process, and an added microbe or technique that v5 cannot express stay `unmapped`. `semi-washed` stays `unmapped` (as in ADR 0050).
- Countries come from the code alone; a region such as Hawaii or Sumatra is not derived. A vocabulary country that the snapshot does not list has no row.
- Matching a tasting note (for M7-T21): normalise to NFC, lowercase, turn every character that is not a letter into a space and collapse spaces; match keywords as whole words, longest first (most words, then most characters), and do not reuse a matched word (`orange blossom` is floral, not citrus). A note gives the set of all matched categories, possibly none. There is no substring or stem matching.
- Checks are in `lib/mappings.mjs`, tests in `test/mappings.test.mjs`, one schema per file in `mappings/coffeedb/schema/`. A changed table is a new `v<N+1>/` once a backend has used `v1`, never an edit.

## File shapes

Generators and tests rely on these rules.

- A `v<N>/` directory holds only `<name>.json` files with a snake_case name: no subdirectories, symlinks, hidden files or other files.
- Every file has `version` (equal to its directory) and `status` (`draft` or `published`). All files of one version share one status.
- Every array in a vocabulary file is a list: a non-empty array of objects with an `id`. An array of strings, numbers, arrays or id-less objects is an error, whatever the schema says.
- The property name that holds the array is the list's namespace, and a namespace lives in exactly one file. Ids are lowercase snake_case and unique within their namespace; the same id may appear in two namespaces (`acidity` is a criterion and an intensity dimension).
- A range is `{ "minimum", "maximum", "multipleOf" }`, all three required, bounds inclusive.
- An entry may name a parent entry of its own list only where `PARENT_REFERENCES` in `lib/vocabulary.mjs` says so: today only `origins`, with `country`. The parent is an id of the same list, never the entry itself, never a catch-all id (`NON_PARENT_IDS`: `blend`, `mixed`, `other`, `unknown`), and has no parent of its own, so the hierarchy has two levels. The schema allows the attribute on `origins` entries only. Generators emit it as a typed reference (`Vocabulary.Origin.country` in Swift).
- An entry may carry a range of its own only where `ENTRY_RANGES` in `lib/vocabulary.mjs` says so: today only `grinders`, with `scale` (from v3). It is optional and a full range, its bounds sit on its step, and the step is exact in binary floating point (ADR 0004), so the API can send the value as a plain number. `pre_ground` and `other` (`UNSCALED_IDS`) never have one, and the schema allows the attribute on `grinders` entries only. Generators emit it as a typed optional range (`Vocabulary.Grinder.scale` in Swift).
- `brew.json` may hold `field_rules` (from v3): an object keyed by `BrewParameters` field name, never `method`, each `{ "allowed_methods": { <method id>: true } }` with the methods in the order of `methods`, at least one and not all of them. It holds no array, so it is not a list and has no labels. `SCALED_FIELDS` in `lib/vocabulary.mjs` names a field whose value lies on the range of an entry picked in another field (`grind_setting` on the `scale` of the `grinder`); every method that allows it also allows the field it depends on.
- A language file is `{ "language", "labels": { <namespace>: { <id>: text } }, "questions": { "criteria": { <id>: text } } }`.

## What the tests enforce

- Every vocabulary file validates against its schema; a file without a schema fails, and so does a schema without a file.
- Ids are snake_case and unique per namespace.
- Every id has a non-empty label in `en.json` and `de.json`, every criterion has a question, and no label or question exists for an id the vocabulary does not define.
- Ranges sit on their step, and price bands cover the axis from 0 upward without gap or overlap.
- Every parent reference (`country` on a region) names an entry of the same list that has no parent itself, and the attribute appears in no other list.
- Every entry range (`scale` on a grinder) is a range on its own step, the step is exact in binary, `pre_ground` and `other` have none, and the attribute appears in no other list.
- Every method field rule names a method of its version and a `BrewParameters` field (including `grinder` and `grind_setting` from v3), never `method`; `grind_setting` is allowed only where `grinder` is.
- A version directory holds nothing but vocabulary files, and every array is an id list.
- A method of v7 has a `tier` and a unique `order` (basic before advanced); the two wheels have ids and ascending `order` (`checkSemantics`); the v7 rules are pinned (`test/vocabulary.test.mjs`, "v7").
- `checkFieldRules` runs for every version from 3 on, and `lib/openapi.mjs` shares `isExactStep` with `lib/vocabulary.mjs`.
- `conversion/score_cases.json` holds numbers only, and every case follows the conversion rule with the scales of `criteria.json` (`test/conversion.test.mjs`).
- `mappings/coffeedb/v1/` validates against its schemas; every snapshot id has one row; every target exists in vocabulary v5; keywords are lowercase words or short phrases without duplicates (`test/mappings.test.mjs`).
- `aggregation/v1/` validates against its schemas; the reason ids are exactly the eight of ADR 0035; histogram buckets are contiguous, non-overlapping, cover the field ranges of the vocabulary version they name, name every method once per parameter (temperature only the methods whose field rule allows it), have unique ids and integer edges (`test/aggregation.test.mjs`).
- A version marked `published` has a lock, and every file in it matches the lock byte for byte (CRLF is read as LF, so line endings cannot break it; `.gitattributes` also keeps `contracts/vocabulary/**` at LF). A changed, added or removed file fails, and so does a lock whose version directory is gone.

## Publishing a version

A published version is never edited. To change any list, value or range:

1. Copy the latest `vocabulary/v<N>/` to a new `vocabulary/v<N+1>/` and set `"version": <N+1>` and `"status": "draft"` in every file there. Make the change in the new directory only. Removing or renaming an id is breaking and needs an ADR in `docs/decisions/`.
2. Extend the schemas and the labels in both languages, and record the change in `vocabulary/CHANGELOG.md`. While a version is `draft` it may be edited freely.
3. When the owner has approved it (always required if the flavour notes changed), set `"status": "published"` in every file of the new version.
4. Run `npm run lock -- <N+1>`. This writes `vocabulary/v<N+1>.lock.json` and refuses if a lock already exists or if any file is still `draft`. Commit the lock in the same pull request.
5. Follow the version in the API, in the same pull request (`npm test` fails until you do): add the new ids to their enums, bind every new list (`vocabulary list <name> is not used by any schema` names the ones missing), and raise `VocabularyVersion.maximum` to the new version. Then run `npm run generate` in `backend/`, and `node scripts/generate-ios-api.mjs`. The app follows the latest published version: run `node scripts/generate-ios-vocabulary.mjs` and `node scripts/generate-ios-api.mjs`, and move the Xcode project's folder reference to the new `vocabulary/v<N>` (`--check` fails until all agree). If the app must stay behind for a while (as it did on v5 from M2-T132 to M2-T140, and on v6 from M9-T2 until M9-T6), add a pin to the generator in that pull request and remove it when the app follows.
6. Run `npm test` here, and the checks of `backend/` and `scripts/`.

For v2, step 5 was: the `Origin` (`x-vocabulary: origins`), `Species` (`x-vocabulary: species`) and `Variety` (`x-vocabulary: varieties`) enums in `components.schemas`, optional `origin`, `species` and `variety` in `BeanAttributes`, and `VocabularyVersion.maximum: 2`. A request that sends any of them must say `vocabulary_version: 2` (or later); the server checks each value against the version sent (ADR 0004), so the same attributes with version 1 are rejected. The tests that use an unpublished version now send 7.

Never regenerate, edit or delete an existing lock file. If a test reports `changed in a published version`, undo the edit and make it in a new version instead.

Adding a list means: add it to a vocabulary file, extend that file's schema, add labels in both languages.

## The API

`openapi.yaml` holds the free-tier routes: barcode lookup in the catalogue and, for an unknown barcode, at Open Food Facts through the server; bean create and read, the stored copy of a catalogue image, label photo upload and completion, shelf, brews with ratings, recipes, profile, CSV export, account deletion, and the health route. The entitlement and subscription routes (M4-T2), the community and rankings read routes (M4-T3) and the top recipes route (M4-T5) of the paid tier are in it, and so are the feedback and placement counter routes (M4-T6), and the free pick-flow read routes (M7-T20, direct lookup since 0.22.0, M7-T72); the other paid routes are not yet. Every route requires the bearer token except `GET /health` and `POST /apple/notifications` (see "Exceptions"). The reasons for the choices below are in `docs/decisions/0004-api-representation-of-vocabulary-values.md`.

### Rules the lint enforces

`lib/openapi.mjs` walks every schema: components, parameters, request and response bodies, nested properties, `items`, `oneOf`, `anyOf`, `not`, and every `$ref` target. It fails on:

- a string without `enum`, an anchored `pattern` (`^...$`) or a `format` of `date` or `date-time`. The only other strings are the raw response bodies (`RAW_RESPONSE_MEDIA_TYPES`), each exactly `{ type: string, contentMediaType: <its media type> }` and only directly in the response of an operation under `paths` (never in `components.requestBodies`, `components.responses`, a callback or a webhook, where it would be an unconstrained string a client sends): the CSV export under `text/csv`, a catalogue image under `image/jpeg`, and a catalogue picture under `image/jpeg` or `image/webp` (since 0.26.0); and response-only text from Open Food Facts or CoffeeDB (see "Exceptions");
- a `pattern` that is wide or unbounded: `.`, `\S`, `\s`, `\w`, `\W`, `\D`, `\p{...}`, `\P{...}`, a negated class `[^...]`, or a `*`, `+` or `{n,}` quantifier. A pattern must name its characters and bound its length, like `^[0-9]{12,13}$`;
- any schema keyword outside an allowlist (`SCHEMA_KEYWORDS` in `lib/openapi.mjs`), so `prefixItems`, `contains`, `if`/`then`/`else`, `dependentSchemas`, `propertyNames`, `unevaluated*`, `patternProperties`, `const` and exclusive bounds cannot slip in unchecked;
- a number or integer without `minimum` and `maximum`, or with a `multipleOf` that is not exact in binary floating point (see "Decimal steps");
- an object without `additionalProperties: false`, or with `required` names it does not define;
- an array without `items` or `maxItems`;
- a schema without one `type` (unless it is a `$ref`, `oneOf` or `anyOf`), any `allOf` (it defeats `additionalProperties: false`; nest objects instead), a `$ref` with sibling keywords other than `description`, a non-local or dangling `$ref`, `patternProperties`, and a `not` other than `{ required: [...] }`;
- a property, parameter or path segment that would name a user. The name is turned into snake_case (`ownerId` becomes `owner_id`) and fails if any whole token is `user`, `users`, `owner`, `owners`, `sub` or `uid`, or if it is one of a few exact names such as `subject` or `account_id`. So `cognito_sub` fails and `subscription` does not. The user is always the token's subject.

### Exceptions

There are exactly four kinds, defined in `lib/openapi.mjs` (`FREE_TEXT_*`, `FEEDBACK_*`, `CURATED_*` with `TYPED_TEXT_FIELDS`, `UNAUTHENTICATED_ROUTES`) and nowhere else: response-only text (from Open Food Facts, since 0.15.0 from CoffeeDB, and since 0.23.0 a published curated entry), the request-only feedback message, the request-only curated text a trusted contributor types (since 0.23.0, ADR 0060, ADR 0069), and routes without the token (`GET /health` and, since 0.10.0, `POST /apple/notifications`). Tests show each one passing where it is allowed and failing everywhere else.

**Response-only text from Open Food Facts (ADR 0005).** The server fetches the product name and brand by barcode and returns them in `Bean.open_food_facts` and from `GET /barcodes/{barcode}/open_food_facts` (schema `OpenFoodFactsProduct`). A string without `enum`, `pattern` or `format` passes only if it has all of:

- `x-free-text-from: <source>`, one of `FREE_TEXT_SOURCES` (`open_food_facts`, `coffeedb` since 0.15.0, ADR 0053 point 3, and `curated` since 0.23.0, ADR 0069, only on the fields of `CURATED_PUBLISHED_TEXT`), which also records the field's source (D5);
- `readOnly: true`;
- an integer `maxLength` from 1 to 200 (`FREE_TEXT_MAX_LENGTH`), and if given a `minLength` no larger. The one longer field is the roaster's description (`LONG_FREE_TEXT`, 2,000, ADR 0076, see below).

And no request may reach it: `findRequestFreeText` walks every request body, parameter and callback of every operation, plus `components.requestBodies` and `components.parameters` even when unused, follows every `$ref` and looks at every nested value, not only the keywords the lint knows. A marked field reachable from any of them fails, naming the field and the request. `x-free-text-from` on anything but a string fails, and so does `readOnly` without it. The image is not free text either: `image_id` is a server-generated id (the `Id` pattern) that names the server's stored copy (ADR 0011), fetched with `GET /catalogue_images/{image_id}`. No URL is returned, and the app never contacts Open Food Facts. Invariant 1 holds as written: no client sends text.

**The feedback message: request field, and the caller's own export (ADR 0043, ADR 0017, CLAUDE.md invariant 1).** `FeedbackRequest.message`, the body field of `POST /feedback`, is the one string a client sends that is not an id, a pattern or a date. It passes only with all of:

- `x-free-text: feedback` (`FEEDBACK_KEYWORD`, `FEEDBACK_MARKER`), on exactly `#/components/schemas/FeedbackRequest/properties/message` (`FEEDBACK_FIELD`); the same marker anywhere else is a defect and that string is still free text (`lintSchemas`);
- an integer `maxLength` of exactly 1000 (`FEEDBACK_MAX_LENGTH`), no `enum`, `pattern`, `format`, `contentMediaType`, `readOnly` or `x-free-text-from`.

Since 0.16.0 the message also comes back in exactly one place, the caller's own CSV export: the `message` column of the `feedback` item type (see "CSV export"). That place is marked on the `text/csv` Media Type Object of `GET /export` 200 with `x-free-text: feedback` and `x-csv-free-text-column: message` (`CSV_EXPORT.freeText`). It is response-only, it never sits on a schema or on a request field, and the lint stays as strict as before: the marker anywhere but those two places fails (`checkFeedbackText`), the column named by `x-csv-free-text-column` must be exactly `CSV_EXPORT.freeText.column` and in the feedback item type's columns, and no other item type may fill it (`checkCsvExport`). Moving the marker to another column, another media type, response or schema, or adding a second one, each fails (mutation tests in `test/openapi.test.mjs`).

Since 0.23.0 a submission's typed name and maker (ADR 0069) come back in exactly one place too, the same export of the caller's own data: the `name` and `maker` columns of the `contribution` item type, named on the same media type by `x-csv-curated-text-columns: [name, maker]` (`CSV_EXPORT.curatedText`). `checkCsvExport` fails if that list sits anywhere else, names other columns, or another item type fills one of them; `checkCuratedText` fails unless it names exactly the typed fields of `ContributionInput`, or if the media type carries `x-free-text: curated` instead. No JSON response reaches the typed fields, the caller's own included.

`checkFeedbackText` also fails if the marker is missing from the request field or the export media type, or sits on a second field; if any response (every status of every operation, `components.responses`, callbacks, webhooks) reaches a marked field through any number of `$ref`s, so no route returns a message (the export's marked media type object is the one exempt node, and a schema reached from it is not); if a schema the CSV export flattens (`CSV_EXPORT.itemTypes`: `ProfileInput`, `ShelfEntry`, `Brew`, `Recipe`) reaches it; if any request body or parameter other than the body of `POST /feedback` reaches it; and if `POST /feedback` is missing, takes another body schema, or has a response with a body. The other check for `x-free-text-from` (`findRequestFreeText`) is unchanged. `POST /feedback` and `POST /placement_events` need the token, answer `204` with no body, and carry no user id: the user is the token's subject. Placement events carry a placement id and an event id per item, at most 20 items, and no count.

**Curated text: typed by a trusted contributor, published by an admin (ADR 0060, ADR 0069, since 0.23.0).** Two strings a client sends are typed text besides the feedback message: a coffee's product name and its maker, in the body of `POST /contributions` only. Each is its own component schema, `CuratedName` (at most 80 Unicode code points) and `CuratedMakerName` (at most 60), and passes only with all of:

- `x-free-text: curated` (`CURATED_MARKER`) on exactly those two component schemas (`CURATED_TYPED_TEXT`, also listed in `TYPED_TEXT_FIELDS`, the table `lintSchemas` takes); the marker anywhere else is a defect and that string is still free text;
- `type: string`, `minLength: 1` and exactly its `maxLength`, and no `enum`, `pattern`, `format`, `readOnly`, `contentMediaType` or `x-free-text-from`.

`checkCuratedText` also fails if a request body other than the JSON body of `POST /contributions` (`CURATED_SUBMISSION`, whose `ContributionInput.name` and `.maker` must be exact `$ref`s to the two schemas), any parameter or callback, or a `components.requestBodies`, `components.parameters` or `components.callbacks` entry reaches a typed field; and if any response (every status of every operation, `components.responses`, webhooks) or a schema the CSV export flattens reaches one. So no route returns a submission's text, to its sender or to anyone else. What an admin publishes reaches users only as response-only text with `x-free-text-from: curated` on exactly `BeanCurated.name`, `BeanCurated.maker` and `CuratedMaker.name` (`CURATED_PUBLISHED_TEXT`), each with the `maxLength` of its typed field; the marker anywhere else fails. `Bean.curated` is response-only (`RESPONSE_ONLY_FIELDS`: `curated` is `BeanCurated`), so no request reaches it. The server trims the ends, normalises to NFC, refuses empty text and every control character (400), never cuts and never logs the text.

**`GET /health` without the token (ADR 0007).** The operation must declare `security: []`, take no parameters and no body, answer only `200` and `429`, and return `HealthStatus`. `HealthStatus` is exactly `{ type: object, additionalProperties: false, required: [status], properties: { status } }` (a `description` aside), and `status` is exactly `{ type: string, enum: [ok], x-health-status: true }`, so the body cannot grow a field. `/health` has `get` only: any other method there fails, even with the bearer token. `HealthStatus` may not be used anywhere else, the tag may not appear anywhere else, and the route must exist. Any other operation that overrides the top-level `security` fails, and every other operation still needs a `401` response.

**`POST /apple/notifications` without the token (ADR 0046).** Apple, not a user, calls it, and Apple's signature is the check. The operation must declare `security: []`, take no parameters, answer only `200`, `400` and `429`, with an empty `200`, and take the required JSON body `AppleNotificationRequest`: exactly one property, `signedPayload` (Apple's own camelCase name; the backend zod generator allows exactly this name), a `$ref` to `SignedNotification`. `SignedNotification` (and `SignedTransaction`, the body of `POST /subscription/transactions`, which does need the token) is a string with exactly an anchored compact-JWS `pattern` (three base64url parts, each bounded) and a `maxLength` (at most `SIGNED_STRING_MAX_LENGTH`), nothing else. These two are the only signed strings (`SIGNED_STRING_SCHEMAS`); a test pins that no other schema has a JWS pattern. They are bounded by pattern and length, so they are not free text and need no free-text exception. `AppleNotificationRequest` may not be used anywhere else, and `/apple/notifications` has `POST` only. Both are `400` on a bad signature and never echo the input.

The structural check covers: OpenAPI `3.1.x`, `info`, lowercase paths with `{snake_case}` parameters, unique camelCase `operationId`, path parameters that match the template, a 2xx and a 401 response on every operation, request bodies that are required and `application/json` only, responses that are `application/json`, `text/csv` or `image/jpeg` only, no body on 204, the `bearerAuth` scheme (HTTP bearer, JWT) required at the top level and never overridden, every `$ref` resolving, and no unused component schema. The component schemas are also compiled with ajv in strict mode, so a misspelt keyword fails. This is not a full OpenAPI validator; it checks what the generators and the gateway rely on.

### CSV export

`GET /export` returns `text/csv` (task M1-T6, ADR 0017). The body schema stays exactly `{ type: string, contentMediaType: text/csv }`. The header is pinned in two places:

- `x-csv-columns`, the ordered header, and `x-csv-item-types`, the values of the `item_type` column in row order. Both sit on the `text/csv` Media Type Object of the 200 response, not on the schema. OpenAPI allows `x-` extensions there, and the schema keyword allowlist and the exact raw-body shape stay as they are. On a schema, the keyword fails like any other unknown keyword.
- the export operation's description, as the lines `columns: a,b,c` and `item_types: a,b,c` and a column table (`` | `column` | item types | value | ``).

`checkCsvExport` in `lib/openapi.mjs`, which is part of the lint, fails when:

- either extension appears anywhere else;
- a list is empty, repeats a name or holds a name that is not snake_case;
- the first column is not `item_type`;
- the item types differ from `CSV_EXPORT`;
- the description's lines or table differ from the extensions;
- the columns are not exactly the fields of the exported resources.

The columns are derived from the component schemas named in `CSV_EXPORT` (`Profile`, `ShelfEntry`, `Brew`, `Recipe`). Label photos have no response schema, so they have the fixed columns `photo_id` and `bean_id`. Since 0.16.0 the last item type is `feedback` (ADR 0043, M4-T15), the caller's own feedback, with the fixed columns `created_at`, `topic`, `satisfaction` and `message` (`topic` and `satisfaction` are the ids of `FeedbackTopic` and `FeedbackSatisfaction`, the same as in `FeedbackRequest`; the app version is not exported). Rows are sorted by ascending `created_at`. `message` is a free-text column and needs escaping, and the operation description states how, so the backend and a test can pin it: if the first character is `=`, `+`, `-`, `@`, TAB, CR or `'`, one single quote `'` (U+0027) is put in front; then every `"` is doubled; then the value is enclosed in double quotes like every other field. The reverse is exact: remove the enclosing quotes, undo the doubling, remove exactly one leading `'` if the value starts with one (a `'` at the start only ever comes from the rule). The server trims the message and refuses control characters except LF, so TAB and CR cannot occur today. Commas and line breaks (a single LF, since the stored message holds no CR) stay inside the quotes, and the row still ends with CRLF. Since 0.23.0 the item types `contributor`, `contribution` and `contribution_photo` follow (ADR 0069 point 8), with fixed columns; `name` and `maker` of `contribution` are the caller's own typed text and are written by the same rule as `message` (they hold no line break: `POST /contributions` refuses control characters). `CSV_EXPORT.omitted` names response-only fields of an exported schema that are not the caller's data and get no column (`ShelfEntry.curated_revision`). Every other column holds ids, numbers, dates and timestamps and needs no escaping. The `scores_*` columns hold the stored values on the scale of the row's `vocabulary_version`; nothing is converted (ADR 0057). The derivation works like this:

- A scalar is one column under its JSON name.
- An array of vocabulary ids is one column, with its ids joined by `;`.
- The wrapper objects `values`, `parameters`, `rating` and `consent` add their fields with no prefix.
- An object tagged `x-vocabulary-keys` (`scores`, `intensities`) adds its fields as `<property>_<key>`.
- An object named in `CSV_EXPORT.prefixed` (only `attribute_overrides`, ADR 0052) also adds its fields as `<property>_<field>` (`attribute_overrides_process`), so an override is never mistaken for the bean's own value. The backend's `flatten` already prefixes every object that is not a wrapper.
- Any other nested object fails until `CSV_EXPORT` says how to flatten it.

So a new field on a brew, a new criterion or a new intensity dimension fails the lint until the header gains its column. The column order is chosen by hand. Changing the header is an API change and needs a version bump.

### Response headers

One header is declared (0.16.0, M4-T43): the optional `Retry-After` (an integer from 1 to 86,400, whole seconds, rounded up and clamped, never 0; RFC 9110) on the `POST /feedback` 429, through its own shared response `components.responses.FeedbackTooManyRequests`. Every other 429 stays `TooManyRequests` with no header. The server sends it when the per-user daily feedback limit is reached (the seconds to the next UTC midnight); a client that does not read it waits for the next day. A test pins that no other response declares a header.

### Binding to the vocabulary

Enums and ranges are written by hand in `openapi.yaml` and tagged with the vocabulary value they come from. The tests compare each tagged value with the vocabulary, so the two cannot drift:

| Tag | On | The test requires |
| --- | --- | --- |
| `x-vocabulary: <namespace>` | string enum | the enum equals the ids of that list, in order, across all published versions |
| `x-i18n-languages: true` | string enum | the enum equals the languages in `i18n/` |
| `x-vocabulary-range: <file>.<path>` | number or integer | bounds and step equal the range, times `x-vocabulary-scale` if given. The range is the same in every published version, except `criteria.scale` (`UNION_RANGES`): there the bounds are the widest over all versions, the step the same |
| `x-vocabulary-scale: <n>` | integer | the API value is the vocabulary value times n |
| `x-vocabulary-keys: <namespace>` | object | the property names equal the ids of that list, in order |
| `x-vocabulary-max-items: <file>.<path>` | array | `maxItems` equals that value |
| `x-vocabulary-version: true` | integer | minimum 1, maximum the latest published version |
| `x-free-text-from: open_food_facts`, `coffeedb` or `curated` | string | see "Exceptions"; not a vocabulary tag |
| `x-free-text: feedback` | string, or the export's `text/csv` Media Type Object | see "Exceptions"; only on `FeedbackRequest.message` and on the export's media type (with `x-csv-free-text-column: message`); not a vocabulary tag |
| `x-free-text: curated` | string | see "Exceptions"; only on `CuratedName` and `CuratedMakerName`, reached only by the body of `POST /contributions` |
| `x-csv-curated-text-columns: [name, maker]` | the export's `text/csv` Media Type Object | see "Exceptions"; the caller's own typed curated text in the `contribution` rows; not a vocabulary tag |
| `x-health-status: true` | string enum | see "Exceptions"; only on `HealthStatus.status` |
| `x-api-enum: <name>` | string enum | a closed list of the API protocol, not of the coffee vocabulary (`API_ENUMS` in `lib/openapi.mjs`: `entitlement_state`, `subscription_product`, `subscription_source`, `subscription_environment`, `community_status`, `ranking_status`, `pick_list_status`, `top_recipes_status`, `roaster_link_source`, `looks_like_coffee`), equal in ids and order. Mostly the paid tier (ADR 0046); `roaster_link_source` is free tier (ADR 0053); `looks_like_coffee` is free tier (M2-T111). Not coffee vocabulary: no version, no i18n label, never picked in a form (ADR 0049) |

An enum without a tag fails, so does an unknown `x-vocabulary*` keyword, a vocabulary range that no schema uses, and a list of the latest published version that no `x-vocabulary` or `x-vocabulary-keys` binds (`UNBOUND_LISTS` names the one exception, `flavour_categories`, which only groups the notes for display). Only published versions feed the enums; a list that exists only in a draft version cannot be bound until that version is published (`x-vocabulary <name> is only in draft vocabulary v<N>; bind it when v<N> is published`), because its ids may still change and no request can name it in `vocabulary_version`. Every request body that holds a vocabulary value has a required top-level `vocabulary_version`; the server validates each value against that version (task M1-T5). Where the enum spans versions it is the union of their ids, since ids are never reused.

When a new vocabulary version is published: add its new ids to the enums, raise `VocabularyVersion.maximum`, and run `npm test`. The test names every enum that is missing an id.

### Decimal steps

A step that is exact in binary (whole numbers, 0.5) stays a JSON number with `multipleOf`. A step that is not (0.1) is sent as an integer count of that step, so no client or validator meets `0.3 / 0.1 = 2.9999999999999996`. In v1 this applies only to the dose: `dose_dg` is tenths of a gram, 50 to 1000 (5.0 to 100.0 g), tagged `x-vocabulary-scale: 10`. Scores and normalised grind stay numbers with `multipleOf: 0.5`. The lint rejects any `multipleOf` that is not a multiple of 2^-20.

### Entitlement and subscription (M4-T2, ADR 0046, ADR 0049)

- `Profile` is `ProfileInput` (locale, consent) plus an optional read-only `entitlement` (`state`, `trial_ends_on` and `expires_on` as dates, and the `subscription` record: `product_id`, `expires_at`, `source`, `environment`). `PUT /profile` takes `ProfileInput`, which has no entitlement field, so a client cannot set it (a body with one is 400); `GET` and `PUT` answer `Profile`. The CSV export lists the profile by `ProfileInput`. `entitlement` is optional in 0.10.0 so the backend can ship the computation later; the app treats an absent one as `free`.
- `POST /subscription/transactions` (token): `{ signed_transaction }` in, `Entitlement` out. 400 bad signature, chain, bundle, environment or product (never echoes the input); 409 the original transaction is owned by another account (ADR 0046); 401, 429.
- `POST /apple/notifications` (no token): see "Exceptions". 200 with an empty body.
- Product ids are placeholders (`explore_annual`, `explore_monthly`) until the owner creates the products (M4-T30); changing them is a contract change. Environments are `sandbox` and `production` (the backend maps Apple's `Sandbox` and `Production`).
- Until a handler exists the routes are contract only: `backend/test/api/router.test.ts` and `infra/test/api.test.ts` list them in `CONTRACT_ONLY_PATHS` / `CONTRACT_ONLY` and drop them there when M4-T10 and M4-T17 implement them.

### Top recipes route (M4-T5, ADR 0047)

- `GET /beans/{bean_id}/recipes/top?method=<id>` (`method` is the required `Method` id) answers 200 with `TopRecipes`: a `status` (`TopRecipesStatus`, `x-api-enum: top_recipes_status`: `ok`, `not_enough_ratings`, `not_available`) and nothing else required. With `ok` at least one of `ratio`, `water_temp_c`, `grind_normalised`, `brew_time_s` is present; each is its own part with its own 3-rater minimum and is left out when withheld (no reason). Each part is `{ low?, high? }`, integers in the scaled unit of the bucket file (named in each schema: `RatioRange` tenths, `GrindRange` halves, `TemperatureRange` degrees, `BrewTimeRange` seconds), `low` inclusive and `high` exclusive. `not_enough_ratings` (no group, fewer than 3 raters, every part withheld, or a tie swallowed the quarter) and `not_available` (older than `MAX_AGE_DAYS`) carry no number.
- The response carries no rater count (ADR 0047 left it open; the app does not need it), no `cut_overall`, no count of any kind.
- 403 `entitlement_required` for a caller who is not trial or subscribed; there is no give-to-get here. 404 means the bean is not in the catalogue and is checked before the entitlement. 400 for a missing or unknown `method`.
- Reference ranges (ADR 0034) never appear in this response and are never mixed with it (ADR 0047 point 8).
- Contract only until M4-T13 (handler) and M4-T17 (API Gateway route): the router and infra route tests list it as contract only.

### Community and Explore read routes (M4-T3, ADR 0046, ADR 0035)

- `GET /beans/{bean_id}/community` answers 200 with `Community`: a `status` (`CommunityStatus`, `x-api-enum: community_status`: `ok`, `overall_only`, `not_enough_ratings`, `not_available`) and nothing else required. `ok` carries `verified` (so the app labels an unverified bean "not verified"), `overall`, `raters` (distinct users, 3 or more, never cups), `criteria` (mean and spread of all eight), and the parts that can be withheld below 3 raters, all optional: `buy_again_share`, `intensities` (a dimension may be missing; per dimension the share of each level, `IntensityShares`, keys `low`, `medium`, `high` from `intensity_levels`), `flavour_notes` (ids, most picked first), `methods` (overall per method, a method below 3 may be missing). A withheld part is absent with no reason. `overall_only` is give-to-get: `verified`, `overall` and `raters` only. `not_enough_ratings` and `not_available` carry no number. 403 `entitlement_required` (`components.responses.EntitlementRequired`, no body) for a caller who is not trial or subscribed and has not rated the bean; the server derives "rated" from the caller's own items, no request field says it. 404 means the bean is not in the catalogue and is checked before the entitlement.
- `GET /rankings`: optional query `origin`, `process`, `roast_level`, `method`, `price_band` (vocabulary ids only) plus `cursor` and `limit`. At most one filter per request, more than one is 400 (the nightly rebuild stores one ranked list per single facet, ADR 0035 point 14); no filter ranks all beans. `RankingPage` is `status` (`RankingStatus`, `x-api-enum: ranking_status`: `ok` or `not_available`), `items` (`bean_id` and `overall`, in rank order, at most 100) and `next_cursor`. No give-to-get: 403 for a free user. A region id in `origin` ranks as its country. `overall` of an item is the bean's all-methods overall (`AGG#ALL`), also for the method and price band facets, and the order follows the stored list of the facet. Blend, other and unknown origin, and other and unknown process or roast level, return an empty `ok` page.
- Numbers are decimals with `minimum` and `maximum` and no `multipleOf` (rounding to one decimal is the server's, and 0.1 is not exact in binary; ADR 0004): means 1 to 5, spread 0 to 2 (the numbers are on the latest scale, beans, ADR 0057; the bounds are that scale's, the spread at most half its width, and a contract test ties both to the latest `criteria.scale`), share 0 to 1 (of the counted votes, ADR 0035 weights: buy-again, and per intensity level). Intensities are level shares, not means: the vocabulary has no numeric scale for levels, and the stored data holds weighted counts per level.
- `findAggregateCounters` (part of `checkOpenApi`) fails any schema property named `sum`, `count`, `weighted_count`, `sum_squares`, `sum_of_squares`, `weighted_sum`, `cups`, `brews` or ending in `_count`. The rater count is `raters`, so it passes by name.
- Until the handlers exist the routes are contract only: `CONTRACT_ONLY_PATHS` in `backend/test/api/router.test.ts` and `CONTRACT_ONLY` in `infra/test/api.test.ts` list them until M4-T11 and M4-T12 (backend) and M4-T17 (infra).

### Per-bag attribute override (M2-T102, ADR 0052; API 0.14.0)

- `ShelfEntryInput.attribute_overrides` is optional and is the existing `BeanAttributes` (`process`, `roast_level`, `origin`, `species`, `variety`; vocabulary ids only, `additionalProperties: false`). It comes back in `ShelfEntry.values`, so `GET /shelf`, `GET /shelf/{shelf_entry_id}` and the answers of `POST` and `PUT` carry it, and the CSV export has the five columns `attribute_overrides_<field>` after `position`.
- Absent means no override. A present attribute replaces the bean's value for this bag only; an absent one falls back to the bean (operator first, then picked). The shared bean is never changed. Clearing one means leaving its key out; there is no "unset".
- Origin, species and variety need `vocabulary_version` 2 or later, as for `POST /beans` (the server checks it; M2-T103).
- It is the owner's own data: never shown to another user and never read by the nightly rebuild, so no aggregate and no 3-rater rule is touched (invariant 4).
- `PUT /shelf/{shelf_entry_id}` is a full replace (ADR 0025): a client must always send the current override, and a `PUT` without it clears it.
- Additive and backward compatible: an older client neither sends nor reads it. The version is 0.14.0, not the 0.13.0 the task first named, because M4-T6 had already taken 0.13.0. No vocabulary change.
- Tests: `contracts/test/openapi.test.mjs` (a valid override passes, an unknown key and a free string fail, the export prefix). The lint applies unchanged.

### The roaster on a bean (M7-T3, ADR 0053 points 2, 3 and 6; API 0.15.0)

- `Bean.roaster` is optional and read-only (`Roaster`). Since 0.22.0 (ADR 0067) the server joins it at read time from a lookup at CoffeeDB or its cache of at most 24 hours; the roaster's name is not kept. Absent means no roaster is known right now (no catalogue coffee, lookups off, CoffeeDB not reachable or without the roaster); the bean is still answered. A bean holds only our reference (ADR 0053 point 2).
- `Roaster`: `roaster_id` (our id `Id`), `name`, `city` and `website` (response-only text, `x-free-text-from: coffeedb`, `readOnly`, `maxLength` 120, 100 and 200), `country_id` (our id for the roaster's country) with `country_code` (`CountryCode`, `^[a-z]{2}$`; the two come together, `dependentRequired`), `coffeedb_url` (`CoffeeDbUrl`, the anchored pattern of ADR 0053 point 3, the target of the credit "Data by coffeeDB"), and `link_source` (`RoasterLinkSource`, `x-api-enum: roaster_link_source`: `operator`, `catalogue`). Required: `roaster_id`, `name`, `coffeedb_url`, `link_source`.
- **`coffeedb` text** follows the rules of `open_food_facts` exactly (see "Exceptions"): `readOnly`, `maxLength` 1 to 200, and no request may reach it (`findRequestFreeText`).
- **The country code is response-only.** `RESPONSE_ONLY_FIELDS` in `lib/openapi.mjs` names `country_code`: a property of that name (after snake_case) must be exactly a `$ref` to `CountryCode` (`checkResponseOnlyFields`), and `findRequestFreeText` fails when any request body, parameter or query reaches the `CountryCode` schema, a property named `country_code` or a parameter named `country_code`. Requests name a roaster country only by its `country_id`. The rule catches the name `country_code` (after snake_case) and a `$ref` to `CountryCode` only: a future request field with another name and an inline `^[a-z]{2}$` pattern would pass the lint, so ADR 0053 point 3 (requests carry only `country_id`) is then enforced by review. The `readOnly` keyword stays reserved for free text, so the generators are unchanged; the lint is what keeps the code out of requests.
- **No CoffeeDB id in the API.** Every id is our own ULID. (The reference ids in `mappings/coffeedb/` are mapping data, not API.) A test greps every contract file for UUID values and UUID-shaped patterns (the admin API's opaque account id, Cognito's subject, is the one named exception, and the link pattern `CoffeeDbUrl` the other) and for CoffeeDB's other id kind, and checks that no string schema of the app API but the signed `Cursor` accepts a bare UUID.
- **The CSV export is unchanged.** The roaster is catalogue data, not the user's: `CSV_EXPORT` does not list `Bean`, and a test pins that no exported schema reaches `Bean` or `Roaster`.
- Additive and backward compatible: an older client ignores the new field. No vocabulary change. Tests: `contracts/test/openapi.test.mjs` (section "CoffeeDB").

### The pick flow (M7-T20, ADR 0053 point 7; API 0.19.0)

Free read routes, behind the token (answered by direct lookup since 0.22.0, see the next section): `GET /roaster_countries` (one answer, no paging, no counts; `status` `ok` or `not_available`), `GET /roasters?country_id=<id>` (required filter, A to Z, paged), `GET /roasters/{roaster_id}/coffees` (paged, archived coffees left out) and `GET /catalogue_coffees/{catalogue_coffee_id}` (`CatalogueCoffee` plus `bean_id`). Country label, roaster name and city and coffee name are `coffeedb` text; `country_code` is response only; prefill values are `BeanAttributes` ids with their `vocabulary_version`. `BeanCreate` has an optional `catalogue_coffee_id` that excludes `barcode`; `POST /beans` answers 404 for an unknown coffee and 409, with no body, when the coffee already has a bean.

`checkPickFlowRequests` (part of the lint) holds for these four routes and `POST /beans`: every string in a parameter or body is a `$ref` to `Id`, `Barcode`, `CalendarDate` or `Cursor` (opaque, refused unless the server signed it), a vocabulary id or an inline date. A country code or any other pattern string fails.

`BeanCreate`'s exclusion is listed in `SERVER_CHECKED_EXCLUSIONS` of `scripts/generate-ios-api.mjs`: the Swift struct keeps two optional properties and only the server refuses both.

### The pick flow by direct lookup (M7-T72, ADR 0067 and its addendum of 2026-12-06; API 0.22.0)

There is no import and no copy of the catalogue: the server asks CoffeeDB when the app asks, and caches answers for at most 24 hours. The routes of M7-T20 stay; what changed:

- **503 `CoffeeDbUnavailable`** on the four reads and `POST /beans`: CoffeeDB could not be asked (down, past the server's deadline, the shared hourly budget of all callers used up, or CoffeeDB answered 429 and the server pauses). No body; nothing written or cached. **429 `CatalogueTooManyRequests`** on the same five operations stays the caller's own limit (throttle, or the caller's daily lookup cap, counting only real calls to CoffeeDB). `checkPickFlowResponses` (`PICK_FLOW_RESPONSES`) requires both as exact `$ref`s on these five operations and refuses them on every other one, so the bean reads never fail because of CoffeeDB.
- **`status: not_available`** of `GET /roaster_countries` means lookups are off or not set up (the switch of ADR 0067 point 4 is not on, or there is no key). Then `GET /roasters` answers an empty page, the coffee list and the coffee read 404, and `POST /beans` with `catalogue_coffee_id` 404. Off is never 503.
- **Order.** Roasters: CoffeeDB sorts them by name A to Z and the server keeps that order. Coffees of a roaster: CoffeeDB states no order, so the server sorts what it read, A to Z **within each page only**.
- **Countries.** CoffeeDB has no list of the countries that have roasters; the server builds it from CoffeeDB's countries plus one probe per country, cached for at most 24 hours. `label` is the server's English name where the country is in the vocabulary, else CoffeeDB's.
- **Ids.** `country_id`, `roaster_id` and `catalogue_coffee_id` are derived by the server from the record, so the same record always has the same id. The way back is known for at most 24 hours after the record was listed (for good for a saved coffee); after that the route answers 404 and the app reads the list again.
- **Archived coffees** are left out of a roaster's list; the coffee read answers one CoffeeDB still answers, with `available: false`. Since 0.24.0 the list leaves out coffees no longer offered as well (next sections).
- **No picture.** `image_id` of `CatalogueCoffee` and `CatalogueCoffeeDetail` stays in the schema (older clients decode) and is never set; `GET /catalogue_images/{image_id}` serves no CoffeeDB image.
- **`Bean.catalogue_coffee`** (`BeanCatalogueCoffee`, optional, read-only): `catalogue_coffee_id`, `name` (`coffeedb` text, the length and marking of `CatalogueCoffee.name`; the name of a lookup within 24 hours, else the kept one) and `coffeedb_url`, all required. It is answered on every bean read of a bean made from a catalogue coffee, whether or not CoffeeDB can be asked.
- **Response-only, by lint.** `RESPONSE_ONLY_FIELDS` now names `country_code` (`CountryCode`), `catalogue_coffee` (`BeanCatalogueCoffee`) and `coffeedb_url` (`CoffeeDbUrl`): each property of that name must be exactly a `$ref` to its schema, and `findRequestFreeText` fails when a request reaches the name or the schema. `coffeedb_url` is the target of the per-record credit "Data by coffeeDB" that CoffeeDB's terms require, so every coffee and roaster answer carries it (required); the server builds it for each answer and does not store it. The admin contract passes its own table (`ADMIN_RESPONSE_ONLY_FIELDS` in `lib/admin.mjs`: `country_code`, and `coffeedb_url` as `CoffeeDbRoasterUrl`).
- **The CSV export is unchanged**: no column, and no exported schema reaches `Bean`, `BeanCatalogueCoffee`, `CatalogueCoffee` or `CoffeeDbUrl` (test).
- Additive and backward compatible: a new optional response field, a new response code on five operations, and descriptions. No vocabulary change. Tests: `contracts/test/openapi.test.mjs` (section "0.22.0") and `test/admin.test.mjs`.

### Curated entries and trusted contributors (M8-T1, ADR 0060, ADR 0069; API 0.23.0)

- **`Bean.curated`** (`BeanCurated`, optional, response-only): `name`, `maker_id`, `maker`, optional `image_id` (a catalogue image, `GET /catalogue_images/{image_id}`) and `revision` (`CuratedRevision`, grows with every publish and unpublish, never goes down). Present only while an admin has published the bean's entry; a draft is never answered. `Bean` has `not: { required: [catalogue_coffee, curated] }`: a bean made from a catalogue coffee never has a curated entry (ADR 0061). The entry's properties are `operator_attributes`. The app's precedence per field is in ADR 0069 point 2.
- **Browse without a barcode** (no typed search): `GET /curated_makers` (published makers A to Z, paged, `CuratedMaker`: `maker_id` and `curated` text `name`) and `GET /curated_makers/{maker_id}/coffees` (that maker's published coffees as `Bean`s, A to Z, paged, `CuratedCoffeePage`). The app adds the bag with `POST /shelf`.
- **The contributor**: `GET /contributor` (`ContributorStatus`: the server-made `contributor_code`, 10 Crockford base32 characters, not the account id; `contributor`, the role an admin sets; `publication_consent`), `PUT /contributor/consent` (`ContributorConsent`, only `publication_consent`; `true` needs the role, 403; `false` deletes pending and rejected submissions and the records of accepted ones). No route of this API writes the role.
- **Submissions**: `POST /contributions` (`ContributionInput`: `vocabulary_version`, `bean_id` or `barcode`, the typed `name` and `maker` or a `maker_id`, `attributes`; both of either pair are refused by `not: { anyOf: [{ required: [bean_id, barcode] }, { required: [maker, maker_id] }] }`, the one `not` with several pairs, which the lint, the zod generator and the Swift generator (`SERVER_CHECKED_EXCLUSIONS` with `pairs`) accept; 403 without role and consent, 409 for a catalogue-coffee bean or a known barcode, 429 over 30 a day), `GET /contributions` (the caller's own, `Contribution`: id, `state` (`contribution_state`: `pending`, `accepted`, `rejected`), `created_at`, `bean_id`, `barcode`, `photo_ids`; no text), `DELETE /contributions/{contribution_id}` (withdraws a pending one; 409 once decided) and `POST /contributions/{contribution_id}/photos` (the presigned upload of `LabelPhotoUpload`, at most 3; completion is `POST /label_photos/{photo_id}/complete`).
- **Refresh** (ADR 0069 point 7): `ShelfEntry.curated_revision` (`CuratedRevision`, response-only, in `RESPONSE_ONLY_FIELDS`) is the revision of the bean's published entry, joined by the server when it answers a shelf entry. The pull re-reads the bean when presence differs or the value is higher than the cached one. It is catalogue data, so it is not an export column (`CSV_EXPORT.omitted`).
- **In the CSV export** (ADR 0069 point 8): item types `contributor` (code, role, consent and their times), `contribution` (the caller's own kept submissions, with the typed `name` and `maker`) and `contribution_photo` (photo and submission ids). See "CSV export" for the curated text columns.
- Additive and backward compatible: new optional response fields, new routes and new export columns appended after `message` (a reader that reads columns by name is unaffected). No vocabulary change. Tests: `contracts/test/openapi.test.mjs` (section "0.23.0") and `test/admin.test.mjs`.

### Offered-only coffee lists and roaster pages up to 200 (M7-T80, ADR 0070 points 1.1 to 1.3 and 3.4; API 0.24.0)

- **`GET /roasters/{roaster_id}/coffees` lists only offered coffees.** Coffees the roaster no longer offers and archived coffees are left out, so `CatalogueCoffee.available` is always `true` in this answer. The field stays a plain boolean (not `enum: [true]`) so that clients built on 0.22.0 still decode. A roaster with nothing on offer answers an empty page (still 200, not 404).
- **Full pages.** A page holds `limit` items except at the end of the list, or when the server's bounded read-on is used up (when dropping coffees left a page short, it reads at most two more source pages in the same request, ADR 0070 point 1.3); such a short page carries `next_cursor`. A page without `next_cursor` ends the list.
- **`GET /catalogue_coffees/{catalogue_coffee_id}` is unchanged** and its wording says so: it keeps answering a coffee no longer offered, or archived but still answered by CoffeeDB, with `available: false` (how a saved bean keeps its name and the 409 path of `POST /beans` finds its bean). `CatalogueCoffeeDetail.available` says the same.
- **`GET /roasters` takes its own `limit`**, `components.parameters.RoasterLimitQuery`: 1 to 200, default 50, so one app page of 200 is one CoffeeDB call; `RoasterPage.items` has `maxItems: 200`. The shared `LimitQuery` (1 to 100, default 50) is unchanged and every other list, the coffee list included, keeps it. The server reads CoffeeDB at fixed offsets of 200 and cuts any `limit` from those pages; a country's list ends after 1,000 roasters without an error.
- **Generated code.** The backend zod (`RoasterPageSchema` `.max(200)`) and the Swift types are regenerated. The backend's own query parsing (`parseLimit`, 1 to 100) and the app's `APIClient.limitRange` still stop at 100 for every route until M7-T82 (server) and the ios-browse tasks (app) accept 200 on `GET /roasters`; until then the server answers a `limit` above 100 with 400, and the app asks for at most 100.
- Additive and backward compatible: a wider range for one query parameter, a wider `maxItems` on one response (an old client asks for at most 100 and gets at most 100), and descriptions; no field removed or changed in type. No vocabulary change. Tests: `contracts/test/openapi.test.mjs` (section "0.24.0").

### Shapes

- Ids are server-generated ULIDs: `^[0-9A-HJKMNP-TV-Z]{26}$`. Barcodes are 12 or 13 digits (UPC-A, EAN-13); the server checks the check digit and stores the 13-digit form. List pages hold at most 100 items and an opaque `cursor`; the one exception is `GET /roasters`, up to 200 since 0.24.0 (its own `RoasterLimitQuery`).
- A response wraps the stored request in `values` next to its id (`{ brew_id, values: BrewInput }`), so request and response cannot drift and no `allOf` is needed.
- A bean's attributes are grouped by source: `picked_attributes` (picked in the app), `operator_attributes` (set when the operator verifies) and `open_food_facts` (fetched by the server: `name`, `brand`, `image_id`). `open_food_facts_match` says whether a user confirmed the Open Food Facts hit for the barcode. The client never sends Open Food Facts text: it confirms the hit with `open_food_facts_confirmed` on `POST /beans`, and the server copies the fields from its cached lookup (ADR 0005). Roaster is not a pick list; it comes from the Open Food Facts brand and the operator (ADR 0006). `BeanAttributes` holds process and roast level (v1) and origin, species and variety (v2). A region's country is not sent: it follows from the origin id in the vocabulary.
- Barcode flow: `GET /barcodes/{barcode}` answers from the catalogue (404 if unknown); then `GET /barcodes/{barcode}/open_food_facts` returns the product the server fetched (404 no hit, 409 already in the catalogue, 429 throttled or over the daily lookup cap, 503 Open Food Facts unreachable); then `POST /beans`. See `docs/05-system-design.md`, Barcode lookup.
- Catalogue images (ADR 0011): when the server caches an Open Food Facts hit, it copies the front image once into the photo bucket (`catalogue/<image_id>.jpg`, metadata stripped) and returns `image_id`. `GET /catalogue_images/{image_id}` returns the JPEG bytes behind the bearer token (404 if no such copy). Catalogue images belong to the catalogue, not to a user.
- Label photos (F1 step 4, ADR 0016): `POST /beans/{bean_id}/label_photos` (no body) returns `LabelPhotoUpload`: a `photo_id`, a presigned S3 POST (`upload.url`, `upload.fields`), `expires_at` (10 minutes) and `max_bytes` (8 MiB). The app posts the JPEG straight to S3, then calls `POST /label_photos/{photo_id}/complete` (no body, 204), where the server checks the JPEG, strips all metadata (D12) and records the photo. 409 when the bean is not unverified or the caller already has 3 photos for it; 400 on completion rejects the photo for good. Label photos are never shown to other users, and no route returns them.
- Presigned POST fields are server-generated, not user text, and need no exception: `LabelPhotoUploadFields` is a closed object, and every value has a `maxLength` and a narrow anchored `pattern` (`uploads/<ULID>.jpg`, a `cupmark-` bucket, `image/jpeg`, base64 policy and token, `AWS4-HMAC-SHA256`, a credential scoped to `eu-central-1/s3`, a basic ISO 8601 date, a 64-hex signature). `upload.url` must be `https://cupmark-<...>.s3.eu-central-1.amazonaws.com/`. The generators need snake_case property names, so each property's description starts with `Form field <name>.`, naming the S3 form field it is sent as (`Content-Type`, `Policy`, `X-Amz-*`, `key`, `bucket`); a test pins that mapping. `x_amz_security_token` is optional (present whenever the server signs with temporary credentials, as in Lambda).
- Error responses have no body; the status code is the answer.

## The admin API

`admin.openapi.yaml` is the operator API of ADR 0048 (task M4-T34, decisions in ADR 0051; curated entries since 0.4.0, M8-T1, ADR 0069). It is separate from `openapi.yaml`: its own document, its own lint (`lib/admin.mjs`, `bin/lint-admin.mjs`), no Swift generated, no app route in it. Every route is under `/admin`, needs the bearer token of the operator pool (there is no route without a token), and answers 401 and 403. The user id never comes from a body: an account id the operator types is the lookup key `{lookup_id}` of two read routes only.

Routes, read first: placements, placement counters per day, feedback, subscription and trial state per account, data requests per account, nightly rebuild status, audit log, proposals, hidden and blocked beans, thresholds, brands, roasters, roaster countries, the contributions queue, a photo, curated makers, curated entries, contributors. Writes: edit a placement, change a threshold inside its bounds, hide, block or show a bean, confirm or reject a rules proposal, override an automated decision, link a brand to a roaster or remove the link, save a curated maker, save a curated entry draft, publish or unpublish an entry, reject a submission, give or take back the contributor role. No write exists for an entitlement, a user's data, consent, deletion, export, feedback or a vocabulary list.

**Curated entries and contributors** (ADR 0069, admin 0.4.0). `GET /admin/contributions` (paged, `state` filter, pending by default, oldest first): `AdminContribution` with the `contributor_code` (never an account id, name or email), the typed `name` and `maker`, the picks and `photo_ids`. `GET /admin/unverified_beans` (paged, oldest first): `AdminUnverifiedBean` with the picks, the cached Open Food Facts name and brand (`AdminOpenFoodFactsText`, catalogue text in `ADMIN_CATALOGUE_TEXT`, on this read only) and `label_photo_ids`. `GET /admin/photos/{photo_id}`: the stored, stripped JPEG of a contributor's photo, of a label photo of a bean still in review (review material, never promoted) or of a curated picture, the one admin answer that is not JSON (`ADMIN_RAW_RESPONSES`; `checkAdminStructure` requires exactly `{ type: string, contentMediaType: image/jpeg }` on its GET 2xx and refuses any other media type anywhere). `GET /admin/curated_makers` and `GET /admin/curated_entries` (optional `maker_id`): drafts and published, with `revision` and `published_revision`. `GET /admin/contributors`: role holders by code. `GET /admin/contributors/{contributor_code}` (`AdminContributorState`): one code's role and consent; the admin page normalises a typed code first (upper case, I and L to 1, O to 0, no spaces or hyphens) and sends only a code that matches the pattern. Writes, each with its dry run: `POST /admin/curated_makers` (create or rename; `created_id` in `Applied` for a new one), `POST /admin/curated_entries` (draft on a new or existing bean; `barcode`, `picture_photo_id` or `remove_picture` (never both), `contribution_id` to accept a submission, `expected_revision` against lost updates), `POST /admin/curated_publications` (`publish` true or false, `expected_revision`), `POST /admin/contribution_rejections` and `POST /admin/contributors` (`contributor_code`, `grant`). The curated entry's properties are vocabulary ids (`CuratedAttributes` with `x-vocabulary` enums equal to the published lists, and `x-vocabulary-version`, which `checkAdminBindings` checks against the vocabulary context; no other `x-vocabulary*` keyword is used here).

**Brands and roasters** (ADR 0053 point 6, M7-T4). `GET /admin/brands` (paged): `brand_id` (server ULID), the normalised `brand` (Open Food Facts text), `bean_count`, the `link` and the open `proposals`. `GET /admin/roasters` (paged, optional `country_id`, a server id, never a code): our `roaster_id`, `name` and `city` (CoffeeDB text), `country_id` with a read-only `country_code`, and `coffeedb_url` for the credit. `GET /admin/roaster_countries` (paged, M7-T70): each country that has roasters, as `country_id`, a read-only `country_code` and `roaster_count` (at least 1); it feeds the page's country filter. `POST /admin/brands/{brand_id}/roaster_link` and its `/dry_run`: exactly one of `roaster_id` and `unlink: true` (the schema refuses both; the server answers 400 for neither or `unlink: false`). The confirmation is also bound to the `brand_id` of the path. The server chooses the audit `reason_id` (the matched proposal's, otherwise `owner_decision`); a proposal is rejected with `POST /admin/proposal_decisions`.

**One way to apply a link** (M7-T70, ADR 0051 addendum). Only `POST /admin/brands/{brand_id}/roaster_link` links or unlinks a brand; a proposal is applied by sending its `roaster_id` there. `POST /admin/proposal_decisions` with `confirm: true` for a `suggest_roaster_link` proposal is 400, and `POST /admin/overrides` of a `suggest_roaster_link`, `link_roaster` or `unlink_roaster` record is 400 (both also on their dry runs). The schema cannot express this, because it depends on the stored record; the server enforces it (M7-T12).

**Writes are two calls.** `POST /admin/<route>/dry_run` validates, changes nothing and returns `DryRun`: the exact `effect` (numbers and ids) and a `confirmation_id`. `POST /admin/<route>` takes the same fields plus a required `confirmation_id` and returns `Applied` (the `audit_id`). A confirmation is single use, valid for 10 minutes and bound to the operator, the action and the body; a refused one is 409. The lint (`checkAdminStructure`) fails when a POST that is not a dry run lacks a required `confirmation_id` (the `ConfirmationId` schema), answers no 409 or returns anything but `Applied`; when a write has no `<route>/dry_run` sibling or a dry run has no write; when a dry run takes `confirmation_id`, or its fields differ from the write's; when `DryRun` does not carry one; and when a request holds a field the server owns (`operator_id`, `actor`, `audit_id`, `at`, `version`, `expires_at`). Only POST writes exist.

**Free text.** The same rules as `openapi.yaml` (the generic schema lint is the one of `lib/openapi.mjs`), with one exception, ADR 0043: the feedback message, `FeedbackItem.message`, marked `x-free-text: feedback`, `readOnly: true`, `maxLength` 1 to 1000. `checkAdminFreeText` fails when the marker is anywhere else or more than once, when the field is not a read-only string within the bound or has an enum, pattern or format, when any request body, parameter or callback reaches `FeedbackItem` through any `$ref`, when any operation but `adminListFeedback` returns it, and when any other property is named like text (`message`, `text`, `note`, `comment`, `name`, `email`, `label`, ...), apart from the catalogue text below and a property that is exactly a `$ref` to a curated text schema. **Curated text** (ADR 0060, ADR 0069) is the typed product name and maker name: `CuratedName` (80) and `CuratedMakerName` (60), marked `x-free-text: curated`, `minLength` 1, no `readOnly` (admins type it and read it). `checkAdminCuratedText` (`ADMIN_CURATED_TEXT`) fails when the marker is elsewhere or missing, the bound differs, the schema has an enum, pattern, format or `readOnly`, a request body other than the entry write and its dry run (`CuratedName`) or the maker write and its dry run (`CuratedMakerName`) reaches it, any parameter or callback reaches it, or a response other than the queue and the entry read (`CuratedName`) or the queue and the maker read (`CuratedMakerName`) returns it. **Catalogue text** is the second kind: response-only, `x-free-text-from` with the rules of `openapi.yaml` (readOnly, `maxLength` 1 to 200), on `AdminBrand.brand` (`open_food_facts`) and `AdminRoaster.name` and `.city` (`coffeedb`) only, returned by `GET /admin/brands` and `GET /admin/roasters` only (`ADMIN_CATALOGUE_TEXT`, `checkAdminCatalogueText`); no request reaches it or `country_code`. The page renders it as text, never markup. Every other string is an `x-audit-list` enum, an `x-api-enum` or i18n-language enum, a server-generated id with an anchored bounded pattern, or a date or timestamp.

**The audit lists** are `audit/v<N>/audit.json` (schema in `audit/schema/`), ids only, snake_case, stable, never reused; a new id is a new version directory and a note here; removing or renaming one needs an ADR. `audit/v1/audit.json` (M4-T34) is never edited (a test pins its hash). `audit/v2/audit.json` (M7-T4) is v1 with ids appended (`checkAuditSuccession`): processes `coffeedb_import`, `brand_roaster_matching`; subject kinds `brand`, `roaster`; decisions `suggest_roaster_link`, `link_roaster`, `unlink_roaster`; reasons `exact_name_match`, `suffix_name_match`; a test pins its hash since v3. `audit/v3/audit.json` (M8-T1, ADR 0069, the one the admin contract binds) is v2 with ids appended: subject kinds `curated_maker`, `contribution`; decisions `curated_maker_saved`, `curated_entry_saved`, `curated_entry_published`, `curated_entry_unpublished`, `contribution_rejected`, `contributor_granted`, `contributor_revoked`; reasons `copied_text`, `not_coffee`. The backend still generates from v1 until it writes one of the new ids (M7-T11, M8-T10). Like the aggregation lists they are not vocabulary: no version of `vocabulary/`, no i18n labels (the operator page maps ids to its own labels). The lists, bound by `x-audit-list` (an enum equal to the list, in order) or `x-audit-keys` (property names equal to the list):

| List | Used for |
| --- | --- |
| `actors` | who decided: `job`, `rule`, `user_request`, `payload`, `operator` |
| `processes` | which process wrote the record, for example `nightly_rebuild`, `account_deletion`, `operator_write` |
| `subject_kinds` | what the record is about: `user`, `bean`, `placement`, `run`, `setting`, `brand`, `roaster`, `curated_maker`, `contribution` |
| `modes` | `decided` or `proposed` |
| `decisions` | what was decided, for example `rebuild_completed`, `payload_applied`, `suggest_hide`, `hide`, `override` |
| `reasons` | why; starts with the eight plausibility reasons of ADR 0035, then run, payload, validation, operator override and brand match reasons |
| `count_keys` | the keys of `Counts` (plausibility counts and run totals, whole numbers) |
| `settings` | the thresholds the operator may change, each with its bounds and the `config.ts` constant it names |
| `bean_states` | `visible`, `hidden`, `blocked` |
| `placement_kinds` | `premium`, `affiliate` (docs/08) |
| `placement_events` | `shown`, `tapped`, `opened_in_store` (the keys of the placement counters) |
| `feedback_topics` | `wish`, `problem`, `praise`, `other` |
| `shop_kinds` | since v4: `supermarket`, `discounter`, `roaster_shop`, `cafe`, `other` (the closed kind of a shop visit, ADR 0088 point 2) |

`placement_events` and `feedback_topics` are also vocabulary v5 lists (`vocabulary/v5/feedback.json`, M4-T6). They stay here too, so the admin lint needs no vocabulary version; `checkMirroredLists` requires equal ids and order, and a test in `test/vocabulary.test.mjs` pins the same. The `settings` bounds are the contract's (the backend's `config.ts` holds only the current values): `checkSettingsAgainstConfig` reads `backend/src/aggregation/config.ts` and fails if a named constant is missing or its value is outside the bounds or off the step. `ThresholdValue` spans every setting's bounds (`x-audit-settings-range`); the server answers 400 outside a setting's own bounds. The minimum number of raters (invariant 4) is never a setting.

| Tag | On | The test requires |
| --- | --- | --- |
| `x-audit-list: <name>` | string enum | the enum equals the ids of that list in `audit.json`, in order |
| `x-audit-keys: <name>` | object | the property names equal that list |
| `x-audit-settings-range: true` | integer | the bounds span the bounds of every setting |
| `x-free-text: feedback` | string | see "Free text" above; only on `FeedbackItem.message` |
| `x-free-text-from: <source>` | string | see "Catalogue text" above; only the fields of `ADMIN_CATALOGUE_TEXT` |
| `x-free-text: curated` | string | see "Curated text" above; only `CuratedName` and `CuratedMakerName` |
| `x-admin-enum: <name>` | string enum | the enum equals the list of that name in `ADMIN_ENUMS` (`lib/admin.mjs`: `angle`, `capture_state`, `photo_state`, `capture_picture_action`, `barcode_source`), pinned by a test |
| `x-vocabulary: <list>`, `x-vocabulary-version: true` | string enum, integer | the enum equals the published vocabulary list; the version is 1 to the latest published |

`x-api-enum` and `x-i18n-languages` work as in `openapi.yaml`. Tests: `test/admin.test.mjs`.

### The capture routes (admin 0.5.0, M11-T3, M11-T25, M11-T21, ADR 0088 and its addenda 2 and 3)

`audit/v4/audit.json` is v3 with ids appended (v3 stays, a test pins its hash): process `capture`; subject kinds `visit`, `capture`; decisions `visit_started`, `capture_deleted`, `capture_picture_chosen`, `capture_picture_removed`; and the new list `shop_kinds` (`supermarket`, `discounter`, `roaster_shop`, `cafe`, `other`). The admin contract and its lint bind v4. M11-T4 appends to v4 (process `capture_analysis`, the proposal decisions and reasons). The admin API is 0.5.0 (0.4.0 plus these routes; additive, nothing removed). The app's `openapi.yaml` and its lint are untouched (a test).

- Visits and bags: `POST /admin/visits` (body: `shop_kind`; answer: `visit_id`, `started_at`, `audit_id`), `GET /admin/visits` (paged, newest first: id, shop kind, time, the number of bags per state), `POST /admin/visits/{visit_id}/captures` (a new empty bag, answer `capture_id`), `GET /admin/visits/{visit_id}/captures` (paged: bag state, time, `ean`, and up to 6 photos as `photo_id`, closed `angle`, state). A bag state is `empty`, `uploaded`, `analysed` or `failed`; a photo state is `pending`, `uploaded`, `person_removed` or `failed`; the angle is `front`, `back`, `side` or `other` (the three lists are `ADMIN_ENUMS` in `lib/admin.mjs` and bound by `x-admin-enum`).
- Photos: `POST /admin/captures/{capture_id}/photos` (optional `angle`, and `photo_id` to retry a photo the server issued; answer: `photo_id`, a presigned S3 POST for one JPEG, `max_bytes` 8 MiB, expiry 10 minutes; 409 beyond 6 photos), `POST .../photos/{photo_id}/complete` (no body; a repeat is a no-op), `DELETE .../photos/{photo_id}` (204, also when the photo is already gone; 404 only for an unknown bag), `DELETE /admin/captures/{capture_id}` (the bag and all its photos; answer `Applied`, audited as `capture_deleted`). The photo itself is read with `GET /admin/photos/{photo_id}` (ADR 0069 point 5, extended to `operator-captures/`).
- The barcode of a bag (M11-T25): `PUT /admin/captures/{capture_id}/ean` (body `ean`, pattern `^[0-9]{8,14}$`; the server checks the GS1 check digit, 400 on failure, and stores a 12 or 13 digit code as 13 digits; the answer is the stored code) and `GET /admin/barcodes/{barcode}` (read only and cache only; answer `known`, and when known a closed `source` of `catalogue`, `curated` or `open_food_facts` and the coffee's `name`, response-only catalogue text in `ADMIN_CATALOGUE_TEXT`; its `x-free-text-from: open_food_facts` marker covers all three sources, a known simplification because a field carries one marker value and `source` names the real one). The digits come from a photo of the barcode, never from a typed field.
- The fallback picture (M11-T21): `POST /admin/curated_entries/{entry_id}/capture_picture/dry_run` (body: `action` `choose` or `remove`, and `photo_id` for choose; the server answers 400 without it, since the schema cannot say so without `oneOf`), then `POST .../capture_picture` (body `photo_id` and `confirmation_id`) or `DELETE .../capture_picture?confirmation_id=...` (a DELETE has no body). 409 for a photo that is `person_removed` or not `uploaded`. The entry read gains `capture_image_id` (response only). The app contract has no such field.

**Writes that are not a dry-run pair.** The dry run and `confirmation_id` protect writes that change other records. These seven change only the capture data of the operator's own visit, so they are listed with a stated reason in `ADMIN_OWN_RECORD_WRITES` (`lib/admin.mjs`) and the lint accepts no other write without the pair: `POST /admin/visits`, `POST /admin/visits/{visit_id}/captures`, `POST /admin/captures/{capture_id}/photos`, `POST .../photos/{photo_id}/complete`, `PUT /admin/captures/{capture_id}/ean`, `DELETE .../photos/{photo_id}` and `DELETE /admin/captures/{capture_id}`. They take no `confirmation_id`, have no dry run, and (the first, and the bag delete) answer with the audit id; the others are not audited on their own. `PUT` and `DELETE` are allowed only for these routes and for the one shared dry run of `ADMIN_SHARED_DRY_RUNS` (the capture picture). The routes are operator-only; the operator id never appears in a request.

### The picture of catalogue coffees (API 0.26.0, M7-T92, ADR 0072 option A2)

- `CatalogueCoffee` and `CatalogueCoffeeDetail` carry the optional, response-only `image_id` (an `Id`, 26-character ULID pattern): the server's own id of a small copy of the coffee's picture. It is never CoffeeDB's address; no address, no roaster logo and no request field is added. Left out when the coffee has no picture or pictures are off.
- New `GET /catalogue_pictures/{image_id}` (`getCataloguePicture`, token required, no body): 200 `image/jpeg` or `image/webp` (about 30 KB, metadata stripped), 400, 401, 404 (copy expired or never existed), 429 (per-caller cap, like the pick flow), 503 (the copy cannot be made now). It is contract-only until M7-T93 (backend) and M7-T104 (infra); the app does not call it before M7-T94.
- Additive and not breaking: an old client ignores the field. No vocabulary change.

### The coffees of the day (API 0.27.0, M7-T99, ADR 0073)

- New `GET /catalogue_daily` (`getCatalogueDaily`, token required, no query parameter, no body): 200 `CatalogueDaily` with `date` (`CalendarDate`, the UTC day), `next_change_at` (`date-time`) and `coffees` (at most 3 `CatalogueDailyItem`, each `{ coffee: CatalogueCoffee, roaster: RoasterSummary }`, so `image_id` comes with the coffee). 400, 401, 429 (`CatalogueTooManyRequests`, no `Retry-After`), 503 (`CoffeeDbUnavailable`: also when the daily switch is off or the lookup is paused). The strings are the CoffeeDB text `CatalogueCoffee` and `RoasterSummary` already carry; no new free text, no request field.
- Contract-only until M7-T100 (backend) and M7-T101 (infra); the app uses it from M7-T102. Additive and not breaking. No vocabulary change.

### The roaster's description (API 0.28.0, M7-T115, ADR 0076)

- `CatalogueCoffeeDetail` carries the optional, response-only `roaster_description` (1 to 2,000 characters, `readOnly`, `x-free-text-from: coffeedb`): plain text with line breaks only, in the roaster's own language, never logged, left out when there is none or the switch is off, shown only with the coffee and the roaster named.
- `checkRoasterDescription` fails when the field loses its shape or marker, when another schema or a parameter has the name, or when `CatalogueCoffeeDetail` is referenced anywhere but the 200 answer of `GET /catalogue_coffees/{catalogue_coffee_id}`. So no list, "New today", bean, export or request carries it.
- Contract-only until M7-T116 (backend) and M7-T117 (infra); the app shows it from M7-T119. Additive and not breaking: an older app ignores the field. No vocabulary change.

### Minimum of 3 distinct raters (API 0.28.1, M2-T185, ADR 0079)

- Changelog: every aggregate and community number is served from 3 distinct raters instead of 5. Descriptions follow, and `RaterTotal.minimum` is 3, so a body with 3 or 4 raters is valid. No field, status or enum changes; `not_enough_ratings` keeps its meaning (below the minimum).
- An app built against 0.28.0 or earlier still applies its own floor of 5 and shows no number for a bean with 3 or 4 raters until M2-T186. No vocabulary change.
