# 0121 Deals come from a daily Awin scan and go live automatically

- Status: accepted for the design (owner decisions of 2026-12-21, 2026-12-22 and 2026-12-29); dev stage first; prod stays off until M12-T4 and M12-T47
- Date: 2026-12-29
- Decided by: owner (daily scan, automatic publishing, removal only, Awin's text may be shown, "Werbung", Deals list only, build now); lead (everything else, ADR 0014)
- Supersedes in part: ADR [0081](0081-affiliate-and-roaster-offers.md), [0093](0093-coffeedb-behind-the-subscription-and-curated-deals.md), [0110](0110-owner-answers-deals-row-founders-price-lifetime.md) point 4. Touches: ADR [0113](0113-offers-switch-and-the-deals-row.md)
- 2026-12-30: [ADR 0122](0122-bag-shelf-for-deals.md) supersedes in part point 6 (a shelf of bags, also on the title screen for people with offers on) and extends point 7's exception (8).

## Context
ADR 0093 planned deals that the operator types on the admin page, with an Awin link made at the admin write and no Awin API. The owner decided on 2026-12-21 that a daily job reads the offers from Awin and publishes them, that Mokiva Team types no deal links or texts and only removes a deal, and on 2026-12-22 that Awin fills only the Deals list ("Highlight of the day" stays editorial, hidden while empty). Awin accepted the owner for Roastmarket DE (advertiser 16916) on 2026-12-29 (issue #658).

Already built and reused: the contract routes `GET /offers/status`, `GET /deals`, `GET /go/{placement_id}` (none has a handler yet); vocabulary v8; the anonymous placement counters and `POST /placement_events`; the admin page's frame and confirm flow; the offers answer on the profile, the switch in onboarding and Settings, `WerbungLabel`, `offerCard(_:)`, `OfferCommissionNote` and `turnOffersOnFromDealsRow()` (M22).

## Decision

### 1. The scan
One Lambda, `cupmark-<stage>-awin-scan`, run once a day by EventBridge Scheduler. It first reads the stage's offers switch (the standard parameter `/cupmark/<stage>/offers-enabled`, off when unset): off means no token read, no Awin call, no write. It then reads the token from the SecureString `/cupmark/<stage>/awin-api-token` and calls `POST https://api.awin.com/publisher/{publisherId}/promotions` with `membership: joined`, `status: active`, `pageSize: 50`, page by page, at most 5 pages. The request holds nothing about any person. Redirects are not followed, so the token goes to no other host. The token is never logged or stored.

The publisher id (public, 3187858) and the merchant list (advertiser id and shop hosts; today 16916, `www.roastmarket.de`) are stage settings. Prod has an empty publisher id, a disabled schedule and no switch. A promotion of a merchant that is not on the list is dropped, so a new merchant needs a reviewed change.

### 2. Checks on each item
An item that fails a check is dropped and counted by reason; it never stops the run.
- The merchant is on the list; `promotionId` is digits; the end is in the future; title, description and advertiser name are not empty after cleaning.
- The destination is taken from `url` (`urlTracking` is ignored). It must be `https`, on one of the merchant's hosts, with no credentials, port or fragment and no `clickref` parameter.
- **Doubled address** (seen on 2026-12-29): if the string is exactly the same `https` address twice, the first half is used, the other checks run on it and the run counts one repair. Any other string with a second unencoded `http://` or `https://` is dropped. Nothing else is repaired.
- The server builds the link itself: `https://www.awin1.com/cread.php?awinmid=<merchant>&awinaffid=<publisher>&ued=<encoded destination>`. No `clickref`, sub-id or any parameter about a person, device or time. A link that does not fit the contract's `Location` pattern and length is dropped.

### 3. Text, codes and dates
- Shop name (Awin's advertiser name, at most 40), title (at most 120) and short text (Awin's description, at most 500) are cleaned (markup, control and direction characters removed, white space collapsed) and, if longer, cut at a word with "…". The app shows them as plain text, never as a link or markup. The text is German; it is not translated.
- `terms` is not stored or shown: it is long and can hold wrong years. The shop page states the conditions. The lawyer is asked (M12-T4).
- A voucher becomes `coupon_code` and its code must match `^[A-Z0-9]{4,20}$` unchanged. Otherwise the whole deal is dropped: a code is never altered, and a voucher without its code is useless. A promotion becomes `partner_link`. The voucher's JSON shape was not seen in the live answer (two offers, no voucher checked); an unknown shape is dropped.
- A deal has no `source` and no `discount`: Awin gives no structured discount and no operator curated the item. The `Deal` schema changes in place, because no server has served it and no app has called it. No new vocabulary version.
- The deal shows from its start to its end instant. `valid_until` is the date written in Awin's `endDate`.

### 4. Storage, reading and the redirect
- The scan writes one item with the whole list (at most 50, ordered by promotion id, oldest first) and the run's time and counts. A failed run writes nothing and fails the Lambda. A list older than 72 hours is treated as empty, so a broken scan cannot leave old ads up.
- The placement id is `awin_<promotionId>`. `POST /placement_events`, the counters and `/go` accept these ids.
- `GET /deals`, `deals_available` and `GET /go/{placement_id}` answer only with the switch on, and only for deals that are current, not removed and from a current list. Otherwise: empty, `false`, 404. `/go` behaves as ADR 0081 points (g), (h) and (j) say.

### 5. Removal
The admin page lists the deals with their link and counts and the last run's time and drop reasons. Mokiva Team can remove a deal (dry run, confirm, audit record with the id only). The removal is stored apart from the scanned list, takes effect at the next request and lasts: the next scan does not bring the deal back. Nothing is typed. There is no restore.

### 6. The app
One row "Deals" / "Angebote" with the tag "Werbung" under "Highlight of the day" (in its place while that is hidden), only when `deals_available` is true. A tap turns offers on (ADR 0113) and opens the list; each entry is a `dealsEntry` card with "Werbung", the commission note reachable, "Open shop" through `/go` in Safari. While the build switch `lawyerPreviewConsent` is off (every App Store build) there is no offers switch in the app, so there is **no row at all**.

### 7. Invariant 1
Owner decision of 2026-12-21: Awin's offer text may be shown. Exception (8) keeps its number and changes its author: "a deal's shop name, title, short text and coupon code (fixed pattern) as the merchant wrote them at Awin, read by the daily scan, cut to a length limit set in the contract, response only, shown as plain text to people who switched offers on or opened the Deals list and to Mokiva Team on the admin page, never typed by anyone here, never accepted from any client, never in an aggregate". The register entry `curated_deal_text` is replaced (contract marker `x-free-text-from: awin`). CLAUDE.md and the register change in the same pull request (M12-T77); the lead makes the CLAUDE.md edit and the owner sees it in that pull request.

## What is superseded
| ADR | Superseded | Stays |
| --- | --- | --- |
| 0081 | (d), (g), (i) as far as a deal's target and code come from the operator's registry; (e)'s one offer per coffee has no source and is parked with the coffee-page and bag cards (M12-T13, T14) | (a), (b), (c), (f), (h), (j), (l); the redirect's rules; offers never touch a rating or ranking |
| 0093 | point 6's later "Deal of the day"; point 7 for deals (`source`); point 8's cards on the coffee page and bag screen (parked); point 9 (link at the admin write, merchant id typed, "no API"); point 10 (the typed Deals screen); point 11 (operator text) | points 1 to 5 and 12 to 14 (CoffeeDB); point 8's Deals list and its three locks; no `clickref`, no SDK, no pixel |
| 0110 | point 4 as far as a deal's text is operator text | the Deals row, the founders' price |

ADR 0084 (codes of an offer, list titles) and ADR 0113 are unchanged, except that exception (8) now reads as above.

## Alternatives
- One-tap approval of each deal: the owner chose automatic publishing.
- Use Awin's `urlTracking`: it carries the doubled address and may gain parameters we do not control.
- Drop every doubled address: it would have hidden one of the two offers for a defect with one safe reading.
- Cut the text to the old 60 and 140 characters: cuts conditions out of the offer.
- A model to shorten or translate deals: a cost per deal, needs a new owner question.
- Write deals into the placement registry: the job and the admin page would overwrite each other.

## Cost and invariants
One run a day, a few on-demand reads and writes, Scheduler and Lambda within cents a month (approved by the owner on 2026-12-21). Standard parameters only; no Secrets Manager, no fixed fee, no dependency, no SDK, eu-central-1, `cupmark-` names. User ids appear in no deal path.

## Consequences
An offer goes live unseen; a wrong or misleading merchant text is live until someone removes it. The list is only as current as the last run (up to a day). Tasks M12-T77 to T82. Lawyer questions for M12-T4: automatically published ads, the merchant terms and data annex, leaving out `terms`, cut text, German text for English users. Privacy pages and App Privacy answers: M12-T65 and T46.
