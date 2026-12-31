# 0081 Affiliate and roaster offers: the version 1 scope is reopened

- Status: accepted for the design (owner decisions 1 and 2 of 2026-12-07); the coupon-code text question (point i) and the lawyer's wording (point c) are open for the owner; nothing is switched on
- Date: 2026-12-09
- Decided by: owner (scope reopened, opt-in kept, 2026-12-07); lead (ADR 0014) for the design, task M12-T1; no fixed cloud cost, no invariant changed here
- 2026-12-10: [ADR 0093](0093-coffeedb-behind-the-subscription-and-curated-deals.md): every offer gets `source` (`operator_curated` free, `coffeedb` paid); curated deals also in a "Deals" list the person opens; Awin links made at the admin write from the public publisher id, only on curated items.
- 2026-12-29: [ADR 0121](0121-deals-from-a-daily-awin-scan.md): deals come from a daily Awin scan; points (d), (g) and (i) are superseded for them, and the one offer per coffee is parked.

## Context
The owner reopened the scope of version 1 for affiliate links and roaster deals (decision 1 of the report of 2026-12-07) and kept the strict opt-in of ADR 0059 and its addendum (decision 2): nothing paid is shown unless the person switched it on. docs/03 listed "A shop or affiliate links" as out of scope; docs/08 planned placements and affiliate links "until v1 scope is reopened". ADR 0039 and ADR 0043 already give the pieces: placements and an anonymous counter (`shown`, `tapped`, `opened_in_store`) per placement and UTC day.

## Decision
**(a) Scope.** Labelled, opt-in offers are in scope for version 1. A shop is not: the app sells nothing, takes no payment other than Apple In-App Purchase and shows no price. docs/03, docs/08 and docs/04 follow in the same pull request.

**(b) Opt-in stays (ADR 0059).** One switch "Show offers" in Settings, off by default. The app asks once, after the first finished bag, and only when `GET /offers/status` says offers exist. Declining or ignoring leaves it off; nothing paid is shown or requested for a bean until the switch is on.

**(c) Labelling.** The card itself carries the tag "Anzeige" (de) or "Ad" (en), visible in the teaser, not only after a tap. Under the card: "Cupmark may earn a commission. It never changes a rating or a ranking." and its German twin. The exact wording is the lawyer's (M12-T4); the strings follow the answer.

**(d) Offer kinds.** `coupon_code`: a roaster deal; the code is the proof; no cookie, no link parameter. `partner_link`: a network link (for example Awin); the redirect target carries only our publisher id. `own_shop_link`: a plain link to the roaster's own shop, unpaid, never labelled as an ad and never counted as paid. Vocabulary ids (M12-T5): `offer_kinds`, `offer_discounts` (`pct_5`, `pct_10`, `pct_15`, `pct_20`).

**(e) Independence.** One neutral rule picks the offer: the roaster's own shop first, else the partner that stocks the coffee; never "the one that pays most". Offers never touch an aggregate, ranking, order, search result or the minimum-rater rule (ADR 0079). A paying roaster's coffees are rated like any other and nobody is rewarded for rating them. The plain unpaid link stays where there is one. A repository test greps that no aggregate or ranking code reads offers.

**(f) Amazon is excluded.** No link, no price, no PartnerNet application, until a new ADR.

**(g) The redirect `GET /go/{placement_id}`.** No sign-in and no token read, so no user id can reach it (invariant 3 by construction). The placement must be registered and active and the offers switch on, else 404 with no write. The target comes from the operator's registry, must be `https` and on an operator host allow-list, never from the request (no open redirect). It adds one to the anonymous counter of placement and UTC day (the `opened_in_store` event of ADR 0043) and does nothing else. No cookie, no IP address or user agent logged or stored (the access log of that route omits them). `Cache-Control: no-store`, status 302, no body.

**(h) Abuse limits of an unauthenticated route.** Stage and route throttling in the API's own settings (no WAF, invariant 5); a per-placement daily cap on counter writes so cost cannot be driven up; a 404 with no write for an unknown id; an alarm on the route's request count to the existing alerts topic. Cost: a few cents a month at most, as the counter makes at most the cap's number of on-demand writes per placement and day.

