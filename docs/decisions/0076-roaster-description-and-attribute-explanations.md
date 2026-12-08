# 0076 The roaster's description of a CoffeeDB coffee, and our own explanations of origin, variety and process

- Date: 2026-12-08
- Status: accepted for the dev stage. Production use of the roaster's text waits for CoffeeDB's written answer (#242) and the lawyer (#37).
- Decided by: owner ("Both", phone check of 2026-12-08); lead (the design, ADR 0014; no new resource).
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
