# 0061 The CoffeeDB work is parked until the own database is in use

- Date: 2026-12-04
- Status: accepted; superseded in part by ADR 0067 (the addenda that plan an import or a stored copy; see the dated line below)
- Decided by: owner
- 2026-12-05: [ADR 0067](0067-coffeedb-direct-lookup-behind-a-switch.md) replaces the parts of the addenda below that plan an import or a stored copy.

## Context
The owner's own coffee database (ADR 0060) overlaps with the CoffeeDB plan (ADR 0053, M7). Review: `docs/design/m7-review-2026-12-04.md`.

## Decision
- All open M7 tasks are parked until the own database is in use; then they are looked at again. Nothing is removed. Finished work (M7-T1, T3) stays.
- Income from specialty roasters (offers, shop links) stays a goal beside retailers. It follows the opt-in rule of ADR 0059; how it is built without CoffeeDB is planned later.
- The owner has asked CoffeeDB for their written reply; none has arrived (issue #242).

## Consequences
ADR 0053 is not withdrawn but nothing of it is built meanwhile. It records that roasters within 100 km are presented, which CoffeeDB was told: the owner should tell them this is postponed. CoffeeDB data is never copied into own entries.

## Addendum, 2026-12-04 (owner, later the same day): CoffeeDB comes first, and its data wins

- Order of precedence for a coffee's name, maker and properties: the person's own values on their phone (ADR 0052, 0058), then **CoffeeDB**, then the own database (ADR 0060), then Open Food Facts. An own entry cannot override a CoffeeDB value.
- CoffeeDB is built **before** the own database, so the whole chain can be tested. This replaces the parking above for M7-T2 and T4 to T28 (the roaster on a coffee and the roaster-then-coffee pick flow). The rest of M7 stays parked (the lead's reading of the scope; the owner may widen it).
- Unchanged: CoffeeDB data is not used in the product until the written reply is there (issue #242); the key, the deploy and the first import are the owner's steps.

## Addendum, 2026-12-05 (owner): build on the assumption that CoffeeDB says yes

- Working assumption: CoffeeDB's written reply (issue #242) will be positive. Code that was blocked only because CoffeeDB's API description of 2026-12-04 forbids copying the catalogue may now be built (M7-T6, T7, T21 and what depends on them).
- The assumption is not a permission. Until the written reply is on #242: no call to CoffeeDB for catalogue data, no import run, no key stored for it, no CoffeeDB data or images in the repository, the app bundle or a stage (made-up fixtures only), and no release that offers it. A deployed import does nothing without its key.
- If the reply is negative or narrower, the work built on the assumption is changed or removed; the owner accepts that risk.
- Unchanged: the tasks parked for other reasons stay parked, and M7-T2 stays the owner's task.
