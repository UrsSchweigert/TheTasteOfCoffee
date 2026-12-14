# 0071 Brew methods in two tiers, and machine brews on strength and amount wheels

- Date: 2026-12-07
- Status: accepted (lead, ADR 0014, on his recommendation; the owner answered both questions on 2026-12-07; no cloud cost, no new resource); superseded in part by ADR 0079 (see the dated lines below)
- Decided by: owner (the request and the two answers below); lead (the design, ADR 0014)
- Amends: ADR 0021 (field rules of the machine methods, one new method), ADR 0047 point 8 (what the ranges show for a machine method). Vocabulary v6 is not edited; the change is v7.
- 2026-12-07: superseded in part by [ADR 0079](0079-minimum-of-3-distinct-raters.md): the minimum number of distinct raters is 3, not 5. The text below is unchanged.

## Context

The owner's request (2026-12-07): the method list should show what people most often use, in order of likelihood, with the rarer methods behind a switch. A fully automatic machine (Vollautomat) or a pod machine is not set in grams: its user turns a wheel for strength and one for the amount. So grams, a grinder and a grind setting are wrong for them.

Facts this builds on:

- `contracts/vocabulary/v6/brew.json` lists 12 methods in the order espresso, moka_pot, v60, chemex, kalita, batch_filter, aeropress, french_press, cold_brew, cezve, siphon, fully_automatic. The order is the file's order; there is no tier.
- `fully_automatic` today allows `water_temp_c`, `dose_g`, `water_g` and the other common fields, but not `grinder` and `grind_setting` (ADR 0021: its grinder is built in). `grind_normalised` is allowed with every method.
- The app's picker (`ios/Cupmark/Brew/BrewFormScreen.swift`, `methodSection`) is a `Picker` over `Vocabulary.Method.allCases`, so the order is the vocabulary's order. The same list feeds the reference recipes, statistics and Explore.
- Recipe ranges and top recipes (ADR 0034, ADR 0047, `contracts/aggregation/v1/histogram_buckets.json`) are bucket counts of ratio, temperature, grind and time. `fully_automatic` sits in the espresso ratio set, the temperature set and the grind set. `pod_machine` is in none.
- Invariants that bind this: 1 (no free text), 2 (vocabulary in one place, never edit a published version), 4 (aggregates need 5 distinct raters), 7 (no SDKs).

The owner's answers (2026-12-07):

- (a) Only `batch_filter` is "Filter coffee" in the basic list. Pour-over (V60, Chemex, Kalita) stays advanced.
- (b) Each wheel has 5 steps. The names of the amount steps stay as proposed below unless the owner's own machine says otherwise at the phone check (M9-T11). A later vocabulary version can add steps.

No question is open.

## Decision

### 1. Two tiers and one fixed order

Every method gets a `tier` (`basic` or `advanced`) and an `order` (a whole number, lowest first) in vocabulary v7. The order is the order of likelihood; the app lists a tier by `order` and never sorts by label.

| order | id | tier | en label | de label |
| --- | --- | --- | --- | --- |
| 1 | `fully_automatic` | basic | Fully automatic machine | Kaffeevollautomat |
| 2 | `pod_machine` | basic | Pod or capsule machine | Kapsel- oder Padmaschine |
| 3 | `espresso` | basic | Espresso (portafilter) | Siebträger |
| 4 | `moka_pot` | basic | Moka pot | Moka |
| 5 | `batch_filter` | basic | Filter coffee | Filterkaffee |
| 6 | `cold_brew` | basic | Cold brew | Cold Brew |
| 7 | `v60` | advanced | V60 | V60 |
| 8 | `french_press` | advanced | French press | French Press |
| 9 | `aeropress` | advanced | AeroPress | AeroPress |
| 10 | `chemex` | advanced | Chemex | Chemex |
| 11 | `kalita` | advanced | Kalita | Kalita |
| 12 | `cezve` | advanced | Cezve | Cezve |
| 13 | `siphon` | advanced | Siphon | Siphon |

Notes:

