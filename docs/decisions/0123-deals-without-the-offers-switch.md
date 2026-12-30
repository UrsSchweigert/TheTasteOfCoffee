# 0123 Deals and Roaster of the month show without the offers switch; subscribers can turn them off

- Status: accepted for the design (owner decision of 2026-12-30, taken after being told it needs the lawyer); built dark behind the lawyer preview switch; dev stage first; prod stays off
- Date: 2026-12-30
- Decided by: owner
- Supersedes in part, for the deals shelf, the "Roaster of the month" shelf and the Deals row and list only: ADR [0081](0081-affiliate-and-roaster-offers.md) point (b) (opt-in), [0113](0113-offers-switch-and-the-deals-row.md) points 1 and 3, [0121](0121-deals-from-a-daily-awin-scan.md) point 6 (the tap turns offers on), [0122](0122-bag-shelf-for-deals.md) point 7 (only with offers on)

## Decision
1. The deals shelf, the "Roaster of the month" shelf and the Deals row and list show to free users without the offers switch. The build switch `lawyerPreviewConsent`, a sign-in and the server's `deals_available` still apply. Without a sign-in there is nothing.
2. Only a person with paid access (trial or subscription, the app's one rule for paid access) can turn them off: a Settings switch "Deals and Roaster of the month" / "Deals und Röster des Monats", labelled "Werbung", on by default, kept on the phone only. No contract or server change. Off: no shelf, no row, and no `GET /deals` and no picture read from the title screen. A free person sees the switch on and disabled with a line that opens the plans. When a subscription lapses the deals show again.
3. The offers switch keeps governing the other offer cards only. Opening the Deals list or a bag changes no offers answer.
4. Labels: "Werbung" stays everywhere on the Deals screen, on the bag's detail and on the new Settings row; the title screen shelves keep "Affiliate-Link" (ADR 0122 addendum). The offers note now names both labels.
5. Placement events still go only through the existing counting consent.
6. Unchanged: the first run keeps the row; the paywall's feature list (it names no such benefit).

## Lawyer and texts
The owner's position is that a free app may show labelled advertising without opt-in. The lawyer is asked whether "Affiliate-Link" alone is a sufficient label on the title screen, and to check the changed offer texts (checklist). The companion site, the privacy policy, the terms and the App Store wording still say that offers are opt-in; they change before prod (M12-T93).

## Consequences
The title screen reads `GET /deals` for every signed-in person once a start, not only for those who switched offers on: more reads of the same list and pictures, within the estimate of ADR 0122 for active users. No new resource and no fixed fee.
