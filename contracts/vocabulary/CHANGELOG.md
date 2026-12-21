# Vocabulary changelog

A published version is immutable. Every change to a list goes into the next `v<N>/` directory and is recorded here. Removing or renaming an id is a breaking change and needs an ADR in `docs/decisions/`.

## 2026-12-21: v8 published

Task M12-T5 (ADR 0081 points d and i, ADR 0093 point 7, ADR 0084). Published directly: the three lists are small and the ids are the ones of the ADRs, the owner approved the offer design (ADR 0081) and the operator-text answer (ADR 0084), and every file but the new one is v7 byte for byte except `version`. `v8.lock.json` locks all seven files; v8 is now immutable. v1 to v7 are untouched (a test pins their lock files).

- New file `offers.json` (and `schema/offers.schema.json`; `FILES_SINCE` in `lib/vocabulary.mjs` says it exists from v8 on). Lists `offer_kinds` (`coupon_code`, `partner_link`, `own_shop_link`), `offer_discounts` (`pct_5`, `pct_10`, `pct_15`, `pct_20`) and `offer_sources` (`operator_curated`, `coffeedb`). One version carries all three because M12-T5 was not yet merged when M12-T51 needed `offer_sources` (the note of both tasks).
- Labels in en and de for the nine new ids.
- The API follows (`openapi.yaml` 0.48.0): `VocabularyVersion.maximum: 8` (the admin API raises its `VocabularyVersion.maximum` to 8 too, as at v7, with no version change), `OfferKind`, `OfferDiscount` and `OfferSource` (`x-vocabulary` enums), the offers read routes and the redirect. The backend loads and accepts versions 1 to 8; deploy order: backend before app, because a v8 app sends `vocabulary_version` 8. The iOS app stays on v7 (`APP_VOCABULARY_VERSION`) until an app task lifts the pin.
- The reference files stamped with the newest version (`reference/dialin.v1.json`, `tutorials.v1.json`, `tutorial-texts.v1.json`) are stamped 8: their ids and ranges are v7's, unchanged.
- Not breaking: no id, field or bound was removed or renamed. The flavour notes did not change (v3 as approved).

## 2026-12-07: v7 published