- The ids of the 12 old methods do not change. The labels of `espresso` ("Espresso (portafilter)" / "Siebträger") and `batch_filter` ("Filter coffee" / "Filterkaffee") are v7 label changes for the picker's clearer words. `espresso` keeps the German "Siebträger" as today; `batch_filter` was "Batch filter" / "Filterkaffeemaschine". Labels live in `contracts/i18n/` (not in the vocabulary), so no published version is edited; the contract task may keep the old labels if it finds a place that depends on them (statistics, exports show the label of the current catalogue).
- `pod_machine` is the only new method id.
- A later method is added with a new version and gets its own `tier` and `order`; existing numbers are never reused for another method.

### 2. The advanced switch and the per-method toggles (app, local only)

1. **Settings > Brewing methods** (new page) holds one master switch, "Advanced brewing techniques" / "Erweiterte Brühmethoden", off by default, and one row per advanced method (7 rows, in `order`), each its own switch. A method switched on alone is offered even if the master switch is off. The master switch on offers all advanced methods.
2. **The picker offers** every basic method, plus the advanced methods the master switch or their own row allows.
3. **A method is always shown** if the brew being edited, viewed or repeated already has it, switch or not. A saved V60 brew with the switch off still opens and shows its method; the picker for that brew lists it. Statistics, Explore, recipes and every display list that is not a picker show a method wherever data of it exists.
4. **Local only.** The switch and the rows are app settings on the phone: not sent to the API, not synced, not exported, not in an aggregate, not in the device backup beyond the app's other settings. They change what the picker offers, nothing else (invariants 1, 3 and 7 are untouched; no SDK).
5. The order and the tier come from the vocabulary (invariant 2). The app does not hold a second list of ids.

### 3. Machine brews: two wheels instead of grams

`fully_automatic` and `pod_machine` are the machine methods. For new brews they use two closed scales, both ids of the vocabulary (no typed value, invariant 1).

**`machine_strength`** (5 steps, the strength setting of the machine):

| order | id | en | de |
| --- | --- | --- | --- |
| 1 | `mild` | Mild | Mild |
| 2 | `medium_mild` | Medium mild | Eher mild |
| 3 | `medium` | Medium | Mittel |
| 4 | `strong` | Strong | Stark |
| 5 | `extra_strong` | Extra strong | Extra stark |

**`machine_amount`** (5 steps, the amount of coffee in the cup, small to large):

| order | id | en | de |
| --- | --- | --- | --- |
| 1 | `ristretto` | Ristretto | Ristretto |
| 2 | `espresso` | Espresso | Espresso |
| 3 | `coffee` | Coffee | Kaffee |
| 4 | `long` | Long | Lang |
| 5 | `extra_long` | Extra long | Extra lang |

Both scales are lists in the vocabulary (`brew.json`, or a file next to it as the contract task decides), each entry an `id` and an `order`. Ids of steps never change; a later version may add steps and, if needed, change their `order`, but never reuse an id for another meaning. The ids are scale-local: `espresso` in `machine_amount` is not the method `espresso`; the brew fields are named `machine_strength` and `machine_amount`, so there is no clash, and the contract task checks the generators cope (a prefix on the generated case names is allowed).

Whether the machine's own dial has the same number of steps is checked by the owner at the phone check (M9-T11). The names are meant as the usual wording of home machines, not a measure of millilitres.

### 4. Fields by method

Field rules of v7 (`field_rules` in `brew.json`, the form model and the server both read them):

| Field | Machine methods (`fully_automatic`, `pod_machine`) | Other methods |
| --- | --- | --- |
| `machine_strength`, `machine_amount` | allowed (optional) | not allowed |
| `dose_g`, `water_g` | not allowed (new brews) | as today |
| `grinder`, `grind_setting` | not allowed | as today (not allowed for `fully_automatic` already) |
| `grind_normalised` | not allowed (new brews) | as today |
| `water_temp_c` | `fully_automatic`: allowed as today. `pod_machine`: not allowed | as today |
| `brew_time_s`, `water_type`, `milk` | as today (allowed) | as today |

What the form shows:

