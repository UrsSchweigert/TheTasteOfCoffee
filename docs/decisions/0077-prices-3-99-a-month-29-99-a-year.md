# 0077 Prices: 3.99 EUR a month, 29.99 EUR a year

- Status: accepted
- Date: 2026-12-08
- Decided by: owner ("add to the backlog: 3,99 and 29,99 as well as a coach with haiku")
- Supersedes: the price in ADR 0039 (and D4 in docs/07, and the price conflict note of ADR 0046). Everything else in those documents stays.

## Context

ADR 0039 set 19.99 EUR a year and 2.99 EUR a month. docs/08 recommended 29.99 and 3.99.

## Decision

The paid tier costs **3.99 EUR a month or 29.99 EUR a year**, auto-renewing through Apple In-App Purchase. The product ids stay as they are, so no code reads or changes a price: the app shows StoreKit's price strings. The 30-day app-side trial of ADR 0039 stays.

## Not decided here

- The first-year offer of 19.99 EUR that docs/08 also suggests, and the founders' price (M12-T35).
- A lifetime purchase (M12-T36).
- Prices outside the euro area (docs/08 proposes the nearest local point to parity).

## Alternatives

Keeping 19.99 and 2.99: the owner chose otherwise.

## Consequences

- No cloud cost. At 15% commission and 19% German VAT a yearly subscriber nets about 1.79 EUR a month and a monthly one about 2.85 EUR (estimates).
- Tasks: M4-T53 (documents), M4-T54 (StoreKit test configuration), M4-T55 (App Store Connect, owner, issue #39).