Task M9-T2 (ADR 0071, the owner's decisions of 2026-12-07: brew methods in two tiers, machine brews on strength and amount wheels). Published directly: the owner answered both questions of the ADR, and the flavour notes did not change. `v7.lock.json` locks all six files; v7 is now immutable. v1 to v6 are untouched.

- `brew.json` `methods`: every entry gets a `tier` (`basic` or `advanced`) and an `order` (whole number, lowest first, the order of likelihood): fully_automatic 1, pod_machine 2, espresso 3, moka_pot 4, batch_filter 5, cold_brew 6 (basic), then v60 7, french_press 8, aeropress 9, chemex 10, kalita 11, cezve 12, siphon 13 (advanced). The list keeps the ids in the order of v1 to v6 with `pod_machine` last, so code that reads the list in file order is unchanged until the app reads `order`. New method id: `pod_machine`. No id was removed or renamed.
- `brew.json` new lists `machine_strength` (mild, medium_mild, medium, strong, extra_strong) and `machine_amount` (ristretto, espresso, coffee, long, extra_long), each entry an `id` and an `order`. The ids are local to their list: `espresso` is a method and a step of the amount wheel.
- `brew.json` `field_rules`: `machine_strength` and `machine_amount` are allowed with `fully_automatic` and `pod_machine` only. `dose_dg`, `water_g` and `grind_normalised` are new rules: allowed with every method but those two. `grinder` and `grind_setting` lose `fully_automatic` as before and `pod_machine` is not in them. `water_temp_c` is as v6 (`pod_machine` is not in it). `brew_time_s`, `water_type` and `milk` are allowed everywhere.
- A brew is validated against the vocabulary version stored with it: a brew saved with v6 or earlier keeps its v6 rules (a `fully_automatic` brew keeps its grams and takes no wheel); the rules of v7 apply to brews created or edited with `vocabulary_version` 7 or later. Nothing is migrated.
- Labels in en and de for the new ids; two method labels changed in `contracts/i18n/` (not in a published file): `espresso` is "Espresso (portafilter)" (de "Siebträger" as before), `batch_filter` is "Filter coffee" (de "Filterkaffee", before "Filterkaffeemaschine").
- The API follows (`openapi.yaml` 0.25.0): `VocabularyVersion.maximum: 7`, `Method` gains `pod_machine`, new `MachineStrength` and `MachineAmount`, optional `machine_strength` and `machine_amount` in `BrewParameters` (so in a brew, a recipe and the CSV export, two new columns after `milk`), and the two step parts in `TopRecipes`. The admin API (`admin.openapi.yaml`) raises its `VocabularyVersion.maximum` to 7.
- No `aggregation/v2`: the step counts are counts per id of the two lists, which are closed and immutable; the gram buckets of v1 are unchanged and keep counting the grams of old brews (`lib/aggregation.mjs`, `checkBuckets`, exempts the machine methods).
- Not breaking: no id, field or bound was removed or narrowed; the new fields are optional. The labels of two ids changed in the catalogue (display only). A client built on v6 keeps working; the iOS app stayed on v6 (`APP_VOCABULARY_VERSION`) until M9-T6, so until then it sent `vocabulary_version` 6 and did not offer `pod_machine` (M9-T4, the store and sync, kept the pin; M9-T6 lifted it to 7 on 2026-12-08, after the dev deploy of M9-T3).

## 2026-12-05: v6 published

Task M2-T132 (ADR 0057, the owner's decision of 2026-12-03: ratings in beans, 1 to 5 in half steps). Published directly: the owner decided the scale, and no list changes. `v6.lock.json` locks all six files; v6 is now immutable. v1 to v5 are untouched.

- `criteria.json` `scale`: 1 to 10 becomes 1 to 5, step 0.5 as before. Every other file is v5 byte for byte except `version`. No list, id or label changed; the flavour notes did not change (v3 as approved).
- The API follows (`openapi.yaml` 0.20.0): `VocabularyVersion.maximum: 6`. `Score` keeps the widest bounds over all published versions (1 to 10, step 0.5); the version sent decides. The lint accepts a differing range for `criteria.scale` only (`UNION_RANGES`). The backend loads and accepts versions 1 to 6.
- Stored ratings are not rewritten. The conversion rule is in `contracts/README.md`, "Converting scores between versions", with cases in `contracts/conversion/score_cases.json`.
- The iOS app stays on v5 (`APP_VOCABULARY_VERSION`) until M2-T140. The reference recipe and taste sets stay stamped `vocabulary_version` 5, the version the app bundles.
- Deploy: nothing goes from `main` to dev between this merge and the merge of M2-T134 (M2-T126, gate 1).
- Not breaking for the API: no id, field or bound was removed or narrowed. The meaning of community means and spreads changes to beans (with M2-T134 and M2-T136); an older app build would show them on the wrong scale, accepted by ADR 0057 while the app is on TestFlight only.

## 2026-12-01: v5 published

Task M4-T6 (ADR 0043: typed feedback and anonymous placement counters). Published directly: the lists are small, the ids are the ones of the ADR and of `audit/v1/audit.json`, and every file but the new one is v4 byte for byte except `version`. `v5.lock.json` locks all six files; v5 is now immutable. v1 to v4 are untouched.

- New file `feedback.json` (and `schema/feedback.schema.json`; `FILES_SINCE` in `lib/vocabulary.mjs` says the file exists from v5 on, so v1 to v4 need no such file and may not have one). List `feedback_topics`: `wish`, `problem`, `praise`, `other`. List `placement_events`: `shown`, `tapped`, `opened_in_store`. Range `ranges.feedback_satisfaction`: 1 to 5, step 1 (optional in the request). Labels in en and de: Wish / Wunsch, Problem / Problem, Praise / Lob, Other / Sonstiges; Shown / Angezeigt, Tapped / Angetippt, Opened in the store / Im Store geöffnet.
- The API follows (`openapi.yaml` 0.13.0): `VocabularyVersion.maximum: 5`; `FeedbackTopic`, `PlacementEvent` (`x-vocabulary` enums) and `FeedbackSatisfaction` (`x-vocabulary-range: feedback.ranges.feedback_satisfaction`, compared from v5 on); `POST /feedback` and `POST /placement_events`. The backend loads and accepts versions 1 to 5. The deploy order of M2-T73a applies: backend before app, because a v5 app sends `vocabulary_version` 5.
- `feedback_topics` and `placement_events` stay in `audit/v1/audit.json` too (the admin API needs no vocabulary version); `checkMirroredLists` now compares them with v5 and fails on any difference.
- The reference recipe and taste sets are stamped `vocabulary_version` 5: their ids and ranges are v4's, unchanged, and the app test requires the sets to match the bundled version.
- Not breaking: no id was removed or renamed, and the flavour notes did not change (v3 as approved).

## 2026-11-30: v4 published

Task M2-T73a (owner request of 2026-11-29: nearby roasters and coffee shops, both radii configurable in Settings). Published directly: the new lists are small, the owner gave the values in the task, and every other file is v3 byte for byte except `version`. `v4.lock.json` locks all five files; v4 is now immutable.

- New list `roaster_radii` in `shelf.json`, 4 ids: `km_10`, `km_25`, `km_50` (default), `km_100`. New list `coffee_shop_radii`, 4 ids: `m_250`, `m_500`, `m_1000` (default), `m_2000`. Each entry has `meters` (the numeric meaning, an integer) and `is_default` (exactly one per list). The id carries the number in its natural unit, as `g_250` and `g_1000` do in `bag_sizes`; 1 km is `m_1000` and 2 km is `m_2000`, because the shop list is in metres. Labels in en and de: "10 km", "25 km", "50 km", "100 km", "250 m", "500 m", "1 km", "2 km".
- `schema/shelf.schema.json` requires both lists from version 4 on and forbids them before. `checkSemantics` checks that `meters` ascend strictly and that each list has exactly one default.
- The lists are device-local Settings choices and are never sent to the API, so no schema binds them: both are in `UNBOUND_LISTS` (`lib/openapi.mjs`). The API follows only by `VocabularyVersion.maximum: 4` and `info.version: 0.9.0`, so a v4 app can send `vocabulary_version` 4; the backend loads and accepts versions 1 to 4. No route or schema changed. The generated Swift gets `Vocabulary.RoasterRadius` and `Vocabulary.CoffeeShopRadius` (`meters`, `isDefault`); the generator now singularises `radii` to `radius`.
- The reference recipe set (`contracts/reference/recipes.v1.json`, ADR 0034) is stamped `vocabulary_version` 4: its parameters sit on ranges and field rules that v4 repeats from v3 unchanged, and the app test requires the set to match the bundled version.
- Not breaking: no id was removed or renamed. The flavour notes did not change (v3 as approved).

## 2026-11-26: v3 published

- The owner approved the v3 draft as it stands (in chat, 2026-11-26), including the grinder list, the grinder scales (the uncertain scales below, the three grinders without a scale, `df64` at the step the draft has (1), the `sage_` ids) and the method field rules. All five files went from `draft` to `published`, and `v3.lock.json` locks them. v3 is now immutable.
- Added before publishing, by the lead (ADR 0029, ADR 0014): `unknown` at the end of `processes`, and `other` before `unknown` in `species`, labelled in en and de. `roast_levels` stays a scale without either. `processes` now has 9 ids and `species` 7.
- The API follows (`openapi.yaml` 0.6.0): the `Grinder` enum, optional `grinder` and `grind_setting` in `BrewParameters`, the v3 method rules in its description, `VocabularyVersion.maximum: 3`, and the export columns `grinder` and `grind_setting`. `Process` and `Species` gain the new ids.
- Not breaking: no id was removed or renamed. The flavour notes did not change.

## v3 (draft, now published)

Task M2-T2, D13, ADR 0021. Copied from v2 with `"version": 3` and `"status": "draft"` in every file. `openapi.yaml` followed when v3 was published (M2-T4, entry above).

- New list `grinders` in `brew.json`, 21 ids, labelled in en and de: 7 hand grinders, 12 electric grinders, then `pre_ground` and `other`. Each entry may carry `scale`, the range of the numbers on its own dial or of its clicks from zero (burrs touching), in steps of 1 or 0.5. `pre_ground` and `other` have no scale. `1Zpresso` ids start with `onezpresso_`, because ids start with a letter.
- New object `field_rules` in `brew.json`: for each `BrewParameters` field that only some methods allow, the methods that allow it. `water_temp_special` for `cold_brew` only; `water_temp_c` for every method except `cold_brew`, `moka_pot` and `cezve`; `grinder` and `grind_setting` for every method except `fully_automatic`. Every other field is allowed with every method. `grind_setting` needs a grinder with a scale and lies on it.
- `schema/brew.schema.json` requires `grinders` and `field_rules` from version 3 on and forbids them before. `lib/vocabulary.mjs` gains `ENTRY_RANGES`, `UNSCALED_IDS`, `SCALED_FIELDS`, `checkEntryRanges` and `checkFieldRules`.
- Not breaking: no id was removed or renamed, and every other file is v2 except `version` and `status`. The flavour notes did not change.

The grinders and their scales (minimum to maximum, step):

| Id | Kind | Scale | Basis | Confidence |
| --- | --- | --- | --- | --- |
| `comandante_c40` | hand | 0 to 50, 1 | clicks from zero | uncertain |
| `onezpresso_jx_pro` | hand | 0 to 200, 1 | clicks from zero (40 per turn) | uncertain |
| `onezpresso_k_ultra` | hand | 0 to 200, 1 | clicks from zero (100 per turn) | uncertain |
| `timemore_chestnut_c3` | hand | 0 to 36, 1 | clicks from zero | uncertain |
| `kingrinder_k6` | hand | 0 to 240, 1 | clicks from zero (60 per turn) | uncertain |
| `hario_skerton_pro` | hand | 0 to 30, 1 | clicks from zero | uncertain |
| `porlex_mini_ii` | hand | 0 to 20, 1 | clicks from zero | uncertain |
| `baratza_encore` | electric | 1 to 40, 1 | numbered settings | confident |
| `baratza_encore_esp` | electric | 1 to 40, 1 | numbered settings | confident |
| `baratza_virtuoso_plus` | electric | 1 to 40, 1 | numbered settings | confident |
| `fellow_ode_gen_2` | electric | none | dial 1 to 11 in thirds | owner to decide |
| `fellow_opus` | electric | none | dial 1 to 11 in thirds, plus an inner ring | owner to decide |
| `wilfa_uniform` | electric | 0 to 40, 1 | numbered settings | uncertain |
| `graef_cm_800` | electric | 1 to 40, 1 | numbered settings | uncertain |
| `sage_smart_grinder_pro` | electric | 1 to 60, 1 | numbered settings | fairly confident |
| `sage_dose_control_pro` | electric | 1 to 60, 1 | numbered settings | fairly confident |
| `niche_zero` | electric | 0 to 50, 0.5 | stepless dial numbered 0 to 50 | fairly confident |
| `df64` | electric | 0 to 90, 1 | stepless dial | uncertain |
| `eureka_mignon_specialita` | electric | none | stepless dial | owner to decide |
| `pre_ground` | | none | | |
| `other` | | none | | |

Checked and approved by the owner on 2026-11-26, without change (the list above stays as it was):

- The uncertain scales above. Each is a wide range so that it does not reject a real setting; narrow it where the manual says otherwise. Hand grinders are counted in clicks from zero, not in the rotation and number marks some of them print (the 1Zpresso and Kingrinder dials), so a user converts "1 turn and 5" to 45 clicks on a JX-Pro.
- `fellow_ode_gen_2`, `fellow_opus` and `eureka_mignon_specialita` have no scale: the Fellow dials step in thirds, which is neither 1 nor 0.5, and the Mignon numbering is not confirmed. Either keep them without a scale (the normalised grind still applies), or give them a scale such as 1 to 31 clicks.
- Whether to add more models (for example the Baratza Sette 270, whose micro step is a letter, the Mahlkönig X54, Melitta Calibra, De'Longhi grinders or the Kinu M47) and whether `Sage / Breville` is the right label in both languages.

## 2026-11-25: v2 published

- The owner approved v2 with the amendments of ADR 0011 (task M1-T8). All five files went from `draft` to `published`, and `v2.lock.json` locks them. v2 is now immutable.
- Amendments applied before publishing, while v2 was still a draft:
  - Regions name their country: `sumatra`, `java`, `sulawesi`, `bali` and `flores` carry `"country": "indonesia"`, and `hawaii` carries `"country": "usa"`. A country entry `usa` was added before `hawaii`. `schema/bean.schema.json` allows the optional `country` on `origins` entries only, and `checkParentReferences` (lib/vocabulary.mjs) requires each to name a top-level entry of the same list.
  - New list `species` in `bean.json`, 6 ids: `arabica`, `robusta`, `liberica`, `excelsa`, `arabica_robusta_blend`, `unknown`.
  - `robusta` removed from `varieties` (it is a species). This removed an id from an unpublished draft only, so it is not breaking and needed no further ADR beyond 0011.
  - Origins added: `madagascar`, `togo`, `australia`, `usa`, `bali`, `flores`. `origins` now has 56 ids.
  - Varieties added: `red_bourbon`, `java` (the cultivar; separate namespace from the origin `java`), `parainema`, `obata`, `marsellesa`, `catucai`, `ethiopia_74110`, `ethiopia_74112`, `sl14`. `varieties` now has 36 ids, Arabica cultivars only.
  - Labels for every new id in `en.json` and `de.json`; the label `varieties.robusta` was removed.
- `schema/bean.schema.json` requires `origins`, `species` and `varieties` from version 2 on and forbids them in version 1.
- The API follows (`openapi.yaml` 0.3.0): `Origin`, `Species` and `Variety` enums, optional `origin`, `species` and `variety` in `BeanAttributes`, and `VocabularyVersion.maximum: 2`.
- Not breaking against v1: v1 is unchanged and every v1 id is in v2. Other files are v1 except `version` and `status`; the flavour notes did not change.

## v2 (draft)

Task M1-T8, ADR 0006 (D8). Copied from v1 with `"version": 2` and `"status": "draft"`, and `origins` (50 ids) and `varieties` (28 ids) added to `bean.json`, labelled in en and de. The owner reviewed this draft and amended it (ADR 0011, entry above) before it was published.

## 2026-11-25: v1 milk list extended before release

- Exception to immutability, approved by the owner (ADR 0003). v1 was marked published only on an unmerged branch, and nothing used it yet.
- Added to `milk_types` in `brew.json`: `almond`, `cashew`, `hazelnut`, `macadamia`, `coconut`, `rice`, `pea`. Nothing was removed or renamed, and `other_plant` stays last.
- `v1.lock.json` was regenerated for `brew.json`. From here on, v1 is immutable without exception.

## 2026-11-25: v1 published

- The owner approved v1 as proposed: the flavour notes, processes, roast levels, the EUR-per-kg price bands, and the ranges and steps. No id, value or range changed; only `"status"` went from `draft` to `published` in all five files.
- v1 is now immutable. Its files are locked by sha256 in `v1.lock.json`, and the tests fail if any file in `v1/` is changed, added or removed, or if a published version has no lock. See `../README.md`, "Publishing a version".
- Not breaking: no id was added, removed or renamed.

## v1

First version, task M0-T1. Published on 2026-11-25 (see above); before that it was `draft` and could be edited in place.

Taken from `docs/04-specification.md`:

- `brew.json`: 12 methods, 4 water types, 12 milk types (none, dairy and ten plant or nut drinks), the special water temperature `cold`, ranges for dose, water or yield, water temperature, brew time and normalised grind.
- `criteria.json`: 8 criteria, the score scale 1 to 10 in half steps, 3 intensity dimensions with 3 levels, buy again.
- `shelf.json`: bag sizes 250 g, 500 g, 1 kg.
- `flavour_notes.json`: at most 5 picks.

Proposed here because the specification names the list but not its values (owner to confirm):

- `bean.json`: 8 processes, 5 roast levels.
- `shelf.json`: 6 price bands in EUR per kg.
- `flavour_notes.json`: 13 categories, 81 notes.
- `brew.json`: brew time 1 to 172,800 s; steps of 1 g for water, 1 °C for temperature, 0.5 for normalised grind.

Not in v1 yet (the specification names them, no task has defined them): origin countries, varieties, roasters, grinders and their own scales, other equipment, and which brew fields apply to which method.