- **`fully_automatic`:** method, strength wheel, amount wheel, water temperature (as today), brew time, water type, milk, recipe switch, save. No dose, water, grinder, grind setting or coarseness.
- **`pod_machine`:** method, strength wheel, amount wheel, brew time, water type, milk, recipe switch, save. No dose, water, grinder, grind setting, coarseness or water temperature (the pod machine sets it).
- **Every other method:** exactly as today.

The wheels start at the previous brew's positions for the same bag and method (the repeat-brew start values). With no previous brew they show no step until the person sets them, because all fields are optional (docs/04 F2). The two wheels are two closed pickers; no typed number.

`dose_g` and `water_g` keep their ranges in `ranges`; they apply to the other methods.

### 5. Old brews

- A brew saved before v7 is unchanged: its method, its grams, its stored vocabulary version. The server still accepts and returns it. A `fully_automatic` brew with grams keeps showing its grams in details, on the bag screen and on the shelf. The new fields are simply absent on it.
- The rules of v7 apply to brews created or edited with vocabulary 7 or later. Editing an old `fully_automatic` brew: the server validates a brew against the vocabulary version stored with it, so an old brew keeps its v6 rules. It keeps its grams and takes no wheel. A person who wants the wheels logs a new brew (the wheels start on the previous brew's positions, or empty if it had none). The contract task states this in one sentence next to the version rule it already has.
- Nothing is migrated or rewritten. No data is deleted.

### 6. Recipe ranges, top recipes and aggregates

1. **Grams of old brews.** The gram brews of `fully_automatic` logged before v7 keep counting where they counted: in the ratio, temperature and grind buckets of the method (ADR 0035, ADR 0047). That is "grams for ranges only": the bucket sets stay as they are, so no past aggregate changes meaning. New `fully_automatic` brews carry no grams and no grind, so they add nothing to the ratio or grind buckets; they add to the temperature bucket if they carry `water_temp_c`.
2. **Steps are counted separately.** For a machine method the nightly rebuild adds, per bean and method, a count of how many weighted cups chose each `machine_strength` step and each `machine_amount` step. The count rides in the same kind of item as the other bucket counts (the contract task decides whether that needs `contracts/aggregation/v2/` for the new step buckets; `v1` is not edited). Steps are never mixed with grams: no row says "a mean of steps" and none puts a step next to a gram range.
3. **What a reader returns for a machine method.** The most chosen strength and the most chosen amount (the step with the largest weighted count; a tie is broken by the smaller `order`, a fixed rule so the answer does not depend on the order of cups). For top recipes (ADR 0047) the same rule is applied over the top-quarter group, with the same 5-distinct-rater minimum per part. A part below 5 raters is withheld on its own; a method with only old gram cups keeps answering its gram ranges as today.
4. **Invariant 4 is unchanged.** Nothing is returned for a part with fewer than 5 distinct raters; the step counts are numbers inside the item, never served raw; no user id and no list of raters. The reference recipes (ADR 0034) hold no gram ranges for the machine methods (the bundled set has none for `pod_machine`; for `fully_automatic` it keeps what it has but the app shows it only on old gram brews). The reference and the community rows are never blended (ADR 0047 point 8).
5. **Personal statistics** on the device (ADR 0027) treat a machine method like any other: the method's mean scores and counts work, the step names show where the app shows the recipe. Nothing new is computed about grams of a machine brew.
6. **Free tier.** Shows nothing new: the wheels are part of logging. The community's most chosen steps are paid like the other community numbers (ADR 0046).

### 7. What does not change

- **Repeat-brew path.** "Repeat Last Brew" stays one tap on the bag screen, and a saved recipe two. A repeat of a machine brew copies the two wheel ids; a repeat of an older gram brew copies its grams as before. The number of taps does not grow (M9-T6 counts them).
- **No free text, no per-machine models, no brand names, no free wheel label.** A wheel label that the person types would break invariant 1. A closed list of machine models would be long, stale and worth its own decision. Both are out.
- **Region, privacy and consent.** Nothing leaves the EU (invariant 6). The two wheels are two ids in a brew, like milk or water type; they are not personal data beyond what a brew already is. The privacy policy, the App Privacy answers and the privacy manifest need no change. The switch is local and sent nowhere.

## Cost

None. No new resource, no new table, Lambda or fixed fee (invariant 5). The nightly rebuild carries two more small counts for the machine methods, a few more items of the size of the existing ones, in the table and run that exist (ADR 0035). The API gains two optional ids per brew; the extra bytes are cents at any plausible use. No owner cost decision is needed.

## Alternatives

- **Pour-over counts as "Filter coffee" in the basic list.** Rejected by the owner (answer a). The basic list stays at six rows.
- **One switch per method only, no master switch.** Rejected: seven switches to find a method is slow for a person who wants all. Both are offered.
- **Sorting the picker by the person's own use (most used first).** Not chosen: it needs history on the phone to tell a new user what to expect, changes the list from visit to visit, and the owner asked for the order of likelihood. A later version may add "recently used" above the list (open point 3).
- **Remove grams from machine methods in v7 for old brews too.** Rejected: it would drop data and rewrite published aggregates. Old brews stay as they are.
- **Typed numbers or a typed label for the wheels.** Rejected: invariant 1.
- **Free text "machine model".** Rejected: invariant 1.
- **Edit v6.** Rejected: invariant 2. v7 is added, v6 stays published.
- **Store the switch on the account and sync it.** Rejected: nothing in it is about the brew. A new phone starts with the basic list and the person switches on what they want. This keeps the setting off the API and out of the exports.

## Consequences

- **M9-T2 (contract-keeper):** `contracts/vocabulary/v7/` with the method `pod_machine`, `tier` and `order` per method, `machine_strength` and `machine_amount`, the field rules of section 4, lock file and CHANGELOG; `i18n` en and de labels for every new id and the changed labels of section 1; the API brew request and response gain the two optional fields; generated types; the aggregation question of section 6.2 (a new `aggregation/v2` if step counts need new buckets); the recipe endpoints' answer for machine methods (steps).
- **M9-T3 (backend):** validate by the field rules of the brew's vocabulary version; count steps in the nightly rebuild; the readers of section 6.3; export and deletion include the new fields.
- **M9-T4 to T9 (app):** store and sync, the picker with tiers and switch, the wheels, display (step names such as "Strong, long"), top settings, audits.
- docs/04 F2 (the method list becomes two tiers; machine methods use wheels) and docs/05 are updated by the tasks that build them, not here.
- No deploy needs approval beyond the dev stage (ADR 0054).

## Open points for later

1. More steps on a wheel (some machines have 3, 7 or 9 strength levels): a new vocabulary version adds step ids; old ids never change.
2. More machine types (a drip machine with a strength setting, a bean-to-cup office machine, a lever machine): new method ids with their own rules, each by a new version.
3. A "recently used" row above the picker.
4. Whether `pod_machine` needs a pod system choice (capsule family, for example). It would need a closed list; not now.
5. Whether the amount steps should carry a millilitre hint ("espresso about 40 ml"). It would be an app string, never a stored value; not now.
6. The owner's check of the wheel step names on his own machine (M9-T11).

## Addendum M9-T4 (2026-12-08): store, sync and the rules of a brew's own version

Decided by the builder of M9-T4 within this ADR (ADR 0014); no cost, no contract change.

1. **Store.** Local schema version 11 adds the two wheel ids to a brew and a recipe (lightweight migration). The outbox and the pull carry them like any other brew value.
2. **The app's vocabulary pin stays at 6 until M9-T6.** Lifting it changes screens (the picker gains `pod_machine`, the fully automatic form loses its grams) before the wheels exist, and M9-T4 is store and sync only. The wheel enums are API-local types until then.
3. **Rules by version in the app.** The generator emits the field rules of every published version (`Vocabulary.fieldRulesByVersion`), whatever the pin. A field whose pick list a version lacks is allowed with no method of that version.
4. **Which version a copy is written with.** A repeat, a recipe kept from a brew, and a rating write the values with the app's version when its rules allow them; otherwise with the newest older version that allows them and has the same score scale. So a v6 `fully_automatic` brew with grams stays v6 with its grams (point 5 above), also when it is rated again: before this task a rating always moved the brew to the app's version, which the server would refuse for such a brew under v7. A brew of v1 to v5 with grams on a machine method is written as v6 by the same rule. A method change in the form starts again on the app's version.
5. **Rating ids on an older brew.** A brew that stays on v6 is rated with the app's criteria and notes. This is sound while the rating vocabulary of the two versions is the same (v6 and v7 are); a later version that changes the rating lists has to decide this again.
6. **Old builds.** A build without schema 11 (0.24.0 and earlier) that changes a wheel brew sends it without the wheels, and they are gone (the `PUT` replaces the item). Stated in docs/05 and the iOS README as the release note. Not prevented: the server cannot tell an old build from a person who cleared the wheels.

## Addendum M9-T5 to M9-T7 (2026-12-08): the pin lifted, the first wheel positions, how the wheels look

Decided by the builder of the app tasks within this ADR (ADR 0014); no cost, no contract, store or sync change beyond M9-T4.

1. **The pin is lifted to 7 (M9-T6).** The dev deploy of M9-T3 ran: the Deploy workflow for commit 65639a0 (#390) finished its job "deploy dev" with success on 2026-12-07, and later dev deploys succeeded too. This was read from the workflow record; the dev API was not called for it. In the batch the pin is the first commit, because the method order and tier (M9-T5) come from the v7 types.
2. **First positions of the wheels (supersedes the last paragraph of point 4, "they show no step").** The owner asked on 2026-12-08 for first values for the machine methods ("Vollautomat does not seem to have a reference, please infer"). The reference set (`contracts/reference/recipes.v1.json`) has no recipe for `fully_automatic` or `pod_machine`, so there is no published value to take. In a blank form (the bag has no brew to copy) both wheels start at the middle step of their lists by `order` (`medium`, `coffee`), through the same seeding path as the other methods. This is an inference of ours, not a published or measured value; it is stated as such in docs/04 and nothing on screen calls it a recommendation. A wheel the person set or cleared and a copied brew are never overwritten. No gram and no water temperature is set for a machine method: there is no source, and none is invented. Moka pot and espresso (portafilter) already have their first values from the reference recipes (ADR 0034, addendum M14-T33).
3. **A method change in a copied form sets no wheel.** A form that copies a brew is never seeded (the rule of M14-T4). So a repeat of an espresso brew whose method is changed to a machine method shows both wheels as "Not set" until they are picked. Kept as the existing rule; whether the middle step should apply there too is a question for the phone check (M9-T11). The other way round, the bag screen's "Add Brew" opens a blank form with the bag's last method (M14-T36), so after a "Strong, Long" brew its wheels start at the middle step again, like the reference values of every other method there; "Repeat Last Brew", the home Add Brew pill and a recipe copy the previous positions. Also a question for M9-T11, not changed here.
4. **The wheels are two menu pick lists**, like milk and water type, each with "Not set" and the five steps in `order`: one tap opens, one tap picks, VoiceOver reads the title and the step. Not the spinning wheel style, which is taller, needs a drag and has no place for "Not set". "Wheel" stays the name of the fields.
5. **Setters are guarded.** `BrewDraft` takes dose, water and grind only for a method whose rules allow them, and a wheel only for a machine method, by the rules of the draft's own vocabulary version (so a v6 fully automatic brew keeps its grams).
6. **Where the steps are shown (M9-T7).** The last brew and the recipes on the bag screen, the bag's brew list (a line under the method, new: the list showed no parameters before) and the photo viewer's details show "Strong, Long" where another brew shows dose and ratio. The labels are the vocabulary's as they are (capitalised), put together by one catalogue string. The shelf tile shows no brew parameters for any method, so nothing changed there.
7. **The settings of point 2** are two keys in the app's `UserDefaults` (a flag and a list of method ids); the privacy manifest already declares the access (CA92.1). No request carries them (test).
