# 0059 Retailers as a second revenue source: direction, opt-in ads, averages

- Date: 2026-12-04
- Status: accepted (direction only; nothing is built yet)
- Decided by: owner

## Context
The owner wants to earn from supermarket and drugstore chains besides subscriptions: a chain pays to have its coffees properly described in the app and to advertise. docs/08 and ADR 0039 plan placements for roasters and affiliate links, and docs/03 puts a business tier out of scope for version 1.

## Decision
- Both income sources are pursued: chains pay for holding their range and for advertising; users pay the subscription for the community features.
- A chain's labelled ads are shown only to a user who explicitly switched them on, per chain. Off by default.
- Passing averages (never individual ratings) to a chain is acceptable.
- The owner keeps an own coffee database whose entries reach all users and supersede Open Food Facts; wanted with or without a retailer.
- First chains in mind: Edeka, Lidl and Rossmann in Odelzhausen.

## Addendum, 2026-12-04 (owner)
The opt-in rule covers everything paid, including roaster placements and affiliate links: nothing paid is shown unless the user switched it on.

## Not decided here
Prices, the product information label and the minimum number of raters for a retailer report. (The typed-text exception for the database: ADR 0060.) Each needs its own decision before it is built.

## Consequences
Nothing changes in code, contract or cloud resources. Before building: the consent text must name retailers as receivers of averages, public pages that say "no ads" must change, and a lawyer checks labelling, price and data protection questions. Invariants 1 to 9 stay as they are.

## Addendum (2026-12-09): ADR 0087
The consent that this ADR relies on may become on by default and switchable off by anyone, if the lawyer approves (ADR 0087, pending, built dark). Until then the opt-in described here is unchanged.
