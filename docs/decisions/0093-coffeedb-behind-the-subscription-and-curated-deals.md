# 0093 CoffeeDB behind the subscription; curated deals for everyone (Awin, built dark)

- Status: accepted for the design (owner decisions 1 and 2 of 2026-12-10; the lead's design under ADR 0014). Nothing is switched on, deployed or bought by this ADR. Open owner questions are listed at the end; the tasks that wait for them are `blocked` (backlog M12-T49 to M12-T75).
- Date: 2026-12-10
- Decided by: owner (CoffeeDB access only with a subscription; the CoffeeDB Pro plan of EUR 19 a month plus VAT as a fixed third-party fee the owner pays; the plan to apply at Awin for curated deals for free users); lead (everything else, ADR 0014)
- Amends: ADR 0046 (the matrix, addendum there), ADR 0053 point 7 and point 11 (pick flow and offers no longer free), ADR 0067 (who may cause a lookup), ADR 0070 point 2.3 (browse no longer free), ADR 0072 and ADR 0076 (the coffee page, its picture and the roaster's text are paid), ADR 0073 ("Highlight of the day" is paid), ADR 0081 (offers get a source; curated deals in a list), ADR 0083 point (c) (one knowing exception to "nothing free today moves behind the paywall"). Each gets a one-line pointer.
- 2026-12-29: [ADR 0121](0121-deals-from-a-daily-awin-scan.md) supersedes, for deals: point 6's "Deal of the day", point 7's `source`, point 8's cards on the coffee page and bag screen (parked), and points 9, 10 and 11 (deals come from a daily Awin scan; nobody types them).
- 2026-12-30: [ADR 0122](0122-bag-shelf-for-deals.md) supersedes in part point 8: pictures of the bags on offer, also on a title-screen shelf for people with offers on.

## Context

**Owner decision 1 (2026-12-10): CoffeeDB access goes behind the subscription.** CoffeeDB announced a Pro plan: EUR 19 a month plus VAT, 10,000 requests an hour. Its page says plans "are coming"; it cannot be bought yet. The free plan is for non-commercial use, 1,000 requests an hour shared by all our users, and at most 3,000 different coffees in any 7 days (ADR 0067 addendum). The owner has asked CoffeeDB to contact him. What is unclear on CoffeeDB's page and goes to CoffeeDB in writing (M12-T69, issue #242):

1. Is a subscription app allowed on Pro, or does it still need a separate agreement? The page says both ("paid apps need an agreement" and Pro "for commercial use").
2. Does Pro include the flavour profiles (tasting notes, flavour categories)?
3. Pro mentions a "synced copy". May it be used offline on phones? We do **not** rely on it: ADR 0067 stays (direct lookup, at most 24 hours of cache, no copy kept).
4. The questions already open on #242 (M7-T2) stay open.

**Owner decision 2 (2026-12-10): affiliate deals for free users.** The owner plans to apply at Awin for affiliate programmes (Tchibo and other coffee sellers with special deals), as added value for **free** users, so that the curated CoffeeDB catalogue is "one level up". Nothing can be built against Awin until Awin accepts the application; generic parts are built dark.

Facts this builds on: ADR 0046 (entitlement states computed on the server, one check per paid route, `403 entitlement_required` with no body); ADR 0067 (direct lookup behind a switch, 24-hour cache, kept id and name of a saved coffee); ADR 0070, 0072, 0073, 0076 (browse, roasters near you, pictures, the coffee page, the roaster's text, "Highlight of the day"); ADR 0059 and its addendum (nothing paid is shown unless the person switched it on); ADR 0081 (offers, the redirect, the host allow-list, three locks); ADR 0084 (operator-written text, fourth exception to invariant 1); docs/08 and ADR 0046 point 4 (no purchase prompt at onboarding or in the logging flow).

## Decision

### 1. Which routes need the subscription

Every route that reads CoffeeDB, or serves something derived from a CoffeeDB answer, needs paid access (`trial` or `subscribed`, ADR 0046 point 1):

| Route | Today | Now |
| --- | --- | --- |
| `GET /roaster_countries` | free | paid |
| `GET /roasters` (a country's roasters) | free | paid |
| `GET /roasters/{roaster_id}/coffees` | free | paid |
| `GET /catalogue_coffees/{catalogue_coffee_id}` (the coffee page, the roaster's text of ADR 0076) | free | paid |
| `GET /catalogue_daily` ("Highlight of the day") | free | paid |
| `GET /catalogue_pictures/{image_id}` (the picture function of ADR 0090) | free | paid |
| `POST /beans` **with** `catalogue_coffee_id` (Add to shelf, the pick flow's save) | free | paid; `POST /beans` without it stays free |
| CoffeeDB-sourced offers (ADR 0053 point 11, parked) | free (planned) | paid (point 7) |
| Any later route that reads CoffeeDB | | paid by rule (point 2) |

Not gated:
- `GET /beans/{bean_id}` and the sync's bean reads stay free. For a caller without paid access the server makes **no** CoffeeDB call and returns the bean with its stored kept name only (ADR 0067 point 3), without the live roaster join, the website or a picture. A caller with paid access gets today's answer. So a saved coffee keeps its name when a subscription lapses (point 5).
- Our own database (`/curated_makers`, ADR 0069), Open Food Facts and barcodes, Apple Maps (ADR 0045), the operator's admin routes.

### 2. How the server checks it

1. **Order of checks, per request.** (a) The token, as today. (b) The CoffeeDB switch (ADR 0067 point 4; for the daily route also its own switch, ADR 0073 point 4): off gives today's "off" answer (`not_available` on `/roaster_countries`, 503 on the daily route, and so on), for everyone. (c) The entitlement: not `trial` or `subscribed` gives `403 entitlement_required`. (d) Only then the cache and the lookup.
   - Why the switch first: the switch is a fact about the stage, not about the person, and reading it costs nothing. The app shows a locked teaser only where the paid path really exists, and hides everything when CoffeeDB is off, as today.
   - A 403 reads nothing from the cache, makes no CoffeeDB call, counts nothing against the hourly budget or a per-user cap, and builds no daily pick. The daily pick is built only by the first request of a person with paid access.
2. **One shared check** (ADR 0046 point 6): the user id from the token (invariant 3), the profile item read, the state computed from server time and the subscription record written only from a verified Apple transaction (ADR 0046 point 7). Never a request field, header or app claim. A structural test lists every module that imports the CoffeeDB client (and the picture fetcher) and fails if its route handler does not call the check before it.
3. **The picture function** (ADR 0090, its own Lambda) makes the same check, so it reads the profile item (an IAM grant, infra task; no new resource).

### 3. The "subscription needed" answer in the contract

The answer is the existing `EntitlementRequired` response of the contract: **403, no body**, saying nothing about whether data exists (ADR 0046 point 4). The contract-keeper adds it first to each route of point 1 and writes the order of point 2 into each route's description. No new status value is added: one meaning everywhere, and the app already handles it. A `POST /beans` without `catalogue_coffee_id` never answers it.

### 4. What a free person sees: locked teasers with no CoffeeDB data

- **A teaser holds no CoffeeDB data.** It is made of the app's own strings and the app's stock art only: no coffee or roaster name, no picture, no count, no country. The 403 has no body, so the app cannot show data by mistake.
- **Shown only where the path exists:** after the route answered 403 (not when the switch is off, which hides everything as today).
- **Never in onboarding or the logging flow** (docs/08, ADR 0046 point 4).

Place by place:

| Place | `trial`, `subscribed` | free, `expired` |
| --- | --- | --- |
| "Highlight of the day" (home) | as today | one teaser card: stock bag art, "Three new coffees from German roasters every day, with a subscription", opens the paywall. New accounts are in their trial, so the first-run home (M14-T13) shows the real section. |
| "Roasters near you" strip (home) | Apple Maps and CoffeeDB, as today (ADR 0070 addendum of 2026-12-08) | **Apple Maps only**; the app requests no CoffeeDB list. No teaser inside the strip: the free nearby feature of ADR 0045 stays exactly what it was. |
| "More Artisans" | both sources | Apple Maps results; one line under the list, "More specialty roasters with a subscription", opens the paywall |
| Globe "Explore all" (browse) | as today | the globe stays; a tap opens the paywall with one teaser line |
| Pick flow entry on the scanner ("No barcode? Pick the roaster") | as today | **hidden**, no teaser: the add flow is the logging flow. "Describe the coffee instead" (the manual pick lists) stays free. |
| Coffee page, "Add to shelf" | as today | not reachable (only paid paths lead there) |

### 5. Saved coffees when access ends

A coffee saved from CoffeeDB keeps its kept name for good (ADR 0067 point 3), with "Data by coffeeDB". The bag, brews, ratings, statistics and export are untouched. Without paid access the bag screen shows the kept name and no roaster (the bean read makes no CoffeeDB call, point 1), and the bag look falls back to the stock art, because the picture route answers 403 and nothing of a picture is kept on the phone (ADR 0072). With access back, everything returns at the next read.

### 6. "Highlight of the day" is paid; a "Deal of the day" later

"Highlight of the day" becomes paid (point 4). The free slot may later become a **"Deal of the day"** from the curated deals (point 8) **once the first deals exist**: that is the owner's decision (M12-T74), not taken before. Until then free people see the teaser card.

### 7. Offers get a source

Every offer (ADR 0081, `GET /beans/{bean_id}/offers`, and the curated deals of point 8) carries `source`: `operator_curated` or `coffeedb` (a closed list; contract-keeper puts it with `offer_kinds` in the next vocabulary version or as a contract enum).

- `coffeedb` offers need the subscription **and** the opt-in of ADR 0081; `operator_curated` offers need only the opt-in rules (free).
- **No CoffeeDB data on a free person's deal.** A curated deal holds only operator fields (shop, title, short text, discount id, code, link). It never references a CoffeeDB record: no CoffeeDB id, name, picture or description. The admin write refuses a curated deal that names a catalogue coffee id from CoffeeDB.
- **Affiliate links only on our own curated items.** CoffeeDB's terms forbid swapping `product_url` for an affiliate or reseller link (ADR 0053). A `coffeedb` offer links CoffeeDB's `product_url` unchanged and is never a `partner_link`; the link maker of point 9 refuses `source: coffeedb` (test).

### 8. Where curated deals are shown

- **A plain "Deals" list that the person opens (recommended and chosen).** One row "Deals" / "Angebote" on the home screen, directly under "Highlight of the day", tagged "Ads" / "Anzeigen" on the row itself. The row shows no deal content (no shop, discount or code). A tap opens the list; each deal is the labelled card of ADR 0081 point (c): "Ad" / "Anzeige" on the card, the commission sentence under it, "Open shop" through `GET /go/{placement_id}` in Safari. The row is present only when the server says active deals exist (a `deals_available` flag in `GET /offers/status`) and the offers switch is on.
  - **Reading of ADR 0059's addendum** ("nothing paid is shown unless the person switched it on"): opening a list named and tagged as ads, on purpose, counts as switching it on for that list. It is the owner's own suggestion and easier to defend than a card in a coffee's page, but it is a reading of an owner rule. The owner confirms it (M12-T73), and the lawyer is asked (privacy checklist, section 4). Until both, the server switch stays off.
- **And on the coffee page and the bag screen only behind "Show offers"** (ADR 0081 point (b)), unchanged: the opt-in stays, off by default.
- **Pushing deals to everyone stays off** (no card in a list, the shelf, a widget, a notification or "Highlight of the day") until the lawyer has answered and the owner has decided (M12-T74).
- The three locks of ADR 0081 hold: the app's own rule (the list opened, or the setting on), the server's offers switch (off when unset) and the lawyer plus the owner's go (M12-T47).

### 9. Awin links

- **Allow-list.** The Awin click host (`www.awin1.com`, the host Awin documents for its links; checked against Awin's documentation when the account is accepted) and each shop's host go on the operator's host allow-list of ADR 0081 point (g). A destination on a host that is not listed for that shop is refused.
- **The link is made on the server from public parts, at the admin write.** A pure function builds the target from the stage's Awin publisher id (a public number in the stage settings, empty by default), the merchant id the operator enters (digits) and the destination address (`https`, host on that shop's allow-list): `https://www.awin1.com/cread.php?awinmid=<merchant>&awinaffid=<publisher>&ued=<destination, URL-encoded>`. The dry run shows the composed link; the confirmed write stores it as the placement's target. The redirect handler never rewrites a target (ADR 0081, M12-T8 unchanged).
- **Nothing about a person.** No `clickref` or any other sub-id, no user, device, placement-per-person or time parameter (test). The only thing that differs per deal is the merchant and the destination.
- **No secret, no SDK, no API.** The publisher id is public in every link (invariant 8). No Awin SDK, pixel, postback, server-to-server call or reporting API (invariant 7): the owner reads Awin's reports in Awin's own website. An empty publisher id means a `partner_link` deal cannot be activated (fail closed).
- Before Awin accepts the owner, `partner_link` deals exist only with made-up fixtures in tests.

### 10. The admin page: a "Deals" screen

An extension of the editorial lists view (ADR 0084, M12-T33): per deal the shop, a title, a short text (operator text, point 11), the discount (vocabulary id), the offer kind, an optional coupon code (the fourth exception's pattern, `^[A-Z0-9]{4,20}$`), the link (an Awin merchant id and destination, or a plain `https` link for a coupon or own-shop deal), active, and optional from and until days. Dry run, confirmation and an audit record with ids only (ADR 0048, ADR 0051); the typed inputs live in one named file the no-free-text check allows. The operator's id is never in a request.

### 11. Invariant 1 and the deal texts

The fourth exception (ADR 0084) names "a coupon code and an editorial list's title and short text". A curated deal's **shop name, title and short text** are operator-written text of the same kind, but they are not named there. The lead does not stretch the wording and does not edit CLAUDE.md. Proposed wording for the owner (M12-T72), as an extension of the fourth exception: "a coupon code, an editorial list's title and short text, **and a curated deal's shop name, title and short text** (each with a length limit set in the contract)". Until the owner approves it, those three fields are neither in the contract nor on the admin page, and nothing that returns them is built; everything else of the deals is built dark.

### 12. Testers, sandbox subscriptions and a dev override

- **How testers get paid access in dev and TestFlight.** A new account has the 30-day trial (ADR 0039), which counts as paid. After that, a TestFlight or Xcode purchase is a **sandbox** purchase at no charge; the dev stage accepts sandbox transactions only (ADR 0046 point 7), so a tester simply subscribes in the app. Apple's sandbox renews faster than real time (the exact rates are Apple's and are checked when testing, not relied on here).
- **How to see the free state in dev.** An account older than 30 days without a subscription, or one whose sandbox subscription was cancelled and has run out. UI tests fake the entitlement in the app as today; the "Offer preview" of M2-T175 switches only what the app shows, and the server keeps answering 403, so a preview of the paid view on a free account shows the teasers.
- **A dev-only server override: considered, not built.** Trial and sandbox cover the need. If it is ever wanted, it must be safe by construction: a field that exists only in the dev stage's typed settings (prod's settings type has no such field, so prod cannot compile with it), a list of opaque user ids in a dev-only standard parameter that only the dev role may read (a template test shows prod has neither the parameter name nor the grant), never read from a request, and nothing in any app build. It is a proposed addition, not a task.

### 13. Production stays gated

Prod's CoffeeDB switch stays off until all of these hold: CoffeeDB's written reply on #242 covers a subscription app (on Pro or by agreement); the lawyer has answered (#37, the one letter); the Pro plan (or the agreed plan) is bought (M12-T71); the owner says go (M7-T77). Dev keeps working as today (ADR 0067; ADR 0054 for dev deploys).

### 14. The fixed monthly fee of CoffeeDB Pro

- **The owner's explicit decision.** CoffeeDB Pro costs EUR 19 a month plus VAT, a fixed fee to a third party. Invariant 5 is about AWS resources (it lists WAF, NAT gateways, RDS and the like). The Pro plan is not an AWS resource; it is a contract the owner makes and pays. Nothing in the repository holds the CoffeeDB account, an invoice or payment data; the key stays a SecureString the owner creates (ADR 0053 point 4, invariant 8).
- **No AWS cost change** beyond cents (point 16).
- **What it pays for, roughly** (estimate, not tax advice): a monthly subscription of 3.99 EUR (ADR 0077) brings about 2.85 EUR after 19% VAT and Apple's 15% (small business programme, if the owner is in it); about 7 monthly subscribers cover the plan. The tax adviser (M12-T45) settles VAT and deductibility.
- When Pro is bought, the server's hourly CoffeeDB budget (800 a stage today, ADR 0067 addendum) is raised to fit the plan through a stage setting (M12-T55); the per-user cap stays.

### 15. Docs

ADR 0046 gets an addendum with the new rows of its matrix. docs/04 (F1 step 4, "Highlight of the day", F4) and docs/08 (income sources) get the planned lines. The privacy pages and the Sources page follow when the app task is built (M12-T65). `docs/design/privacy-lawyer-checklist.md` gets section 4.

### 16. Cost

| Item | Estimate |
| --- | --- |
| Entitlement check on CoffeeDB routes | one strongly consistent profile read per call; cents a month |
| CoffeeDB calls | fewer: only people with paid access cause them |
| Deals: registry items, `GET /deals` reads, the redirect counter | on-demand items; cents a month (ADR 0081 point h) |
| New AWS resources | none; routes on the existing API, IAM statements, stage settings |
| CoffeeDB Pro | EUR 19 a month plus VAT, paid by the owner, not AWS (point 14) |
| Awin | Awin's own fees, if any, are the owner's to check (M12-T70); nothing in AWS |

### 17. Invariants 1 to 9

1. **No free text.** No new control takes text in the app; no app request carries a string other than ids. The deal's shop, title and short text are operator text and wait for the owner's wording (point 11); the coupon code is the fourth exception's; the Awin merchant id is digits and the destination an `https` address entered on the admin page only, never sent to the app (the app learns only the placement id). `scripts/check-no-free-text.sh` stays green.
2. **Vocabulary.** `source`, offer kinds and discounts are closed lists in the contract or a new vocabulary version; nothing hard-coded.
3. **User id from the token.** The entitlement check reads the token's user only; the redirect reads no token (ADR 0081).
4. **3 raters.** Unchanged; no deal or offer touches an aggregate or ranking (ADR 0081 point e).
5. **Pay per use.** No AWS fixed-fee resource. The CoffeeDB fee is outside AWS and is the owner's decision (point 14).
6. **eu-central-1.** Unchanged; the shop and Awin are reached by the person's own browser after the redirect; nothing is stored there by us.
7. **No third-party SDK.** A plain link opened in Safari; no Awin SDK, pixel or postback.
8. **No secrets.** The publisher id and merchant ids are public; the CoffeeDB key stays in Parameter Store, created by the owner.
9. **Existing infrastructure.** Only `cupmark-` resources and the existing API.

## Alternatives

- **Keep CoffeeDB free.** Not possible as planned: the free plan is non-commercial, and a paid plan for a subscription app costs a fixed fee that only paying users should drive (owner decision 1).
- **Gate only "Highlight of the day" and keep browse free.** Rejected: browse and the pick flow show the same CoffeeDB data; a partial gate would still put CoffeeDB data in front of free users, which the plan and the terms tie to a paid agreement.
- **A teaser with real CoffeeDB data (a blurred coffee, a count of roasters).** Rejected: it is CoffeeDB data for a free user.
- **A new status value instead of 403.** Rejected: one meaning everywhere (ADR 0046 point 6).
- **Gating in the app only.** Rejected: the server must enforce what it serves (ADR 0046 point 1).
- **A teaser in the add flow.** Rejected: no purchase prompt in the logging flow (docs/08).
- **Affiliate links on CoffeeDB's `product_url`.** Forbidden by CoffeeDB's terms.
- **Deals pushed to everyone in a card.** Against ADR 0059's addendum; stays off until the lawyer and the owner.
- **Building the Awin link at redirect time.** Rejected: the handler would rewrite targets; composing at the admin write keeps the redirect a plain lookup and lets the operator see the link in the dry run.
- **Relying on CoffeeDB Pro's synced copy on phones.** Rejected until CoffeeDB answers in writing; ADR 0067 stays.

## Consequences

- Contract first (M12-T50 to T52), then the backend gate (T53 to T55) and the deals (T56, T57), infra (T58, T59), the admin page (T60), the app (T61 to T64), docs (T65), dev deploys (T66, T67) and the owner's tasks (T68 to T75).
- **One knowing exception to ADR 0083 point (c)** ("nothing free today moves behind the paywall"): the CoffeeDB paths were free in dev only. They are off in prod (ADR 0067), so no released user loses anything. The owner decided it.
- Free people keep everything else: logging, the manual pick lists, Apple Maps nearby, give-to-get, statistics, export, and their saved coffees by name.
- Revisit: when CoffeeDB answers (#242); when Pro can be bought; when Awin answers; when the lawyer answers; when the first deals exist ("Deal of the day").

## Owner questions (each is its own `human` task)

1. **M12-T72:** approve the wording of point 11 (a curated deal's shop name, title and short text as operator text inside invariant 1's fourth exception)? Recommended: yes.
2. **M12-T73:** confirm that opening the "Deals" list on purpose counts as switching it on under ADR 0059's addendum? Recommended: yes, subject to the lawyer.
3. **M12-T74 (later):** once the first deals exist, does the free slot of "Highlight of the day" become a "Deal of the day"? Not before.
4. **M12-T69:** send CoffeeDB the questions of the Context.
5. **M12-T70:** apply at Awin; check Awin's current fees and what it requires (a live website, an app listing).
6. **M12-T71:** buy Pro (or the agreed plan) when it can be bought and CoffeeDB has confirmed the use.

## Proposed additions (not in the backlog)

1. The dev-only entitlement override of point 12, only if trial and sandbox purchases prove too slow for testers.
2. A shop's own mark on a deal card (a picture the operator uploads), not wanted now: no picture on deals.
3. A free sample: one CoffeeDB coffee a day for free people, if CoffeeDB's agreement allows it.

## Addendum (2026-12-21): ADR 0111
The number is 5 since ADR 0111 (owner, 2026-12-21).