**(i) Coupon codes and invariant 1.** The code is an operator-held catalogue value typed on the admin page only, never typed by an app user and never accepted from the app. Its pattern is fixed (upper-case letters and digits, 4 to 20 characters), it is response-only to the app, and the discount is a vocabulary id. **Open for the owner (M12-T3):** whether this is covered by the operator-text rule of ADR 0060 (the catalogue's names and makers) or needs a new exception to invariant 1. The lead's recommendation: yes, covered by ADR 0060, with the fixed pattern, response-only, marked in the contract like the catalogue's `x-free-text` fields and listed by name. Until the owner answers, nothing that returns the code is built; the fallback is a fixed list of codes in a vocabulary version per deal. The lead does not change CLAUDE.md.

**(j) Opening.** The app opens the redirect in Safari with `openURL`, never in a web view, for a clean referrer and the Amazon-style rule that the shop sees a real browser.

**(k) Showing a rater count below the minimum (ADR 0079, currently 3).** Decision (recommendation taken as default under ADR 0014): show only "Not enough raters yet" and the person's own rating, never a count, "1 of 3" included, because a count of 1 or 2 hints at who rated. Task M12-T18 builds it.

**(l) Counters.** The app's `shown` and `tapped` events use the existing batcher and its consent (M4-T28, M4-T29). The server's `opened_in_store` count comes from the redirect. No user id, no per-user count, no counter readable by an app user.

**(m) Alternatives not chosen.** A card for everyone with no opt-in (against ADR 0059 and its addendum); an ad network (invariant 7); Amazon (point f); a per-user count of taps (tracking, invariant 3 spirit). Revisit after the lawyer's answer, when the first signed roaster deal exists, and when Awin has answered.

**Public promise.** The line "no ads" is replaced in the drafts the repo holds (docs/08) by: en "No ads, no tracking. Clearly labelled offers only if you switch them on." de "Keine Werbung, kein Tracking. Klar gekennzeichnete Angebote nur, wenn du sie einschaltest." The companion page, the privacy policy and the App Store description are the owner's offline stream (M12-T46) and take exactly this sentence unless the lawyer changes it.

*Note, 2026-12-31 (M12-T93):* since ADR [0123](0123-deals-without-the-offers-switch.md) the Deals row, list and shelves show without the offers switch, so the sentence above is no longer true and is not used on the public pages or the App Store listing. The decision text above is left as it was.

**Built dark.** Three locks must all be open before anything paid is seen: the "Show offers" setting (off by default), a server switch per stage (off when unset, like ADR 0067's switch), and the lawyer check plus the owner's go (M12-T47).

## Invariant checks
1. No free text: no control takes text; the coupon code is operator-typed, response-only (point i, open for the owner); nothing in the app request.
2. Vocabulary: offer kinds and discounts are a new vocabulary version; nothing hard-coded.
3. User id: the redirect reads no token; the offers read routes use the token's user only for the opt-in gate.
4. Aggregates: unchanged; offers never read or write one (point e).
5. Pay-per-use: on-demand items and the API's own throttling; no WAF, no fixed fee.
6. Region: eu-central-1; the redirect target is a shop's own host, nothing stored there.
7. No third-party SDK: a plain link opened in Safari; the network sees only the person's browser.
8. No secrets: the registry holds our publisher id, which is public in the link.
9. No existing infrastructure touched.

## Consequences
docs/03 changes its scope line; docs/08 and docs/04 follow. The lawyer questions are M12-T2; the owner's human tasks are M12-T3 (point i), M12-T4, M12-T43 to M12-T47. Prod stays off until the owner's go.

## Addendum (2026-12-09): ADR 0086, ADR 0087
Where combined data is used to negotiate deals and discounts with roasters, only combined numbers with at least 3 distinct people leave the operator, and no personal or per-person data; the consent text names this purpose (ADR 0087).

## Addendum (2026-12-21): ADR 0111
The number is 5 since ADR 0111 (owner, 2026-12-21).
