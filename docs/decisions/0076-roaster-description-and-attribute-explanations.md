# 0076 The roaster's description of a CoffeeDB coffee, and our own explanations of origin, variety and process

- Date: 2026-12-08
- Status: accepted for the dev stage. Production use of the roaster's text waits for CoffeeDB's written answer (#242) and the lawyer (#37).
- Decided by: owner ("Both", phone check of 2026-12-08); lead (the design, ADR 0014; no new resource).
- 2026-12-10: [ADR 0093](0093-coffeedb-behind-the-subscription-and-curated-deals.md): the coffee page and the roaster's text are paid.
- Amends: ADR 0072 point 3 (the coffee page showed no description and made no request of its own) and ADR 0067 (the fields asked for).

## Context

CoffeeDB's terms (ADR 0053): descriptions and images belong to the roasters; show them alongside the coffee with the roaster named; take down on request. ADR 0067: responses cached for at most 24 hours, no copy of the catalogue. The server does not read descriptions today.

## Decision

1. **Response only.** `roaster_description` on `CatalogueCoffeeDetail` only (`readOnly`, `x-free-text-from: coffeedb`). No request field, no typed input (invariant 1). Not in lists, so list pages and their cache items do not grow.
2. **Plain text.** The server strips markup and control characters and cuts at 2,000 characters. The app shows it verbatim, without links or Markdown.
3. **Not kept.** Only in the record's 24-hour cache item; an expired item is not served. As ADR 0067 says for all cached lookups, an item can also sit in the table's backups until they expire. Never logged, never saved with a bag or bean, never exported, never on the device disk.
4. **Shown** only on the coffee page, with the roaster named and the credit "Data by coffeeDB". In its original language: no translation service (cost).
5. **Switch.** `/cupmark/<stage>/descriptions-enabled`, off unless exactly `on`, in effect within 60 seconds, also for cached answers. This is the take-down path; it turns off all descriptions, not one roaster's.
6. **Cost.** Pay per use only: a standard parameter, and at most one lookup per opened coffee page that is not cached, inside the existing hourly budget and per-user daily cap.
7. **Explanations.** Short texts on origin, variety and process are our own wording in en and de, in the app, keyed by vocabulary ids. No CoffeeDB text, no server, no licence dependency.

## Risk

#242: the written agreement for a paid app is not attached, and the descriptions are the roasters' works. Until it is answered, prod stays off. If the answer is no, the switch stays off and the app needs no update.

## Not decided here

A take-down list for a single roaster.

## Addendum M7-T112 to M7-T114 (2026-12-08): how the app tasks were built

Decided by the builder within this ADR (ADR 0014); app only, no cost.

1. **The texts have their own String Catalog table** (`ios/Cupmark/AttributeExplanations.xcstrings`), not the main one: the main catalogue's check requires every key to be named in `L10n.swift`, and these keys are built from vocabulary ids (`origins.ethiopia`, `varieties.geisha`, `processes.washed`). `scripts/check-ios-strings.mjs` applies the catalogue rules (both languages, translated, not empty) to it; the app's unit tests compare its keys with the generated vocabulary in both directions and hold each text to 280 characters.
2. **94 texts**: 54 origins (the regions and `blend` included), 33 varieties, 7 processes. `other`, `unknown` and `mixed` have none. Species and roast level are not part of point 7 and have none.
3. **How the facts were checked.** They are general coffee knowledge, written for this app from the builder's own knowledge. They were not checked against a source online and no guide was copied or translated. Contested points are worded as such (the ancestry of Pink Bourbon and Sidra). The reviewer checks them; the owner reads a sample at the phone check (M7-T120). A wrong text is a string change, no release of the vocabulary.
4. **On the page** the explanation opens from the info icon at the right end of the row (the app's one component for explanations, `InfoButton`), not from a tap on the whole row: the row stays a plain fact for VoiceOver ("Origin, Ethiopia") and the icon is "More about Origin". "Variety" is a new row after "Origin".
5. **The mark of M7-T113** is an own drawing of a drum roaster (a vector template image, tinted by the theme), not an SF Symbol.

## Addendum M7-T128 (2026-12-09): shown directly, five wordings

Owner request (issue #445). The explanations stand directly under their values on the coffee page; the info icon of the earlier addendum (point 4) is gone. Each of the 94 ids has five wordings in en and de: the first is the M7-T114 text, the other four restate its facts with another sentence structure and another leading fact. They were written by the builder from that text alone, with no new source; the reviewer checks them and the owner reads a sample. The wording follows from the coffee and the attribute; no two blocks of one page start with the same word. App only, no cost.
