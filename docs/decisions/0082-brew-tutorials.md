# 0082 Brew tutorials: step by step cards with pictures made offline

- Status: accepted for the design; the budget cap for the picture calls is open for the owner (point 6)
- Date: 2026-12-09
- Decided by: lead (ADR 0014) on the owner's request of 2026-12-07, task M10-T1; the one money decision (the cap) is the owner's; no cloud cost, no invariant changed
- Note: the backlog text of M10 says "ADR 0075"; that number was taken by the UI smoke set, so this is 0082. M10-T2 to T8 read "ADR 0082".

## Context
The owner wants a tutorial for the preparation method a person chose: step by step instructions with helpful pictures made with fal.ai. fal.ai is already approved for the app's art (2026-11-30, D17; `scripts/art/README.md`, `art/title-screen/README.md`). The app calls no image service (invariant 7) and takes no typed text (invariant 1).

## Decision
1. **Where.** In the brew form, once a method is chosen, a "How to brew" button (at least 44 pt) under the method choice opens the tutorial as a sheet. It never blocks saving a brew. The repeat-brew path and Save keep their tap count (a task test counts them). A method without a tutorial hides the button.
2. **The screen.** One card per step, swipe or Next, the picture above the text, a progress indicator (dots), a Close button. Where the person's own recipe has amounts (dose, water), the matching steps show them, display only. No timer in version 1. The picture is decorative for VoiceOver (the step text is read); at large Dynamic Type the picture shrinks and the text scrolls; Reduce Motion is respected.
3. **Content source.** `contracts/reference/tutorials.v1.json` (M10-T2) lists, per method id, an ordered list of step ids with a picture name. The texts live in the app's string catalogue under `tutorial.<method>.<step>`, en and de, original wording, no copied guides, no brand names. Method ids come from the vocabulary (invariant 2); the file defines no method. A lint checks that every method of the current vocabulary has a tutorial, every step has both languages and a picture name, and no text is longer than 160 characters (two short sentences).
4. **Which methods and how many steps.** Every method of vocabulary v7 (13 methods): the basic ones first (fully automatic, pod machine, espresso, moka pot, batch filter, cold brew), then the advanced ones (V60, French press, AeroPress, Chemex, Kalita, cezve, siphon). About 5 to 8 steps each. For a fully automatic and a pod machine the steps are about the wheels, the strength and amount choice and cleaning, not grams. Safety lines where hot water or steam is used (one step or a line on the step). Amounts shown are only ranges the vocabulary or the reference recipes already contain.
5. **Information only.** A tutorial stores nothing, sends nothing and counts nothing: no event, no counter, no free-text field. Which tutorial is free and which paid is decided in ADR 0083 point (d), not here.
6. **Pictures and budget.** One style sheet: the flat illustrated look of the title screen art, no person, no brand or logo, no text in the picture, one clear action per step. Models and prompts follow `scripts/art/README.md` (`fal-ai/flux/dev` for flat textures, `fal-ai/flux-pro/kontext` for edits of a reference); every prompt and seed is kept in the repo like the title art; the pictures are reviewed by the owner before they ship (M10-T4); the rights statement is as in `art/title-screen/README.md` with its licence-terms check still open. The tool is `scripts/art/tutorials/` (M10-T3). Estimate: 97 pictures (13 methods, 7 or 8 steps each, after M10-T2), a few cents each (flux dev about 0.025 USD, kontext about 0.04 USD at list price), allowing each picture to be made about twice: roughly 5 to 8 USD. **Open for the owner:** the hard cap for the whole milestone. The lead's recommendation is 15 USD, the default the backlog names. The script stops at the cap and a dry run prints the call count and the estimate. No run of the real model starts before the owner confirms the cap (M10-T4 stays blocked until then).
7. **Size.** The pictures ship as compressed images in the asset catalogue, 800 pixels on the long side at most, JPEG or HEIC at about 60 to 90 KB. After the texts of M10-T2 (amended 2026-12-10) there are 97 steps, so 97 pictures: expected growth 5.8 to 8.7 MB, which touches the 8 MB target at its upper end. M10-T7 must measure the real size and watch the 8 MB target; if it is exceeded, cut the resolution first (then the quality), never fetch anything from the network: the app stays offline-capable.
8. **Order of work.** Texts first (M10-T2, the owner reads them), then the tool (T3), one sample method for the owner's look (T4), then all pictures, then the screen and the entry (T5 to T8).

## Invariant checks
1. No free text: texts are ours, in the catalogue; no control takes text.
2. Vocabulary: method ids only from the vocabulary; the reference file names steps, not methods.
3. User id: nothing is sent.
4. Aggregates: not touched.
5. Pay-per-use: no cloud resource; the only cost is the art tool's picture calls, capped.
6. Region: nothing leaves the phone; the picture calls run on the lead's Mac against fal.ai as for the title art (D17).
7. No third-party SDK: the app has none added; fal.ai is called by a script, never by the app.
8. No secrets: `FAL_KEY` stays in the environment or the proxy, never in the repo.
9. No existing infrastructure touched.

## Alternatives
- Pictures fetched from a server or a CDN: needs a cloud resource and breaks offline use.
- Short videos: heavy, costly to make and to ship.
- Photographs: rights and a studio; the flat look matches the app already.
- A timer inside the tutorial: later, with the brew timer (version 1 shows none).

## Consequences
The owner must name the picture budget cap (open). The app grows by about 5 to 7 MB. Revisit if the owner finds the style wrong in the sample (M10-T4).

## Amendment 2 of 2026-12-10 (owner request): ADR 0092 changes the plan for pictures and texts
- The AI makes one hero picture per method (13), not one per step (97); the cap of 15 USD was confirmed by the owner (ADR 0084), so the open budget question of point 6 is closed. Step photos are made by the owner over time, uploaded on the admin page, fetched lazily by the app and hidden until they exist. Texts are managed on the admin page too; `tutorial-texts.v1.json` stays the seed and the offline fallback. Points 3, 6 and 7 are read with ADR 0092; the 97-picture size estimate of point 7 no longer applies (about 1 MB of heroes ship).

## Amendment of 2026-12-10 to point 3 (M10-T2)
- The contract file `contracts/reference/tutorial-texts.v1.json` (en and de, key `<method>.<step>`) is the only source of the step texts. The catalogue entries `tutorial.<method>.<step>` are generated from it by a script (M10-T7) and are never edited by hand. Owner edits go into the JSON. After the app has shipped a text, a change means a new file, `tutorial-texts.v2.json`.
- `contracts/reference/tutorials.v1.json` keeps the step order, the picture names and a `safety` flag. The flag means: this step's text carries a safety line (a hazard named with a hot, steam, flame, heat or pressure word, in both languages).
- The lint (`contracts/lib/tutorials.mjs`) allows a number in a text only inside a range "a to b unit" (g, degrees Celsius, seconds, minutes) with the 10th percentile at most a, a below b, and b at most the 90th percentile of the reference recipes for that method; a method without that field has no numbers. Texts are rounded inward to whole steps. Where the published recipes vary too much for one person (Chemex dose and water, the water of V60 and Kalita), the text names no amount and the screen shows the person's own amount.
- The owner's reading list `docs/design/tutorial-texts-for-review.md` is generated from the JSON (`node contracts/bin/tutorial-review.mjs`); a test fails when it is out of date.
